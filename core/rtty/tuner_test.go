package rtty

import (
	"math"
	"testing"
)

func TestTuneFindsFramedPairAndDeclinesAmbiguousAudio(t *testing.T) {
	for _, tc := range []struct {
		lower, shift, bit int
		baud              float64
		reverse           bool
	}{{1375, 170, 1056, 45.45, true}, {2190, 450, 960, 50, false}} {
		codes := []int{31, 14, 23, 4, 27, 16, 24, 31, 15, 4, 14, 23}
		pcm := uartFixtureProfile(codes, float64(tc.lower), float64(tc.shift), tc.reverse, tc.bit, tc.bit*3/2, 9000, 7000)
		pcm = append(pcm, make([]int16, TuneSamples-len(pcm))...)
		suggestion := Tune(pcm)
		if suggestion == nil || math.Abs(float64(suggestion.Tone-tc.lower)) > 10 || suggestion.Shift != tc.shift ||
			suggestion.Baud != tc.baud || suggestion.Reverse != tc.reverse {
			t.Fatalf("profile %+v, suggestion %+v", tc, suggestion)
		}
	}
	pcm := make([]int16, TuneSamples)
	if got := Tune(pcm); got != nil {
		t.Fatalf("silence: %+v", got)
	}
	for i := range pcm {
		pcm[i] = int16(7000*math.Sin(float64(i)*2*math.Pi*2125/rate) + 6000*math.Sin(float64(i)*2*math.Pi*2295/rate))
	}
	if got := Tune(pcm); got != nil {
		t.Fatalf("unkeyed tones: %+v", got)
	}
}
