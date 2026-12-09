# Decyzja reuse i dystrybucji

Stan: **częściowy materiał lokalny, bez zatwierdzenia release**. Projekt deklaruje GPL-3.0-only; właściciel wybrał zachowanie GPL przy reuse. Nie jest to grant do wkładów o nieustalonym pochodzeniu ani blanket approval dla zależności, zdjęć lub assetów.

## Ustalone lokalnie

- `core/PROVENANCE.json` wiąże 10 plików APRS/CW/SSTV z dokładnymi source SHA z legacy HEAD `9ddfea66f66b7c6b05f95ed18093fa2404712419`, target SHA i wskazanym GPL-3.0-only reuse. `cw/decode.go` jest udokumentowaną pochodną bazowego dev.80: zachowano historyczny baseline target SHA z provenance oraz aktualny target hash dla poprawionego pliku.
- `src/lib/shell/UI-PROVENANCE.json` zapisuje źródłowe SHA dla przeniesionych tokenów i wybranych widoków. Nie wszystkie widoki mają source-to-destination file mapping w tym rejestrze.
- `vendor/ftx/PROVENANCE.md` rozdziela wybrane ft8_lib (MIT), KISS FFT (BSD-3-Clause) i mostek projektu (GPL-3.0-only). Pliki licencji zachowano w `static/licenses/`.
- Trzy zdjęcia atlasu mają publiczne źródła, licencje i target SHA w `reuse-register.json`; dla dwóch źródeł rejestr zawiera tylko zapisany URL/commit lub identyfikator, nie source file SHA. Warunki CC BY 2.0, MIT i GPLv3 są przypisane w `src/lib/ui/atlas-photos.ts`.
- Fonty i wybrane third-party texts mają provenance oraz lokalne teksty licencji. `NOTICE` deklaruje zakres i lokalizacje.

## Granice i blokady

Oświadczenie właściciela z 2026-12-05 obejmuje jego własne wkłady w oba projekty. Nie obejmuje wkładów innych autorów, bibliotek ani mediów third-party; ta pozostała macierz praw i zakresów licencji nadal wymaga dowodów. Wybór GPL nie rozszerza zakresu oświadczenia. LC10 dotyczy osobnego profilu transportowego Pion, nie bieżącego Go/WASM runtime.

`runtime-closure.json` zapisuje aktualne piny package.json/lockfile, hashe istniejących Go WASM artefaktów i zakres budowania FTX. Vite/Rolldown production-client `generateBundle` zebrał 170 modułów z pięciu pakietów third-party: `@sveltejs/kit` 3.4.1 (MIT), `svelte` 5.59.2 (MIT), `devalue` 5.9.4 (MIT), `esm-env` 1.2.2 (MIT), `clsx` 2.1.1 (MIT). Rejestr podaje ścieżki względne wewnątrz pakietu, hashe plików modułów i lokalnych tekstów licencji. Sam graf nie ma jeszcze hashy wygenerowanych chunków ani fingerprintu exact builda. Go SDK/`wasm_exec.js`, Zig/WASI link closure i pełne per-file vendored provenance wymagają osobnego zamknięcia. WASM nie zmienia obowiązków licencyjnych.

Source archive i `third-party-notices.txt` są generowane przez `scripts/package-source.py`, lecz ich istnienie nie dowodzi kompletnego closure. Przed dystrybucją trzeba związać konkretny build, źródła, notices i exact closure. Nie wydawać komponentu, którego źródło, grant lub wymagane attribution pozostaje unresolved. `shine-mp3`, `lamejs` ani dawne zależności nie są przywrócone.

## Decyzja

Zachować GPL-3.0-only dla projektu oraz istniejące notices. Rejestry są użyteczne do dalszego audytu, lecz V02 pozostaje otwarte. Brakujące dowody są jawnie wymienione w `runtime-closure.json`; nie wnioskuje się zgody ani pełnej dystrybuowalności z samego builda, lockfile, lokalnego tekstu licencji lub hashy artefaktów.

## LC09 owner declaration, 2026-12-05

Właściciel oświadczył: „Jestem jedynym posiadaczem praw do własnych wkładów obu projektów”. Zapis dotyczy własnych wkładów w FT-991A WebDeck i Yaesu-FT991a. Wcześniejsza decyzja o zachowaniu GPL-3.0-only przy reuse nadal obowiązuje. To oświadczenie nie obejmuje bibliotek third-party, mediów/assetów third-party ani wkładów innych autorów; ich prawa i obowiązki nadal wymagają osobnego dowodu. Rejestr `reuse-register.json` i `runtime-closure.json` odzwierciedlają ten ograniczony zakres. Nie wnioskuje się z niego kompletności pozostałych licencji ani release closure.
