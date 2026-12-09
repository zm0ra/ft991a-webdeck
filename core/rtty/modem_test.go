package rtty

import (
	"encoding/binary"
	"math"
	"os"
	"strings"
	"testing"
)

func TestIndependentStream(t *testing.T) {
	// Independent UART fixture: letters C,Q, space, FIGS, 5,9, LTRS, K.
	for _, reverse := range []bool{false, true} {
		var pcm []int16
		phase := 0.0
		emit := func(mark bool, n int) {
			hz := 2135.
			if mark == reverse {
				hz = 2305
			}
			for i := 0; i < n; i++ {
				pcm = append(pcm, int16(8300*math.Sin(phase)))
				phase += 2 * math.Pi * hz / 48000
			}
		}
		emit(true, 7500)
		for _, code := range []int{31, 14, 23, 4, 27, 16, 24, 31, 15} {
			emit(false, 1055)
			for b := 0; b < 5; b++ {
				emit(code&(1<<b) != 0, 1055)
			}
			emit(true, 1583)
		}
		emit(true, 2400)
		r := New(reverse)
		var text strings.Builder
		for i := 0; i < len(pcm); i += 557 {
			text.WriteString(r.Push(pcm[i:min(i+557, len(pcm))]))
		}
		if text.String() != "CQ 59K" {
			t.Fatal(text.String())
		}
	}
}
func TestRoundtrip(t *testing.T) {
	for _, reverse := range []bool{true, false} {
		pcm, e := Encode("cq sp1abc 599\n73", reverse)
		if e != nil {
			t.Fatal(e)
		}
		if got := New(reverse).Push(pcm); got != "CQ SP1ABC 599\n73" {
			t.Fatal(got)
		}
	}
	if _, err := Encode("Ż", false); err == nil {
		t.Fatal("unsupported symbol")
	}
}

// uartFixture deliberately does not call Frame or Encode.
func uartFixture(codes []int, lower float64, reverse bool, bitSamples, stopSamples int) []int16 {
	return uartFixtureProfile(codes, lower, 170, reverse, bitSamples, stopSamples, 9000, 9000)
}
func uartFixtureProfile(codes []int, lower, shift float64, reverse bool, bitSamples, stopSamples int, markAmp, spaceAmp float64) []int16 {
	var pcm []int16
	phase := 0.0
	emit := func(mark bool, n int) {
		hz, a := lower+shift, spaceAmp
		if mark != reverse {
			hz = lower
		}
		if mark {
			a = markAmp
		}
		for i := 0; i < n; i++ {
			pcm = append(pcm, int16(a*math.Sin(phase)))
			phase += 2 * math.Pi * hz / 48000
		}
	}
	emit(true, 10000)
	for _, code := range codes {
		emit(false, bitSamples)
		for bit := 0; bit < 5; bit++ {
			emit(code&(1<<bit) != 0, bitSamples)
		}
		emit(true, stopSamples)
	}
	emit(true, 10000)
	return pcm
}

func TestTunedReceiverAndPolarity(t *testing.T) {
	for _, lower := range []float64{1275, 2125, 2210} {
		for _, reverse := range []bool{false, true} {
			pcm := uartFixture([]int{31, 14, 23, 4, 27, 16, 24, 31, 15}, lower+8, reverse, 1054, 1581)
			r := NewAt(reverse, lower)
			var out strings.Builder
			for i := 0; i < len(pcm); i += 557 {
				out.WriteString(r.Push(pcm[i:min(i+557, len(pcm))]))
			}
			if out.String() != "CQ 59K" {
				t.Fatalf("tone=%v reverse=%v: %q %+v", lower, reverse, out.String(), r.Status())
			}
			if !r.Status().Locked || r.Status().Accepted != 9 {
				t.Fatal(r.Status())
			}
		}
	}
}

func TestRejectsNoiseAndAmbiguousTones(t *testing.T) {
	seed := uint32(42)
	noise := make([]int16, 48000*15)
	for i := range noise {
		seed = 1664525*seed + 1013904223
		noise[i] = int16(int(seed>>16)%4001 - 2000)
	}
	if got := New(false).Push(noise); got != "" {
		t.Fatalf("noise produced %q", got)
	}
	both := make([]int16, 48000*2)
	for i := range both {
		both[i] = int16(6000 * (math.Sin(2*math.Pi*2125*float64(i)/48000) + math.Sin(2*math.Pi*2295*float64(i)/48000)))
	}
	if got := New(false).Push(both); got != "" {
		t.Fatalf("simultaneous tones produced %q", got)
	}
}

func TestRejectsShortStopAndBuffersAcquisition(t *testing.T) {
	r := New(false)
	if got := r.Push(uartFixture([]int{31, 14}, 2125, false, 1056, 1584)); got != "" {
		t.Fatalf("unconfirmed acquisition produced %q", got)
	}
	r = New(false)
	if got := r.Push(uartFixture([]int{31, 14, 23, 4, 31, 14, 23, 4}, 2125, false, 1056, 528)); got != "" {
		t.Fatalf("short stop produced %q", got)
	}
	if r.Status().Rejected == 0 {
		t.Fatal("bad stop not rejected")
	}
}

func TestDropoutClearsLockAndFigures(t *testing.T) {
	r := New(false)
	first := uartFixture([]int{31, 14, 23, 27, 16}, 2125, false, 1056, 1584)
	if got := r.Push(first); got != "CQ5" {
		t.Fatal(got)
	}
	r.Push(make([]int16, 48000/5))
	if r.Status().Locked {
		t.Fatal("lock survived dropout")
	}
	// Join a fresh burst in letters without inheriting the old figures shift.
	if got := r.Push(uartFixture([]int{14, 23, 4, 15}, 2125, false, 1056, 1584)); got != "CQ K" {
		t.Fatal(got)
	}
}

func recordedPCM(t *testing.T, name string) []int16 {
	t.Helper()
	data, err := os.ReadFile("../../tests/fixtures/rtty/" + name)
	if err != nil {
		t.Fatal(err)
	}
	if len(data) < 12 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WAVE" {
		t.Fatal("not a WAV")
	}
	var rate, channels, bits, encoding int
	var raw []byte
	for pos := 12; pos+8 <= len(data); {
		size := int(binary.LittleEndian.Uint32(data[pos+4:]))
		start := pos + 8
		if size < 0 || start+size > len(data) {
			t.Fatal("truncated WAV")
		}
		switch string(data[pos : pos+4]) {
		case "fmt ":
			if size < 16 {
				t.Fatal("short format")
			}
			encoding = int(binary.LittleEndian.Uint16(data[start:]))
			channels = int(binary.LittleEndian.Uint16(data[start+2:]))
			rate = int(binary.LittleEndian.Uint32(data[start+4:]))
			bits = int(binary.LittleEndian.Uint16(data[start+14:]))
		case "data":
			raw = data[start : start+size]
		}
		pos = start + size + (size & 1)
	}
	if encoding != 1 || channels != 1 || bits != 16 || rate != 12000 || len(raw) < 2 {
		t.Fatal("unexpected recording format")
	}
	// Independent bounded linear interpolation, not the modem's own encoder.
	count := len(raw) / 2
	pcm := make([]int16, count*4)
	for i := range pcm {
		j := i / 4
		next := min(j+1, count-1)
		a := int(int16(binary.LittleEndian.Uint16(raw[2*j:])))
		b := int(int16(binary.LittleEndian.Uint16(raw[2*next:])))
		pcm[i] = int16(a + (b-a)*(i%4)/4)
	}
	return pcm
}

func TestRecordedRTTYPositive(t *testing.T) {
	for _, tc := range []struct{ name, want string }{
		{"ww4sf.wav", "WW4SF TU AA2M"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			pcm := recordedPCM(t, tc.name)
			r := NewAt(false, 2125)
			var out strings.Builder
			for i := 0; i < len(pcm); i += 557 {
				out.WriteString(r.Push(pcm[i:min(i+557, len(pcm))]))
			}
			if !strings.Contains(out.String(), tc.want) {
				t.Fatalf("authentic recording: %q %+v", out.String(), r.Status())
			}
			t.Logf("partial authentic decode %q %+v", out.String(), r.Status())
			wrong := NewAt(true, 2125)
			if got := wrong.Push(pcm); got != "" {
				t.Fatalf("wrong polarity produced %q", got)
			}
		})
	}
}

func TestErasureInsideDataDropsUnconfirmedText(t *testing.T) {
	pcm := uartFixture([]int{31, 14, 23, 4}, 2125, false, 1056, 1584)
	start := 10000 + 7920 + 1056
	for i := start; i < start+1056; i++ {
		pcm[i] = 0
	}
	r := New(false)
	if got := r.Push(pcm); got != "" {
		t.Fatalf("corrupted acquisition produced %q", got)
	}
	if r.Status().Rejected == 0 {
		t.Fatal("data erasure not rejected")
	}
}

func TestSelectiveFadingDoesNotMoveQualifiedEdgesOutOfPhase(t *testing.T) {
	for _, amps := range [][2]float64{{9000, 2250}, {2250, 9000}} {
		pcm := uartFixtureProfile([]int{31, 14, 23, 4, 27, 16, 24, 31, 15}, 2125, 170, false, 1056, 1584, amps[0], amps[1])
		r := New(false)
		if got := r.Push(pcm); got != "CQ 59K" {
			t.Fatalf("tone amplitudes=%v: %q %+v", amps, got, r.Status())
		}
		if r.Status().Rejected != 0 {
			t.Fatal(r.Status())
		}
	}
}
func TestReceive50Baud450Hz(t *testing.T) {
	for _, reverse := range []bool{false, true} {
		r, err := NewProfile(reverse, 1275, 50, 450)
		if err != nil {
			t.Fatal(err)
		}
		pcm := uartFixtureProfile([]int{31, 14, 23, 4, 27, 16, 24, 31, 15}, 1275, 450, reverse, 960, 1440, 9000, 9000)
		var text strings.Builder
		for i := 0; i < len(pcm); i += 557 {
			text.WriteString(r.Push(pcm[i:min(i+557, len(pcm))]))
		}
		if text.String() != "CQ 59K" {
			t.Fatalf("reverse=%v %q %+v", reverse, text.String(), r.Status())
		}
		if r.Status().Baud != 50 || r.Status().ShiftHz != 450 {
			t.Fatal(r.Status())
		}
	}
}
func TestReceiveProfileValidation(t *testing.T) {
	for _, p := range []struct {
		lower, baud float64
		shift       int
	}{{599, 45.45, 170}, {3001, 50, 450}, {1275, 45.45, 450}, {1275, 50, 170}, {1275, 49, 450}, {1275, 0, 0}} {
		if r, err := NewProfile(false, p.lower, p.baud, p.shift); err == nil || r != nil {
			t.Fatalf("accepted invalid RX profile %+v", p)
		}
	}
	// RX configuration never changes the encoder's 22 ms / 170 Hz waveform.
	before, _ := Encode("CQ", false)
	NewProfile(false, 1275, 50, 450)
	after, _ := Encode("CQ", false)
	if len(before) != len(after) {
		t.Fatal("RX profile changed TX timing")
	}
	for i := range before {
		if before[i] != after[i] {
			t.Fatal("RX profile changed TX tones")
		}
	}
}

func TestPairPreselectorKeepsRTTYWithUnrelatedAudio(t *testing.T) {
	for _, profile := range []struct {
		lower, baud, interferer float64
		shift, bit, stop        int
	}{
		{2125, 45.45, 1000, 170, 1056, 1584},
		{1275, 50, 300, 450, 960, 1440},
	} {
		for _, reverse := range []bool{false, true} {
			pcm := uartFixtureProfile([]int{31, 14, 23, 4, 27, 16, 24, 31, 15}, profile.lower, float64(profile.shift), reverse, profile.bit, profile.stop, 9000, 9000)
			// This tone is outside the configured pair. It must not be included as
			// in-band noise in the normalized RTTY qualification measurement.
			for i := range pcm {
				pcm[i] += int16(12000 * math.Sin(2*math.Pi*profile.interferer*float64(i)/48000))
			}
			r, err := NewProfile(reverse, profile.lower, profile.baud, profile.shift)
			if err != nil {
				t.Fatal(err)
			}
			if got := r.Push(pcm); got != "CQ 59K" {
				t.Fatalf("profile=%+v reverse=%v: %q %+v", profile, reverse, got, r.Status())
			}
		}
	}
}

func TestPreselectorDoesNotTurnBandNoiseIntoText(t *testing.T) {
	for _, profile := range []struct {
		lower, baud float64
		shift       int
	}{{2125, 45.45, 170}, {1275, 50, 450}} {
		// Independent complex lowpass-noise modulation, not the receiver's biquad.
		const n = 48000 * 15
		pcm := make([]int16, n)
		seed := uint32(51)
		random := func() float64 { seed = 1664525*seed + 1013904223; return float64(seed>>16)/32767.5 - 1 }
		alpha := 1 - math.Exp(-2*math.Pi*250/48000)
		inPhase, quadrature := 0., 0.
		centre := profile.lower + float64(profile.shift)/2
		for i := range pcm {
			inPhase += alpha * (random() - inPhase)
			quadrature += alpha * (random() - quadrature)
			phase := 2 * math.Pi * centre * float64(i) / 48000
			pcm[i] = int16(20000 * (inPhase*math.Cos(phase) - quadrature*math.Sin(phase)))
		}
		for _, reverse := range []bool{false, true} {
			r, err := NewProfile(reverse, profile.lower, profile.baud, profile.shift)
			if err != nil {
				t.Fatal(err)
			}
			if got := r.Push(pcm); got != "" {
				t.Fatalf("band noise profile=%+v reverse=%v: %q %+v", profile, reverse, got, r.Status())
			}
		}
	}
}

func TestRxTuningDistinguishesSingleToneAndPair(t *testing.T) {
	makeTone := func(hz float64, samples int) []int16 {
		pcm := make([]int16, samples)
		for i := range pcm {
			pcm[i] = int16(8000 * math.Sin(2*math.Pi*hz*float64(i)/48000))
		}
		return pcm
	}
	for _, reverse := range []bool{false, true} {
		r := New(reverse)
		r.Push(makeTone(2125, 9600))
		s := r.Status()
		if !s.LowerSeen || s.UpperSeen || s.Locked || s.LowerDbFS < -25 {
			t.Fatalf("single lower tone, reverse %t: %+v", reverse, s)
		}
		r.Push(makeTone(2295, 4800))
		s = r.Status()
		if !s.LowerSeen || !s.UpperSeen || s.Locked || s.UpperDbFS < -25 {
			t.Fatalf("tone pair without framing, reverse %t: %+v", reverse, s)
		}
		r.Push(make([]int16, 30000))
		s = r.Status()
		if s.LowerSeen || s.UpperSeen || s.LowerDbFS > -75 || s.UpperDbFS > -75 {
			t.Fatalf("stale tuning data, reverse %t: %+v", reverse, s)
		}
	}
}

func TestReceiveTracksToneOffsetAfterLock(t *testing.T) {
	for _, reverse := range []bool{false, true} {
		r := New(reverse)
		codes := append([]int{31}, make([]int, 20)...)
		for i := 1; i < len(codes); i++ {
			codes[i] = 14
		}
		pcm := uartFixture(codes, 2143, reverse, 1055, 1583)
		r.Push(pcm[:4500])
		if s := r.Status(); s.Locked || s.OffsetHz != 0 {
			t.Fatalf("premature correction: %+v", s)
		}
		if got := r.Push(pcm[4500:]); got != strings.Repeat("C", 20) {
			t.Fatalf("reverse=%v: %q", reverse, got)
		}
		if s := r.Status(); !s.Locked || math.Abs(s.OffsetHz-18) > 3 || s.MarkHz != 2125 {
			t.Fatalf("reverse=%v: %+v", reverse, s)
		}
		if got := r.Push(uartFixture(codes, 2113, reverse, 1055, 1583)); got != strings.Repeat("C", 20) {
			t.Fatalf("reverse=%v after drift: %q", reverse, got)
		}
		if s := r.Status(); !s.Locked || math.Abs(s.OffsetHz+12) > 3 {
			t.Fatalf("reverse=%v after drift: %+v", reverse, s)
		}
		r.Push(make([]int16, 4800))
		if s := r.Status(); s.Locked || s.OffsetHz != 0 {
			t.Fatalf("stale correction: %+v", s)
		}
	}
}
