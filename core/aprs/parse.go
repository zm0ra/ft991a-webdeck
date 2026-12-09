// SPDX-License-Identifier: GPL-3.0-only
package aprs

import (
	"fmt"
	"strconv"
	"strings"
)

// Position is a decoded APRS position. Valid is false when the info field is not
// an uncompressed position report we understand (compressed and Mic-E are v1
// out-of-scope; the raw frame is still surfaced regardless).
type Position struct {
	Valid   bool
	Lat     float64 // decimal degrees, north positive
	Lon     float64 // decimal degrees, east positive
	Table   byte    // symbol table char ('/' primary, '\' alternate, or overlay)
	Symbol  byte    // symbol code char
	Comment string  // free text after the symbol
}

// posDataTypes are the APRS info-field lead bytes that carry an uncompressed
// position. '!'/'=' have no timestamp; '/'/'@' prefix a 7-char timestamp.
const posDataTypes = "!=/@"

// ParsePosition extracts an uncompressed lat/lon from an APRS info field. It is
// deliberately tolerant: anything it cannot read returns Valid=false rather than
// an error, because plenty of real APRS traffic (status, messages, telemetry,
// Mic-E) is not a plain position and must not be treated as a failure.
func ParsePosition(info []byte) Position {
	if len(info) == 0 || !strings.ContainsRune(posDataTypes, rune(info[0])) {
		return Position{}
	}
	body := info[1:]
	if info[0] == '/' || info[0] == '@' {
		if len(body) < 7 { // needs the timestamp
			return Position{}
		}
		body = body[7:] // skip DDHHMMz / HHMMSSh timestamp
	}
	// Uncompressed: DDMM.hhN <table> DDDMM.hhW <symbol> comment...
	// 8 (lat) + 1 (table) + 9 (lon) + 1 (symbol) = 19 chars minimum.
	if len(body) < 19 {
		return Position{}
	}
	lat, ok := parseLat(body[0:8])
	if !ok {
		return Position{}
	}
	table := body[8]
	lon, ok := parseLon(body[9:18])
	if !ok {
		return Position{}
	}
	return Position{
		Valid:   true,
		Lat:     lat,
		Lon:     lon,
		Table:   table,
		Symbol:  body[18],
		Comment: strings.TrimRight(string(body[19:]), " \r\n"),
	}
}

// parseLat reads "DDMM.hhN" (or S) into signed decimal degrees.
func parseLat(s []byte) (float64, bool) {
	if len(s) != 8 || s[4] != '.' {
		return 0, false
	}
	deg, e1 := strconv.Atoi(string(s[0:2]))
	min, e2 := strconv.ParseFloat(string(s[2:4])+"."+string(s[5:7]), 64)
	if e1 != nil || e2 != nil {
		return 0, false
	}
	v := float64(deg) + min/60.0
	switch s[7] {
	case 'N':
		return v, true
	case 'S':
		return -v, true
	}
	return 0, false
}

// parseLon reads "DDDMM.hhE" (or W) into signed decimal degrees.
func parseLon(s []byte) (float64, bool) {
	if len(s) != 9 || s[5] != '.' {
		return 0, false
	}
	deg, e1 := strconv.Atoi(string(s[0:3]))
	min, e2 := strconv.ParseFloat(string(s[3:5])+"."+string(s[6:8]), 64)
	if e1 != nil || e2 != nil {
		return 0, false
	}
	v := float64(deg) + min/60.0
	switch s[8] {
	case 'E':
		return v, true
	case 'W':
		return -v, true
	}
	return 0, false
}

// formatLat renders decimal degrees as APRS "DDMM.hhN".
func formatLat(lat float64) string {
	h := byte('N')
	if lat < 0 {
		h, lat = 'S', -lat
	}
	deg := int(lat)
	min := (lat - float64(deg)) * 60.0
	return fmt.Sprintf("%02d%05.2f%c", deg, min, h)
}

// formatLon renders decimal degrees as APRS "DDDMM.hhE".
func formatLon(lon float64) string {
	h := byte('E')
	if lon < 0 {
		h, lon = 'W', -lon
	}
	deg := int(lon)
	min := (lon - float64(deg)) * 60.0
	return fmt.Sprintf("%03d%05.2f%c", deg, min, h)
}
