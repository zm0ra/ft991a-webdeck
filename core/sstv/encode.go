// SPDX-License-Identifier: GPL-3.0-only
package sstv

import (
	"fmt"
	"image"
	"math"
)

// channelOrder names a colour channel in the line transmission order.
type channelOrder uint8

const (
	chR channelOrder = iota
	chG
	chB
)

// layout describes how one mode lays out the sync/separator/colour segments on a
// scanline. Martin and Scottie differ in scan order and where the sync pulse
// sits; capturing it as data lets the encoder and decoder share one description.
type layout uint8

const (
	// layoutMartin: per line - sync, then for each of G,B,R: separator porch +
	// colour sweep. (sync at line start.)
	layoutMartin layout = iota
	// layoutScottie: per line - separator+G, separator+B, sync, separator+R.
	// The sync pulse sits BEFORE the red sweep, not at the line start, so the
	// very first line is preceded by a lone sync pulse.
	layoutScottie
)

// modeSpec is the full timing description of one SSTV mode. All durations are in
// seconds; pixel time is per-pixel within a colour sweep.
type modeSpec struct {
	id       string
	visCode  uint8
	width    int
	height   int
	layout   layout
	order    [3]channelOrder // colour transmission order
	syncSec  float64         // sync pulse duration
	sepSec   float64         // separator/porch before each colour sweep
	pixelSec float64         // per-pixel sweep duration
}

// scanSec is the duration of one colour sweep (width pixels).
func (m modeSpec) scanSec() float64 { return float64(m.width) * m.pixelSec }

// ID is the human-readable mode label ("Martin M1", "Scottie S1"). Exported so
// callers of the public Encode/Decode (which return a modeSpec value) can read
// the detected/used mode without exposing the timing internals.
func (m modeSpec) ID() string { return m.id }

// Size returns the mode's image dimensions.
func (m modeSpec) Size() (w, h int) { return m.width, m.height }

// martinM1 is the mandatory mode. Canonical timings:
//
//	sync pulse   = 4.862 ms
//	separator    = 0.572 ms (1500 Hz porch)
//	pixel time   = 0.4576 ms  → 320 * 0.4576 = 146.432 ms per colour sweep
//	scan order   = G, B, R
//	resolution   = 320 x 256
var martinM1 = modeSpec{
	id:       "Martin M1",
	visCode:  VISMartinM1,
	width:    320,
	height:   256,
	layout:   layoutMartin,
	order:    [3]channelOrder{chG, chB, chR},
	syncSec:  0.004862,
	sepSec:   0.000572,
	pixelSec: 0.0004576,
}

// scottieS1 is the optional second mode. Canonical timings:
//
//	sync pulse   = 9.0 ms
//	separator    = 1.5 ms
//	pixel time   = 0.4320 ms  → 320 * 0.4320 = 138.240 ms per colour sweep
//	scan order   = G, B, R, but the sync pulse precedes the R sweep
//	resolution   = 320 x 256
var scottieS1 = modeSpec{
	id:       "Scottie S1",
	visCode:  VISScottieS1,
	width:    320,
	height:   256,
	layout:   layoutScottie,
	order:    [3]channelOrder{chG, chB, chR},
	syncSec:  0.009,
	sepSec:   0.0015,
	pixelSec: 0.000432,
}

// modeByVIS resolves a decoded VIS code to its spec; ok=false if unsupported.
func modeByVIS(code uint8) (modeSpec, bool) {
	switch code {
	case VISMartinM1:
		return martinM1, true
	case VISScottieS1:
		return scottieS1, true
	}
	return modeSpec{}, false
}

// rgbAt returns the 8-bit R,G,B at pixel (x,y) of img, sampling at the mode's
// resolution (the source image is assumed already at mode.width x mode.height;
// out-of-range coordinates clamp).
func rgbAt(img image.Image, x, y int) (r, g, b uint8) {
	b0 := img.Bounds()
	px := b0.Min.X + x
	py := b0.Min.Y + y
	if px >= b0.Max.X {
		px = b0.Max.X - 1
	}
	if py >= b0.Max.Y {
		py = b0.Max.Y - 1
	}
	cr, cg, cb, _ := img.At(px, py).RGBA() // 16-bit per channel
	return uint8(cr >> 8), uint8(cg >> 8), uint8(cb >> 8)
}

// channelValue picks the byte for a given channel at (x,y).
func channelValue(img image.Image, x, y int, ch channelOrder) uint8 {
	r, g, b := rgbAt(img, x, y)
	switch ch {
	case chR:
		return r
	case chG:
		return g
	default:
		return b
	}
}

// encodeColourSweep appends one colour sweep (width pixels) to g, using a fixed
// integer sample count per pixel derived from pixelSec so the whole sweep length
// is deterministic and the decoder can use the nominal clock.
func (m modeSpec) encodeColourSweep(g *toneGen, img image.Image, y int, ch channelOrder) {
	samplesPerPix := int(math.Round(m.pixelSec * g.rate))
	if samplesPerPix < 1 {
		samplesPerPix = 1
	}
	for x := 0; x < m.width; x++ {
		v := channelValue(img, x, y, ch)
		g.appendSamples(pixelToFreq(v), samplesPerPix)
	}
}

// encodeLine appends one scanline (all three colours + sync/separators) per the
// mode layout.
func (m modeSpec) encodeLine(g *toneGen, img image.Image, y int) {
	switch m.layout {
	case layoutMartin:
		// sync, then for each colour: separator porch + sweep.
		g.appendTone(freqSync, m.syncSec)
		for _, ch := range m.order {
			g.appendTone(freqBlack, m.sepSec) // 1500 Hz separator porch
			m.encodeColourSweep(g, img, y, ch)
		}
	case layoutScottie:
		// Scottie: sep+G, sep+B, sync, sep+R. (The first line is also preceded by
		// a lone starting sync pulse, emitted by encodeImage before line 0.)
		g.appendTone(freqBlack, m.sepSec)
		m.encodeColourSweep(g, img, y, m.order[0]) // G
		g.appendTone(freqBlack, m.sepSec)
		m.encodeColourSweep(g, img, y, m.order[1]) // B
		g.appendTone(freqSync, m.syncSec)
		g.appendTone(freqBlack, m.sepSec)
		m.encodeColourSweep(g, img, y, m.order[2]) // R
	}
}

// encodeImage produces the full S16 PCM for transmitting img in this mode at
// rate Hz: VIS header + every scanline. img is resampled by nearest-neighbour to
// the mode resolution via rgbAt's clamping if it is larger; callers should pass
// an image already at mode.width x mode.height for a faithful round-trip.
func (m modeSpec) encodeImage(img image.Image, rate uint32) []int16 {
	g := newToneGen(rate)
	encodeVIS(g, m.visCode)
	if m.layout == layoutScottie {
		// Scottie sends a leading sync pulse before the first line's colours.
		g.appendTone(freqSync, m.syncSec)
	}
	for y := 0; y < m.height; y++ {
		m.encodeLine(g, img, y)
	}
	return g.out
}

// Encode is the package entry point: modulate img with the named mode at rate.
// Returns an error for an unknown mode id.
func Encode(modeID string, img image.Image, rate uint32) ([]int16, modeSpec, error) {
	var m modeSpec
	switch modeID {
	case "", martinM1.id:
		m = martinM1
	case scottieS1.id:
		m = scottieS1
	default:
		return nil, modeSpec{}, fmt.Errorf("sstv: unknown mode %q", modeID)
	}
	return m.encodeImage(img, rate), m, nil
}
