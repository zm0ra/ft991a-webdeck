# Rdzeń modemów Go/WASM

Samowystarczalny moduł `ft991a-webdeck/core`, Go1.26.2, zero zewnętrznych modułów i zero cgo. Własność/licencja: GPL-3.0-only według decyzji właściciela. Pochodzenie konkretnych plików i ich SHA są w `PROVENANCE.json`. Nie importuje starego checkoutu, registry, serwera, serial ani audio urządzeń. Zachowane komentarze źródłowe mogą opisywać historyczny registry/Source; nie oznacza to zależności nowego modułu.

## Co działa lokalnie

- APRS: AX.25 UI, HDLC/FCS/bit stuffing/NRZI i Bell202 AFSK1200, RX oraz generowanie PCM. Pięć czystych plików algorytmów, cienki adapter stanowego odbiornika. Brak timera beacona i brak kluczowania.
- CW: dwa pliki dekodera i Morse, stanowy RX po blokach. Encode zwraca jawne UNSUPPORTED_ACTION. Radiowe KM/KY to osobny kontroler TypeScript, nie ten modem.
- SSTV: trzy pliki algorytmów, Martin M1 i Scottie S1. PNG wejściowy jest skalowany przez istniejący encoder; wynik to PCM. RX gromadzi próbki i dekoduje po finish, nie udaje dekodera obrazu działającego na żywo.

Dowód: 21 testów Go, 6 testów granicy workera i 7 przypadków wykonanych na rzeczywistym produkcyjnym WASM w Node. Obejmuje pełny APRS roundtrip, niezależne bajty AX.25 i FCS, CW CQ, kolorowy Martin M1 oraz jawne odmowy. Szczegóły i historie RED w `evidence/summary.json` oraz logach. Żadnego radia, mikrofonu, audio output lub innego rzeczywistego urządzenia nie otwierano.

## Komendy

Z katalogu głównego projektu:

```sh
node scripts/build-modem.mjs
node core/evidence/wasm-runtime.mjs
pnpm exec vitest run tests/unit/modem-bridge.test.ts
```

Testy Go uruchamiać z `core`:

```sh
GOTOOLCHAIN=local GOWORK=off GOPROXY=off CGO_ENABLED=0 go test ./...
```

Build generuje `static/wasm/modem.wasm`, `wasm_exec.js`, `GO-LICENSE.txt` i manifest SHA. Runtime pochodzi z tego samego GOROOT co kompilator. Homebrew umieszcza LICENSE o jeden poziom nad GOROOT; skrypt sprawdza tę lokalizację tej samej instalacji dopiero po braku GOROOT/LICENSE, a wybraną lokalizację zapisuje względnie w manifeście. Nie pobiera zależności i nie korzysta z TinyGo/emcc.

## ABI1 i Worker

Typy: `src/workers/modem.worker.ts`. Najpierw jawny reset z epoch/generation. Każde żądanie ma `abiVersion:1`, `requestId`, `operationId`, `epoch`, bezpieczną całkowitą `generation`, `mode`, `action`, `rate:48000`. Akcje: reset, encode, start, push, finish, cancel. Pojedyncza sesja stream ma stałe operationId; każdy request ma własny requestId. Encode dostaje nowe operationId. Zakończone/anulowane ID są tombstone do jawnego resetu kontekstu.

Worker przyjmuje `pcm:Int16Array` albo `bytes:Uint8Array`, nigdy oba. PCM przechodzi binarnym little-endian S16LE przez jeden mostek Go, nie przez JSON liczb. JSON przenosi tylko nagłówek. Odpowiedź powtarza tożsamość i ma ok/status; encoded zwraca format pcm-s16le, samples, rate i pcm. Obraz ma format png i bytes. Błąd ma ok:false/status:error/error.code/message. Brak sygnału SSTV to jawne no-signal, nie unsupported ukryte jako pusty sukces.

Push wymaga sampleIndex i rate. Skok indeksu bez gap jest odmową; indeks wstecz jest odmową. Gap resetuje CW/APRS, a SSTV wypełnia ograniczoną lukę zerami i oznacza partial. Te zasady nie potwierdzają jakości utraconych danych.

## Budżety i granice

- TNC2 do 2048 bajtów UTF8, blok do 32768 próbek, PNG do 8 MiB i 4 Mpixels.
- Najwyżej 3 aktywne sesje i 256 operationIds na kontekst, potem potrzebny jawny reset.
- Bufor SSTV do 150 sekund przy 48000 Hz; to budżet aplikacji, nie wartość zaakceptowana dla FT-991A.
- Nieukończona ramka APRS nie przechowuje ponad 32768 bitów HDLC i odbiornik odzyskuje następną poprawną ramkę.
- Brak automatycznego resamplingu, odtwarzania, rearm lub wysłania danych do radia.

Anulowanie podczas asynchronicznej inicjalizacji jest sprawdzane przed dispatch i publikacją wyniku. Synchroniczny już wykonywany WASM nie obsłuży kolejnej wiadomości cancel, dopóki nie wróci. Kod głównego wątku nadal musi odrzucić przestarzałą odpowiedź lub zakończyć workera. Cancel/terminate nie są fizycznym RF STOP i nie przechodzą sprzętowej bramki TX. Wydajność, jitter, pamięć długiej sesji i integracja WebAudio wymagają osobnych pomiarów; sama liczba lokalnych PASS ich nie potwierdza.
