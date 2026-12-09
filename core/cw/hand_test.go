// SPDX-License-Identifier: GPL-3.0-only
package cw

import (
	"math"
	"strings"
	"testing"
)

// Known on-air message with hand-timed marks, stretched letter spacing,
// slow QSB, a second asynchronous carrier and repeatable receiver noise.
func handKeyedFixture(rate int, text string, dit, dah, elementGap, letterGap, wordGap float64) []int16 {
	var pcm []int16
	sequence := 0
	seed := uint32(53714)
	emit := func(units float64, on bool) {
		// Local timing variation up to 9%, plus a smooth 5% speed drift.
		duration := dit * units * (1 + 0.09*math.Sin(float64(sequence)*1.79) + 0.05*math.Sin(float64(sequence)*0.07))
		sequence++
		count := int(math.Round(duration * float64(rate) / 1000))
		for j := 0; j < count; j++ {
			at := float64(len(pcm)) / float64(rate)
			seed = 1664525*seed + 1013904223
			value := float64(int16(seed>>16)) * 0.05
			if int(at*17)%7 < 4 {
				value += 4200 * math.Sin(2*math.Pi*1147*at)
			}
			if on {
				ramp := math.Min(1, math.Min(float64(j), float64(count-1-j))/(0.003*float64(rate)))
				value += ramp * (12000 + 2600*math.Sin(1.3*at)) * math.Sin(2*math.Pi*787*at)
			}
			pcm = append(pcm, int16(value))
		}
	}
	emit(4, false)
	// Independent patterns for this call and report.
	patterns := map[rune]string{'C': "-.-.", 'Q': "--.-", 'D': "-..", 'E': ".", 'S': "...", 'P': ".--.", '3': "...--", 'A': ".-", 'B': "-...", '5': ".....", 'N': "-.", 'K': "-.-"}
	for wi, word := range strings.Fields(text) {
		if wi > 0 {
			emit(wordGap, false)
		}
		for ci, char := range word {
			if ci > 0 {
				emit(letterGap, false)
			}
			for i, element := range patterns[char] {
				if i > 0 {
					emit(elementGap, false)
				}
				if element == '-' {
					emit(dah, true)
				} else {
					emit(1, true)
				}
			}
		}
	}
	emit(wordGap+3, false)
	return pcm
}

func TestHandKeyedSpacingAndWeightUnderQRM(t *testing.T) {
	const message = "CQ CQ DE SP3ABC 5NN K"
	for _, tc := range []struct {
		name                          string
		dit, dah, intra, letter, word float64
	}{
		{"stretched letter spacing", 68, 3.2, 1.0, 5.1, 11.5},
		{"long hand dashes", 63, 4.3, 1.0, 3.2, 8.0},
		{"short dashes", 66, 2.12, 1.15, 3.5, 8.5},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, pitch := range []int{0, 787} {
				r := NewReceiver(16000)
				r.SetPitch(pitch)
				pcm := handKeyedFixture(16000, message, tc.dit, tc.dah, tc.intra, tc.letter, tc.word)
				var got []string
				for i := 0; i < len(pcm); i += 1201 {
					for _, w := range r.Push(pcm[i:min(i+1201, len(pcm))]) {
						got = append(got, w.Text)
					}
				}
				for _, w := range r.Finish() {
					got = append(got, w.Text)
				}
				if strings.Join(got, " ") != message {
					t.Errorf("pitch %d got %q, want %q", pitch, strings.Join(got, " "), message)
				}
			}
		})
	}
}

func TestCwWidePitchAndRestrictedSearch(t *testing.T) {
	const rate = 48000
	for _, hz := range []int{3075, 4000} {
		for _, pitch := range []int{0, hz} {
			r := NewReceiver(rate)
			r.SetPitch(pitch)
			pcm := fixtureCQAt(rate, float64(hz), 12000)
			got := append(r.Push(pcm), r.Finish()...)
			if len(got) != 1 || got[0].Text != "CQ" || math.Abs(got[0].Pitch-float64(hz)) > 18 {
				t.Fatalf("wide %d set %d: %+v", hz, pitch, got)
			}
		}
	}
	r := NewReceiver(8000)
	r.SetPitch(4000)
	if out := r.Push(fixtureCQ(8000)); len(out) > 0 || !r.invalidPitch {
		t.Fatalf("allowed fixed pitch at Nyquist: %+v", out)
	}
	r.SetPitch(0)
	r.SetSearchMax(2500)
	r.Reset()
	if f := r.decoder.scanProbe[len(r.decoder.scanProbe)-1]; f != 2500 {
		t.Fatal("lost narrow span", f)
	}
	r.SetSearchMax(0)
	if f := r.decoder.scanProbe[len(r.decoder.scanProbe)-1]; f > 3950 {
		t.Fatal("unusable probe", f)
	}
}
