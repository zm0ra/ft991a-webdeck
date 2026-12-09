// The clock service compares against fixed public NTP servers and never sets a clock.
package main

import (
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"sync"
	"time"
)

const ntpEpoch = 2208988800

var hosts = []string{"time.cloudflare.com", "time.google.com"}

type reference struct {
	measured, utc time.Time
	uncertainty   time.Duration
	source        string
}

var cache struct {
	sync.RWMutex
	reference
}

func stamp(t time.Time) uint64 {
	return uint64(t.Unix()+ntpEpoch)<<32 | (uint64(t.Nanosecond())<<32)/1e9
}

// Interpret the timestamp in the NTP era closest to the request.
func fromStamp(s uint64, near time.Time) time.Time {
	delta := int32(uint32(s>>32) - uint32(near.Unix()+ntpEpoch))
	return time.Unix(near.Unix()+int64(delta), int64(uint64(uint32(s))*1e9>>32))
}
func decode(packet []byte, sent, received time.Time, source string) (reference, error) {
	invalid := errors.New("invalid or unsynchronized NTP response")
	if len(packet) < 48 || packet[0]>>6 == 3 || (packet[0]>>3)&7 < 3 || (packet[0]>>3)&7 > 4 || packet[0]&7 != 4 || packet[1] == 0 || packet[1] > 15 {
		return reference{}, invalid
	}
	read := func(p int) uint64 { return binary.BigEndian.Uint64(packet[p:]) }
	if read(24) != stamp(sent) || read(32) == 0 || read(40) == 0 {
		return reference{}, invalid
	}
	t2, t3 := fromStamp(read(32), sent), fromStamp(read(40), sent)
	elapsed := received.Sub(sent)
	processing := t3.Sub(t2)
	if processing < 0 || processing > elapsed+time.Millisecond || elapsed > 4*time.Second {
		return reference{}, invalid
	}
	network := max(time.Duration(0), elapsed-processing)
	rootDelay := max(int64(0), int64(int32(binary.BigEndian.Uint32(packet[4:])))) * 1e9 / 65536
	dispersion := int64(binary.BigEndian.Uint32(packet[8:])) * 1e9 / 65536
	return reference{received, t3.Add(network / 2), network/2 + time.Duration(rootDelay/2+dispersion) + time.Millisecond, source}, nil
}
func sample(host string) (reference, error) {
	conn, err := net.DialTimeout("udp", net.JoinHostPort(host, "123"), 3*time.Second)
	if err != nil {
		return reference{}, err
	}
	defer conn.Close()
	conn.SetDeadline(time.Now().Add(3 * time.Second))
	var packet [512]byte
	packet[0] = 0x23
	sent := time.Now()
	binary.BigEndian.PutUint64(packet[40:], stamp(sent))
	if _, err = conn.Write(packet[:48]); err != nil {
		return reference{}, err
	}
	n, err := conn.Read(packet[:])
	received := time.Now()
	if err != nil {
		return reference{}, err
	}
	return decode(packet[:n], sent, received, host)
}
func refresh() {
	for {
		for _, host := range hosts {
			ref, err := sample(host)
			if err != nil {
				log.Print(err)
				continue
			}
			cache.Lock()
			cache.reference = ref
			cache.Unlock()
			break
		}
		time.Sleep(time.Minute)
	}
}
func clock(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.URL.Path != "/clock" {
		http.NotFound(w, r)
		return
	}
	if r.Method != "GET" {
		w.WriteHeader(405)
		return
	}
	cache.RLock()
	ref := cache.reference
	cache.RUnlock()
	age := time.Since(ref.measured)
	if ref.measured.IsZero() || age > 3*time.Minute {
		http.Error(w, "NTP unavailable", 503)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{"unixMs": ref.utc.Add(age).UnixMilli(), "errorMs": 1 + (ref.uncertainty + age/10000).Milliseconds(), "source": ref.source, "ageMs": age.Milliseconds()})
}
func main() {
	go refresh()
	server := http.Server{Addr: "127.0.0.1:8081", Handler: http.HandlerFunc(clock), ReadHeaderTimeout: 2 * time.Second}
	log.Fatal(fmt.Errorf("clock service: %w", server.ListenAndServe()))
}
