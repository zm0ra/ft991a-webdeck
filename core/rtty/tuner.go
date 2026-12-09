package rtty

import (
	"math"
	"sort"
	"strings"
)

const TuneSamples = rate * 3

type Tuning struct {
	Tone    int     `json:"toneHz"`
	Shift   int     `json:"shiftHz"`
	Baud    float64 `json:"baud"`
	Reverse bool    `json:"reverse"`
}

type tonePeak struct {
	hz, count int
}

// dominantTones counts short intervals with a clear dominant tone. Looking at
// intervals rather than a whole-file spectrum excludes steady two-tone audio
// at the subsequent framing gate and retains shorter SPACE intervals.
func dominantTones(pcm []int16) []tonePeak {
	const floor, ceiling, step = 600, 3450, 10
	const decimation, window = 6, 160
	var coeff, counts [(ceiling-floor)/step + 1]float64
	var taper [window]float64
	for i := range coeff {
		coeff[i] = 2 * math.Cos(2*math.Pi*float64(floor+step*i)/(rate/decimation))
	}
	for i := range taper {
		taper[i] = .5 - .5*math.Cos(2*math.Pi*float64(i)/window)
	}
	for start := 0; start+window*decimation <= len(pcm); start += window * decimation / 2 {
		var samples [window]float64
		var total float64
		for i := range samples {
			for j := 0; j < decimation; j++ {
				samples[i] += float64(pcm[start+i*decimation+j])
			}
			samples[i] *= taper[i] / decimation
			total += samples[i] * samples[i]
		}
		if total < window*32 {
			continue
		}
		var strongest float64
		var bin int
		for i, c := range coeff {
			var a, b float64
			for _, sample := range samples {
				a, b = sample+c*a-b, a
			}
			if power := a*a + b*b - c*a*b; power > strongest {
				strongest, bin = power, i
			}
		}
		if strongest >= window*total*.19 {
			counts[bin]++
		}
	}
	var peaks []tonePeak
	for i, count := range counts {
		if count >= 3 {
			peaks = append(peaks, tonePeak{floor + i*step, int(count)})
		}
	}
	sort.SliceStable(peaks, func(i, j int) bool { return peaks[i].count > peaks[j].count })
	selected := make([]tonePeak, 0, 8)
	for _, peak := range peaks {
		near := false
		for _, other := range selected {
			if absInt(peak.hz-other.hz) <= 35 {
				near = true
				break
			}
		}
		if !near {
			selected = append(selected, peak)
			if len(selected) == cap(selected) {
				break
			}
		}
	}
	return selected
}

func absInt(value int) int {
	if value < 0 {
		return -value
	}
	return value
}

// Tune proposes only supported RX profiles with reproducible ITA2 framing.
// Competing credible interpretations are left for the operator to resolve.
func Tune(pcm []int16) *Tuning {
	if len(pcm) != TuneSamples {
		return nil
	}
	peaks := dominantTones(pcm)
	var best *Tuning
	bestScore, nextScore := 0, 0
	for _, lower := range peaks {
		if lower.hz > 3000 {
			continue
		}
		for _, upper := range peaks {
			difference := upper.hz - lower.hz
			var shift int
			var baud float64
			switch {
			case absInt(difference-170) <= 15:
				shift, baud = 170, 45.45
			case absInt(difference-450) <= 15:
				shift, baud = 450, 50
			default:
				continue
			}
			tone := (lower.hz + upper.hz - shift) / 2
			for _, reverse := range []bool{false, true} {
				receiver, err := NewProfile(reverse, float64(tone), baud, shift)
				if err != nil {
					continue
				}
				decoded := receiver.Push(pcm)
				status := receiver.Status()
				if len(strings.TrimSpace(decoded)) < 4 || status.Accepted < 7 ||
					status.Rejected*3 > status.Accepted {
					continue
				}
				score := status.Accepted - status.Rejected*2
				if score > bestScore {
					nextScore, bestScore = bestScore, score
					best = &Tuning{Tone: tone, Shift: shift, Baud: baud, Reverse: reverse}
				} else if score > nextScore {
					nextScore = score
				}
			}
		}
	}
	if bestScore-nextScore < 3 {
		return nil
	}
	return best
}
