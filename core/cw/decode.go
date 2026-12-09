// SPDX-License-Identifier: GPL-3.0-only
package cw

import (
	"math"
	"sort"
	"strings"
)

// DetectPitchHz is the CW sidetone centre frequency the decoder listens on (Hz).
// It is a package-level CALIBRATION KNOB: a real rig's pitch is operator-set and
// drifts, so this is tunable, and a 3-bin Goertzel bank around it (±pitchBandHz)
// gives further tolerance. FT-991A default CW pitch is ~700 Hz.
var DetectPitchHz = 700.0

const (
	hopMs       = 4.0  // envelope time resolution (ms per analysis step)
	winMs       = 28.0 // Goertzel window (ms) - sets frequency selectivity
	pitchBandHz = 80.0 // in-band bank offset → ±~80 Hz pitch tolerance
	refOffsetHz = 160  // out-of-band reference bins sit ±this from the pitch (inside a
	//                    typical CW filter so band-limited RX noise is still sampled -
	//                    a real rig's narrow CW filter attenuates farther-out bins, which
	//                    would inflate the in/out ratio and let filtered noise key)
	minMarkMs = 10.0 // ignore marks shorter than this (sub-dit noise glitches)

	// Mark de-fragmentation (key-up debounce). A QSB fade or a noise notch inside a
	// single element briefly drops the in/out ratio below toneOff, splitting ONE mark
	// into two short fragments separated by a micro key-up. Left alone, each fragment is
	// ~dit/2 long: it both fabricates spurious elements AND (fatally) collapses the dot
	// unit toward dit/2, after which every real dit classifies as a dah ("TTTTT"). A
	// key-up run shorter than gapCoalesceFrac×unit is therefore NOT a real element gap -
	// it is a hole inside one mark, so the preceding mark, the micro-gap, and the next
	// mark are MERGED into one continuous mark. Below an intra-element gap (1·unit) by a
	// wide margin so a genuine 1-unit element gap is never swallowed, yet generous enough
	// to bridge realistic multi-ms QSB/noise dropouts mid-element.
	gapCoalesceFrac = 0.45 // key-up < this × unit ⇒ in-element dropout, merge marks

	// Robust adaptive unit estimator. Instead of a single-sample running minimum (which
	// ONE short fragment can collapse), the dot length is estimated from a rolling window
	// of the most recent mark durations by separating the dit cluster (≈unit) from the
	// dah cluster (≈3·unit) and taking the dit cluster's MEDIAN - immune to a lone
	// outlier yet still tracking genuine WPM drift as the window refills.
	unitWindow    = 24  // rolling mark-duration history length (dits+dahs)
	unitMinMarks  = 4   // marks needed before the window estimate replaces the bootstrap
	unitLeakAlpha = 0.2 // how fast the committed unit follows the window estimate (drift)

	// Adaptive pitch search bounds + granularity. The decoder no longer assumes the
	// tone sits at DetectPitchHz: between marks it sweeps a coarse Goertzel probe bank
	// across the CW audio range and LOCKS onto the dominant tone that ALSO clears the
	// noise reference by the keyer's tone-on margin (so band noise can't set a pitch).
	searchLoHz   = 300.0  // low edge of the CW pitch search range
	searchHiHz   = 4000.0 // high edge of the CW pitch search range
	searchStepHz = 25.0   // probe spacing in Hz
	// The keyer's 16 ms window only resolves ~62 Hz Goertzel bins - too coarse to ESTIMATE
	// pitch. The search therefore uses a longer dedicated window: searchWinMs gives finer
	// frequency resolution (≈1000/searchWinMs Hz), so probes searchStepHz apart are
	// actually distinguishable and the locked pitch is accurate. Kept as a rolling history
	// of the most recent samples - no extra capture, just a retained tail.
	searchWinMs = 40.0 // ≈25 Hz Goertzel resolution at any rate
	// Re-lock hysteresis: once locked, only move the lock if a candidate is clearly a
	// DIFFERENT tone (≥ this far from the current lock) - a probe one step over from the
	// lock must not jitter it. Smaller than pitchBandHz so the in-band bank still covers
	// the gap, larger than searchStepHz so a single grid step can't nudge the lock.
	relockMinShiftHz = 50.0
	// After this many consecutive non-keyed scan windows fail to find ANY qualifying
	// tone, drop the lock back to the DetectPitchHz default (the tone is gone / QSY).
	// Must be LONGER than any normal CW gap so the lock survives inter-character and
	// inter-word spaces: a slow 5 WPM inter-word gap is 7×240 ms ≈ 1.68 s, so hold the
	// lock for ~3 s of true clear channel before releasing it.
	lockLossWindows = 750 // ~750×4 ms ≈ 3 s of clear-channel before unlocking
	// Lock DEBOUNCE: a candidate must qualify in the SAME pitch region for this many
	// consecutive scan windows before it commits the lock. A real tone holds the same
	// peak window after window; a broadband-noise peak hops randomly across the grid, so
	// it never accumulates the streak - the keyer's ON-edge debounce idea, applied to the
	// pitch search so noise can't false-lock on a single lucky variance spike.
	lockOnWindows = 4   // consecutive qualifying windows on one region → commit lock
	searchOnRatio = 8.0 // search margin: stricter than the keyer's toneOnRatio (6.0) so
	//                       the floor-relative peak must REALLY stand out before it counts

	// Tone presence is the in-band/out-of-band per-bin power ratio. Broadband noise
	// (the idle-band RX condition) has in≈out → ratio≈1; a real CW tone has in≫out.
	// Schmitt hysteresis on this ratio is what HONESTLY keeps band noise from keying
	// the detector and fabricating text - a peak/floor envelope ratio cannot, because
	// it compares two points on the SAME fluctuating envelope (noise ⇒ ratio ~4.6).
	// A multi-bin reference (steady denominator) plus an ON-edge debounce keep a
	// single-window noise variance spike from keying down; a real tone holds the
	// ratio high for many windows and sails through.
	toneOnRatio    = 6.0 // key-down requires in-band ≥ 6× the reference …
	toneOffRatio   = 2.5 // … and stays down until it falls below 2.5×
	onDebounceHops = 3   // … sustained for this many consecutive windows
	noiseEps       = 1e-9
)

// Result is one decoded word plus the estimated speed/SNR/pitch at emission time.
type Result struct {
	Text  string
	WPM   float64
	SNR   float64
	Pitch float64 // the live locked pitch (Hz) when this word was emitted
}

// decoder is the streaming CW demodulator. It is fed PCM (as float64) via feed,
// emits completed words, and is reset on a Gap via resync. Not safe for concurrent
// use - the modem drives it from one goroutine (OnAudio, inline).
type decoder struct {
	softTempo, softAge     int
	previousReject         []float64
	wordAudio              []float64
	wordOverflow           bool
	stationMarks           int
	stationMean, stationM2 float64

	rate    float64
	hop     int
	win     int
	bins    []float64 // in-band Goertzel targets (around the locked pitch)
	refBins []float64 // out-of-band reference targets (noise estimate)

	// adaptive pitch lock: the live tone the in-band bank is centred on. Starts at
	// DetectPitchHz (the default/fallback) and re-locks onto the dominant detected tone
	// while not keyed. haveLock distinguishes "default centre" from "tracked a real tone".
	pitch      float64
	fixed      bool
	haveLock   bool
	scanProbe  []float64 // coarse search grid (Hz), built once per rate
	lossHops   int       // consecutive non-keyed windows with no qualifying tone
	candPitch  float64   // pitch region a pending lock is accumulating on
	candHops   int       // consecutive qualifying windows on candPitch (lock debounce)
	searchWin  int       // length of the dedicated (longer) pitch-search window, samples
	searchHist []float64 // rolling tail of recent samples for the search window

	buf []float64 // pending samples awaiting a full window

	// key state machine + ON-edge debounce (consecutive in-tone windows before keying)
	keyOn    bool
	runHops  int
	onStreak int

	// timing model (ms); unit ≈ dot length. unit is the COMMITTED estimate used by the
	// classifier; markHist is the rolling window of recent mark durations it is derived
	// from (robust to a single fragment, see estimateUnit).
	unit             float64
	dash             float64
	steadyLetterGaps bool
	previousWordGap  float64 // last accepted word gap in dit units
	elementGaps      []float64
	letterGaps       []float64
	wordGapUnits     float64
	haveUnit         bool
	markHist         []float64 // rolling window of recent mark durations (ms), len ≤ unitWindow

	// mark de-fragmentation: a finished mark is held one space before being committed, so
	// that an immediately-following SHORT key-up (an in-element dropout) can be merged
	// back into it instead of emitting two fragments. pendMark is the held mark length.
	pendMark    float64
	havePending bool

	// assembly
	curChar        []float64 // mark durations (ms) of the in-progress character
	word           strings.Builder
	rhythmSeen     bool
	uncertainChars int
	wordChars      int
	wordMarks      int     // total marks accumulated into the current word (anti-lone-dit)
	idlePower      float64 // in-band power during settled key-up windows, negative until measured
	wordSNRMeanDB  float64
	wordSNRHops    int
	envelopePeak   float64
	powers         [5]float64
	pitchHold      int
	powerIndex     int
	carrierHold    int
	// Test the local amplitude AND phase of successive portions of each mark.
	// Filtered noise can have an excellent out-of-band SNR while its complex
	// amplitude wanders, unlike a keyed carrier from one oscillator.
	evidenceHops         int
	cleanHops            int
	markMeanHz, markM2Hz float64 // Welford mean and sum of squared deviations
	provenMarks          int
	markLevel            float64
	spaceMinimum         float64
	deepGaps             int
}

func newDecoder(rate float64) *decoder {
	d := &decoder{idlePower: -1}
	d.setRate(rate)
	return d
}

// setRate (re)derives the window/hop sample counts and the Goertzel banks for the
// current sample rate and DetectPitchHz. Cheap; called on rate change.
func (d *decoder) setRate(rate float64) {
	if rate <= 0 {
		rate = 48000
	}
	if rate == d.rate && d.bins != nil {
		return
	}
	d.rate = rate
	d.hop = int(math.Round(hopMs * rate / 1000))
	d.win = int(math.Round(winMs * rate / 1000))
	if d.hop < 1 {
		d.hop = 1
	}
	if d.win < d.hop {
		d.win = d.hop
	}
	// Build the coarse pitch-search grid once for this rate (clamped into the band).
	d.scanProbe = d.scanProbe[:0]
	for f := searchLoHz; f <= math.Min(searchHiHz, rate/2-50)+0.01; f += searchStepHz {
		d.scanProbe = append(d.scanProbe, f)
	}
	d.searchWin = int(math.Round(searchWinMs * rate / 1000))
	if d.searchWin < d.win {
		d.searchWin = d.win
	}
	d.searchHist = d.searchHist[:0]
	// Default/fallback pitch is DetectPitchHz until a real tone is locked.
	d.pitch = DetectPitchHz
	d.haveLock = false
	d.lossHops = 0
	d.setBinsFor(DetectPitchHz)
}

// setBinsFor (re)centres the in-band and reference Goertzel banks on pitch. This is
// what an adaptive re-lock calls to retune the detector to a newly found tone. Cheap.
func (d *decoder) setBinsFor(pitch float64) {
	if pitch != d.pitch {
		d.idlePower = -1
	}
	d.pitch = pitch
	d.bins = []float64{pitch}
	// Reference bins: a spread of out-of-band targets either side of the pitch,
	// clamped into the audio band. A real tone leaks almost nothing here, but
	// broadband noise fills them equally - averaging several gives a STEADY noise
	// estimate (low variance), so the in/out ratio rarely spikes on noise alone.
	d.refBins = d.refBins[:0]
	for _, off := range []float64{refOffsetHz, refOffsetHz + 60, refOffsetHz + 120} {
		d.refBins = append(d.refBins, clampFreq(pitch-off, d.rate), clampFreq(pitch+off, d.rate))
	}
}

// clampFreq keeps a reference frequency inside (0, rate/2) with a small guard.
func clampFreq(f, rate float64) float64 {
	if f < 50 {
		f = 50
	}
	if max := rate/2 - 50; f > max {
		f = max
	}
	return f
}

// int16sToFloat converts a PCM frame to float64 for the DSP path.
func int16sToFloat(pcm []int16) []float64 {
	out := make([]float64, len(pcm))
	for i, v := range pcm {
		out[i] = float64(v)
	}
	return out
}

// goertzelPower returns the normalised power of frequency freq in window x.
func goertzelPower(x []float64, rate, freq float64) float64 {
	n := float64(len(x))
	if n == 0 {
		return 0
	}
	w := 2 * math.Pi * freq / rate
	coeff := 2 * math.Cos(w)
	var s1, s2 float64
	for _, v := range x {
		s0 := v + coeff*s1 - s2
		s2 = s1
		s1 = s0
	}
	return (s1*s1 + s2*s2 - coeff*s1*s2) / (n * n)
}

// detect returns the per-bin-averaged in-band (around the pitch) and out-of-band
// (reference) power for one window. Their ratio is the tone-presence statistic.
func (d *decoder) detect(x []float64) (inBand, refBand float64) {
	for _, f := range d.bins {
		inBand += goertzelPower(x, d.rate, f)
	}
	inBand /= float64(len(d.bins))
	strongest := 0.0
	for _, f := range d.refBins {
		power := goertzelPower(x, d.rate, f)
		refBand += power
		strongest = math.Max(strongest, power)
	}
	refBand = (refBand - strongest) / float64(len(d.refBins)-1)
	return inBand, refBand
}

// searchPitch sweeps the coarse probe grid over one window and returns the strongest
// candidate tone (Hz) and whether it QUALIFIES: its in-band power (a 3-bin Goertzel
// bank ±pitchBandHz around the probe) must clear the out-of-band noise reference by the
// same tone-on margin the keyer uses. That margin is what stops broadband band-noise
// from setting a bogus pitch - noise has in≈ref everywhere, so nothing qualifies. The
// reference is the AVERAGED noise floor; a probe near the floor can't beat toneOnRatio.
//
// Cheap: a bounded probe count (~33) of single-bin Goertzels over the retained search
// history (no extra capture). The longer search window resolves the probes sharply, so a
// single-bin peak lands on the true pitch; parabolic interpolation across the peak and
// its grid neighbours refines it below the grid spacing.
func (d *decoder) searchPitch(x []float64) (pitch float64, ok bool) {
	n := len(d.scanProbe)
	if n == 0 || len(x) == 0 {
		return 0, false
	}
	pows := make([]float64, n)
	bestPow, bestI := -1.0, -1
	for i, f := range d.scanProbe {
		p := goertzelPower(x, d.rate, f)
		pows[i] = p
		if p > bestPow {
			bestPow, bestI = p, i
		}
	}
	if bestI < 0 {
		return 0, false
	}
	// Noise floor: the 90th-percentile of the grid powers (NOT the median). A real tone
	// has ONE dominant bin and the rest - including the p90 - sit on the noise, so
	// peak/p90 is enormous. Broadband noise has SEVERAL comparable hot bins, so even its
	// p90 is close to its peak and peak/p90 stays small (measured ≤ ~6 across amplitudes,
	// vs ≫ searchOnRatio for a tone). The median is fooled here because noise's few hot
	// bins ride well above the median; the high percentile tracks them and collapses the
	// ratio, so noise cannot clear searchOnRatio → no false lock. Overlapping search
	// windows (which let a noise peak persist across hops, defeating a persistence test)
	// are handled by this spectral-shape test, not by counting windows.
	floor := percentile(pows, 0.90)
	if floor < noiseEps {
		floor = noiseEps
	}
	if bestPow/floor < searchOnRatio {
		return 0, false
	}
	// Parabolic interpolation across the peak bin and its two grid neighbours → sub-grid
	// pitch accuracy from the same three powers we already computed.
	peak := d.scanProbe[bestI]
	if bestI > 0 && bestI < n-1 {
		l, c, r := pows[bestI-1], pows[bestI], pows[bestI+1]
		if denom := l - 2*c + r; denom != 0 {
			delta := 0.5 * (l - r) / denom // in grid-steps, within [-0.5,0.5] for a true peak
			if delta > -1 && delta < 1 {
				peak += delta * searchStepHz
			}
		}
	}
	return clampFreq(peak, d.rate), true
}

// percentile returns the p-quantile (0..1) of vals without mutating the input. Used for
// the search noise floor: a high percentile (p90) tracks broadband noise's several hot
// bins, so peak/floor stays low on noise but is enormous for a single-tone spectrum.
func percentile(vals []float64, p float64) float64 {
	n := len(vals)
	if n == 0 {
		return 0
	}
	cp := make([]float64, n)
	copy(cp, vals)
	// simple insertion sort - n is small (~33 probes)
	for i := 1; i < n; i++ {
		for j := i; j > 0 && cp[j] < cp[j-1]; j-- {
			cp[j], cp[j-1] = cp[j-1], cp[j]
		}
	}
	idx := int(p * float64(n-1))
	if idx < 0 {
		idx = 0
	}
	if idx >= n {
		idx = n - 1
	}
	return cp[idx]
}

// observePitch runs the coarse pitch search on every window and accumulates a stable
// candidate, WITHOUT touching the in-band bank. It is decoupled from the keyer on
// purpose: a tone is only present while the key is DOWN, so the search MUST run during
// marks to ever see it. Committing a re-lock (which moves the keyer's bank) is deferred:
// it happens on the key-up EDGE (commitPitch, from step) so a scan never disturbs an
// in-progress element, AND on a clear-channel window before the first lock so an
// off-pitch tone can be acquired before its first mark is even classified.
//
// The candidate is a streak: a qualifying tone in the SAME region (±relockMinShiftHz)
// for lockOnWindows consecutive windows. A steady CW tone holds one region every window
// it is keyed; a broadband-noise peak hops across the grid and never accumulates → no
// false lock. A single non-qualifying window (e.g. the silent tail of a mark window)
// does NOT immediately zero a built-up streak - it decays - so the streak survives the
// mark→gap boundary long enough for the key-up edge to commit it.
func (d *decoder) observePitch(x []float64) {
	cand, ok := d.searchPitch(x)
	if !ok {
		if d.candHops > 0 {
			d.candHops-- // decay, don't slam to zero - survive a single boundary window
		}
		return
	}
	if d.candHops > 0 && math.Abs(cand-d.candPitch) < relockMinShiftHz {
		d.candHops++
		d.candPitch = cand // track the latest frequency in the region
	} else {
		d.candPitch = cand
		d.candHops = 1
	}
	// If another stable carrier dominates even the recent peak of the
	// current one, retaining the weaker lock can indefinitely hide CW under
	// intermittent adjacent QRM. A normal key-up alone is insufficient to
	// trigger handover; compare against the previous mark level as well.
	if d.haveLock && d.candHops >= lockOnWindows && math.Abs(cand-d.pitch) >= relockMinShiftHz &&
		goertzelPower(x, d.rate, cand) > 4*math.Max(d.envelopePeak, goertzelPower(x, d.rate, d.pitch)) {
		d.pitchHold = 0
		d.commitPitch()
		d.keyOn = false
	}
	// SOFT-FOLLOW before a hard lock: point the keyer's in-band bank at the live
	// candidate immediately, so the keyer can detect an off-pitch tone FROM ITS FIRST
	// MARK rather than mangling early elements on the stale default bank while the
	// confirmation streak builds. This only chooses which bin the keyer watches - the
	// keyer's own in/out ratio still gates keying, so following a noise bin can't
	// fabricate a mark (on noise every bin is alike anyway). Once hard-locked, the bank
	// is governed by commitPitch's hysteresis and soft-follow stops.
	if !d.haveLock && !d.keyOn && math.Abs(cand-d.pitch) > 1 {
		d.setBinsFor(cand)
	}
}

// commitPitch applies a confirmed candidate (or ages out a stale lock). Called on the
// key-up edge (so the in-band bank only ever moves between marks) and on clear-channel
// windows before the first lock. Hysteresis: a candidate within relockMinShiftHz of the
// current lock is the same tone and is left alone; a clearly different confirmed tone
// re-locks; sustained absence of any tone (lockLossWindows) drops the lock back to the
// DetectPitchHz default.
func (d *decoder) commitPitch() {
	if d.fixed {
		return
	}
	if d.haveLock && d.pitchHold > 0 && math.Abs(d.candPitch-d.pitch) >= relockMinShiftHz {
		return
	}
	if d.candHops >= lockOnWindows {
		d.lossHops = 0
		// Same tone we're already on → keep stable (avoid coarse-grid jitter).
		if d.haveLock && math.Abs(d.candPitch-d.pitch) < relockMinShiftHz {
			return
		}
		// Different stations can have very different levels and speeds. Keeping the
		// old carrier's peak suppresses a weaker station for several seconds and
		// can join two different operators' fragments into the same word.
		if d.haveLock {
			d.envelopePeak = 0
			d.carrierHold, d.pitchHold, d.powerIndex = 0, 0, 0
			d.powers = [5]float64{}
			d.softTempo = 0
			// A lock can arrive partway through the first mark of the new carrier.
			lead := d.wordAudio[max(0, len(d.wordAudio)-int(.40*d.rate)):]
			if d.wordOverflow {
				lead = nil
			}
			d.previousReject = append(d.previousReject[:0], lead...)
			d.wordAudio = d.wordAudio[:0]
			d.wordOverflow = false
			d.curChar, d.markHist = d.curChar[:0], d.markHist[:0]
			d.word.Reset()
			d.wordMarks, d.wordChars, d.uncertainChars = 0, 0, 0
			d.wordSNRMeanDB, d.wordSNRHops = 0, 0
			d.rhythmSeen, d.haveUnit, d.havePending = false, false, false
			d.stationMarks, d.stationM2, d.stationMean = 0, 0, 0
			d.provenMarks, d.deepGaps, d.cleanHops, d.evidenceHops = 0, 0, 0, 0
			d.markMeanHz, d.markM2Hz, d.idlePower = 0, 0, -1
			d.unit, d.pendMark, d.dash = 0, 0, 0
			d.elementGaps = d.elementGaps[:0]
			d.letterGaps = d.letterGaps[:0]
			d.wordGapUnits = 0
			d.previousWordGap = 0
			d.steadyLetterGaps = false
			d.runHops, d.onStreak = 0, 0
		}
		d.haveLock = true
		d.setBinsFor(d.candPitch)
		return
	}
	// No confirmed candidate. Age an existing lock toward the default after a long
	// clear channel (well beyond any normal inter-word gap).
	if d.candHops == 0 && d.haveLock {
		d.lossHops++
		if d.lossHops >= lockLossWindows {
			d.haveLock = false
			d.lossHops = 0
			if d.pitch != DetectPitchHz {
				d.setBinsFor(DetectPitchHz)
			}
		}
	}
}

// feed processes samples one sliding window at a time and returns completed words. The
// pitch search runs on EVERY window (it must see the tone, which is only present during
// marks) over a rolling longer search window; a confirmed re-lock is applied only on
// key-up windows / clear channel so an in-progress element is never disturbed.
func (d *decoder) feed(samples []float64) []Result {
	var out []Result
	d.buf = append(d.buf, samples...)
	for len(d.buf) >= d.win {
		// Advance the rolling search history by one hop of fresh samples, capped at the
		// (longer) search window length.
		d.searchHist = append(d.searchHist, d.buf[:d.hop]...)
		if len(d.searchHist) > d.searchWin {
			d.searchHist = d.searchHist[len(d.searchHist)-d.searchWin:]
		}
		if !d.fixed && len(d.searchHist) >= d.searchWin {
			d.observePitch(d.searchHist)
			if !d.keyOn {
				d.commitPitch()
			}
		}
		if !d.fixed && !d.wordOverflow {
			if len(d.wordAudio)+d.hop <= int(6*d.rate) {
				d.wordAudio = append(d.wordAudio, d.buf[:d.hop]...)
			} else if !d.keyOn && !d.havePending && len(d.curChar) == 0 && d.word.Len() == 0 {
				d.wordAudio = d.wordAudio[:0]
				d.previousReject = d.previousReject[:0]
			} else {
				d.wordOverflow = true
			}
		}
		if d.softAge > 0 {
			d.softAge--
		} else {
			d.softTempo = 0
		}
		in, ref := d.detect(d.buf[:d.win])
		d.step(in, ref, d.buf[:d.win], &out)
		d.buf = d.buf[d.hop:]
	}
	return out
}

// coherentFrequency compares three complex amplitudes, measured over adjacent
// subwindows in the pitch reference frame. A constant small tuning error
// rotates the phasor at constant speed; noise has irregular phase and level.
func (d *decoder) coherentFrequency(x []float64) (float64, bool) {
	stride := len(x) / 4
	n := 2 * stride
	if n < 2 {
		return 0, false
	}
	angle := 2 * math.Pi * d.pitch / d.rate
	sn, cs := math.Sincos(angle)
	magnitude := [3]float64{}
	phase := [3]float64{}
	for k := range magnitude {
		var a, b float64
		for _, v := range x[k*stride : k*stride+n] {
			y := v + 2*cs*a - b
			b, a = a, y
		}
		re, im := a-b*cs, b*sn
		magnitude[k] = math.Hypot(re, im)
		phase[k] = math.Atan2(im, re)
	}
	maximum := math.Max(magnitude[0], math.Max(magnitude[1], magnitude[2]))
	minimum := math.Min(magnitude[0], math.Min(magnitude[1], magnitude[2]))
	if maximum == 0 || minimum < 0.72*maximum {
		return 0, false
	}
	shift := float64(stride) * angle
	// Allow a steady carrier within one search-grid step. A tuning offset
	// rotates phase uniformly; the second difference still rejects wandering phase.
	limit := math.Cos(2 * math.Pi * searchStepHz * float64(stride) / d.rate)
	if math.Cos(phase[1]-phase[0]-shift) <= limit || math.Cos(phase[2]-phase[1]-shift) <= limit || math.Cos(phase[2]-2*phase[1]+phase[0]) <= 0.98 {
		return 0, false
	}
	// Phase alone aliases every rate/stride Hz. A real mark must also form a
	// local power peak around its phase-derived frequency. Compare its two
	// neighbouring full-window bins so a stronger distant carrier is allowed.
	residual := math.Remainder(phase[1]-phase[0]-shift, 2*math.Pi)
	phaseWrapHz := d.rate / float64(stride)
	freq := d.pitch + residual*phaseWrapHz/(2*math.Pi)
	peak := goertzelPower(x, d.rate, freq)
	binHz := d.rate / float64(len(x))
	return freq, peak > 1.5*goertzelPower(x, d.rate, freq-binHz) && peak > 1.5*goertzelPower(x, d.rate, freq+binHz)
}

// step advances the key state machine by one hop using the tone-presence ratio.
// The ratio is taken RAW (no power smoothing - smoothing the numerator and
// denominator together preserves the ratio during a tone's decay and jams the key
// on). Noise variance is rejected two ways instead: a steady multi-bin reference
// denominator, and an ON-edge debounce so a one-window noise spike can't key down.
func (d *decoder) step(inBand, refBand float64, samples []float64, out *[]Result) {

	d.powers[d.powerIndex] = inBand
	d.powerIndex = (d.powerIndex + 1) % len(d.powers)
	inBand = medianOf(d.powers[:])
	ratio := inBand / (refBand + noiseEps)
	// A narrow receiver passband can strongly attenuate both reference
	// bands even during key-up. Follow the selected carrier's own mark
	// level as a second reference so its gaps remain detectable.
	d.envelopePeak = math.Max(inBand, d.envelopePeak*0.999)
	if ratio >= toneOnRatio && inBand >= 0.18*d.envelopePeak {
		d.carrierHold = 50
	} else if d.carrierHold > 0 {
		d.carrierHold--
	}
	if d.pitchHold > 0 {
		d.pitchHold--
	}
	if d.haveLock && ratio >= toneOnRatio && inBand > 0.20*d.envelopePeak {
		// Preserve this carrier through a stretched word gap at the learned speed.
		holdMs := math.Max(800, math.Min(1800, 15*d.unit))
		d.pitchHold = int(holdMs / hopMs)
	}
	on := d.keyOn
	if inBand >= 0.14*d.envelopePeak && d.carrierHold > 0 && (d.haveLock || d.candHops >= 2) {
		d.onStreak++
		if d.onStreak >= onDebounceHops {
			on = true
		}
	} else {
		d.onStreak = 0
		if d.carrierHold == 0 || inBand < 0.10*d.envelopePeak {
			on = false
		}
	}
	if on != d.keyOn {
		durMs := float64(d.runHops) * hopMs
		if d.keyOn {
			d.onMark(durMs)
			// Filtered noise can remain locally coherent yet wander during one mark.
			// Require an RMS frequency spread of at most 2 Hz on its coherent hops.
			if durMs >= minMarkMs && d.cleanHops >= 3 && 2*d.cleanHops >= d.evidenceHops && d.markM2Hz <= 4*float64(d.cleanHops) {
				d.provenMarks++
			}
			// Combine independent keyed intervals when individual marks have phase jitter.
			if d.fixed && durMs >= minMarkMs && d.cleanHops >= 3 && 3*d.cleanHops >= d.evidenceHops && d.markM2Hz <= 25*float64(d.cleanHops) {
				d.stationMarks++
				delta := d.markMeanHz - d.stationMean
				d.stationMean += delta / float64(d.stationMarks)
				d.stationM2 += delta * (d.markMeanHz - d.stationMean)
			}
			d.spaceMinimum = math.Inf(1)
			// Mark just ended: commit any pitch confirmed DURING this mark before the
			// following silence decays the candidate streak. This is the natural re-lock
			// point - the keyer's bank only moves between marks.
			d.commitPitch()
		} else {
			if d.havePending && durMs >= minMarkMs && d.spaceMinimum < d.markLevel*0.03 {
				d.deepGaps++
			}
			d.onSpace(durMs, out)
			d.evidenceHops, d.cleanHops = 0, 0
			d.markMeanHz, d.markM2Hz = 0, 0
			d.markLevel = 0
		}
		d.keyOn = on
		d.runHops = 0
	}
	if on {
		d.markLevel = math.Max(d.markLevel, inBand)
		d.evidenceHops++
		if hz, coherent := d.coherentFrequency(samples); coherent {
			d.cleanHops++
			delta := hz - d.markMeanHz
			d.markMeanHz += delta / float64(d.cleanHops)
			d.markM2Hz += delta * (hz - d.markMeanHz)
			// A narrow receiver filter can remove most reference-band noise.
			// Compare against the larger of that reference and recent key-up
			// power at this same pitch and analysis bandwidth.
			contrast := inBand / (math.Max(refBand, d.idlePower) + noiseEps)
			d.wordSNRHops++
			d.wordSNRMeanDB += (10*math.Log10(math.Max(contrast, 1)) - d.wordSNRMeanDB) / float64(d.wordSNRHops)
		}
	} else {
		d.spaceMinimum = math.Min(d.spaceMinimum, inBand)
		if d.onStreak == 0 && float64(d.runHops)*hopMs >= winMs {
			if d.idlePower < 0 {
				d.idlePower = inBand
			} else {
				// Approximately 0.2 s of settled key-up samples.
				d.idlePower += 0.02 * (inBand - d.idlePower)
			}
		}
	}
	d.runHops++
	if !on && float64(d.runHops)*hopMs > math.Max(2000, 9*d.unit) {
		d.rhythmSeen = false
		d.previousWordGap = 0
		d.steadyLetterGaps = false
	}
	if !on && d.haveUnit && (d.havePending || len(d.curChar) > 0 || d.word.Len() > 0) {
		silence := float64(d.runHops) * hopMs
		if silence >= math.Max(7, d.wordBoundary()+0.5)*d.unit {
			d.onSpace(silence, out)
		}
	}
}

// Fit recent durations to the one-unit and three-unit Morse mark lengths.
func estimateUnit(hist []float64) (unit float64, ok bool) {
	n := len(hist)
	if n == 0 {
		return 0, false
	}
	// Fit the two Morse mark lengths together. A long carrier or a
	// clipped edge must not determine the split between all other marks.
	best, bestCost := 0.0, math.Inf(1)
	for u := 20.0; u <= 240; u += 2 {
		cost := 0.0
		for _, m := range hist {
			err := math.Min(math.Abs(math.Log(m/u)), math.Abs(math.Log(m/(3*u))))
			cost += math.Min(err*err, 0.28)
		}
		if cost <= bestCost {
			best, bestCost = u, cost
		}
	}
	return best, true
}

// The operator's dah need not last exactly three dits. Look for two
// compact duration groups, with at least two observations on each side.
func handMarkLengths(hist []float64) (dit, dah float64, ok bool) {
	if len(hist) < 4 {
		return
	}
	samples := append([]float64(nil), hist...)
	sort.Float64s(samples)
	best := 1.35
	for i := 2; i <= len(samples)-2; i++ {
		if gap := samples[i] / samples[i-1]; gap > best {
			short, long := medianOf(samples[:i]), medianOf(samples[i:])
			if short >= 20 && short <= 240 && long/short >= 1.8 && long/short <= 5.7 {
				best, dit, dah, ok = gap, short, long, true
			}
		}
	}
	return
}

// Units of silence separating words, estimated from completed letter gaps.
// Initially allow slower hand spacing; once learned, follow this sender.
func (d *decoder) wordBoundary() float64 {
	if d.wordGapUnits == 0 {
		return 6.25
	}
	// A confirmed word gap within one dit of the boundary indicates compact
	// spacing. Scale the next boundary relative to a normal seven-dit gap.
	if d.steadyLetterGaps && d.previousWordGap > 0 && d.previousWordGap < 7 && d.previousWordGap < d.wordGapUnits+1 {
		return math.Max(4, d.wordGapUnits*math.Sqrt(d.previousWordGap/7))
	}
	return d.wordGapUnits
}

// medianOf returns the median of vals (copy-sorted; small slices, insertion sort).
func medianOf(vals []float64) float64 {
	n := len(vals)
	if n == 0 {
		return 0
	}
	cp := make([]float64, n)
	copy(cp, vals)
	for i := 1; i < n; i++ {
		for j := i; j > 0 && cp[j] < cp[j-1]; j-- {
			cp[j], cp[j-1] = cp[j-1], cp[j]
		}
	}
	if n%2 == 1 {
		return cp[n/2]
	}
	return 0.5 * (cp[n/2-1] + cp[n/2])
}

// onMark records a completed key-down run. It does NOT commit the mark immediately:
// the mark is HELD in pendMark so that an immediately-following short key-up (an
// in-element QSB/noise dropout, classified in onSpace) can be coalesced back into it
// (commitMark merges). A genuinely separate next mark forces the held one to commit
// first. This hold-one-mark scheme is what de-fragments split dahs at the source, before
// a fragment can ever reach the unit estimator and collapse it.
func (d *decoder) onMark(ms float64) {
	if ms < minMarkMs {
		return // sub-dit glitch (also handles the sub-quarter-unit case once a unit exists)
	}
	if d.havePending {
		// A pending mark still held here means onSpace just COALESCED a micro-gap (it kept
		// havePending=true and added the gap to pendMark). This new mark is the far side of
		// that in-element dropout: merge it in so the split element becomes one continuous
		// mark. (After a REAL gap onSpace clears havePending, so we'd fall through to hold.)
		d.pendMark += ms
		return
	}
	d.pendMark = ms
	d.havePending = true
}

// commitMark finalises one mark: push it into the current character, the word count, and
// the rolling unit window, then recompute the robust dot unit. The single-sample running
// minimum is GONE - unit comes from estimateUnit over the window, so one short fragment
// (if any slips through de-fragmentation) cannot collapse the timing model.
func (d *decoder) commitMark(ms float64) {
	d.curChar = append(d.curChar, ms)
	d.wordMarks++

	// Maintain the rolling window of recent mark durations.
	d.markHist = append(d.markHist, ms)
	if len(d.markHist) > unitWindow {
		d.markHist = d.markHist[len(d.markHist)-unitWindow:]
	}

	if len(d.markHist) < unitMinMarks {
		// Bootstrap before the window has enough samples to CLUSTER: a sane provisional
		// unit = the shortest mark seen so far (the classic "shortest is a dit" guess). We
		// set haveUnit on the FIRST mark so onSpace can classify inter-element /
		// inter-character / inter-word gaps immediately - otherwise the opening characters
		// (esp. short ones like E/I) pile into one unsplit token. The window refines the
		// estimate as soon as unitMinMarks marks have accrued.
		if d.unit == 0 || ms < d.unit {
			d.unit = ms
		}
		d.haveUnit = true
		return
	}
	// Robust estimate from the rolling window. Leak toward it (drift tracking) rather
	// than snapping, so a transient cluster imbalance can't jerk the unit, but a genuine
	// WPM change is followed within a few characters.
	d.haveUnit = true
	if dit, dah, ok := handMarkLengths(d.markHist); ok {
		if d.dash == 0 {
			d.unit, d.dash = dit, dah
		} else {
			d.unit += unitLeakAlpha * (dit - d.unit)
			d.dash += unitLeakAlpha * (dah - d.dash)
		}
	} else if d.dash == 0 {
		if est, ok := estimateUnit(d.markHist); ok && est >= minMarkMs {
			d.unit += unitLeakAlpha * (est - d.unit)
		}
	}
}

// onSpace classifies a completed key-up run. FIRST it handles mark de-fragmentation: a
// key-up shorter than gapCoalesceFrac×unit is NOT a real element gap but an in-element
// QSB/noise dropout, so the held (pending) mark is extended by this gap plus the NEXT
// mark - the split mark is stitched back together and never reaches the unit estimator as
// a fragment. Only a real gap commits the pending mark and is then classified against the
// dot unit: intra-element (continue), inter-character (finalise), or inter-word (emit).
func (d *decoder) onSpace(ms float64, out *[]Result) {
	if d.havePending {
		// Coalesce reference = the DIT length. Until enough marks exist to estimate the dit
		// from the rolling window, the dit is unknown (minMark may still be a bootstrapped
		// DAH on a dah-initial character), so fall back to an ABSOLUTE floor: a key-up
		// shorter than minMarkMs cannot be a real element gap at any sane WPM (a 1·dit gap
		// is 30 ms even at 40 WPM ≫ minMarkMs), but IS a plausible in-element dropout. Once
		// the window yields a dit estimate, use gapCoalesceFrac×dit - comfortably under the
		// 1·dit intra-element gap, so a true element gap is never swallowed.
		coalesceMax := minMarkMs
		if len(d.markHist) >= unitMinMarks {
			if dit, ok := estimateUnit(d.markHist); ok && dit > 0 {
				coalesceMax = math.Min(20, gapCoalesceFrac*dit)
			}
		}
		if ms < coalesceMax {
			// In-element dropout: absorb the gap into the held mark and keep holding, so the
			// upcoming next mark (onMark→commitMark via the next real gap) is one element.
			d.pendMark += ms
			return
		}
		// Real gap: the held mark is a complete element - commit it now.
		d.commitMark(d.pendMark)
		d.pendMark = 0
		d.havePending = false
	}
	if !d.haveUnit {
		return // leading silence / still bootstrapping, no stable timing yet
	}
	if len(d.curChar) == 0 && d.word.Len() == 0 {
		return // idle gap between transmissions
	}
	u := d.unit
	letterBoundary := 1.75
	if len(d.elementGaps) >= 8 && len(d.letterGaps) >= 4 {
		// Key-down weighting can shorten both kinds of key-up interval.
		// Place the boundary between the two observed spacing clusters.
		letterBoundary = math.Max(1.38, math.Min(letterBoundary,
			math.Sqrt(medianOf(d.elementGaps)*medianOf(d.letterGaps))))
	}
	switch {
	case ms < letterBoundary*u:
		if len(d.curChar) > 0 && ms <= 1.25*u {
			d.elementGaps = append(d.elementGaps, ms/u)
			if len(d.elementGaps) > 12 {
				d.elementGaps = d.elementGaps[1:]
			}
		}
	case ms < d.wordBoundary()*u:
		if len(d.curChar) > 0 && ms >= 2*u {
			d.letterGaps = append(d.letterGaps, ms/u)
			if len(d.letterGaps) > 12 {
				d.letterGaps = d.letterGaps[1:]
			}
			// Short word gaps are ambiguous during acquisition or irregular
			// hand spacing. Use the compact boundary only after the history
			// fills and the four latest letter gaps agree within 25%.
			d.steadyLetterGaps = false
			if len(d.letterGaps) == 12 {
				recent := d.letterGaps[8:]
				lo, hi := recent[0], recent[0]
				for _, gap := range recent[1:] {
					lo, hi = math.Min(lo, gap), math.Max(hi, gap)
				}
				d.steadyLetterGaps = hi <= 1.25*lo
			}
			// Scale the observed letter gap by the geometric boundary
			// between standard three-unit and seven-unit gaps.
			d.wordGapUnits = math.Max(4.5, math.Min(10, medianOf(d.letterGaps)*math.Sqrt(7.0/3)))
		}
		d.finalizeChar()
	default:
		d.finalizeChar()
		if r, ok := d.emitWord(); ok {
			d.previousWordGap = ms / u
			*out = append(*out, r)
		}
	}
}

// Decode against the shared timing model and retain an explicit erasure for ambiguous marks.
func (d *decoder) finalizeChar() {
	if len(d.curChar) == 0 {
		return
	}
	scale := d.unit
	split := 2 * scale
	if d.dash > 0 {
		split = math.Sqrt(scale * d.dash)
	}
	var p strings.Builder
	for _, m := range d.curChar {
		if m < split {
			p.WriteByte('.')
		} else {
			p.WriteByte('-')
		}
	}
	d.wordChars++
	consistent := true
	for _, m := range d.curChar {
		v := m / scale
		if d.dash > 0 {
			// A measured mark edge is quantized to one analysis hop.
			if m+hopMs/2 < 0.52*scale || (m > 0.92*split && m < 1.08*split) || m > 1.55*d.dash {
				consistent = false
			}
		} else if v < 0.52 || (v > 1.65 && v < 2.1) || v > 4.4 {
			consistent = false
		}
	}
	if r, ok := morseToChar[p.String()]; ok && consistent {
		d.word.WriteRune(r)
	} else {
		d.uncertainChars++
		d.word.WriteRune('□')
	}
	d.curChar = d.curChar[:0]
}

// Replay only a bounded, rejected word near a confirmed carrier. Require the
// same complete reading at two neighbouring offsets before reporting it.
func (d *decoder) recoverWord() (Result, bool) {
	bin := 1000.0 / winMs
	for _, side := range []float64{-1, 1} {
		var previous Result
		for _, offset := range []float64{0.3, 0.5} {
			pitch := d.pitch + side*offset*bin
			if len(d.scanProbe) == 0 || pitch < searchLoHz || pitch > d.scanProbe[len(d.scanProbe)-1] {
				break
			}
			probe := newDecoder(d.rate)
			probe.fixed, probe.haveLock = true, true
			probe.setBinsFor(pitch)
			// The triggering word may already have ended in this probe.
			// Only its final analysis window is eligible for recovery.
			end := max(0, len(d.wordAudio)-probe.win)
			probe.feed(d.wordAudio[:end])
			tail := probe.feed(d.wordAudio[end:])
			pending := probe.havePending || len(probe.curChar) > 0 || probe.word.Len() > 0
			last, ok := probe.flush()
			if !pending && len(tail) > 0 {
				last, ok = tail[len(tail)-1], true
			}
			if !ok || len(last.Text) < 3 || strings.ContainsRune(last.Text, '□') {
				break
			}
			if previous.Text == last.Text {
				return last, true
			}
			previous = last
		}
	}
	return Result{}, false
}

// emitWord returns the accumulated word (with estimated WPM/SNR) and clears it. A
// word built from a single mark (a lone dit/dah, e.g. "E"/"T") is suppressed as
// likely noise: on a quiet channel a narrow CW filter passes band-limited noise that
// a fixed out-of-band reference can't fully reject, and an isolated ~unit-length
// spike is indistinguishable from a real dit WITHOUT context. Real CW exchanges are
// almost entirely ≥2-mark tokens (CQ, callsigns, RST), so the cost is negligible and
// the honesty win (no lone-dit fabrication on band noise) is real. ponytail: a lone
// real "E"/"T" is dropped - acceptable; lift it with a sustained-activity gate if a
// use case needs single-element words.
func (d *decoder) emitWord() (Result, bool) {
	defer func() {
		d.wordAudio = d.wordAudio[:0]
		d.wordOverflow = false
		d.wordSNRMeanDB, d.wordSNRHops = 0, 0
		d.uncertainChars = 0
		d.wordChars = 0
		d.stationMarks, d.stationM2, d.stationMean = 0, 0, 0
		d.provenMarks, d.deepGaps = 0, 0
	}()
	marks := d.wordMarks
	d.wordMarks = 0
	if d.word.Len() == 0 {
		return Result{}, false
	}
	// A short word inside established CW (e.g. DE) can contain just one
	// independently steady mark in QRM. Require clean key-ups between every
	// element before accepting this weaker evidence.
	carrierWord := d.provenMarks >= 2 || (d.rhythmSeen && d.provenMarks == 1 && marks >= 3 && d.deepGaps >= marks-1)
	// Hand-keyed words can contain a few steady marks amid edge distortion.
	// Clear decoding and repeated deep gaps supply independent timing evidence.
	clearTiming := d.wordChars >= 3 && d.uncertainChars == 0 && d.provenMarks >= 2 && 4*d.deepGaps >= 3*marks
	hasCarrierEvidence := 4*d.provenMarks >= marks || clearTiming
	// A single accidental null is common in narrowband receiver noise.
	// Require repeated deep key-ups relative to the number of elements.
	sameStation := d.stationMarks >= 4 && 3*d.stationMarks >= marks && d.stationM2 <= 9*float64(d.stationMarks) && 2*d.deepGaps >= marks && d.wordSNRMeanDB >= 10
	if 3*d.deepGaps < marks || (!(carrierWord && hasCarrierEvidence) && !sameStation) || marks < 2 || len(d.markHist) < 4 || 2*d.uncertainChars >= d.wordChars || (d.wordChars > 1 && strings.Trim(d.word.String(), "ET□") == "" && !d.rhythmSeen) {
		d.word.Reset()
		if !d.fixed && d.haveLock && !d.wordOverflow && marks >= 4 && 4*d.deepGaps >= marks && d.wordSNRMeanDB >= 7 {
			if result, ok := d.recoverTiming(marks); ok {
				return result, true
			}
		}
		if !d.fixed && !d.wordOverflow {
			audio := d.wordAudio[max(0, len(d.wordAudio)-int(2*d.rate)):]
			d.previousReject = append(d.previousReject[:0], audio...)
		} else {
			d.previousReject = d.previousReject[:0]
		}
		return Result{}, false
	}
	d.previousReject = d.previousReject[:0]
	wpm := 0.0
	if d.unit > 0 {
		wpm = 1200.0 / d.unit // PARIS: dot_ms = 1200/wpm
	}
	if d.uncertainChars == 0 && strings.Trim(d.word.String(), "ET") != "" {
		d.rhythmSeen = true
	}
	r := Result{Text: d.word.String(), WPM: wpm, SNR: d.wordSNRMeanDB, Pitch: d.pitch}
	d.word.Reset()
	return r, true
}

// flush finalises any in-progress character and emits the pending word. Called by
// the modem on Close (and before a Gap resync) so trailing text is not lost.
func (d *decoder) flush() (Result, bool) {
	if d.havePending {
		d.commitMark(d.pendMark) // a mark held for de-fragmentation but never followed
		d.pendMark = 0
		d.havePending = false
	}
	d.finalizeChar()
	return d.emitWord()
}

// resync drops in-flight DSP/timing state after a capture Gap (the timing across a
// hole is untrustworthy). The learned dot unit AND the locked pitch are kept for a
// faster re-lock - across a hole the operator's tone is almost certainly unchanged, and
// the search will re-confirm or re-acquire it on the first clear window after the gap.
func (d *decoder) resync() {
	d.wordAudio = d.wordAudio[:0]
	d.wordOverflow = false
	d.previousReject = d.previousReject[:0]
	d.softTempo, d.softAge = 0, 0
	d.buf = d.buf[:0]
	d.previousWordGap = 0
	d.steadyLetterGaps = false
	d.curChar = d.curChar[:0]
	d.word.Reset()
	d.wordMarks = 0
	d.wordSNRMeanDB, d.wordSNRHops = 0, 0
	d.stationMarks, d.stationM2, d.stationMean = 0, 0, 0
	d.provenMarks, d.deepGaps, d.cleanHops, d.evidenceHops = 0, 0, 0, 0
	d.markMeanHz, d.markM2Hz, d.idlePower = 0, 0, -1
	d.rhythmSeen = false
	d.uncertainChars = 0
	d.wordChars = 0
	d.keyOn = false
	d.runHops = 0
	d.onStreak = 0
	d.lossHops = 0
	d.candHops = 0
	d.searchHist = d.searchHist[:0]
	d.carrierHold, d.pitchHold, d.powerIndex = 0, 0, 0
	d.powers = [5]float64{}
	d.envelopePeak = 0
	// Drop any half-merged mark; timing across a Gap is untrustworthy. markHist (the unit
	// window) is KEPT - like d.unit - for a faster re-lock to the same operator's speed.
	d.pendMark = 0
	d.havePending = false
}

// LockedPitch reports the live pitch (Hz) the in-band bank is currently centred on -
// the tracked tone when locked, else the DetectPitchHz default. The modem reports this
// as the decode's "pitch" field so the panel shows the ACTUAL tone, not a static 700.
func (d *decoder) LockedPitch() float64 { return d.pitch }
