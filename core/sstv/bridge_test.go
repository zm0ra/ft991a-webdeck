// SPDX-License-Identifier: GPL-3.0-only
package sstv

import (
	"image"
	"image/color"
	"testing"
)

func TestSyntheticMartinM1ColourVector(t *testing.T) {
	img := image.NewRGBA(image.Rect(0, 0, 320, 256))
	palette := []color.RGBA{{220, 30, 40, 255}, {30, 210, 50, 255}, {40, 50, 220, 255}, {160, 160, 160, 255}}
	for y := 0; y < 256; y++ {
		for x := 0; x < 320; x++ {
			img.Set(x, y, palette[x/80])
		}
	}
	pcm, m, err := Encode("Martin M1", img, 48000)
	if err != nil {
		t.Fatal(err)
	}
	if m.ID() != "Martin M1" || len(pcm) < 48000*110 || len(pcm) > 48000*116 {
		t.Fatalf("wrong mode/duration %s %d", m.ID(), len(pcm))
	}
	got, detected, ok := Decode(pcm, 48000)
	if !ok || detected.ID() != "Martin M1" {
		t.Fatal("VIS/image not decoded")
	}
	if got.Bounds() != img.Bounds() {
		t.Fatal(got.Bounds())
	}
	for i, want := range palette {
		r, g, b, _ := got.At(i*80+40, 128).RGBA()
		for k, v := range []int{int(r >> 8), int(g >> 8), int(b >> 8)} {
			w := []int{int(want.R), int(want.G), int(want.B)}[k]
			if v < w-10 || v > w+10 {
				t.Fatalf("bar%d channel%d=%d want%d +/-10", i, k, v, w)
			}
		}
	}
}
func TestSSTVUnsupportedModeIsError(t *testing.T) {
	if _, _, err := Encode("Robot36", image.NewRGBA(image.Rect(0, 0, 1, 1)), 48000); err == nil {
		t.Fatal("unsupported mode silently accepted")
	}
}
