<script lang="ts">
  import {t} from '../i18n/language.svelte';
  import {atlasRecordText} from '../radio/catalog-i18n';
  import AtlasFront from './AtlasFront.svelte';
  import AtlasRear from './AtlasRear.svelte';
  interface Props {
    selectedId?: string;
    onselect?: (id: string) => void;
  }

  type View = 'front' | 'rear' | 'microphone' | 'accessories';
  interface AtlasEntry {
    id: string;
    record: string;
    aliases: string[];
    label: string;
    view: View;
    hint: string;
    column?: string;
    row?: string;
  }

  let { selectedId, onselect }: Props = $props();
  let localSelectedId = $state('frequency.vfoA.set');
  let view = $state<View>('front');
  const activeId = $derived(selectedId ?? localSelectedId);

  const views: { id: View; label: string }[] = [
    { id: 'front', label: 'Przód' },
    { id: 'rear', label: 'Tył' },
    { id: 'microphone', label: 'Mikrofon' },
    { id: 'accessories', label: 'Akcesoria opcjonalne' }
  ];

  // Original orientation data, not measured radio geometry or live state.
  const entries: AtlasEntry[] = [
  {
    "id": "radio.power",
    "record": "FP01",
    "aliases": ["audio.rx.speakerMuteTemporary"],
    "label": "ON/OFF",
    "view": "front",
    "hint": "Przytrzymanie zmienia zasilanie. Krótkie naciśnięcie chwilowo wycisza głośnik.",
    "column": "1 / span 2",
    "row": "1"
  },
  {
    "id": "port.key",
    "record": "FP02",
    "aliases": [],
    "label": "KEY",
    "view": "front",
    "hint": "Fizyczne wejście klucza CW. Wymaga właściwego trójstykowego wtyku.",
    "column": "1 / span 2",
    "row": "2"
  },
  {
    "id": "port.headphones",
    "record": "FP03",
    "aliases": [],
    "label": "PHONES",
    "view": "front",
    "hint": "Gniazdo słuchawek radia. Nie jest wyjściem audio przeglądarki.",
    "column": "1 / span 2",
    "row": "3"
  },
  {
    "id": "port.microphone",
    "record": "FP04",
    "aliases": [],
    "label": "MIC",
    "view": "front",
    "hint": "Fizyczny mikrofon i jego linie sterowania. To osobny tor od USB audio.",
    "column": "1 / span 2",
    "row": "6"
  },
  {
    "id": "ui.radio.mList",
    "record": "FP05",
    "aliases": ["memory.list.inspect"],
    "label": "F(M-LIST)",
    "view": "front",
    "hint": "Krótko: lista funkcji LCD. Przytrzymanie: przegląd danych pamięci.",
    "column": "9 / span 2",
    "row": "1"
  },
  {
    "id": "ui.radio.menu",
    "record": "FP06",
    "aliases": ["ui.radio.setup"],
    "label": "MENU(SETUP)",
    "view": "front",
    "hint": "Krótko: menu radia. Przytrzymanie: Setup, w tym zegar i teksty CW.",
    "column": "11 / span 2",
    "row": "1"
  },
  {
    "id": "frequency.band.select",
    "record": "FP07",
    "aliases": [],
    "label": "BAND",
    "view": "front",
    "hint": "Otwiera wybór pasma. Wybór w tym atlasie nie przestraja.",
    "column": "9 / span 2",
    "row": "2"
  },
  {
    "id": "radio.mode.select",
    "record": "FP08",
    "aliases": [],
    "label": "MODE",
    "view": "front",
    "hint": "Otwiera wybór modulacji wykonywanej przez FT-991A.",
    "column": "11 / span 2",
    "row": "2"
  },
  {
    "id": "ui.radio.multi",
    "record": "FP09",
    "aliases": [],
    "label": "MULTI",
    "view": "front",
    "hint": "Reguluje funkcję uprzednio wybraną na ekranie radia.",
    "column": "7 / span 2",
    "row": "5"
  },
  {
    "id": "frequency.vfo.copyAToB",
    "record": "FP10",
    "aliases": [],
    "label": "A=B",
    "view": "front",
    "hint": "Kopiuje dane VFO A do B. Nie jest zamianą obu VFO.",
    "column": "5 / span 2",
    "row": "4"
  },
  {
    "id": "frequency.vfo.swap",
    "record": "FP11",
    "aliases": [],
    "label": "A/B",
    "view": "front",
    "hint": "Zamienia dane VFO A i B. Może zmienić efektywną częstotliwość TX.",
    "column": "7 / span 2",
    "row": "4"
  },
  {
    "id": "memory.qmb.store",
    "record": "FP12",
    "aliases": ["memory.qmb.recall"],
    "label": "RCL/STO",
    "view": "front",
    "hint": "Krótko przywołuje QMB; przytrzymanie zapisuje szybką pamięć.",
    "column": "1 / span 2",
    "row": "4"
  },
  {
    "id": "tuner.enable",
    "record": "FP13",
    "aliases": ["tuner.tune"],
    "label": "TUNE",
    "view": "front",
    "hint": "Włączenie tunera i rozpoczęcie strojenia to różne czynności. Strojenie może nadawać.",
    "column": "3 / span 2",
    "row": "4"
  },
  {
    "id": "ui.radio.customShortcut",
    "record": "FP14",
    "aliases": [],
    "label": "C.S",
    "view": "front",
    "hint": "Własny skrót radia do pozycji menu. Nie omija warunków docelowej funkcji.",
    "column": "1 / span 2",
    "row": "5"
  },
  {
    "id": "frequency.txWatch",
    "record": "FP15",
    "aliases": [],
    "label": "TXW",
    "view": "front",
    "hint": "Odsłuch częstotliwości nadawania podczas split, gdy przycisk jest trzymany.",
    "column": "3 / span 2",
    "row": "5"
  },
  {
    "id": "frequency.vfoA.set",
    "record": "FP16",
    "aliases": [],
    "label": "Main Tuning Dial",
    "view": "front",
    "hint": "Główne strojenie VFO A. Krok zależy od trybu i FAST.",
    "column": "9 / span 4",
    "row": "3 / span 3"
  },
  {
    "id": "frequency.fastStep",
    "record": "FP17",
    "aliases": [],
    "label": "FAST",
    "view": "front",
    "hint": "Przyspiesza strojenie. Nie jest blokadą ani poleceniem TX.",
    "column": "9 / span 2",
    "row": "6"
  },
  {
    "id": "frequency.mainDialLock",
    "record": "FP18",
    "aliases": [],
    "label": "LOCK",
    "view": "front",
    "hint": "Blokuje główne pokrętło. Nie jest globalną blokadą nadawania.",
    "column": "11 / span 2",
    "row": "6"
  },
  {
    "id": "frequency.clarifier.enable",
    "record": "FP19",
    "aliases": ["frequency.clarifier.clear"],
    "label": "CLAR",
    "view": "front",
    "hint": "Clarifier ma osobny cel RX/TX i offset. Przytrzymanie zeruje offset.",
    "column": "5 / span 2",
    "row": "5"
  },
  {
    "id": "memory.vfoToggle",
    "record": "FP20",
    "aliases": [],
    "label": "V/M",
    "view": "front",
    "hint": "Przełącza kontekst VFO/pamięć. Nie kopiuje danych pamięci.",
    "column": "7 / span 2",
    "row": "7"
  },
  {
    "id": "memory.vfoAToMemory",
    "record": "FP21",
    "aliases": ["memory.inspect"],
    "label": "A▶M",
    "view": "front",
    "hint": "Krótko sprawdza pamięć; przytrzymanie może nadpisać wybrany kanał.",
    "column": "9 / span 2",
    "row": "7"
  },
  {
    "id": "frequency.split.enable",
    "record": "FP22",
    "aliases": ["frequency.split.quick"],
    "label": "SPLIT",
    "view": "front",
    "hint": "Rozdziela częstotliwości RX/TX. Przytrzymanie przygotowuje Quick Split.",
    "column": "11 / span 2",
    "row": "7"
  },
  {
    "id": "frequency.vfoB.set",
    "record": "FP23",
    "aliases": ["frequency.clarifier.offset"],
    "label": "CLAR/VFO-B",
    "view": "front",
    "hint": "Zależnie od kontekstu zmienia clarifier albo częstotliwość VFO B.",
    "column": "5 / span 2",
    "row": "7"
  },
  {
    "id": "audio.rx.rfGain",
    "record": "FP24",
    "aliases": [],
    "label": "RF GAIN",
    "view": "front",
    "hint": "Wzmocnienie RF/IF odbiornika. To inne ustawienie niż głośność audio.",
    "column": "1 / span 2",
    "row": "7"
  },
  {
    "id": "audio.rx.rigGain",
    "record": "FP25",
    "aliases": [],
    "label": "AF GAIN",
    "view": "front",
    "hint": "Głośność odsłuchu radia. Nie potwierdza poziomu USB ani browser output.",
    "column": "3 / span 2",
    "row": "7"
  },
  {
    "id": "port.ground",
    "record": "FP26",
    "aliases": [],
    "label": "GND",
    "view": "rear",
    "hint": "Zacisk masy stanowiska. W atlasie można wyłącznie przeczytać opis."
  },
  {
    "id": "port.antennaVhfUhf",
    "record": "FP27",
    "aliases": [],
    "label": "ANT 144/430 MHz",
    "view": "rear",
    "hint": "Złącze antenowe VHF/UHF, oddzielne od HF/50 MHz."
  },
  {
    "id": "port.data",
    "record": "FP28",
    "aliases": [],
    "label": "RTTY/DATA",
    "view": "rear",
    "hint": "Port danych, PTT i SHIFT. Docelowe połączenie aplikacji pozostaje USB."
  },
  {
    "id": "port.tunerLinear",
    "record": "FP29",
    "aliases": [],
    "label": "TUN/LIN",
    "view": "rear",
    "hint": "Złącze opcjonalnego tunera lub wzmacniacza. Nie jest wymagane przez aplikację."
  },
  {
    "id": "port.gpsCat",
    "record": "FP30",
    "aliases": [],
    "label": "GPS/CAT",
    "view": "rear",
    "hint": "Fizyczny port RS-232 CAT lub GPS. Nie jest złączem USB ani UART TTL."
  },
  {
    "id": "port.dcPower",
    "record": "FP31",
    "aliases": [],
    "label": "DC IN",
    "view": "rear",
    "hint": "Wejście zasilania radia. Stan programu nie potwierdza jakości zasilania."
  },
  {
    "id": "port.usb",
    "record": "FP32",
    "aliases": [],
    "label": "USB",
    "view": "rear",
    "hint": "Docelowe połączenie CAT i audio. Samo wybranie opisu nie otwiera portu."
  },
  {
    "id": "port.externalSpeaker",
    "record": "FP33",
    "aliases": [],
    "label": "EXT SPKR",
    "view": "rear",
    "hint": "Wyjście głośnika radia. Nie jest selektorem urządzenia przeglądarki."
  },
  {
    "id": "port.remoteAlc",
    "record": "FP34",
    "aliases": [],
    "label": "REM/ALC",
    "view": "rear",
    "hint": "Wejście pilota FH-2 lub ALC. Akcesorium nie jest wymaganym watchdogiem."
  },
  {
    "id": "port.antennaHf50",
    "record": "FP35",
    "aliases": [],
    "label": "ANT HF/50 MHz",
    "view": "rear",
    "hint": "Złącze antenowe HF/50 MHz. TUNE i sweep wymagają właściwego obciążenia."
  },
  {
    "id": "port.coolingFan",
    "record": "FP36",
    "aliases": [],
    "label": "Cooling fan",
    "view": "rear",
    "hint": "Wentylator radia. Nie zakładamy zdalnej regulacji ani odczytu sprawności."
  },
  {
    "id": "microphone.ptt",
    "record": "FP37",
    "aliases": [],
    "label": "MH-31A8J PTT",
    "view": "microphone",
    "hint": "Fizyczne PTT mikrofonu. W trybie skanowania może zatrzymywać skan bez emisji."
  },
  {
    "id": "microphone.down",
    "record": "FP38",
    "aliases": [],
    "label": "MH-31A8J DWN",
    "view": "microphone",
    "hint": "Strojenie w dół; przytrzymanie może rozpocząć skan."
  },
  {
    "id": "microphone.fast",
    "record": "FP39",
    "aliases": [],
    "label": "MH-31A8J FST",
    "view": "microphone",
    "hint": "Szybsze kroki strojenia przyciskami mikrofonu."
  },
  {
    "id": "microphone.up",
    "record": "FP40",
    "aliases": [],
    "label": "MH-31A8J UP",
    "view": "microphone",
    "hint": "Strojenie w górę; przytrzymanie może rozpocząć skan."
  },
  {
    "id": "microphone.element",
    "record": "FP41",
    "aliases": [],
    "label": "MH-31A8J Microphone element",
    "view": "microphone",
    "hint": "Fizyczny przetwornik mikrofonu. Nie jest to browser getUserMedia."
  },
  {
    "id": "microphone.tone",
    "record": "FP42",
    "aliases": [],
    "label": "MH-31A8J TONE selector",
    "view": "microphone",
    "hint": "Barwa mikrofonu. Nie mylić z tonem CTCSS przemiennika."
  },
  {
    "id": "microphone.optional.1",
    "record": "FP43",
    "aliases": [],
    "label": "MH-36E8J DWN",
    "view": "accessories",
    "hint": "Przycisk w dół opcjonalnego mikrofonu; możliwy start skanowania."
  },
  {
    "id": "microphone.optional.2",
    "record": "FP44",
    "aliases": [],
    "label": "MH-36E8J UP",
    "view": "accessories",
    "hint": "Przycisk w górę opcjonalnego mikrofonu; możliwy start skanowania."
  },
  {
    "id": "microphone.optional.3",
    "record": "FP45",
    "aliases": [],
    "label": "MH-36E8J Microphone element",
    "view": "accessories",
    "hint": "Przetwornik opcjonalnego mikrofonu. Nie zmienia wyboru USB audio."
  },
  {
    "id": "microphone.optional.4",
    "record": "FP46",
    "aliases": [],
    "label": "MH-36E8J DTMF indicator",
    "view": "accessories",
    "hint": "Wskaźnik DTMF mikrofonu. Nie jest zdalnym potwierdzeniem RF."
  },
  {
    "id": "microphone.optional.5",
    "record": "FP47",
    "aliases": [],
    "label": "MH-36E8J PTT",
    "view": "accessories",
    "hint": "Fizyczna droga PTT opcjonalnego mikrofonu."
  },
  {
    "id": "microphone.optional.6",
    "record": "FP48",
    "aliases": [],
    "label": "MH-36E8J DTMF keypad",
    "view": "accessories",
    "hint": "Wysyłanie DTMF przy PTT. To emisja, a nie wpisywanie tekstu."
  },
  {
    "id": "microphone.optional.7",
    "record": "FP49",
    "aliases": [],
    "label": "MH-36E8J LOCK",
    "view": "accessories",
    "hint": "Blokada przycisków mikrofonu. Nie oznacza TX inhibit."
  },
  {
    "id": "microphone.optional.8",
    "record": "FP50",
    "aliases": [],
    "label": "MH-36E8J LAMP",
    "view": "accessories",
    "hint": "Podświetlenie klawiatury mikrofonu."
  },
  {
    "id": "microphone.optional.9",
    "record": "FP51",
    "aliases": [],
    "label": "MH-36E8J A",
    "view": "accessories",
    "hint": "Działanie przycisku A pozostaje niepotwierdzone w dostępnej ekstrakcji instrukcji."
  },
  {
    "id": "microphone.optional.10",
    "record": "FP52",
    "aliases": [],
    "label": "MH-36E8J B",
    "view": "accessories",
    "hint": "Według instrukcji przycisk B nie ma funkcji dla FT-991A."
  },
  {
    "id": "remote.fh2.1",
    "record": "FP53",
    "aliases": [],
    "label": "FH-2 1-5",
    "view": "accessories",
    "hint": "Wybór pamięci voice/CW. Odtwarzanie może nadawać zależnie od kontekstu."
  },
  {
    "id": "remote.fh2.2",
    "record": "FP54",
    "aliases": [],
    "label": "FH-2 Cursor",
    "view": "accessories",
    "hint": "Kursor w edycji; poza edycją może przestrajać radio."
  },
  {
    "id": "remote.fh2.3",
    "record": "FP55",
    "aliases": [],
    "label": "FH-2 P/B",
    "view": "accessories",
    "hint": "W edycji tekstu wstawia spację. Innych znaczeń nie zgadujemy."
  },
  {
    "id": "remote.fh2.4",
    "record": "FP56",
    "aliases": [],
    "label": "FH-2 LOCK",
    "view": "accessories",
    "hint": "Blokada klawiszy FH-2. Nie jest awaryjnym STOP."
  },
  {
    "id": "remote.fh2.5",
    "record": "FP57",
    "aliases": [],
    "label": "FH-2 MEM",
    "view": "accessories",
    "hint": "Przygotowanie zapisu pamięci voice/CW."
  },
  {
    "id": "remote.fh2.6",
    "record": "FP58",
    "aliases": [],
    "label": "FH-2 DEC",
    "view": "accessories",
    "hint": "Zmniejsza numer konkursowy CW. Nie kasuje kanału pamięci."
  }
];

  const selected = $derived(entries.find((entry) => entry.id === activeId || entry.aliases.includes(activeId)));
  const visibleEntries = $derived(entries.filter((entry) => entry.view === view));

  $effect(() => {
    if (selected) view = selected.view;
  });

  function pickPanel(id: string) {
    if (id.startsWith('EX')) onselect?.(id);
    else select(id);
  }

  function select(id: string): void {
    if (!entries.some((entry) => entry.id === id)) return;
    localSelectedId = id;
    onselect?.(id);
  }
</script>

<section class="atlas" aria-label="Atlas fizycznego FT-991A">
  <header class="atlas-heading">
    <div>
      <p class="eyebrow">{t("ATLAS RADIA")}</p>
      <h2>{t("Znajdź funkcję na FT-991A")}</h2>
    </div>

  </header>
  <p class="disclaimer">{t('Najedź na przycisk lub gniazdo, dotknij go albo wybierz z listy.')}</p>

  <nav class="view-picker" aria-label={t('Część radia')}>
    {#each views as item (item.id)}
      <button type="button" aria-pressed={view === item.id} onclick={() => { view = item.id; }}>{t(item.label)}</button>
    {/each}
  </nav>

  {#if view === 'front'}
    <AtlasFront entries={visibleEntries} selected={selected?.id} onselect={pickPanel}/>
  {:else if view === 'rear'}
    <AtlasRear entries={visibleEntries} selected={selected?.id} onselect={pickPanel}/>
  {:else}
    <div class="schematic">
      {#each visibleEntries as entry (entry.record)}
        <button type="button" class:selected={selected?.id === entry.id} aria-pressed={selected?.id === entry.id}
          aria-label={`${t('Pokaż opis')}: ${atlasRecordText(entry.label)}`} title={atlasRecordText(entry.hint)} onclick={() => select(entry.id)}>
          <span class="reference">{entry.record}</span>{atlasRecordText(entry.label)}
        </button>
      {/each}
    </div>
  {/if}

  <label class="text-picker">
    <span>{t('Wybierz z listy tekstowej')}</span>
    <select value={selected?.id ?? ''} onchange={(event) => select(event.currentTarget.value)}>
      <option value="" disabled>{t('Wybierz element radia')}</option>
      {#each views as group (group.id)}
        <optgroup label={t(group.label)}>
          {#each entries.filter((entry) => entry.view === group.id) as entry (entry.record)}
            <option value={entry.id}>{atlasRecordText(entry.label)} ({entry.record})</option>
          {/each}
        </optgroup>
      {/each}
    </select>
  </label>

  <div class="selection" aria-live="polite" aria-atomic="true">
    {#if selected}
      <p class="eyebrow">{t('WYBRANY ELEMENT')} / {selected.record}</p>
      <h3>{atlasRecordText(selected.label)}</h3>
      <p>{atlasRecordText(selected.hint)}</p>
    {:else}
      <h3>{t('Brak bezpośredniego elementu na tym schemacie')}</h3>
      <p>{t('Funkcja może znajdować się w menu LCD lub należeć do aplikacji. Nie przypisujemy jej zgadywanego przycisku.')}</p>
    {/if}
  </div>
  <p class="readback-note">{t("Opis i wybór nie są odczytem urządzenia. Stan, warunki dostępu i wynik zmiany pokazuje karta funkcji.")}</p>
</section>

<style>
  .atlas { color: var(--text-1); background: transparent; border: 0; border-radius: 4px; padding: 0; }
  .atlas-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; flex-wrap: wrap; }
  .eyebrow { color: var(--text-2); font-size: 0.7rem; font-weight: 700; letter-spacing: 0.12em; margin: 0 0 0.5rem; }
  h2 { font-size: 16px; margin: 0; }
  .disclaimer, .readback-note { color: var(--text-3); font-size: 0.82rem; line-height: 1.6; }
  .view-picker { display: flex; flex-wrap: wrap; gap: 0.5rem; margin: 1rem 0; }
  button, select { font: inherit; color: inherit; }
  button { cursor: pointer; }
  .view-picker button { min-height: 44px; padding: 0.55rem 0.8rem; border: 1px solid #52687f; background: var(--bg-panel-2); border-radius: 4px; }
  .view-picker button[aria-pressed='true'] { border-color: var(--rx-dim); box-shadow: inset 0 -2px var(--rx); background: var(--rx-wash); }
  .schematic { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 0.6rem; padding: 0.9rem; }
  .schematic button { min-height: 52px; border: 1px solid #657287; border-radius: 0.4rem; background: #202a36; padding: 0.5rem; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.25rem; text-align: center; font-size: 0.75rem; font-weight: 700; }
  .reference { color: #b2c1d2; font-size: 0.6rem; letter-spacing: 0.05em; }
  .schematic button.selected { border-color: var(--rx); background: var(--rx-wash); box-shadow: inset 0 0 0 1px var(--rx); }
  .schematic button.selected::after { content: 'WYBRANE'; font-size: 0.55rem; letter-spacing: 0.06em; }
  button:hover { background: #2d4356; }
  button:focus-visible, select:focus-visible { outline: 2px solid var(--rx); outline-offset: 3px; }
  .text-picker { display: grid; gap: 0.45rem; margin: 1rem 0; font-size: 0.85rem; font-weight: 600; }
  select { width: 100%; min-height: 44px; border: 1px solid #6b7f95; background: #172635; border-radius: 0.4rem; padding: 0.6rem; }
  .selection { border-left: 3px solid #91d7df; background: #192b39; padding: 1rem; border-radius: 0 0.5rem 0.5rem 0; }
  .selection h3 { font-size: 1.1rem; margin: 0 0 0.4rem; }
  .selection p:last-child { margin-bottom: 0; line-height: 1.6; }
  .readback-note { margin-bottom: 0; }
  @media (prefers-reduced-motion: reduce) { * { scroll-behavior: auto; } }
</style>
