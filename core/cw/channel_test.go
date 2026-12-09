// SPDX-License-Identifier: GPL-3.0-only
package cw

import (
	"math"
	"testing"
)

// The first dash occupies 180..360 ms, followed by a 60 ms element gap.
// Inject opposite edge errors in known locations on the same reference.
func TestCWChannelImpairments(t *testing.T) {
	const rate = 16000
	for _, impairment := range []string{"fade inside dash", "crash inside gap", "strong keyed neighbour"} {
		t.Run(impairment, func(t *testing.T) {
			pcm := fixtureCQAt(rate, 700, 6000)
			switch impairment {
			case "fade inside dash":
				for i := rate * 255 / 1000; i < rate*265/1000; i++ {
					pcm[i] /= 16
				}
			case "crash inside gap":
				pcm[rate*390/1000] = 30000
			case "strong keyed neighbour":
				other := fixtureCQAt(rate, 900, 12000)
				for i := rate / 7; i < len(pcm); i++ {
					// Reverse the neighbouring pattern so copying it cannot pass as CQ.
					pcm[i] += other[len(other)-1-(i-rate/7)]
				}
			}
			r := NewReceiver(rate)
			if impairment == "strong keyed neighbour" {
				r.SetPitch(700)
			}
			var received []Word
			for i := 0; i < len(pcm); i += 160 {
				for _, w := range r.Push(pcm[i:min(i+160, len(pcm))]) {
					t.Logf("%s at %.2f s, pitch %.1f Hz", w.Text, float64(i+160)/rate, w.Pitch)
					received = append(received, w)
				}
			}
			received = append(received, r.Finish()...)
			if len(received) != 1 || received[0].Text != "CQ" || math.Abs(received[0].Pitch-700) > 15 {
				t.Fatalf("unexpected transcript %+v", received)
			}
		})
	}
}

func TestCWUnkeyedCarrier(t *testing.T) {
	const rate = 8000
	pcm := noisyChannel(rate, 8, 0, 691)
	for i := range pcm {
		pcm[i] += int16(8000 * math.Sin(2*math.Pi*787*float64(i)/rate))
	}
	r := NewReceiver(rate)
	if got := append(r.Push(pcm), r.Finish()...); len(got) > 0 {
		t.Fatalf("unkeyed carrier decoded as %+v", got)
	}
}

// A small offset inside the automatic search cell must still count as a
// coherent mark. A selected trace may keep its center across this offset.
func TestCWDetunedCarrierEvidence(t *testing.T) {
	const rate = 16000
	for _, hz := range []float64{680, 720} {
		r := NewReceiver(rate)
		r.SetPitch(700)
		words := append(r.Push(fixtureCQAt(rate, hz, 9000)), r.Finish()...)
		if len(words) != 1 || words[0].Text != "CQ" || words[0].SNR <= 0 {
			t.Fatalf("carrier %.0f Hz: %+v", hz, words)
		}
	}
}

// Phase advance over the 7 ms stride wraps near +/-143 Hz. A fixed trace
// must reject a lone keyed neighbour and keep the wanted signal under QRM.
func TestCWRejectsPhaseAliases(t *testing.T) {
	const rate = 48000
	for _, hz := range []float64{578, 858} {
		r := NewReceiver(rate)
		r.SetPitch(700)
		pcm := fixtureCQAt(rate, hz, 9000)
		if words := append(r.Push(pcm), r.Finish()...); len(words) != 0 {
			t.Errorf("unselected carrier %.0f Hz yielded %+v", hz, words)
		}
	}
	r := NewReceiver(rate)
	r.SetPitch(700)
	pcm := fixtureCQAt(rate, 700, 6000)
	for i := range pcm {
		pcm[i] += int16(12000 * math.Sin(2*math.Pi*843*float64(i)/rate))
	}
	if words := append(r.Push(pcm), r.Finish()...); len(words) != 1 || words[0].Text != "CQ" {
		t.Errorf("wanted CQ under adjacent carrier: %+v", words)
	}
}
