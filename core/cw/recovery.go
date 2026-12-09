// SPDX-License-Identifier: GPL-3.0-only
package cw

import (
	"math"

	"math/cmplx"
	"sort"
	"strings"
)

// Mix down to one complex sample per hop, retaining nearby tones without
// aliasing the real-valued carrier into its own envelope.
func softEnvelope(audio []float64, rate, pitch float64, hop int, refine bool) ([]float64, float64) {
	z := make([]complex128, len(audio)/hop)
	phase, step := complex(1., 0), cmplx.Rect(1, -2*math.Pi*pitch/rate)
	for i := range z {
		var sum complex128
		for _, x := range audio[i*hop : (i+1)*hop] {
			sum += complex(x, 0) * phase
			phase *= step
		}
		z[i] = sum
	}
	best, offset := 0., 0.
	for hz := -24.; refine && hz <= 24; hz += 4 {
		rot := cmplx.Rect(1, -2*math.Pi*hz*hopMs/1000)
		power := 0.
		for i := 0; i+16 <= len(z); i += 16 {
			s := complex(0, 0)
			for _, v := range z[i : i+16] {
				s = s*rot + v
			}
			power += real(s)*real(s) + imag(s)*imag(s)
		}
		if power > best {
			best = power
			offset = -hz
		}
	}
	phase, step = 1, cmplx.Rect(1, -2*math.Pi*offset*hopMs/1000)
	for i := range z {
		z[i] *= phase
		phase *= step
	}
	// Two-pole Butterworth low-pass. Reverse the second pass to preserve edges.
	k := math.Tan(math.Pi * 23 * hopMs / 1000)
	norm := 1 / (1 + math.Sqrt2*k + k*k)
	b := k * k * norm
	a1 := 2 * (k*k - 1) * norm
	a2 := (1 - math.Sqrt2*k + k*k) * norm
	for pass := 0; pass < 2; pass++ {
		var x1, x2, y1, y2 complex128
		for j := range z {
			i := j
			if pass == 1 {
				i = len(z) - 1 - j
			}
			x := z[i]
			y := complex(b, 0)*(x+2*x1+x2) - complex(a1, 0)*y1 - complex(a2, 0)*y2
			x2, x1, y2, y1 = x1, x, y1, y
			z[i] = y
		}
	}
	env := make([]float64, len(z))
	for i, v := range z {
		env[i] = cmplx.Abs(v)
	}
	return env, pitch + offset
}

type softGlyph struct {
	start, end, marks int
	ch                rune
	fit               float64
}
type softRun struct {
	text             string
	start, end, unit int
	score            float64
}

func normalizeEnvelope(env []float64) []float64 {
	// Compress excursions relative to the local key-up floor and mark level.
	normalized := make([]float64, len(env))
	var window [201]float64
	for i := 0; i < len(env); i += 8 {
		sample := window[:copy(window[:], env[max(0, i-100):min(len(env), i+101)])]
		sort.Float64s(sample)
		lo, hi := sample[len(sample)/8], sample[7*len(sample)/8]
		for j := i; j < min(i+8, len(env)); j++ {
			if hi > 2*lo {
				normalized[j] = math.Max(0, math.Min(1, (env[j]-lo-.12*(hi-lo))/(.62*(hi-lo))))
			}
		}
	}
	return normalized
}

// Correlate measured amplitude with key-down and key-up templates at one common
// dot length per run. Prefix sums keep each mark integral constant-time.
func softLetters(env []float64, boundary, tempo int) softRun {
	env = normalizeEnvelope(env)
	sum, sq := make([]float64, len(env)+1), make([]float64, len(env)+1)
	for i, x := range env {
		sum[i+1] = sum[i] + x
		sq[i+1] = sq[i] + x*x
	}
	var best softRun
	// Dot lengths in 4 ms hops (about 10 to 43 WPM).
	for u := 7; u <= 29; u++ {
		if tempo > 0 && absUnit(u-tempo) > 1 {
			continue
		}
		var candidates []softGlyph
		for pattern, ch := range morseToChar {
			if ch < '0' || ch > 'Z' || (ch > '9' && ch < 'A') {
				continue
			}
			var starts, ends [5]int
			pos, on := 2*u, 0
			for i, element := range pattern {
				n := u
				if element == '-' {
					n *= 3
				}
				starts[i], ends[i] = pos, pos+n
				pos += n + u
				on += n
			}
			// A hand-keyed final dot can arrive late even when the common dit length is stable.
			for _, delay := range []int{0, u / 3, u / 2} {
				last := len(pattern) - 1
				if delay != 0 && (last < 1 || pattern[last] != '.') {
					continue
				}
				starts[last] += delay
				ends[last] += delay
				n := pos + u + delay
				den := float64(on) * (1 - float64(on)/float64(n))
				for i := 0; i+n <= len(env); i += 2 {
					total := sum[i+n] - sum[i]
					var marked float64
					for j := range len(pattern) {
						marked += sum[i+ends[j]] - sum[i+starts[j]]
					}
					cov := marked - float64(on)*total/float64(n)
					variance := sq[i+n] - sq[i] - total*total/float64(n)
					if variance <= 0 || cov <= 0 || cov*cov < 0.76*0.76*den*variance || marked/float64(on) < 2.4*(total-marked)/float64(n-on) {
						continue
					}
					fit := cov/math.Sqrt(den*variance) - .025*float64(delay)/float64(u)
					if len(pattern) == 1 && fit < 0.90 {
						continue
					}
					candidates = append(candidates, softGlyph{i + 2*u, i + n - 2*u, len(pattern), ch, fit})
				}
				starts[last] -= delay
				ends[last] -= delay
			}
		}
		// Prefer a complete glyph over individually plausible pieces of it.
		weight := func(g softGlyph) float64 { return g.fit + 0.055*float64(g.marks) }
		sort.Slice(candidates, func(i, j int) bool {
			a, b := candidates[i], candidates[j]
			if weight(a) == weight(b) {
				if a.start == b.start {
					return a.ch < b.ch
				}
				return a.start < b.start
			}
			return weight(a) > weight(b)
		})
		var chosen []softGlyph
		for _, g := range candidates {
			overlaps := false
			for _, p := range chosen {
				if g.start < p.end+u && p.start < g.end+u {
					overlaps = true
					break
				}
			}
			if !overlaps {
				chosen = append(chosen, g)
			}
		}
		sort.Slice(chosen, func(i, j int) bool { return chosen[i].start < chosen[j].start })
		var word strings.Builder
		marks, end, start := 0, 0, 0
		var total float64
		for _, g := range chosen {
			if g.start-end > 6*u {
				word.Reset()
				marks = 0
				total = 0
			}
			if word.Len() == 0 {
				start = g.start
			}
			word.WriteRune(g.ch)
			marks += g.marks
			total += g.fit
			end = g.end
			meanFit := total / float64(word.Len())
			enoughMarks := word.Len() >= 3 && marks >= 9
			// Two long glyphs can contain as many independently keyed marks as a short word.
			longPair := word.Len() == 2 && marks >= 8
			shortAtKnownSpeed := tempo > 0 && word.Len() >= 2 && marks >= 6 && meanFit >= .85
			// A damaged suffix may follow the readable letters. At a known speed,
			// retain the prefix, but never re-emit audio from a previous word.
			maxTail := 170
			if tempo > 0 {
				maxTail = 650
			}
			if (!enoughMarks && !shortAtKnownSpeed && !longPair) || end <= boundary || len(env)-end > maxTail || meanFit < .83 {
				continue
			}
			score := total + .055*float64(marks)
			if score > best.score {
				best = softRun{text: word.String(), start: start, end: end, unit: u, score: score}
			}
		}
	}
	return best
}

// Estimate carrier power and phase consistency over one dit. Five short
// integrations tolerate phase drift but expose incoherent narrowband noise.
func dotEvidence(samples []complex128) (power, coherence float64) {
	const parts = 5
	var total complex128
	var energy float64
	for i := 0; i < parts; i++ {
		part := samples[i*len(samples)/parts : (i+1)*len(samples)/parts]
		var voltage complex128
		for _, x := range part {
			voltage += x
		}
		voltage /= complex(float64(len(part)), 0)
		total += voltage
		energy += real(voltage)*real(voltage) + imag(voltage)*imag(voltage)
	}
	squared := real(total)*real(total) + imag(total)*imag(total)
	if energy == 0 {
		return 0, 0
	}
	return squared / (parts * parts), squared / (parts * energy)
}

// A lone dot has only two edges. Verify it directly against the carrier
// and surrounding key-up samples at the speed of the decoded sequence.
func leadingDotStart(audio []float64, rate, pitch float64, hop int, run softRun) (int, bool) {
	unit := run.unit
	begin := run.start - 9*unit
	if begin < 0 {
		return 0, false
	}
	baseband := make([]complex128, 9*unit)
	oscillator, step := complex(1., 0), cmplx.Rect(1, -2*math.Pi*pitch/rate)
	for i := range baseband {
		start := (begin + i) * hop
		for _, sample := range audio[start : start+hop] {
			baseband[i] += complex(sample, 0) * oscillator
			oscillator *= step
		}
	}
	// Leave at least two dits of key-up before the following character.
	var peak float64
	at := -1
	for i := 2 * unit; i <= 6*unit; i++ {
		power, coherence := dotEvidence(baseband[i : i+unit])
		if coherence >= .55 && power > peak {
			peak, at = power, i
		}
	}
	if at < 0 {
		return 0, false
	}
	// Both adjacent dit intervals must show a key-up. This distinguishes a
	// short coherent portion of a fading dash from an isolated dot.
	before, _ := dotEvidence(baseband[at-unit : at])
	after, _ := dotEvidence(baseband[at+unit : at+2*unit])
	if math.Max(before, after) > .16*peak {
		return 0, false
	}
	var background []float64
	for i := 0; i+unit <= len(baseband); i += max(1, unit/4) {
		if i+unit > at-unit/2 && i < at+unit+unit/2 {
			continue
		}
		power, coherence := dotEvidence(baseband[i : i+unit])
		// A second credible element or sustained key-down defeats the lone-dot reading.
		if power > .25*peak && coherence > .5 {
			return 0, false
		}
		background = append(background, power)
	}
	return begin + at, peak > 7*medianOf(background)
}

func absUnit(x int) int {
	if x < 0 {
		return -x
	}
	return x
}

// Compare a rejected span and its preceding keying at nearby pitches. A
// recovered suffix from the ordinary keyer must agree with the timing fit.
func (d *decoder) recoverTiming(marks int) (Result, bool) {
	var existing Result
	ok := false
	if marks >= 8 && 2*d.deepGaps >= marks && d.wordSNRMeanDB >= 8 {
		existing, ok = d.recoverWord()
	}
	if len(d.scanProbe) == 0 {
		return existing, ok
	}
	extended := append(d.previousReject, d.wordAudio...)
	env, pitch := softEnvelope(extended, d.rate, d.pitch, d.hop, true)
	var found []softRun
	for i, off := range []float64{0, 8, -8, 16, -16, 12, -12} {
		f := pitch + off
		if f < searchLoHz || f > d.scanProbe[len(d.scanProbe)-1] {
			continue
		}
		if i > 0 {
			env, _ = softEnvelope(extended, d.rate, f, d.hop, false)
		}
		run := softLetters(env, len(d.previousReject)/d.hop, d.softTempo)
		if run.text == "" {
			continue
		}
		dotStart, addedDot := leadingDotStart(extended, d.rate, f, d.hop, run)
		if addedDot {
			run.text = "E" + run.text
			run.start = dotStart
		}
		if ok && !strings.HasSuffix(run.text, existing.Text) {
			continue
		}
		agree := 1
		for _, other := range found {
			if other.text == run.text && absUnit(other.start-run.start) <= run.unit && absUnit(other.end-run.end) <= run.unit && absUnit(other.unit-run.unit) <= 1 {
				agree++
			}
		}
		// An existing edge-based reading supplies a separate check on the suffix.
		if agree >= 3 || (agree >= 2 && ok && !addedDot) {
			// Preserve unconsumed key-up samples at the word boundary so the
			// next glyph can be evaluated with its leading gap.
			tail := extended[max(run.end*d.hop, len(extended)-2*run.unit*d.hop):]
			d.previousReject = append(d.previousReject[:0], tail...)
			d.softTempo = run.unit
			d.softAge = int(12000 / hopMs)
			return Result{Text: run.text, Pitch: f, WPM: 1200 / (float64(run.unit) * hopMs), SNR: d.wordSNRMeanDB}, true
		}
		found = append(found, run)
	}
	if ok {
		d.previousReject = d.previousReject[:0]
	}
	return existing, ok
}
