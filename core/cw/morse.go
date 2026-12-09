// SPDX-License-Identifier: GPL-3.0-only
// Package cw is a native, pure-Go (cgo-free) CW (Morse) decoder: a Goertzel
// tone-power front end, an adaptive Schmitt key detector, an adaptive-WPM timing
// classifier, and the §5/§18.4 streaming Modem wrapping them. RX-only (CanEncode
// false). Registered into modem.Default in the DEFAULT build (no build tags), the
// same path as the SSTV modem.
package cw

// morseToChar maps an International Morse dit/dah pattern to its character:
// letters, digits, common punctuation, and the printable-mapped prosigns
// (AR=".-.-."=+, BT="-...-"==). An unrecognised pattern decodes to nothing -
// the decoder never fabricates a character (honest blank).
var morseToChar = map[string]rune{
	".-": 'A', "-...": 'B', "-.-.": 'C', "-..": 'D', ".": 'E',
	"..-.": 'F', "--.": 'G', "....": 'H', "..": 'I', ".---": 'J',
	"-.-": 'K', ".-..": 'L', "--": 'M', "-.": 'N', "---": 'O',
	".--.": 'P', "--.-": 'Q', ".-.": 'R', "...": 'S', "-": 'T',
	"..-": 'U', "...-": 'V', ".--": 'W', "-..-": 'X', "-.--": 'Y',
	"--..":  'Z',
	"-----": '0', ".----": '1', "..---": '2', "...--": '3', "....-": '4',
	".....": '5', "-....": '6', "--...": '7', "---..": '8', "----.": '9',
	".-.-.-": '.', "--..--": ',', "..--..": '?', "-..-.": '/',
	"-....-": '-', "-.--.": '(', "-.--.-": ')', "---...": ':',
	".----.": '\'', ".-..-.": '"', "-...-": '=', ".-.-.": '+',
	"..--.-": '_', ".--.-.": '@', "-.-.--": '!',
}

// charToMorse inverts morseToChar (each character has one canonical pattern).
// Used by the test synthesiser and any caller needing char→pattern.
func charToMorse() map[rune]string {
	inv := make(map[rune]string, len(morseToChar))
	for pat, ch := range morseToChar {
		inv[ch] = pat
	}
	return inv
}
