// SPDX-License-Identifier: GPL-3.0-only
package cw

import (
	"math"
	"testing"
)

// A resonator models a narrow receiver passband centred on the configured sidetone.
func noisyChannel(rate, seconds int, bandwidth float64, seed uint32) []int16 {
	samples := make([]int16, rate*seconds)
	angle := 2 * math.Pi * 700 / float64(rate)
	alpha := math.Sin(angle) * bandwidth / (2 * 700)
	b, a1, a2 := alpha/(1+alpha), -2*math.Cos(angle)/(1+alpha), (1-alpha)/(1+alpha)
	var z1, z2 [2]float64
	for i := range samples {
		seed = 1664525*seed + 1013904223
		x := float64(int16(seed>>16)) / 4
		if bandwidth > 0 {
			for stage := range z1 {
				y := b*x + z1[stage]
				z1[stage] = z2[stage] - a1*y
				z2[stage] = -b*x - a2*y
				x = y
			}
			x *= math.Sqrt(float64(rate) / bandwidth)
		}
		samples[i] = int16(math.Max(-32768, math.Min(32767, math.Round(x))))
	}
	return samples
}

func TestReceiverRejectsContinuousNoise(t *testing.T) {
	const rate = 8000
	for _, bw := range []float64{0, 80, 240, 40} {
		for _, pitch := range []int{0, 700} {
			r := NewReceiver(rate)
			r.SetPitch(pitch)
			pcm := noisyChannel(rate, 17, bw, 171)
			var words []Word
			for i := 0; i < len(pcm); i += 513 {
				words = append(words, r.Push(pcm[i:min(i+513, len(pcm))])...)
			}
			words = append(words, r.Finish()...)
			if len(words) > 0 {
				t.Errorf("noise bandwidth %g fixed pitch %d produced %+v", bw, pitch, words)
			}
		}
	}
}

func TestCWNoiseAfterKeyedTextAndAtFinish(t *testing.T) {
	const rate = 48000
	for _, bandwidth := range []float64{0, 80, 40} {
		r := NewReceiver(rate)
		r.SetPitch(700)
		valid := fixtureCQ(rate)
		// Use keyed PCM in broadband noise before switching to noise only.
		noise := noisyChannel(rate, 4, 0, 290)
		for i := range valid {
			if i < rate/5 {
				continue
			}
			valid[i] = int16(int(valid[i]) + int(noise[i])/2)
		}
		pcm := append(valid, noisyChannel(rate, 12, bandwidth, 5684)...)
		var out []Word
		for i := 0; i < len(pcm); i += 2048 {
			out = append(out, r.Push(pcm[i:min(i+2048, len(pcm))])...)
		}
		out = append(out, r.Finish()...)
		if len(out) != 1 || out[0].Text != "CQ" {
			t.Errorf("keyed signal + %g Hz noise: %+v", bandwidth, out)
		}
	}
}

func TestCWRejects25HzReceiverNoise(t *testing.T) {
	for _, tc := range []struct {
		rate int
		seed uint32
	}{{8000, 3}, {8000, 5}, {16000, 15}, {48000, 14}} {
		r := NewReceiver(tc.rate)
		r.SetPitch(700)
		pcm := noisyChannel(tc.rate, 24, 25, tc.seed)
		if words := append(r.Push(pcm), r.Finish()...); len(words) > 0 {
			t.Errorf("25 Hz noise at %d Hz, seed %d: %+v", tc.rate, tc.seed, words)
		}
	}
}
