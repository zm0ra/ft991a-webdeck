# FT8/FT4

The ft8, fft and common directories are selected files from kgoba/ft8_lib as
vendored by Yaesu-FT991a at 9ddfea66f66b7c6b05f95ed18093fa2404712419.
The GFSK synthesis routines in gfsk.inc come from demo/gen_ft8.c in that snapshot.
The FT8 library declares MIT (see LICENSE), and KISS FFT declares BSD-3-Clause
(see static/licenses/kissfft-BSD-3-Clause.txt). The project-specific bridge
and loader are GPL-3.0-only. The target is a separate WASI reactor with memory
local to the browser worker. No host audio, serial, network or filesystem
access is needed by the reactor.

WebDeck keeps a two-symbol analysis window when padding the FFT and adds an
optional FT4 soft metric in the vendored decoder. The interference cancellation
and bounded recovery passes are implemented in the WebDeck bridge.

The optional quadrature output reuses the vendored GFSK generator. Coherent
subtraction and bounded ordered-statistics decoding are WebDeck additions.
