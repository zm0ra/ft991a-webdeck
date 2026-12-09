// SPDX-License-Identifier: GPL-3.0-only
package aprs

// EncodeTNC2 returns mono S16 PCM at 48000 Hz. It never controls PTT.
func EncodeTNC2(text string) ([]int16, error) {
	frame, err := ParseTNC2(text)
	if err != nil {
		return nil, err
	}
	ui, err := frame.EncodeUI()
	if err != nil {
		return nil, err
	}
	return modulate(encodeFrame(ui, 40, 3)), nil
}

// Receiver carries the physical/data-link state across arbitrary PCM blocks.
type Receiver struct {
	demod        *demodulator
	deframe      deframer
	previous     bool
	havePrevious bool
}

func NewReceiver() *Receiver { return &Receiver{demod: newDemodulator()} }
func (r *Receiver) Reset()   { *r = *NewReceiver() }
func (r *Receiver) Push(pcm []int16) []string {
	var out []string
	for _, sample := range pcm {
		level, ok := r.demod.push(float64(sample))
		if !ok {
			continue
		}
		if !r.havePrevious {
			r.previous = level
			r.havePrevious = true
			continue
		}
		bit := level == r.previous
		r.previous = level
		if data, done := r.deframe.pushBit(bit); done {
			if frame, err := DecodeUI(data); err == nil {
				out = append(out, frame.String())
			}
		}
		// A missing flag must not retain an unbounded stream. This application
		// budget exceeds the admitted TNC2 frame plus HDLC stuffing overhead.
		if len(r.deframe.cur) > 32768 {
			r.deframe = deframer{}
		}
	}
	return out
}
func DecodePCM(pcm []int16) ([]string, error) { return NewReceiver().Push(pcm), nil }
