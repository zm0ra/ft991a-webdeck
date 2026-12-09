// SPDX-License-Identifier: GPL-3.0-only
package sstv

import (
	"image"
	"image/color"
	"math"
)

// baseband mixes the real PCM down to a complex baseband around the band centre
// fc and applies a windowed-sinc FIR low-pass on I/Q to remove the image term at
// -(f+fc) (~3.4-4.2 kHz) while passing the ±400 Hz pixel band. A linear-phase
// FIR has a constant group delay of (L-1)/2 samples; the filter is applied
// centred (delay-compensated) so caller indices line up with the original PCM
// sample positions. This isolates the single SSTV tone so the phase-difference
// frequency estimate is accurate.
type baseband struct {
	iCh, qCh []float64
	rate     float64
	fc       float64
}

// lowpassTaps builds a length-n (odd) windowed-sinc (Hamming) low-pass FIR with
// cutoff fcut Hz at sample rate fs.
func lowpassTaps(n int, fcut, fs float64) []float64 {
	if n%2 == 0 {
		n++
	}
	taps := make([]float64, n)
	mid := (n - 1) / 2
	wc := 2 * math.Pi * fcut / fs
	var sum float64
	for i := 0; i < n; i++ {
		k := float64(i - mid)
		var h float64
		if k == 0 {
			h = wc / math.Pi
		} else {
			h = math.Sin(wc*k) / (math.Pi * k)
		}
		// Hamming window.
		h *= 0.54 - 0.46*math.Cos(2*math.Pi*float64(i)/float64(n-1))
		taps[i] = h
		sum += h
	}
	// Normalise to unity DC gain.
	for i := range taps {
		taps[i] /= sum
	}
	return taps
}

// firTaps is the I/Q anti-image low-pass. Cutoff 600 Hz comfortably passes the
// ±400 Hz pixel band and stops the image (>=3.4 kHz); 33 taps give a sharp
// enough transition at 48 kHz while keeping group delay (16 samples) modest.
const firLen = 33
const firCutHz = 600.0

func newBaseband(pcm []int16, rate uint32) *baseband {
	fs := float64(rate)
	fc := (freqBlack + freqWhite) / 2.0 // ~1900 Hz band centre
	w := 2 * math.Pi * fc / fs
	n := len(pcm)

	// Mix down to complex baseband: x[n]·e^{-jw n}.
	rawI := make([]float64, n)
	rawQ := make([]float64, n)
	for k := 0; k < n; k++ {
		s := float64(pcm[k])
		ph := w * float64(k)
		rawI[k] = s * math.Cos(ph)
		rawQ[k] = -s * math.Sin(ph)
	}

	// Linear-phase FIR low-pass on I/Q, applied centred (group-delay compensated)
	// so iCh[k]/qCh[k] correspond to the baseband at original sample k.
	taps := lowpassTaps(firLen, firCutHz, fs)
	delay := (len(taps) - 1) / 2
	iCh := make([]float64, n)
	qCh := make([]float64, n)
	for k := 0; k < n; k++ {
		var si, sq float64
		for t, c := range taps {
			j := k + t - delay // centred
			if j < 0 || j >= n {
				continue
			}
			si += c * rawI[j]
			sq += c * rawQ[j]
		}
		iCh[k] = si
		qCh[k] = sq
	}
	return &baseband{iCh: iCh, qCh: qCh, rate: fs, fc: fc}
}

// freqOver estimates the mean frequency (Hz) of the tone over sample window
// [lo,hi) using the weighted phase-difference (Kay-style) estimator on the
// complex baseband: angle( Σ s[k]·conj(s[k-1]) ). Summing the complex products
// over the window averages out the residual image term and noise, giving a
// low-variance estimate with no per-sample atan2. The window edges are trimmed
// to avoid the inter-pixel transition transient.
func (b *baseband) freqOver(lo, hi int) float64 {
	n := len(b.iCh)
	if lo < 0 {
		lo = 0
	}
	if hi > n {
		hi = n
	}
	if hi-lo < 3 {
		return freqBlack
	}
	// Trim a quarter from each edge so we measure the steady-state tone, not the
	// transition into/out of the pixel.
	span := hi - lo
	trim := span / 4
	a := lo + trim
	c := hi - trim
	if c-a < 2 {
		a, c = lo, hi
	}
	var sumI, sumQ float64
	for k := a + 1; k < c; k++ {
		i0, q0 := b.iCh[k-1], b.qCh[k-1]
		i1, q1 := b.iCh[k], b.qCh[k]
		// s1 * conj(s0) = (i1+jq1)(i0-jq0)
		sumI += i1*i0 + q1*q0
		sumQ += q1*i0 - i1*q0
	}
	dphi := math.Atan2(sumQ, sumI)
	return b.fc + b.rate*dphi/(2*math.Pi)
}

// Decode demodulates pcm (already containing a VIS header + scanlines) into an
// image. It detects the mode from the VIS header, then samples each pixel window
// on the nominal sample clock and maps the estimated frequency back to a pixel
// value. ok=false if no valid VIS header is found.
func Decode(pcm []int16, rate uint32) (image.Image, modeSpec, bool) {
	code, after, ok := detectVIS(pcm, rate)
	if !ok {
		return nil, modeSpec{}, false
	}
	m, ok := modeByVIS(code)
	if !ok {
		return nil, modeSpec{}, false
	}

	bb := newBaseband(pcm, rate)
	fs := float64(rate)

	// Segment sample counts on the nominal clock (must match the encoder).
	syncN := int(math.Round(m.syncSec * fs))
	sepN := int(math.Round(m.sepSec * fs))
	pixN := int(math.Round(m.pixelSec * fs))
	if pixN < 1 {
		pixN = 1
	}

	img := image.NewRGBA(image.Rect(0, 0, m.width, m.height))

	// pos walks the sample cursor through the scanlines.
	pos := after
	if m.layout == layoutScottie {
		pos += syncN // skip the leading start-of-image sync pulse
	}

	// readSweep samples one colour sweep starting at sample `start`, returning the
	// per-pixel byte slice and the cursor advanced past the sweep.
	readSweep := func(start int) ([]uint8, int) {
		row := make([]uint8, m.width)
		for x := 0; x < m.width; x++ {
			lo := start + x*pixN
			hi := lo + pixN
			row[x] = freqToPixel(bb.freqOver(lo, hi))
		}
		return row, start + m.width*pixN
	}

	for y := 0; y < m.height; y++ {
		var rRow, gRow, bRow []uint8

		switch m.layout {
		case layoutMartin:
			pos += syncN // line sync
			for _, ch := range m.order {
				pos += sepN // separator porch
				var row []uint8
				row, pos = readSweep(pos)
				switch ch {
				case chR:
					rRow = row
				case chG:
					gRow = row
				default:
					bRow = row
				}
			}

		case layoutScottie:
			// sep+G, sep+B, sync, sep+R (the inter-line sync precedes R).
			pos += sepN
			gRow, pos = readSweep(pos)
			pos += sepN
			bRow, pos = readSweep(pos)
			pos += syncN
			pos += sepN
			rRow, pos = readSweep(pos)
		}

		for x := 0; x < m.width; x++ {
			img.Set(x, y, color.RGBA{R: rRow[x], G: gRow[x], B: bRow[x], A: 255})
		}

		if pos > len(pcm) {
			// Ran past the end (truncated/short capture): stop cleanly with what we
			// have decoded so far.
			break
		}
	}

	return img, m, true
}
