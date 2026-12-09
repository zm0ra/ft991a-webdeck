// SPDX-License-Identifier: GPL-3.0-only
// Package core exposes a bounded, device-free modem message ABI.
package core

import (
	"bytes"
	"encoding/binary"
	"image/png"
	"unicode/utf8"

	"ft991a-webdeck/core/aprs"
	"ft991a-webdeck/core/cw"
	"ft991a-webdeck/core/rtty"
	"ft991a-webdeck/core/sstv"
)

const ABIVersion = 1

// These are application memory budgets, not accepted FT-991A timing values.
const MaxBlockSamples = 32768
const MaxSSTVSamples = 48000 * 150
const MaxAPRSSamples = 48000 * 150
const MaxOperations = 256
const MaxSessions = 3
const MaxPNGBytes = 8 * 1024 * 1024

type Request struct {
	RttyTone    int     `json:"rttyTone,omitempty"`
	RttyBaud    float64 `json:"rttyBaud,omitempty"`
	RttyShift   int     `json:"rttyShift,omitempty"`
	Reverse     bool    `json:"reverse,omitempty"`
	ABIVersion  int     `json:"abiVersion"`
	RequestID   string  `json:"requestId"`
	OperationID string  `json:"operationId"`
	Epoch       string  `json:"epoch"`
	Generation  uint64  `json:"generation"`
	Mode        string  `json:"mode"`
	Action      string  `json:"action"`
	Rate        int     `json:"rate,omitempty"`
	SampleIndex uint64  `json:"sampleIndex,omitempty"`
	Gap         bool    `json:"gap,omitempty"`
	Text        string  `json:"text,omitempty"`
	CWPitch     int     `json:"cwPitch,omitempty"`
	CWMaxHz     int     `json:"cwMaxHz,omitempty"`
	SSTVMode    string  `json:"sstvMode,omitempty"`
}
type Failure struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}
type Response struct {
	RttyTuning  *rtty.Tuning   `json:"rttyTuning,omitempty"`
	RttyStatus  *rtty.RxStatus `json:"rttyStatus,omitempty"`
	ABIVersion  int            `json:"abiVersion"`
	RequestID   string         `json:"requestId"`
	OperationID string         `json:"operationId"`
	Epoch       string         `json:"epoch"`
	Generation  uint64         `json:"generation"`
	OK          bool           `json:"ok"`
	Status      string         `json:"status"`
	Mode        string         `json:"mode,omitempty"`
	Rate        int            `json:"rate,omitempty"`
	Format      string         `json:"format,omitempty"`
	Texts       []string       `json:"texts,omitempty"`
	Words       []cw.Word      `json:"words,omitempty"`
	Samples     int            `json:"samples,omitempty"`
	Width       int            `json:"width,omitempty"`
	Height      int            `json:"height,omitempty"`
	Partial     bool           `json:"partial,omitempty"`
	Error       *Failure       `json:"error,omitempty"`
}
type session struct {
	rttyTone  int
	rttyBaud  float64
	rttyShift int
	rtty      *rtty.Receiver
	reverse   bool
	mode      string
	rate      int
	next      uint64
	haveIndex bool
	partial   bool
	aprs      *aprs.Receiver
	cw        *cw.Receiver
	pcm       []int16
}

// Engine is called serially by one worker. No method opens a device or keys TX.
type Engine struct {
	epoch      string
	generation uint64
	sessions   map[string]*session
	closed     map[string]string
}

func NewEngine() *Engine {
	return &Engine{sessions: map[string]*session{}, closed: map[string]string{}}
}
func validID(v string) bool { return len(v) > 0 && len(v) <= 128 && utf8.ValidString(v) }
func failure(r Response, code, message string) (Response, []byte) {
	r.OK = false
	r.Status = "error"
	r.Error = &Failure{Code: code, Message: message}
	return r, nil
}
func pcmBytes(pcm []int16) []byte {
	out := make([]byte, len(pcm)*2)
	for i, v := range pcm {
		binary.LittleEndian.PutUint16(out[i*2:], uint16(v))
	}
	return out
}
func pcmSamples(data []byte) []int16 {
	out := make([]int16, len(data)/2)
	for i := range out {
		out[i] = int16(binary.LittleEndian.Uint16(data[i*2:]))
	}
	return out
}
func addWords(r *Response, words []cw.Word) {
	r.Words = append(r.Words, words...)
	for _, w := range words {
		r.Texts = append(r.Texts, w.Text)
	}
}

// Process returns a JSON-safe header and one binary payload. A reset is an
// explicit context boundary; ordinary requests never adopt a different epoch.
// Cancel removes local DSP state only. It is not CAT/RF STOP or CPU preemption.
func (e *Engine) Process(q Request, data []byte) (Response, []byte) {
	r := Response{ABIVersion: ABIVersion, RequestID: q.RequestID, OperationID: q.OperationID, Epoch: q.Epoch, Generation: q.Generation, Mode: q.Mode, Rate: q.Rate, OK: true}
	if q.ABIVersion != ABIVersion {
		return failure(r, "ABI_MISMATCH", "Unsupported modem ABI")
	}
	if !validID(q.RequestID) || !validID(q.OperationID) || !validID(q.Epoch) || q.Generation > 9007199254740991 {
		return failure(r, "INVALID_ARGUMENT", "Invalid request identity")
	}
	if q.Action == "reset" {
		if len(data) != 0 {
			return failure(r, "INVALID_ARGUMENT", "Reset has no payload")
		}
		e.epoch = q.Epoch
		e.generation = q.Generation
		e.sessions = map[string]*session{}
		e.closed = map[string]string{}
		r.Status = "reset"
		return r, nil
	}
	if e.epoch == "" || q.Epoch != e.epoch || q.Generation != e.generation {
		return failure(r, "STALE_CONTEXT", "Explicit current context required")
	}
	if q.Action == "cancel" {
		if len(data) != 0 {
			return failure(r, "INVALID_ARGUMENT", "Cancel has no payload")
		}
		_, active := e.sessions[q.OperationID]
		if _, known := e.closed[q.OperationID]; !known && !active && len(e.closed)+len(e.sessions) >= MaxOperations {
			return failure(r, "RESOURCE_LIMIT", "Reset context before allocating more operation IDs")
		}
		delete(e.sessions, q.OperationID)
		e.closed[q.OperationID] = "CANCELED"
		r.Status = "canceled"
		return r, nil
	}
	if code, done := e.closed[q.OperationID]; done {
		return failure(r, code, "Operation already finished or canceled")
	}
	if q.Mode != "aprs" && q.Mode != "cw" && q.Mode != "sstv" && q.Mode != "rtty" {
		return failure(r, "UNSUPPORTED_MODE", "Unknown modem")
	}
	if q.Action == "start" || q.Action == "encode" {
		if _, running := e.sessions[q.OperationID]; running {
			return failure(r, "DUPLICATE_OPERATION", "Operation already active")
		}
		if len(e.sessions)+len(e.closed) >= MaxOperations {
			return failure(r, "RESOURCE_LIMIT", "Reset context before allocating more operation IDs")
		}
		if q.Rate != 48000 {
			return failure(r, "UNSUPPORTED_RATE", "ABI1 requires mono S16 at48000Hz")
		}
	}
	switch q.Action {
	case "tune":
		if q.Mode != "rtty" || q.Rate != 48000 || len(data) != rtty.TuneSamples*2 {
			return failure(r, "INVALID_ARGUMENT", "RTTY tuning requires three seconds of mono S16 at 48000 Hz")
		}
		r.RttyTuning = rtty.Tune(pcmSamples(data))
		r.Status = "tuned"
		return r, nil
	case "encode":
		if q.Mode == "cw" {
			return failure(r, "UNSUPPORTED_ACTION", "CW is RX-only; radio KM/KY is a separate control path")
		}
		var pcm []int16
		if q.Mode == "rtty" {
			if len(data) != 0 {
				return failure(r, "INVALID_ARGUMENT", "Unexpected binary payload")
			}
			var err error
			pcm, err = rtty.Encode(q.Text, q.Reverse)
			if err != nil {
				return failure(r, "INVALID_ARGUMENT", err.Error())
			}
		} else if q.Mode == "aprs" {
			if len(q.Text) > 2048 {
				return failure(r, "RESOURCE_LIMIT", "TNC2 text exceeds budget")
			}
			if len(data) != 0 || len(q.Text) == 0 {
				return failure(r, "INVALID_ARGUMENT", "APRS requires bounded TNC2 text and no binary payload")
			}
			var err error
			pcm, err = aprs.EncodeTNC2(q.Text)
			if err != nil {
				return failure(r, "INVALID_ARGUMENT", err.Error())
			}
		} else {
			if len(data) == 0 || len(data) > MaxPNGBytes {
				return failure(r, "RESOURCE_LIMIT", "SSTV requires bounded PNG bytes")
			}
			cfg, err := png.DecodeConfig(bytes.NewReader(data))
			if err != nil {
				return failure(r, "INVALID_ARGUMENT", "Invalid PNG")
			}
			if cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 4096 || cfg.Height > 4096 || cfg.Width*cfg.Height > 4194304 {
				return failure(r, "RESOURCE_LIMIT", "PNG dimensions exceed budget")
			}
			img, err := png.Decode(bytes.NewReader(data))
			if err != nil {
				return failure(r, "INVALID_ARGUMENT", "Invalid PNG")
			}
			if q.SSTVMode != "Martin M1" && q.SSTVMode != "Scottie S1" {
				return failure(r, "UNSUPPORTED_MODE", "SSTV requires Martin M1 or Scottie S1")
			}
			pcm, _, err = sstv.Encode(q.SSTVMode, img, uint32(q.Rate))
			if err != nil {
				return failure(r, "INVALID_ARGUMENT", err.Error())
			}
		}
		e.closed[q.OperationID] = "ALREADY_FINISHED"
		r.Status = "encoded"
		r.Format = "pcm-s16le"
		r.Samples = len(pcm)
		return r, pcmBytes(pcm)
	case "start":
		if len(data) != 0 {
			return failure(r, "INVALID_ARGUMENT", "Start has no payload")
		}
		if len(e.sessions) >= MaxSessions {
			return failure(r, "RESOURCE_LIMIT", "Too many decoder sessions")
		}
		s := &session{mode: q.Mode, rate: q.Rate, reverse: q.Reverse}
		if q.Mode == "rtty" {
			if q.RttyTone == 0 {
				q.RttyTone = 2125
			}
			if q.RttyBaud == 0 {
				q.RttyBaud = 45.45
			}
			if q.RttyShift == 0 {
				q.RttyShift = 170
			}
			receiver, err := rtty.NewProfile(q.Reverse, float64(q.RttyTone), q.RttyBaud, q.RttyShift)
			if err != nil {
				return failure(r, "INVALID_ARGUMENT", err.Error())
			}
			s.rttyTone = q.RttyTone
			s.rttyBaud = q.RttyBaud
			s.rttyShift = q.RttyShift
			s.rtty = receiver
		}
		if q.Mode == "aprs" {
			s.aprs = aprs.NewReceiver()
		}
		if q.Mode == "cw" {
			if q.CWPitch != 0 && (q.CWPitch < 300 || q.CWPitch > 4000) {
				return failure(r, "INVALID_ARGUMENT", "CW pitch must be 300 to 4000 Hz")
			}
			maxHz := q.CWMaxHz
			if maxHz == 0 {
				maxHz = 2500
			}
			if (maxHz != 2500 && maxHz != 4000) || q.CWPitch > maxHz {
				return failure(r, "INVALID_ARGUMENT", "CW pitch outside selected search range")
			}
			s.cw = cw.NewReceiver(q.Rate)
			s.cw.SetSearchMax(maxHz)
			if q.CWPitch != 0 {
				s.cw.SetPitch(q.CWPitch)
			}
		}
		e.sessions[q.OperationID] = s
		r.Status = "started"
		return r, nil
	case "push", "finish":
		s, ok := e.sessions[q.OperationID]
		if !ok {
			return failure(r, "NO_SESSION", "Start decoder before pushing or finishing")
		}
		if s.mode != q.Mode || q.Rate != s.rate {
			return failure(r, "SESSION_MISMATCH", "Mode/rate must match start")
		}
		if q.Action == "finish" {
			if len(data) != 0 {
				return failure(r, "INVALID_ARGUMENT", "Finish has no payload")
			}
			delete(e.sessions, q.OperationID)
			e.closed[q.OperationID] = "ALREADY_FINISHED"
			r.Partial = s.partial
			if s.cw != nil {
				addWords(&r, s.cw.Finish())
			}
			if s.mode == "sstv" {
				img, _, ok := sstv.Decode(s.pcm, uint32(s.rate))
				if !ok {
					r.Status = "no-signal"
					return r, nil
				}
				var out bytes.Buffer
				if err := png.Encode(&out, img); err != nil {
					return failure(r, "ENCODE_FAILED", "PNG result failed")
				}
				r.Status = "decoded"
				r.Format = "png"
				r.Width = img.Bounds().Dx()
				r.Height = img.Bounds().Dy()
				return r, out.Bytes()
			}
			r.Status = "finished"
			if len(r.Texts) > 0 {
				r.Status = "decoded"
			}
			return r, nil
		}
		if len(data) == 0 || len(data)%2 != 0 || len(data) > MaxBlockSamples*2 {
			return failure(r, "INVALID_ARGUMENT", "PCM block must contain bounded S16LE samples")
		}
		count := len(data) / 2
		if q.SampleIndex > 9007199254740991-uint64(count) {
			return failure(r, "INVALID_ARGUMENT", "Sample index exceeds safe integer domain")
		}
		if s.haveIndex && q.SampleIndex != s.next && !q.Gap {
			return failure(r, "DISCONTINUITY", "Mark a discontinuity explicitly")
		}
		if s.haveIndex && q.SampleIndex < s.next {
			return failure(r, "OUT_OF_ORDER", "Rewound PCM rejected")
		}
		var gap uint64
		if s.haveIndex {
			gap = q.SampleIndex - s.next
		}
		if s.mode == "sstv" && uint64(len(s.pcm))+gap+uint64(count) > MaxSSTVSamples {
			return failure(r, "RESOURCE_LIMIT", "SSTV buffer exceeds150s; cancel or finish explicitly")
		}
		if s.mode == "aprs" && q.SampleIndex+uint64(count) > MaxAPRSSamples {
			return failure(r, "RESOURCE_LIMIT", "APRS decode exceeds150s; cancel or reset explicitly")
		}
		if q.Gap {
			s.partial = true
			if s.rtty != nil {
				s.rtty, _ = rtty.NewProfile(s.reverse, float64(s.rttyTone), s.rttyBaud, s.rttyShift)
			}
			if s.aprs != nil {
				s.aprs.Reset()
			}
			if s.cw != nil {
				s.cw.Reset()
			}
			if s.mode == "sstv" {
				s.pcm = append(s.pcm, make([]int16, int(gap))...)
			}
		}
		pcm := pcmSamples(data)
		s.next = q.SampleIndex + uint64(count)
		s.haveIndex = true
		if s.rtty != nil {
			if text := s.rtty.Push(pcm); text != "" {
				r.Texts = []string{text}
			}
			status := s.rtty.Status()
			r.RttyStatus = &status
		}
		if s.aprs != nil {
			r.Texts = s.aprs.Push(pcm)
		}
		if s.cw != nil {
			addWords(&r, s.cw.Push(pcm))
		}
		if s.mode == "sstv" {
			s.pcm = append(s.pcm, pcm...)
		}
		r.Status = "buffered"
		r.Partial = s.partial
		if len(r.Texts) > 0 {
			r.Status = "decoded"
		}
		return r, nil
	default:
		return failure(r, "UNSUPPORTED_ACTION", "Unsupported modem action")
	}
}
