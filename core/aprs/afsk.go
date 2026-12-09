// SPDX-License-Identifier: GPL-3.0-only
package aprs

import "math"

// Bell 202 AFSK physical layer at 48 kHz: mark 1200 Hz, space 2200 Hz, 1200 baud.
// A physical "level" (bool) is true for the mark tone, false for the space tone;
// hdlc.go produces the NRZI level stream, this layer turns it into PCM and back.

const (
	afskRate  = 48000  // sample rate this modem declares/consumes
	afskBaud  = 1200.0 // symbol rate
	toneMark  = 1200.0 // Hz, logical mark
	toneSpace = 2200.0 // Hz, logical space
	txAmpl    = 12000  // int16 amplitude (~0.37 FS), headroom before the sink
)

// samplesPerBit is the integer symbol length; 48000/1200 = 40 exactly, so no
// fractional-bit accumulation is needed on TX.
const samplesPerBit = afskRate / int(afskBaud) // 40

// modulate renders a physical-level stream to continuous-phase FSK PCM. Phase is
// carried across bit boundaries so tone switches are glitch-free (a phase jump
// would splatter the spectrum and hurt far-end decode).
func modulate(levels []bool) []int16 {
	out := make([]int16, 0, len(levels)*samplesPerBit)
	phase := 0.0
	for _, mark := range levels {
		f := toneSpace
		if mark {
			f = toneMark
		}
		dPhase := 2 * math.Pi * f / afskRate
		for i := 0; i < samplesPerBit; i++ {
			out = append(out, int16(math.Round(txAmpl*math.Sin(phase))))
			phase += dPhase
			if phase >= 2*math.Pi {
				phase -= 2 * math.Pi
			}
		}
	}
	return out
}

// demodulator is a streaming Bell 202 receiver: a one-symbol sliding correlator
// against both tones feeds a mark-minus-space discriminator, and a digital PLL
// recovers the bit clock and samples one level per symbol. It is fed sample by
// sample so it can run inline on the capture stream across frame boundaries.
type demodulator struct {
	win   int       // correlator window length (one symbol)
	buf   []float64 // ring of the last win input samples
	pos   int       // ring write index
	n     int       // samples seen (until the ring fills)
	cMark []float64 // precomputed cos/sin correlation kernels
	sMark []float64
	cSpc  []float64
	sSpc  []float64

	pll      int32 // clock phase accumulator; sampling fires when it wraps
	lastSign bool  // last sliced discriminator sign, for transition nudging
	haveSign bool
}

// pllStep advances the clock accumulator once per input sample: floor(2^32 *
// baud/rate) = floor(2^32 * 1200/48000), so the accumulator wraps through the full
// int32 range once per symbol (Dire Wolf-style DPLL clock recovery).
const pllStep int32 = 107374182 // 2^32 * 1200/48000, truncated to an integer

func newDemodulator() *demodulator {
	w := samplesPerBit
	d := &demodulator{
		win:   w,
		buf:   make([]float64, w),
		cMark: make([]float64, w),
		sMark: make([]float64, w),
		cSpc:  make([]float64, w),
		sSpc:  make([]float64, w),
	}
	for i := 0; i < w; i++ {
		am := 2 * math.Pi * toneMark * float64(i) / afskRate
		as := 2 * math.Pi * toneSpace * float64(i) / afskRate
		d.cMark[i] = math.Cos(am)
		d.sMark[i] = math.Sin(am)
		d.cSpc[i] = math.Cos(as)
		d.sSpc[i] = math.Sin(as)
	}
	return d
}

// push feeds one input sample and returns (level, true) when the PLL decides a
// symbol boundary, else (false, false). The recovered level stream is handed to
// decodeFrames.
func (d *demodulator) push(sample float64) (bool, bool) {
	d.buf[d.pos] = sample
	d.pos = (d.pos + 1) % d.win
	if d.n < d.win {
		d.n++
	}

	// Correlate the window against both tones. The ring's oldest sample sits at
	// pos (next write slot); walk forward so kernel index 0 aligns with it.
	var mi, mq, si, sq float64
	idx := d.pos
	for k := 0; k < d.win; k++ {
		v := d.buf[idx]
		mi += v * d.cMark[k]
		mq += v * d.sMark[k]
		si += v * d.cSpc[k]
		sq += v * d.sSpc[k]
		idx = (idx + 1) % d.win
	}
	markPow := mi*mi + mq*mq
	spcPow := si*si + sq*sq
	sign := markPow > spcPow

	// DPLL: advance the accumulator; when it wraps (int32 overflow, once per symbol)
	// sample the current sliced level. On every discriminator transition pull the
	// accumulator toward zero so the sample point re-centres between edges.
	prev := d.pll
	d.pll += pllStep
	sampled := false
	var level bool
	if d.pll < prev { // wrapped past the top of int32 -> symbol boundary
		level = sign
		sampled = true
	}
	if d.haveSign && sign != d.lastSign {
		d.pll = int32(float64(d.pll) * 0.74) // recentre on the transition
	}
	d.lastSign = sign
	d.haveSign = true
	return level, sampled
}

// demodulate is the batch convenience path (tests, WAV files): run a whole PCM
// slice through a fresh demodulator and collect the recovered level stream.
func demodulate(pcm []int16) []bool {
	d := newDemodulator()
	levels := make([]bool, 0, len(pcm)/samplesPerBit+1)
	for _, s := range pcm {
		if lvl, ok := d.push(float64(s)); ok {
			levels = append(levels, lvl)
		}
	}
	return levels
}
