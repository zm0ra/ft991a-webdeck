// SPDX-License-Identifier: GPL-3.0-only
package aprs

import (
	"bytes"
	"encoding/hex"
	"strings"
	"testing"
)

// Losing a physical/HDLC stage or returning an empty success breaks this test.
func TestSyntheticAFSKRoundTrip(t *testing.T) {
	const want = "N0CALL>APRS:>WEBDECK TEST"
	pcm, err := EncodeTNC2(want)
	if err != nil {
		t.Fatalf("encode synthetic TNC2: %v", err)
	}
	if len(pcm) < 4800 {
		t.Fatalf("missing AFSK payload: %d samples", len(pcm))
	}
	got, err := DecodePCM(pcm)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(got, "|") != want {
		t.Fatalf("decoded %q, want %q", got, want)
	}
}

// AX.25 address bytes and X.25 check value are independent protocol vectors.
func TestAX25AndX25KnownVectors(t *testing.T) {
	frame, err := ParseTNC2("N0CALL>APRS:>WEBDECK TEST")
	if err != nil {
		t.Fatal(err)
	}
	raw, err := frame.EncodeUI()
	if err != nil {
		t.Fatal(err)
	}
	const want = "82a0a4a64040e09c60868298986103f03e5745424445434b2054455354"
	if hex.EncodeToString(raw) != want {
		t.Fatalf("AX.25 bytes %x, want %s", raw, want)
	}
	if got := fcsBytes([]byte("123456789")); got != [2]byte{0x6e, 0x90} {
		t.Fatalf("X.25 wire FCS=%x want6e90", got)
	}
}
func TestStreamingAFSKDoesNotDependOnChunkSize(t *testing.T) {
	const want = "N0CALL>APRS:>CHUNKS"
	pcm, err := EncodeTNC2(want)
	if err != nil {
		t.Fatal(err)
	}
	for _, size := range []int{127, 960, 4096} {
		r := NewReceiver()
		var got []string
		for i := 0; i < len(pcm); i += size {
			got = append(got, r.Push(pcm[i:min(i+size, len(pcm))])...)
		}
		if strings.Join(got, "|") != want {
			t.Fatalf("chunk=%d got=%q", size, got)
		}
	}
}

// An unterminated data stream must not grow HDLC memory without bound.
// The valid-frame control also catches a reset that would discard all traffic.
func TestReceiverBoundsUnterminatedDataAndRecovers(t *testing.T) {
	var bits []bool
	flag := bytesToBits([]byte{0x7e})
	for i := 0; i < 40; i++ {
		bits = append(bits, flag...)
	}
	bits = append(bits, make([]bool, 40000)...)
	r := NewReceiver()
	pcm := modulate(nrziEncode(bits))
	for i := 0; i < len(pcm); i += 960 {
		r.Push(pcm[i:min(i+960, len(pcm))])
	}
	if len(r.deframe.cur) > 32768 {
		t.Fatalf("unterminated frame retained%d bits; budget32768", len(r.deframe.cur))
	}
	valid, err := EncodeTNC2("N0CALL>APRS:>AFTER LIMIT")
	if err != nil {
		t.Fatal(err)
	}
	got := r.Push(valid)
	if strings.Join(got, "|") != "N0CALL>APRS:>AFTER LIMIT" {
		t.Fatalf("receiver did not recover: %q", got)
	}
}

func TestDecodePCMRejectsBadFCS(t *testing.T) {
	frame := sampleFrame(t)
	ui, err := frame.EncodeUI()
	if err != nil {
		t.Fatal(err)
	}
	fcs := fcsBytes(ui)
	encode := func(high byte) []int16 {
		flag := []byte{hdlcFlag}
		frameAndFcs := append(append([]byte(nil), ui...), fcs[0], high)
		bits := bytesToBits(bytes.Repeat(flag, 40))
		bits = append(bits, stuff(bytesToBits(frameAndFcs))...)
		bits = append(bits, bytesToBits(bytes.Repeat(flag, 5))...)
		return modulate(nrziEncode(bits))
	}
	good, err := DecodePCM(encode(fcs[1]))
	if err != nil || len(good) != 1 || good[0] != frame.String() {
		t.Fatalf("valid control frame: %q, %v", good, err)
	}
	bad, err := DecodePCM(encode(fcs[1] ^ 1))
	if err != nil || len(bad) != 0 {
		t.Fatalf("invalid FCS yielded %q, %v", bad, err)
	}
}
