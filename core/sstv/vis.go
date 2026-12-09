// SPDX-License-Identifier: GPL-3.0-only
// Package sstv is a fully native, pure-Go (cgo-free) SSTV modem: a VIS-header
// encoder/decoder, an FM tone modulator/demodulator, and the §5/§18.4 Modem
// implementation wrapping them. It implements Martin M1 (mandatory) and Scottie
// S1, registered into modem.Default in the DEFAULT build (no build tags, no cgo,
// no external deps - the DSP is written here from first principles).
//
// SSTV tone plan (all modes here use the standard frequencies):
//
//   - 1900 Hz  - VIS leader / calibration tone
//   - 1200 Hz  - sync pulse / VIS start+stop bit
//   - 1100 Hz  - VIS data bit value 1
//   - 1300 Hz  - VIS data bit value 0
//   - 1500 Hz  - pixel value 0   (black)
//   - 2300 Hz  - pixel value 255 (white)
//
// A pixel byte v∈[0,255] modulates to f = 1500 + v*(2300-1500)/255 Hz, and the
// decoder inverts that mapping after estimating the instantaneous frequency.
package sstv

import (
	"math"
)

// Standard SSTV tone frequencies (Hz). These are fixed across Martin/Scottie.
const (
	freqLeader  = 1900.0 // calibration leader
	freqSync    = 1200.0 // line/VIS sync
	freqBit1    = 1100.0 // VIS data bit = 1
	freqBit0    = 1300.0 // VIS data bit = 0
	freqBlack   = 1500.0 // pixel value 0
	freqWhite   = 2300.0 // pixel value 255
	freqSpanPix = freqWhite - freqBlack
)

// VIS header timing (seconds). These are the canonical SSTV calibration/VIS
// durations: a 1900 Hz leader, a 10 ms 1200 Hz break, a second 1900 Hz leader,
// then a 1200 Hz start bit, 7 LSB-first data bits, an even-parity bit, and a
// 1200 Hz stop bit - each bit 30 ms.
const (
	visLeaderSec = 0.300 // each of the two 1900 Hz leader segments
	visBreakSec  = 0.010 // 1200 Hz break between the two leaders
	visBitSec    = 0.030 // each VIS bit (start, 7 data, parity, stop)
)

// Known VIS codes for the modes this package implements.
const (
	VISMartinM1  = 44 // 0x2C
	VISScottieS1 = 60 // 0x3C
)

// pixelToFreq maps an 8-bit pixel value to its SSTV tone frequency.
func pixelToFreq(v uint8) float64 {
	return freqBlack + float64(v)*freqSpanPix/255.0
}

// freqToPixel inverts pixelToFreq, clamping to [0,255]. Frequencies outside the
// black..white band saturate at the nearest end.
func freqToPixel(f float64) uint8 {
	p := math.Round((f - freqBlack) * 255.0 / freqSpanPix)
	if p < 0 {
		p = 0
	}
	if p > 255 {
		p = 255
	}
	return uint8(p)
}

// visParityEven returns the even-parity bit for the 7-bit code: 1 if the number
// of set bits among bits 0..6 is odd (so total set count including parity is
// even), else 0.
func visParityEven(code uint8) uint8 {
	ones := 0
	for i := 0; i < 7; i++ {
		ones += int((code >> i) & 1)
	}
	return uint8(ones & 1)
}

// toneGen is a phase-continuous tone generator: AppendTone(freq, dur) appends
// dur seconds of a sine at freq, carrying phase across calls so there are no
// discontinuities (clicks) at tone boundaries - exactly as a real SSTV encoder
// keeps the carrier continuous.
type toneGen struct {
	rate  float64
	phase float64
	out   []int16
	amp   float64
}

func newToneGen(rate uint32) *toneGen {
	return &toneGen{rate: float64(rate), amp: 22000}
}

// appendTone appends dur seconds of a sine at freq Hz, advancing the phase.
func (g *toneGen) appendTone(freq, dur float64) {
	n := int(math.Round(dur * g.rate))
	dphi := 2 * math.Pi * freq / g.rate
	for i := 0; i < n; i++ {
		g.out = append(g.out, int16(g.amp*math.Sin(g.phase)))
		g.phase += dphi
		if g.phase > 2*math.Pi {
			g.phase -= 2 * math.Pi
		}
	}
}

// appendSamples appends a sine at freq for exactly n samples (used by the
// per-pixel encoder so total line length matches the spec sample-count exactly,
// independent of rounding each pixel duration separately).
func (g *toneGen) appendSamples(freq float64, n int) {
	dphi := 2 * math.Pi * freq / g.rate
	for i := 0; i < n; i++ {
		g.out = append(g.out, int16(g.amp*math.Sin(g.phase)))
		g.phase += dphi
		if g.phase > 2*math.Pi {
			g.phase -= 2 * math.Pi
		}
	}
}

// encodeVIS appends the full VIS calibration header + the given mode code to the
// tone generator: leader / break / leader / start bit / 7 data bits LSB-first /
// even-parity bit / stop bit.
func encodeVIS(g *toneGen, code uint8) {
	g.appendTone(freqLeader, visLeaderSec)
	g.appendTone(freqSync, visBreakSec)
	g.appendTone(freqLeader, visLeaderSec)

	g.appendTone(freqSync, visBitSec) // start bit (1200 Hz)
	for i := 0; i < 7; i++ {
		if (code>>i)&1 == 1 {
			g.appendTone(freqBit1, visBitSec)
		} else {
			g.appendTone(freqBit0, visBitSec)
		}
	}
	if visParityEven(code) == 1 {
		g.appendTone(freqBit1, visBitSec)
	} else {
		g.appendTone(freqBit0, visBitSec)
	}
	g.appendTone(freqSync, visBitSec) // stop bit (1200 Hz)
}

// goertzel computes the magnitude (power) of frequency target in the sample
// window x at sample rate rate. It is the narrow-band detector used to find the
// leader and read the VIS data bits without a full FFT.
func goertzel(x []int16, rate uint32, target float64) float64 {
	if len(x) == 0 {
		return 0
	}
	n := float64(len(x))
	k := math.Round(n * target / float64(rate))
	w := 2 * math.Pi * k / n
	cw := math.Cos(w)
	coeff := 2 * cw
	var s0, s1, s2 float64
	for _, v := range x {
		s0 = float64(v) + coeff*s1 - s2
		s2 = s1
		s1 = s0
	}
	// Power (magnitude squared), normalized by window length.
	power := s1*s1 + s2*s2 - coeff*s1*s2
	return power / (n * n)
}

// detectVIS scans pcm for the VIS calibration leader and decodes the mode code.
// It returns the decoded VIS code, the sample index immediately AFTER the stop
// bit (where the image scanlines begin), and ok=false if no valid VIS leader is
// found (e.g. on noise). The detector is deliberately simple - it expects the
// header near the start, as produced by the encoder and the test fixtures.
func detectVIS(pcm []int16, rate uint32) (code uint8, after int, ok bool) {
	r := float64(rate)

	// Window sizes in samples for the timed segments.
	leaderN := int(math.Round(visLeaderSec * r))
	bitN := int(math.Round(visBitSec * r))
	if leaderN <= 0 || bitN <= 0 || len(pcm) < 2*leaderN+10*bitN {
		return 0, 0, false
	}

	// Find the start of the first 1900 Hz leader by sliding a coarse window and
	// requiring the leader tone to dominate over sync/black/white. We step in
	// small hops to stay cheap while tolerating where exactly the leader begins.
	hop := bitN / 3
	if hop < 1 {
		hop = 1
	}
	start := -1
	for off := 0; off+leaderN <= len(pcm); off += hop {
		win := pcm[off : off+leaderN]
		pLeader := goertzel(win, rate, freqLeader)
		pSync := goertzel(win, rate, freqSync)
		pBlack := goertzel(win, rate, freqBlack)
		pWhite := goertzel(win, rate, freqWhite)
		// Leader must clearly dominate the other reference tones and carry real
		// energy (rejects silence/noise).
		if pLeader > 1e4 && pLeader > 3*pSync && pLeader > 3*pBlack && pLeader > 3*pWhite {
			start = off
			break
		}
	}
	if start < 0 {
		return 0, 0, false
	}

	// The VIS structure after the leader start:
	//   [leaderN] 1900 | [breakN] 1200 | [leaderN] 1900 | start bit | 7 data | parity | stop
	breakN := int(math.Round(visBreakSec * r))
	dataStart := start + 2*leaderN + breakN + bitN // skip both leaders, break, start bit
	if dataStart+8*bitN > len(pcm) {
		return 0, 0, false
	}

	readBit := func(bitIdx int) (int, bool) {
		s := dataStart + bitIdx*bitN
		win := pcm[s : s+bitN]
		p1 := goertzel(win, rate, freqBit1) // 1100 Hz → bit 1
		p0 := goertzel(win, rate, freqBit0) // 1300 Hz → bit 0
		if p1 == 0 && p0 == 0 {
			return 0, false
		}
		if p1 >= p0 {
			return 1, true
		}
		return 0, true
	}

	var c uint8
	for i := 0; i < 7; i++ {
		b, valid := readBit(i)
		if !valid {
			return 0, 0, false
		}
		c |= uint8(b) << i
	}
	// Parity check: the parity bit is bit index 7.
	pbit, valid := readBit(7)
	if !valid {
		return 0, 0, false
	}
	if uint8(pbit) != visParityEven(c) {
		return 0, 0, false
	}

	after = dataStart + 9*bitN // 7 data + parity + stop bit consumed
	return c, after, true
}
