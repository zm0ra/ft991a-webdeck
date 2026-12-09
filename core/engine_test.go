// SPDX-License-Identifier: GPL-3.0-only
package core

import (
	"encoding/binary"
	"fmt"
	"strings"
	"testing"
)

func request(action, op string) Request {
	return Request{ABIVersion: 1, RequestID: action + op, OperationID: op, Epoch: "synthetic-session", Generation: 1, Mode: "aprs", Action: action, Rate: 48000}
}
func reset(t *testing.T, e *Engine) {
	t.Helper()
	r, _ := e.Process(request("reset", "context"), nil)
	if !r.OK {
		t.Fatalf("reset: %+v", r)
	}
}
func TestABIAPRSBinaryPCMRoundTrip(t *testing.T) {
	e := NewEngine()
	reset(t, e)
	q := request("encode", "tx-1")
	q.Text = "N0CALL>APRS:>WASM TEST"
	r, pcm := e.Process(q, nil)
	if !r.OK || r.Format != "pcm-s16le" || len(pcm) < 9600 {
		t.Fatalf("encode: %+v bytes%d", r, len(pcm))
	}
	start := request("start", "rx-1")
	s, _ := e.Process(start, nil)
	if !s.OK {
		t.Fatal(s)
	}
	var texts []string
	for i := 0; i < len(pcm); i += 1920 {
		push := request("push", "rx-1")
		push.SampleIndex = uint64(i / 2)
		v, _ := e.Process(push, pcm[i:min(i+1920, len(pcm))])
		if !v.OK {
			t.Fatal(v)
		}
		texts = append(texts, v.Texts...)
	}
	if strings.Join(texts, "|") != q.Text {
		t.Fatalf("decoded%q", texts)
	}
}
func TestABIAPRSDecodeSampleBudget(t *testing.T) {
	e := NewEngine()
	reset(t, e)
	if r, _ := e.Process(request("start", "long-rx"), nil); !r.OK {
		t.Fatal(r)
	}
	push := request("push", "long-rx")
	push.SampleIndex = MaxAPRSSamples - 1
	r, _ := e.Process(push, make([]byte, 4))
	if r.OK || r.Error.Code != "RESOURCE_LIMIT" {
		t.Fatalf("over-budget APRS decode accepted: %+v", r)
	}
}
func TestABICancelTombstoneAndStaleContext(t *testing.T) {
	e := NewEngine()
	reset(t, e)
	cancel := request("cancel", "old")
	r, _ := e.Process(cancel, nil)
	if !r.OK {
		t.Fatal(r)
	}
	r, _ = e.Process(request("start", "old"), nil)
	if r.OK || r.Error.Code != "CANCELED" {
		t.Fatalf("old op resurrected: %+v", r)
	}
	next := request("reset", "new-context")
	next.Generation = 2
	e.Process(next, nil)
	r, _ = e.Process(request("encode", "late"), nil)
	if r.OK || r.Error.Code != "STALE_CONTEXT" {
		t.Fatal(r)
	}
}
func TestABIRateAndDiscontinuityAreNotSilentSuccess(t *testing.T) {
	e := NewEngine()
	reset(t, e)
	start := request("start", "rx")
	start.Rate = 44100
	r, _ := e.Process(start, nil)
	if r.OK || r.Error.Code != "UNSUPPORTED_RATE" {
		t.Fatal(r)
	}
	e.Process(request("start", "rx"), nil)
	push := request("push", "rx")
	data := make([]byte, 960*2)
	binary.LittleEndian.PutUint16(data, 42)
	e.Process(push, data)
	push.SampleIndex = 1920
	r, _ = e.Process(push, data)
	if r.OK || r.Error.Code != "DISCONTINUITY" {
		t.Fatal(r)
	}
}
func TestABICWEncodeExplicitlyUnsupported(t *testing.T) {
	e := NewEngine()
	reset(t, e)
	q := request("encode", "cw-tx")
	q.Mode = "cw"
	q.Text = "CQ"
	r, data := e.Process(q, nil)
	if r.OK || len(data) != 0 || r.Error.Code != "UNSUPPORTED_ACTION" {
		t.Fatal(r)
	}
}

func TestABICancelStillWorksAtOperationBudget(t *testing.T) {
	e := NewEngine()
	reset(t, e)
	r, _ := e.Process(request("start", "active"), nil)
	if !r.OK {
		t.Fatal(r)
	}
	for i := 0; i < MaxOperations-1; i++ {
		r, _ = e.Process(request("cancel", fmt.Sprintf("old-%d", i)), nil)
		if !r.OK {
			t.Fatal(r)
		}
	}
	r, _ = e.Process(request("cancel", "active"), nil)
	if !r.OK || r.Status != "canceled" {
		t.Fatalf("active cancel blocked by budget: %+v", r)
	}
}
func TestABITextBudgetIsExplicitRefusal(t *testing.T) {
	e := NewEngine()
	reset(t, e)
	q := request("encode", "oversize")
	q.Text = strings.Repeat("A", 2049)
	r, data := e.Process(q, nil)
	if r.OK || len(data) != 0 || r.Error.Code != "RESOURCE_LIMIT" {
		t.Fatal(r)
	}
}

func TestRTTYTunedStatusAndGapReset(t *testing.T) {
	e := NewEngine()
	reset(t, e)
	bad := request("start", "bad-rtty")
	bad.Mode = "rtty"
	bad.RttyTone = 599
	if r, _ := e.Process(bad, nil); r.OK || r.Error.Code != "INVALID_ARGUMENT" {
		t.Fatalf("bad tone: %+v", r)
	}
	start := request("start", "rtty-rx")
	start.Mode = "rtty"
	start.RttyTone = 1275
	start.Reverse = true
	if r, _ := e.Process(start, nil); !r.OK {
		t.Fatal(r)
	}
	for _, index := range []uint64{0, 4096} {
		push := request("push", "rtty-rx")
		push.Mode = "rtty"
		push.SampleIndex = index
		push.Gap = index > 0
		r, _ := e.Process(push, make([]byte, 4096))
		if !r.OK || r.RttyStatus == nil || r.RttyStatus.MarkHz != 1275 || !r.RttyStatus.Reverse || r.RttyStatus.Locked || len(r.Texts) != 0 {
			t.Fatalf("RX status: %+v", r)
		}
	}
}

func TestRTTYReceiveProfileValidationAndGap(t *testing.T) {
	for _, p := range []struct {
		baud  float64
		shift int
	}{{45.45, 450}, {50, 170}, {49, 450}, {50, 0}, {0, 450}} {
		e := NewEngine()
		reset(t, e)
		q := request("start", "invalid-rtty-profile")
		q.Mode = "rtty"
		q.RttyBaud = p.baud
		q.RttyShift = p.shift
		if r, _ := e.Process(q, nil); r.OK || r.Error.Code != "INVALID_ARGUMENT" {
			t.Fatalf("invalid profile %+v: %+v", p, r)
		}
	}
	for _, p := range []struct {
		baud  float64
		shift int
	}{{45.45, 170}, {50, 450}, {0, 0}} {
		e := NewEngine()
		reset(t, e)
		q := request("start", "rtty-profile")
		q.Mode = "rtty"
		q.RttyTone = 1275
		q.RttyBaud = p.baud
		q.RttyShift = p.shift
		if r, _ := e.Process(q, nil); !r.OK {
			t.Fatal(r)
		}
		if p.baud == 0 {
			p.baud = 45.45
			p.shift = 170
		}
		for _, index := range []uint64{0, 4096} {
			push := request("push", "rtty-profile")
			push.Mode = "rtty"
			push.SampleIndex = index
			push.Gap = index > 0
			r, _ := e.Process(push, make([]byte, 4096))
			if !r.OK || r.RttyStatus == nil || r.RttyStatus.Baud != p.baud || r.RttyStatus.ShiftHz != p.shift || r.RttyStatus.MarkHz != 1275 {
				t.Fatalf("profile %+v: %+v", p, r)
			}
		}
	}
}
