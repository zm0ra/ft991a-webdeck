package main

import (
	"encoding/binary"
	"net/http/httptest"
	"testing"
	"time"
)

func TestReference(t *testing.T) {
	for _, year := range []int{2026, 2037} {
		sent := time.Date(year, 12, 4, 0, 0, 0, 0, time.UTC)
		packet := make([]byte, 48)
		packet[0] = 0x24
		packet[1] = 2
		put := func(i int, at time.Time) { binary.BigEndian.PutUint64(packet[i:], stamp(at)) }
		put(24, sent)
		put(32, sent.Add(2*time.Second+10*time.Millisecond))
		put(40, sent.Add(2*time.Second+11*time.Millisecond))
		received := sent.Add(21 * time.Millisecond)
		ref, err := decode(packet, sent, received, "example")
		if err != nil || ref.utc.Sub(received.Add(2*time.Second)).Abs() > time.Nanosecond || ref.uncertainty < 10*time.Millisecond {
			t.Fatalf("%v %v", ref, err)
		}
		for _, i := range []int{0, 1, 24} {
			old := packet[i]
			packet[i] = 0
			if _, err := decode(packet, sent, received, "test"); err == nil {
				t.Errorf("accepted corrupted field %d", i)
			}
			packet[i] = old
		}
	}
}
func TestStaleReference(t *testing.T) {
	for _, age := range []time.Duration{time.Second, 4 * time.Minute} {
		cache.reference = reference{time.Now().Add(-age), time.Now().Add(-age), 10 * time.Millisecond, "example"}
		w := httptest.NewRecorder()
		clock(w, httptest.NewRequest("GET", "/clock", nil))
		if (w.Code == 200) != (age < 3*time.Minute) || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatal(w.Code)
		}
	}
}
