// SPDX-License-Identifier: GPL-3.0-only
package rtty

import (
	"fmt"
	"math"
	"math/cmplx"
	"strings"
)

const letters = "\x00E\nA SIU\rDRJNFCKTZLWHYPQOBG\x00MXV\x00"
const figures = "\x003\n- '87\r$4\a,!:(5\")2#6019?&\x00./;\x00"
const samplesPerBit = 1056 // 48 kHz, 22 ms
const rate = 48000

func tones(reverse bool) (float64, float64) {
	if reverse {
		return 2295, 2125
	}
	return 2125, 2295
}

func symbolsFor(text string) ([]int, error) {
	text = strings.ToUpper(strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\n", "\r\n"))
	if len(text) == 0 || len(text) > 160 {
		return nil, fmt.Errorf("Wiadomość musi mieć od 1 do 160 znaków ITA2.")
	}
	symbols := []int{31}
	table := letters
	for _, c := range text {
		if c < 32 && c != '\n' && c != '\r' {
			return nil, fmt.Errorf("Nieobsługiwany znak ITA2: %q", c)
		}
		code := strings.IndexRune(table, c)
		if code < 0 {
			next, shift := figures, 27
			if table == figures {
				next, shift = letters, 31
			}
			code = strings.IndexRune(next, c)
			if code < 0 {
				return nil, fmt.Errorf("Nieobsługiwany znak ITA2: %q", c)
			}
			table = next
			symbols = append(symbols, shift)
		}
		symbols = append(symbols, code)
	}
	return symbols, nil
}

// Frame emits MARK/SPACE runs in half-bit units for either transport.
// The callback receives the complete validated message, starting in MARK.
func Frame(text string, emit func(bool, int)) error {
	symbols, err := symbolsFor(text)
	if err != nil {
		return err
	}
	emit(true, 16)
	for _, code := range symbols {
		emit(false, 2)
		for b := 0; b < 5; b++ {
			emit(code&(1<<b) != 0, 2)
		}
		emit(true, 3)
	}
	emit(true, 8)
	return nil
}

func Encode(text string, reverse bool) ([]int16, error) {
	mark, space := tones(reverse)
	phase := 0.0
	var pcm []int16
	tone := func(bit bool, halfBits int) {
		freq := space
		if bit {
			freq = mark
		}
		for i := 0; i < halfBits*samplesPerBit/2; i++ {
			pcm = append(pcm, int16(12000*math.Sin(phase)))
			phase += 2 * math.Pi * freq / rate
			if phase >= 2*math.Pi {
				phase -= 2 * math.Pi
			}
		}
	}
	if err := Frame(text, tone); err != nil {
		return nil, err
	}
	return pcm, nil
}

// RxStatus describes qualified framing, never an RF measurement.
type RxStatus struct {
	OffsetHz  float64 `json:"offsetHz"`
	Locked    bool    `json:"locked"`
	Accepted  int     `json:"accepted"`
	Rejected  int     `json:"rejected"`
	MarkHz    float64 `json:"markHz"`
	Reverse   bool    `json:"reverse"`
	Baud      float64 `json:"baud"`
	ShiftHz   int     `json:"shiftHz"`
	LowerDbFS float64 `json:"lowerDbFS"`
	UpperDbFS float64 `json:"upperDbFS"`
	LowerSeen bool    `json:"lowerSeen"`
	UpperSeen bool    `json:"upperSeen"`
}

// A ten millisecond correlator runs every two milliseconds. Decisions without
// coherent tone power and MARK/SPACE separation are erasures, not data bits.
type Receiver struct {
	window                     [480]float64
	pos, count                 int
	clock                      int64
	coeff                      [2]float64
	nominalOmega               [2]float64
	stopOffsetHz               float64
	preselector                [4]float64
	filterZ1, filterZ2         float64
	status                     RxStatus
	tonePower                  [2]float64
	lastTone                   [2]int64
	bitSamples                 float64
	previousMark               bool
	lastGoodMark, lastReliable int64
	active                     bool
	start                      int64
	checkpoint, code           int
	sampledMark                bool
	figures                    bool
	pending                    []int
	lastFrameStart             int64
}

func New(reverse bool) *Receiver { return NewAt(reverse, 2125) }

// markHz is the lower tone. Reverse swaps which of the two tones means MARK.
func NewAt(reverse bool, markHz float64) *Receiver {
	if math.IsNaN(markHz) || math.IsInf(markHz, 0) || markHz < 600 || markHz > 3000 {
		markHz = 2125
	}
	r, _ := NewProfile(reverse, markHz, 45.45, 170)
	return r
}

// NewProfile configures receive demodulation only. Transmit Frame/Encode retain
// the amateur 45.45 Bd / 170 Hz profile independently of this receiver.
func NewProfile(reverse bool, lowerHz, baud float64, shiftHz int) (*Receiver, error) {
	if math.IsNaN(lowerHz) || math.IsInf(lowerHz, 0) || lowerHz < 600 || lowerHz > 3000 {
		return nil, fmt.Errorf("RTTY lower tone must be 600 to 3000 Hz")
	}
	if !((baud == 45.45 && shiftHz == 170) || (baud == 50 && shiftHz == 450)) {
		return nil, fmt.Errorf("RTTY RX profile must be 45.45 Bd / 170 Hz or 50 Bd / 450 Hz")
	}
	m, s := lowerHz, lowerHz+float64(shiftHz)
	// Use the geometric centre so both tones have nearly equal gain. Limiting the
	// measured energy to the selected pair prevents unrelated USB audio from
	// erasing an otherwise high-SNR UART signal at the qualification gate.
	centre := math.Sqrt(m * s)
	width := float64(shiftHz) + 200
	omega := 2 * math.Pi * centre / rate
	alpha := math.Sin(omega) * width / (2 * centre)
	norm := 1 + alpha
	preselector := [4]float64{alpha / norm, -alpha / norm, -2 * math.Cos(omega) / norm, (1 - alpha) / norm}
	if reverse {
		m, s = s, m
	}
	return &Receiver{preselector: preselector, coeff: [2]float64{2 * math.Cos(2*math.Pi*m/rate), 2 * math.Cos(2*math.Pi*s/rate)}, nominalOmega: [2]float64{2 * math.Pi * m / rate, 2 * math.Pi * s / rate}, status: RxStatus{MarkHz: lowerHz, Reverse: reverse, Baud: baud, ShiftHz: shiftHz}, bitSamples: rate / baud, previousMark: true, lastGoodMark: -rate, lastReliable: -rate, lastFrameStart: -rate}, nil
}
func (r *Receiver) Status() RxStatus {
	status := r.status
	lower, upper := 0, 1
	if status.Reverse {
		lower, upper = upper, lower
	}
	level := func(tone int) float64 {
		const fullScale = 32768
		return 10 * math.Log10(math.Max(1e-10, r.tonePower[tone]/(fullScale*fullScale)))
	}
	recent := func(tone int) bool {
		return r.lastTone[tone] != 0 && r.clock-r.lastTone[tone] <= rate/2
	}
	status.LowerDbFS, status.UpperDbFS = level(lower), level(upper)
	status.LowerSeen, status.UpperSeen = recent(lower), recent(upper)
	return status
}
func (r *Receiver) loseLock() {
	r.active = false
	r.pending = nil
	if r.status.Locked {
		r.status.Locked = false
		r.setOffset(0)
	}
	r.figures = false
}
func (r *Receiver) reject() { r.status.Rejected++; r.loseLock() }
func (r *Receiver) emit(code int, out *strings.Builder) {
	switch code {
	case 27:
		r.figures = true
	case 31:
		r.figures = false
	case 0:
	default:
		table := letters
		if r.figures {
			table = figures
		}
		c := table[code]
		if c >= 32 || c == '\n' {
			out.WriteByte(c)
		}
	}
}
func (r *Receiver) setOffset(hz float64) {
	r.status.OffsetHz = hz
	for tone, omega := range r.nominalOmega {
		r.coeff[tone] = 2 * math.Cos(omega+2*math.Pi*hz/rate)
	}
}

// A validated stop interval supplies a stable MARK for two consecutive phase
// measurements. Track relative to the configured pair, regardless of polarity.
func (r *Receiver) stopToneOffset() float64 {
	const half = 240
	omega := r.nominalOmega[0]
	step := cmplx.Rect(1, -omega)
	oscillator := complex(1, 0)
	var first, second complex128
	for i := range half {
		first += complex(r.window[(r.pos+i)%len(r.window)], 0) * oscillator
		second += complex(r.window[(r.pos+i+half)%len(r.window)], 0) * oscillator
		oscillator *= step
	}
	delta := cmplx.Phase(second * cmplx.Conj(first) * cmplx.Rect(1, -omega*half))
	return delta * rate / (2 * math.Pi * half)
}

func (r *Receiver) accept(out *strings.Builder) {
	r.active = false
	r.status.Accepted++
	r.lastFrameStart = r.start
	if r.status.Locked {
		const maxOffsetHz = 24
		if math.Abs(r.stopOffsetHz) <= maxOffsetHz {
			r.setOffset(r.status.OffsetHz + .2*(r.stopOffsetHz-r.status.OffsetHz))
		}
		r.emit(r.code, out)
		return
	}
	r.pending = append(r.pending, r.code)
	if len(r.pending) >= 3 {
		r.status.Locked = true
		for _, code := range r.pending {
			r.emit(code, out)
		}
		r.pending = nil
	}
}
func (r *Receiver) Push(pcm []int16) string {
	var out strings.Builder
	for _, v := range pcm {
		// Transposed direct-form II, constant-peak-gain bandpass biquad.
		input := float64(v)
		filtered := r.preselector[0]*input + r.filterZ1
		r.filterZ1 = -r.preselector[2]*filtered + r.filterZ2
		r.filterZ2 = r.preselector[1]*input - r.preselector[3]*filtered
		r.window[r.pos] = filtered
		r.pos = (r.pos + 1) % len(r.window)
		r.count++
		if r.count > 960 {
			r.count -= 96
		}
		r.clock++
		if r.count < 480 || r.count%96 != 0 {
			continue
		}
		var energy [2]float64
		var total float64
		for _, v := range r.window {
			total += v * v
		}
		for k, c := range r.coeff {
			var a, b float64
			for i := range r.window {
				x := r.window[(r.pos+i)%480] + c*a - b
				b, a = a, x
			}
			energy[k] = math.Max(0, a*a+b*b-c*a*b)
			// Convert the correlation to squared peak amplitude and smooth it
			// over successive 2 ms hops, independently of framing.
			power := 4 * energy[k] / (480 * 480)
			r.tonePower[k] += .08 * (power - r.tonePower[k])
		}
		hi, lo := math.Max(energy[0], energy[1]), math.Min(energy[0], energy[1])
		mark := energy[0] > energy[1]
		reliable := total > 480*16 && 2*hi/(480*total) >= .4 && (hi-lo)/(hi+lo+1) >= .55
		if reliable {
			r.lastReliable = r.clock
			if mark {
				r.lastGoodMark = r.clock
				r.lastTone[0] = r.clock
			} else {
				r.lastTone[1] = r.clock
			}
		}
		if float64(r.clock-r.lastReliable) > r.bitSamples {
			r.loseLock()
		}
		elapsed := r.clock - r.start
		if r.active {
			// Three checks around each bit centre, followed by three checks spanning
			// the stop interval. A data erasure or unstable centre rejects the frame.
			for r.active && r.checkpoint < 21 {
				point := 6.25 + float64(r.checkpoint-18)*.5
				if r.checkpoint < 18 {
					point = float64(r.checkpoint/3) + .4 + float64(r.checkpoint%3)*.1
				}
				if float64(elapsed) < point*r.bitSamples {
					break
				}
				if !reliable {
					r.reject()
					break
				}
				if r.checkpoint < 18 {
					group := r.checkpoint / 3
					if r.checkpoint%3 == 0 {
						r.sampledMark = mark
					}
					if mark != r.sampledMark || group == 0 && mark {
						r.reject()
						break
					}
					if r.checkpoint%3 == 2 && group > 0 && mark {
						r.code |= 1 << (group - 1)
					}
				} else if !mark {
					r.reject()
					break
				}
				if r.checkpoint == 19 && r.status.Locked {
					r.stopOffsetHz = r.stopToneOffset()
				}
				r.checkpoint++
			}
			// Hold the stop until 7.5 bits, allowing one detector hop of edge jitter.
			if r.active && r.checkpoint == 21 && float64(elapsed) >= r.bitSamples*7.5-96 {
				r.accept(&out)
			}
		}
		changed := mark != r.previousMark
		if r.active && changed {
			phase := float64(elapsed) / r.bitSamples
			distance := math.Abs(phase - math.Round(phase))
			// Correlator crossings shift with unequal tone amplitudes. Keep
			// centre/stop confidence strict but tolerate up to 0.31 bit here.
			const edgeTolerance = .31
			if phase > 6+edgeTolerance || distance > edgeTolerance {
				r.reject()
			}
		}
		if !r.active && r.previousMark && !mark && r.clock-r.lastGoodMark <= 480 {
			if !r.status.Locked && float64(r.clock-r.lastFrameStart) > r.bitSamples*11 {
				r.pending = nil
				r.figures = false
			}
			r.active = true
			r.start = r.clock
			r.checkpoint = 0
			r.code = 0
		}
		r.previousMark = mark
	}
	return out.String()
}
