// SPDX-License-Identifier: GPL-3.0-only
// Package aprs is the native AFSK1200 (Bell 202) APRS packet modem: AX.25 UI
// framing over a 1200-baud audio-FSK physical layer, decoded from and encoded to
// the 48 kHz capture/playback stream like the other native modems (cw, sstv).
//
// Layering, bottom to top:
//   - afsk.go  physical: Bell 202 mark/space tones <-> a bit stream
//   - hdlc.go  data link: HDLC framing (flags, NRZI, bit-stuffing, FCS) <-> frame bytes
//   - ax25.go  network:   AX.25 UI frame (addresses, control, PID, info) <-> struct
//   - parse.go/encode.go  APRS payload <-> position/comment
//
// This file is the AX.25 UI-frame layer: address encode/decode and frame
// assembly/parsing. It is pure and cgo-free; the whole package is unit-testable
// with no radio via the encode->modulate->demodulate->decode round-trip.
package aprs

import (
	"fmt"
	"strings"
)

const (
	ax25CtrlUI  = 0x03 // unnumbered information (UI) control field
	ax25PIDNoL3 = 0xF0 // protocol id: no layer 3 (APRS)

	maxDigipeaters = 8  // AX.25 caps the digipeater path at 8 hops
	callMaxLen     = 6  // base callsign is <=6 chars, space-padded in the address
	maxSSID        = 15 // SSID is 4 bits
)

// Addr is one AX.25 address: a base callsign, an SSID, and (for digipeaters) the
// "has-been-repeated" H bit. The command/response C bit is carried on dest/src and
// is not APRS-significant, so we keep the model minimal.
type Addr struct {
	Call string // base callsign, upper-case, <=6 chars, no SSID suffix
	SSID int    // 0..15
	H    bool   // H bit: for a digipeater, set once it has repeated the frame
}

// String renders the address in the usual "CALL" or "CALL-SSID" form, with a "*"
// suffix when the H bit is set (standard APRS monitor notation for a used digi).
func (a Addr) String() string {
	s := a.Call
	if a.SSID != 0 {
		s = fmt.Sprintf("%s-%d", a.Call, a.SSID)
	}
	if a.H {
		s += "*"
	}
	return s
}

// ParseAddr parses "CALL" or "CALL-SSID" (an optional trailing "*" sets H). It is
// strict on the SSID range and callsign length so a malformed beacon config fails
// loudly at encode time rather than putting a bad address on the air.
func ParseAddr(s string) (Addr, error) {
	var a Addr
	s = strings.TrimSpace(strings.ToUpper(s))
	if strings.HasSuffix(s, "*") {
		a.H = true
		s = strings.TrimSuffix(s, "*")
	}
	call := s
	if i := strings.IndexByte(s, '-'); i >= 0 {
		call = s[:i]
		if _, err := fmt.Sscanf(s[i+1:], "%d", &a.SSID); err != nil {
			return Addr{}, fmt.Errorf("aprs: bad SSID in %q: %w", s, err)
		}
	}
	if call == "" || len(call) > callMaxLen {
		return Addr{}, fmt.Errorf("aprs: callsign %q must be 1..%d chars", call, callMaxLen)
	}
	for _, r := range call {
		if !((r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9')) {
			return Addr{}, fmt.Errorf("aprs: callsign %q has a non-alphanumeric char", call)
		}
	}
	if a.SSID < 0 || a.SSID > maxSSID {
		return Addr{}, fmt.Errorf("aprs: SSID %d out of 0..%d", a.SSID, maxSSID)
	}
	a.Call = call
	return a, nil
}

// encode writes the 7-byte on-air form. Each callsign char is shifted left one bit
// (bit 0 of every address byte is the HDLC address-extension bit, 0 except on the
// final address byte). The SSID byte packs: bit0 = extension (last), bits 1..4 =
// SSID, bits 5..6 = reserved (set to 1 per convention), bit7 = C or H flag.
func (a Addr) encode(last, flag bool) [7]byte {
	var b [7]byte
	padded := a.Call + strings.Repeat(" ", callMaxLen-len(a.Call))
	for i := 0; i < callMaxLen; i++ {
		b[i] = padded[i] << 1
	}
	ssid := byte(0x60) | byte(a.SSID&0x0F)<<1 // reserved bits 5,6 = 1
	if flag {
		ssid |= 0x80 // C bit (dest/src) or H bit (digipeater)
	}
	if last {
		ssid |= 0x01 // address-field extension: this is the final address
	}
	b[6] = ssid
	return b
}

// decodeAddr reads a 7-byte address. Returns the address, whether its extension
// bit marks it as the last address in the field, and the top-bit flag (C/H).
func decodeAddr(b []byte) (Addr, bool, bool) {
	var a Addr
	var sb strings.Builder
	for i := 0; i < callMaxLen; i++ {
		c := b[i] >> 1
		if c != ' ' {
			sb.WriteByte(c)
		}
	}
	a.Call = sb.String()
	a.SSID = int(b[6]>>1) & 0x0F
	flag := b[6]&0x80 != 0
	last := b[6]&0x01 != 0
	// bit7 is the C (command/response) bit on dst/src and the H (has-been-repeated)
	// bit on digipeaters; the caller decides which by position, so do not set H here.
	return a, last, flag
}

// Frame is a decoded AX.25 UI frame carrying an APRS payload.
type Frame struct {
	Dst  Addr   // destination (APRS uses this for the tocall / Mic-E encoding)
	Src  Addr   // source station
	Path []Addr // digipeater path (WIDE1-1, WIDE2-1, ...)
	Info []byte // APRS information field (the payload parse.go interprets)
}

// EncodeUI assembles the AX.25 UI frame bytes (addresses + control + PID + info),
// WITHOUT the HDLC flags/FCS/bit-stuffing (hdlc.go adds those). Dst/Src carry the
// C bits as command (dst C=1, src C=0) per AX.25 v2; APRS ignores them on RX.
func (f Frame) EncodeUI() ([]byte, error) {
	if len(f.Path) > maxDigipeaters {
		return nil, fmt.Errorf("aprs: %d digipeaters exceeds max %d", len(f.Path), maxDigipeaters)
	}
	out := make([]byte, 0, 7*(2+len(f.Path))+2+len(f.Info))
	dst := f.Dst.encode(false, true) // dst is not last, C bit = 1 (command)
	out = append(out, dst[:]...)
	srcLast := len(f.Path) == 0
	src := f.Src.encode(srcLast, false) // src C bit = 0
	out = append(out, src[:]...)
	for i, d := range f.Path {
		last := i == len(f.Path)-1
		enc := d.encode(last, d.H) // digipeater flag bit = H (used) state
		out = append(out, enc[:]...)
	}
	out = append(out, ax25CtrlUI, ax25PIDNoL3)
	out = append(out, f.Info...)
	return out, nil
}

// DecodeUI parses AX.25 UI frame bytes (post-HDLC, FCS already stripped/checked).
// It walks the address field until the extension bit, then expects UI control +
// PID + info. Rejects non-UI frames (APRS is UI-only).
func DecodeUI(b []byte) (Frame, error) {
	var f Frame
	if len(b) < 7*2+2 {
		return f, fmt.Errorf("aprs: frame too short (%d bytes)", len(b))
	}
	// Address field: dst, src, then 0..8 digipeaters, ending on the extension bit.
	var addrs []Addr
	i := 0
	for {
		if i+7 > len(b) {
			return f, fmt.Errorf("aprs: address field runs off the end")
		}
		a, last, flag := decodeAddr(b[i : i+7])
		if len(addrs) >= 2 { // digipeater: bit7 is the H (has-been-repeated) bit
			a.H = flag
		}
		addrs = append(addrs, a)
		i += 7
		if last {
			break
		}
		if len(addrs) > 2+maxDigipeaters {
			return f, fmt.Errorf("aprs: address field never terminated")
		}
	}
	if len(addrs) < 2 {
		return f, fmt.Errorf("aprs: need at least dst+src, got %d", len(addrs))
	}
	if i+2 > len(b) {
		return f, fmt.Errorf("aprs: missing control/PID")
	}
	if b[i] != ax25CtrlUI {
		return f, fmt.Errorf("aprs: not a UI frame (control=0x%02X)", b[i])
	}
	if b[i+1] != ax25PIDNoL3 {
		return f, fmt.Errorf("aprs: unexpected PID 0x%02X", b[i+1])
	}
	f.Dst = addrs[0]
	f.Src = addrs[1]
	f.Path = addrs[2:]
	f.Info = append([]byte(nil), b[i+2:]...)
	return f, nil
}

// String renders the monitor line "SRC>DST[,PATH]:info".
func (f Frame) String() string {
	var sb strings.Builder
	sb.WriteString(f.Src.String())
	sb.WriteString(">")
	sb.WriteString(f.Dst.String())
	for _, d := range f.Path {
		sb.WriteString(",")
		sb.WriteString(d.String())
	}
	sb.WriteString(":")
	sb.Write(f.Info)
	return sb.String()
}
