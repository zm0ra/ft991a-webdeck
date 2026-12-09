// SPDX-License-Identifier: GPL-3.0-only
package cw

// Word is one decoded word, never an instruction to transmit.
type Word struct {
	Text  string  `json:"text"`
	WPM   float64 `json:"wpm"`
	Pitch float64 `json:"pitch"`
	SNR   float64 `json:"snr"`
}
type Receiver struct {
	decoder      *decoder
	rate         int
	fixed        int
	searchMax    int
	invalidPitch bool
}

func NewReceiver(rate int) *Receiver {
	return &Receiver{decoder: newDecoder(float64(rate)), rate: rate}
}
func (r *Receiver) SetPitch(hz int) {
	r.fixed = hz
	r.Reset()
}

// SetSearchMax limits automatic pitch acquisition to the displayed passband.
// Zero restores the widest supported range. Manual pitch is independent.
func (r *Receiver) SetSearchMax(hz int) {
	r.searchMax = hz
	r.Reset()
}
func words(in []Result) []Word {
	out := make([]Word, 0, len(in))
	for _, v := range in {
		out = append(out, Word{Text: v.Text, WPM: v.WPM, Pitch: v.Pitch, SNR: v.SNR})
	}
	return out
}
func (r *Receiver) Push(pcm []int16) []Word {
	if r.invalidPitch {
		return nil
	}
	return words(r.decoder.feed(int16sToFloat(pcm)))
}
func (r *Receiver) Finish() []Word {
	if r.invalidPitch {
		return nil
	}
	if v, ok := r.decoder.flush(); ok {
		return words([]Result{v})
	}
	return nil
}
func (r *Receiver) Reset() {
	r.decoder = newDecoder(float64(r.rate))
	if r.searchMax > 0 {
		probes := r.decoder.scanProbe
		for len(probes) > 0 && probes[len(probes)-1] > float64(r.searchMax) {
			probes = probes[:len(probes)-1]
		}
		r.decoder.scanProbe = probes
	}
	r.invalidPitch = r.fixed != 0 && (r.fixed < searchLoHz || r.fixed > searchHiHz || float64(r.fixed) > r.decoder.rate/2-50)
	if r.fixed > 0 && !r.invalidPitch {
		r.decoder.fixed = true
		r.decoder.haveLock = true
		r.decoder.setBinsFor(float64(r.fixed))
		r.decoder.bins = []float64{float64(r.fixed)}
	}
}
