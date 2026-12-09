// SPDX-License-Identifier: GPL-3.0-only
package aprs

import (
	"bytes"
	"testing"
)

func mustAddr(t *testing.T, s string) Addr {
	t.Helper()
	a, err := ParseAddr(s)
	if err != nil {
		t.Fatalf("ParseAddr(%q): %v", s, err)
	}
	return a
}

func TestParseAddrRoundTrip(t *testing.T) {
	cases := []string{"SP1ZMO", "SP1ZMO-9", "WIDE1-1", "N0CALL-15"}
	for _, s := range cases {
		a := mustAddr(t, s)
		if got := a.String(); got != s {
			t.Errorf("ParseAddr(%q).String() = %q", s, got)
		}
	}
}

func TestParseAddrRejects(t *testing.T) {
	for _, s := range []string{"", "TOOLONGCALL", "SP1ZMO-16", "SP1ZMO-99", "sp1@zmo"} {
		if _, err := ParseAddr(s); err == nil {
			t.Errorf("ParseAddr(%q) accepted a bad address", s)
		}
	}
}

func TestAddrEncodeDecode(t *testing.T) {
	in := mustAddr(t, "SP1ZMO-9")
	enc := in.encode(true, false)
	got, last, _ := decodeAddr(enc[:])
	if !last {
		t.Error("extension bit not set on a last address")
	}
	if got.Call != in.Call || got.SSID != in.SSID {
		t.Errorf("addr round-trip: got %+v want %+v", got, in)
	}
}

// TestFCSResidue verifies the X.25 magic: CRC over (frame || transmitted-FCS)
// equals 0xF0B8. This is the property the receiver uses to validate a frame.
func TestFCSResidue(t *testing.T) {
	ui := []byte("hello ax.25 world")
	fcs := fcsBytes(ui)
	full := append(append([]byte(nil), ui...), fcs[0], fcs[1])
	if err := debugFCS(full); err != nil {
		t.Fatalf("FCS residue check failed: %v", err)
	}
	// A corrupted frame must NOT validate.
	full[0] ^= 0x01
	if err := debugFCS(full); err == nil {
		t.Error("corrupted frame passed the FCS residue check")
	}
}

func sampleFrame(t *testing.T) Frame {
	t.Helper()
	return Frame{
		Dst:  mustAddr(t, "APRS"),
		Src:  mustAddr(t, "SP1ZMO-9"),
		Path: []Addr{mustAddr(t, "WIDE1-1"), mustAddr(t, "WIDE2-1")},
		Info: []byte("!5210.05N/01859.90E>test beacon"),
	}
}

func TestUIRoundTrip(t *testing.T) {
	f := sampleFrame(t)
	ui, err := f.EncodeUI()
	if err != nil {
		t.Fatalf("EncodeUI: %v", err)
	}
	got, err := DecodeUI(ui)
	if err != nil {
		t.Fatalf("DecodeUI: %v", err)
	}
	if got.String() != f.String() {
		t.Errorf("UI round-trip mismatch:\n got %q\nwant %q", got.String(), f.String())
	}
}

// TestBitStuffFraming exercises stuff/de-stuff and flag framing without audio: a
// payload full of 0xFF (long 1-runs) forces the bit-stuffer to fire repeatedly.
func TestBitStuffFraming(t *testing.T) {
	f := Frame{
		Dst:  mustAddr(t, "APRS"),
		Src:  mustAddr(t, "SP1ZMO"),
		Info: append([]byte(">stuff test "), bytes.Repeat([]byte{0xFF}, 12)...),
	}
	ui, err := f.EncodeUI()
	if err != nil {
		t.Fatalf("EncodeUI: %v", err)
	}
	levels := encodeFrame(ui, 8, 3)
	frames := decodeFrames(levels)
	if len(frames) != 1 {
		t.Fatalf("decodeFrames returned %d frames, want 1", len(frames))
	}
	if !bytes.Equal(frames[0], ui) {
		t.Errorf("bit-stuff round-trip mismatch:\n got %x\nwant %x", frames[0], ui)
	}
}

// TestCodecRoundTrip is the killer, hardware-free proof: a beacon frame survives
// the full path Frame -> AX.25 -> HDLC -> AFSK PCM -> demod -> deframe -> Frame,
// byte-identical. If modulator and demodulator ever disagree, this fails.
func TestCodecRoundTrip(t *testing.T) {
	f := sampleFrame(t)
	ui, err := f.EncodeUI()
	if err != nil {
		t.Fatalf("EncodeUI: %v", err)
	}
	// Generous lead flags give the DPLL time to lock (like a real TXDelay).
	levels := encodeFrame(ui, 40, 5)
	pcm := modulate(levels)
	recovered := demodulate(pcm)
	frames := decodeFrames(recovered)
	if len(frames) == 0 {
		t.Fatal("no frame recovered from the modulated audio")
	}
	var found bool
	for _, fr := range frames {
		if bytes.Equal(fr, ui) {
			found = true
			break
		}
	}
	if !found {
		t.Fatalf("recovered %d frame(s), none matched the transmitted UI bytes\nwant %x", len(frames), ui)
	}
	dec, err := DecodeUI(frames[0])
	if err != nil {
		t.Fatalf("DecodeUI on recovered frame: %v", err)
	}
	if dec.String() != f.String() {
		t.Errorf("end-to-end mismatch:\n got %q\nwant %q", dec.String(), f.String())
	}
}
