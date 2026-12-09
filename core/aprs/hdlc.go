// SPDX-License-Identifier: GPL-3.0-only
package aprs

import "fmt"

// HDLC data-link layer for AX.25: FCS (CRC-16 X.25), bit-stuffing, NRZI, and
// flag-delimited framing. All bit streams here are LSB-first within a byte, which
// is how HDLC clocks bits onto the wire.
//
// A logical "bit" (bool) at this layer is a pre-NRZI data bit for stuffing/FCS,
// and a post-NRZI physical level for the AFSK layer. encodeFrame returns the
// physical level stream (post-NRZI, flags included); decodeFrames reverses it.

const (
	hdlcFlag   = 0x7E   // 0111_1110 delimiter; never bit-stuffed
	fcsGoodRes = 0xF0B8 // CRC residue over a valid frame+FCS (X.25 magic)
	stuffAfter = 5      // insert a 0 after this many consecutive 1 bits
)

// crc16 computes the AX.25/X.25 FCS: reflected CRC-16-CCITT, poly 0x1021 (0x8408
// reflected), init 0xFFFF. The caller complements it for transmission.
func crc16(data []byte) uint16 {
	crc := uint16(0xFFFF)
	for _, b := range data {
		crc ^= uint16(b)
		for i := 0; i < 8; i++ {
			if crc&1 != 0 {
				crc = (crc >> 1) ^ 0x8408
			} else {
				crc >>= 1
			}
		}
	}
	return crc
}

// fcsBytes returns the two FCS bytes as transmitted: the CRC is complemented and
// sent low byte first (each byte still clocked LSB-first by the bit layer).
func fcsBytes(data []byte) [2]byte {
	fcs := crc16(data) ^ 0xFFFF
	return [2]byte{byte(fcs & 0xFF), byte(fcs >> 8)}
}

// bytesToBits expands bytes to an LSB-first bit stream.
func bytesToBits(data []byte) []bool {
	bits := make([]bool, 0, len(data)*8)
	for _, b := range data {
		for i := 0; i < 8; i++ {
			bits = append(bits, b&(1<<i) != 0)
		}
	}
	return bits
}

// bitsToBytes packs an LSB-first bit stream back into bytes. Trailing partial
// bits (fewer than 8) are dropped: they are the padding between the frame end and
// the next flag, never frame content.
func bitsToBytes(bits []bool) []byte {
	out := make([]byte, 0, len(bits)/8)
	for i := 0; i+8 <= len(bits); i += 8 {
		var b byte
		for j := 0; j < 8; j++ {
			if bits[i+j] {
				b |= 1 << j
			}
		}
		out = append(out, b)
	}
	return out
}

// stuff inserts a 0 after every run of five 1-bits, so frame data can never
// contain the six-ones flag pattern.
func stuff(bits []bool) []bool {
	out := make([]bool, 0, len(bits)+len(bits)/stuffAfter+1)
	ones := 0
	for _, b := range bits {
		out = append(out, b)
		if b {
			ones++
			if ones == stuffAfter {
				out = append(out, false)
				ones = 0
			}
		} else {
			ones = 0
		}
	}
	return out
}

// nrziEncode maps logical bits to physical levels: a 0 toggles the level, a 1
// holds it. Starts from level=true (the exact start level is irrelevant because
// the decoder recovers differences, not absolute levels).
func nrziEncode(bits []bool) []bool {
	out := make([]bool, len(bits))
	level := true
	for i, b := range bits {
		if !b { // 0 -> transition
			level = !level
		}
		out[i] = level
	}
	return out
}

// nrziDecode recovers logical bits from physical levels: same level as previous =
// 1, changed = 0. The first level has no predecessor, so decoding starts at i=1;
// this is fine because framing always begins after a run of flags.
func nrziDecode(levels []bool) []bool {
	if len(levels) == 0 {
		return nil
	}
	out := make([]bool, len(levels)-1)
	for i := 1; i < len(levels); i++ {
		out[i-1] = levels[i] == levels[i-1] // no transition -> 1
	}
	return out
}

// encodeFrame builds the full physical-level stream for one UI frame: leading
// flags, NRZI( stuffed(frame+FCS) ) bracketed by flags. leadFlags/tailFlags pad
// the start/end so the receiver's clock recovery locks before the data and the
// last data bits clear before carrier drop.
func encodeFrame(ui []byte, leadFlags, tailFlags int) []bool {
	fcs := fcsBytes(ui)
	body := append(append([]byte(nil), ui...), fcs[0], fcs[1])

	// Logical bit stream: flags are NOT stuffed; the frame body IS stuffed.
	flagBits := bytesToBits([]byte{hdlcFlag})
	var logical []bool
	for i := 0; i < leadFlags; i++ {
		logical = append(logical, flagBits...)
	}
	logical = append(logical, stuff(bytesToBits(body))...)
	for i := 0; i < tailFlags; i++ {
		logical = append(logical, flagBits...)
	}
	return nrziEncode(logical)
}

// deframer is the streaming HDLC receiver: it takes one NRZI-decoded logical bit
// at a time and emits a valid UI-frame's bytes (FCS stripped) when a flag closes a
// good frame. It is the core the Modem's OnAudio drives sample by sample; the batch
// decodeFrames is a thin wrapper for tests/WAV files.
//
// State machine over LSB-first logical bits:
//   - count consecutive 1s; data can never carry six (bit-stuffing guarantees it),
//     so 0111_1110 is an unambiguous flag and any 7+ run is an abort/idle,
//   - a 0 after exactly five 1s is a stuffed bit and is dropped,
//   - cur holds the candidate frame's data bits between flags.
type deframer struct {
	cur     []bool
	ones    int
	inFrame bool
}

// pushBit feeds one logical bit and returns (frame, true) when a valid frame closes.
func (d *deframer) pushBit(b bool) ([]byte, bool) {
	if b {
		d.ones++
		if d.ones <= 6 { // stop growing cur during a 7+ abort/idle run
			d.cur = append(d.cur, true)
		}
		return nil, false
	}
	switch {
	case d.ones == stuffAfter:
		d.ones = 0 // drop the stuffed 0, keep the five 1s already in cur
	case d.ones == 6:
		var out []byte
		ok := false
		if d.inFrame && len(d.cur) >= 6 {
			if f := finishFrame(d.cur[:len(d.cur)-6]); f != nil {
				out, ok = f, true
			}
		}
		d.cur = d.cur[:0]
		d.inFrame = true
		d.ones = 0
		return out, ok
	case d.ones > 6:
		d.cur = d.cur[:0] // abort/idle: drop the partial frame, wait for a flag
		d.inFrame = false
		d.ones = 0
	default:
		d.cur = append(d.cur, false)
		d.ones = 0
	}
	return nil, false
}

// decodeFrames scans a whole physical-level stream for flag-delimited frames,
// de-stuffs and FCS-checks each, and returns the UI bytes (FCS stripped) of every
// valid one. Batch convenience over the streaming deframer.
func decodeFrames(levels []bool) [][]byte {
	logical := nrziDecode(levels)
	var d deframer
	var frames [][]byte
	for _, b := range logical {
		if f, ok := d.pushBit(b); ok {
			frames = append(frames, f)
		}
	}
	return frames
}

// finishFrame de-stuffing is already done by decodeFrames; here we pack bits to
// bytes and verify the FCS via the X.25 residue over frame+FCS.
func finishFrame(bits []bool) []byte {
	bytesOut := bitsToBytes(bits)
	if len(bytesOut) < 4 { // need at least addr fragments + 2 FCS; real min is larger
		return nil
	}
	// Residue check: CRC over the whole (data+FCS) equals the X.25 magic.
	if crc16(bytesOut) != fcsGoodRes {
		return nil
	}
	return bytesOut[:len(bytesOut)-2] // strip the 2 FCS bytes
}

// debugFCS is a tiny helper kept for tests/diagnostics: it reports whether the
// appended FCS validates, without stripping.
func debugFCS(frameWithFCS []byte) error {
	if crc16(frameWithFCS) != fcsGoodRes {
		return fmt.Errorf("aprs: FCS residue 0x%04X != 0x%04X", crc16(frameWithFCS), fcsGoodRes)
	}
	return nil
}
