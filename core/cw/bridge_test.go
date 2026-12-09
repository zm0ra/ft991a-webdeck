// SPDX-License-Identifier: GPL-3.0-only
package cw

import (
	"math"
	"strings"
	"testing"
)

// Independent fixed Morse fixture: C=-.-., Q=--.-, space seven dot units.
func fixtureCQ(rate int) []int16 { return fixtureCQAt(rate, 700, 12000) }

func fixtureCQAt(rate int, hz, amplitude float64) []int16 {
	var pcm []int16
	unit := 0.06
	segment := func(units float64, on bool) {
		for i := 0; i < int(math.Round(float64(rate)*unit*units)); i++ {
			v := int16(0)
			if on {
				v = int16(amplitude * math.Sin(2*math.Pi*hz*float64(i)/float64(rate)))
			}
			pcm = append(pcm, v)
		}
	}
	segment(3, false)
	for ci, pattern := range []string{"-.-.", "--.-"} {
		for i, c := range pattern {
			n := 1.0
			if c == '-' {
				n = 3
			}
			segment(n, true)
			if i < len(pattern)-1 {
				segment(1, false)
			}
		}
		if ci == 0 {
			segment(3, false)
		}
	}
	segment(10, false)
	return pcm
}
func TestCWChunkedCQVector(t *testing.T) {
	pcm := fixtureCQ(48000)
	for _, size := range []int{127, 960, 4096} {
		r := NewReceiver(48000)
		var words []string
		for i := 0; i < len(pcm); i += size {
			for _, w := range r.Push(pcm[i:min(i+size, len(pcm))]) {
				words = append(words, w.Text)
			}
		}
		for _, w := range r.Finish() {
			words = append(words, w.Text)
		}
		if strings.Join(words, " ") != "CQ" {
			t.Fatalf("chunk%d got%q wantCQ", size, words)
		}
	}
}
func TestCWSilenceDoesNotInventText(t *testing.T) {
	r := NewReceiver(48000)
	if len(r.Push(make([]int16, 48000)))+len(r.Finish()) != 0 {
		t.Fatal("silence decoded text")
	}
}

func TestFixedPitchSurvivesStreamReset(t *testing.T) {
	r := NewReceiver(48000)
	r.SetPitch(700)
	r.Reset()
	if !r.decoder.fixed || r.decoder.pitch != 700 || len(r.decoder.bins) != 1 {
		t.Fatal("manual pitch lost on stream reset")
	}
	out := append(r.Push(fixtureCQ(48000)), r.Finish()...)
	if len(out) != 1 || out[0].Text != "CQ" || out[0].Pitch != 700 || out[0].SNR <= 0 {
		t.Fatalf("unexpected fixed-pitch decode: %+v", out)
	}
}

func TestLiveWordArrivesDuringTrailingSilence(t *testing.T) {
	r := NewReceiver(48000)
	samples := append(fixtureCQ(48000), make([]int16, 48000)...)
	out := r.Push(samples)
	if len(out) != 1 || out[0].Text != "CQ" || len(r.Finish()) != 0 {
		t.Fatalf("unexpected live transcript: %+v", out)
	}
}

func TestCQWithAdjacentKeyedStationAndNoise(t *testing.T) {
	samples := fixtureCQ(48000)
	var seed uint32 = 1742
	for i := range samples {
		seed = 1664525*seed + 1013904223
		noise := (float64(seed)/4294967296 - 0.5) * 6500
		adjacent := 0.0
		if i/4100%3 != 0 {
			adjacent = 11500 * math.Sin(2*math.Pi*875*float64(i)/48000)
		}
		samples[i] = int16(float64(samples[i]) + noise + adjacent)
	}
	r := NewReceiver(48000)
	r.SetPitch(700)
	out := append(r.Push(samples), r.Finish()...)
	if len(out) != 1 || out[0].Text != "CQ" {
		t.Fatalf("got %+v", out)
	}
}

func TestAutoPitchFindsOffsetAndWeakerNextStation(t *testing.T) {
	const rate = 48000
	first := fixtureCQAt(rate, 1525, 12000)
	second := fixtureCQAt(rate, 2125, 1600)
	samples := append(first, make([]int16, rate)...)
	samples = append(samples, second...)
	r := NewReceiver(rate)
	var words []Word
	for i := 0; i < len(samples); i += 2048 {
		words = append(words, r.Push(samples[i:min(i+2048, len(samples))])...)
	}
	words = append(words, r.Finish()...)
	if len(words) != 2 || words[0].Text != "CQ" || words[1].Text != "CQ" || math.Abs(words[0].Pitch-1525) > 15 || math.Abs(words[1].Pitch-2125) > 15 {
		t.Fatalf("unexpected off-pitch stations: %+v", words)
	}
}

func TestWideAutoDoesNotInventWordsOnBandNoise(t *testing.T) {
	r := NewReceiver(48000)
	var seed uint32 = 96
	block := make([]int16, 2048)
	for i := 0; i < 120; i++ {
		for j := range block {
			seed = 1664525*seed + 1013904223
			block[j] = int16(seed>>18) - 8192
		}
		if out := r.Push(block); len(out) > 0 {
			t.Fatalf("noise produced %+v", out)
		}
	}
	if out := r.Finish(); len(out) > 0 {
		t.Fatalf("noise produced %+v", out)
	}
}
