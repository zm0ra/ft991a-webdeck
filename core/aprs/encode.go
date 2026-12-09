// SPDX-License-Identifier: GPL-3.0-only
package aprs

import (
	"fmt"
	"strings"
)

// Beacon is our own position report. Info() renders the APRS uncompressed
// position info field the beacon scheduler puts on the air.
type Beacon struct {
	Lat, Lon float64
	Table    byte // symbol table: '/' primary, '\' alternate (default '/')
	Symbol   byte // symbol code (default '>' = car; '-' = house, etc.)
	Comment  string
}

// Info builds the "!DDMM.hhN/DDDMM.hhW>comment" info field ('!' = position, no
// timestamp, no messaging). Table/Symbol default to a sane primary-table symbol.
func (b Beacon) Info() []byte {
	table := b.Table
	if table == 0 {
		table = '/'
	}
	sym := b.Symbol
	if sym == 0 {
		sym = '>'
	}
	return []byte(fmt.Sprintf("!%s%c%s%c%s", formatLat(b.Lat), table, formatLon(b.Lon), sym, b.Comment))
}

// ParseTNC2 parses a TNC2/monitor line "SRC>DST[,digi,digi]:info" into a Frame.
// This is the universal text representation of an APRS packet; the beacon
// scheduler formats one from config and hands it to Encode, keeping the Modem
// stateless. A trailing "*" on a digipeater marks its H bit.
func ParseTNC2(line string) (Frame, error) {
	colon := strings.IndexByte(line, ':')
	if colon < 0 {
		return Frame{}, fmt.Errorf("aprs: TNC2 line has no ':' info separator")
	}
	head, info := line[:colon], line[colon+1:]
	gt := strings.IndexByte(head, '>')
	if gt < 0 {
		return Frame{}, fmt.Errorf("aprs: TNC2 header has no '>' between src and dst")
	}
	src, err := ParseAddr(head[:gt])
	if err != nil {
		return Frame{}, err
	}
	rest := strings.Split(head[gt+1:], ",")
	dst, err := ParseAddr(rest[0])
	if err != nil {
		return Frame{}, err
	}
	f := Frame{Src: src, Dst: dst, Info: []byte(info)}
	for _, p := range rest[1:] {
		a, err := ParseAddr(p)
		if err != nil {
			return Frame{}, err
		}
		f.Path = append(f.Path, a)
	}
	return f, nil
}
