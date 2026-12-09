<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { onDestroy } from 'svelte';
  import Card from './SettingsCard.svelte';
  import MaidenheadMap from './MaidenheadMap.svelte';
  import { CTCSS_TONES_HZ, DCS_CODES } from '../cat/state-codec';
  import { canonicalExReadValue, getExDescriptor } from '../cat/ex-profile';
  import { readDevicePreference, saveDevicePreference } from '../platform/device-preferences';
  import type { RadioSession } from '../radio/session';
  import type { ExReading, RadioSnapshot } from '../radio/session-types';

  let { section, radio, session }: { section: string; radio: RadioSnapshot; session: RadioSession | null } = $props();
  const names: Record<string, string> = { 'Date/Time':'Stanowisko i czas', Encoder:'Koder tonów', 'TX EQ':'Korektor TX', 'Semi-REV':'Czy słyszysz rozmówcę bezpośrednio? (Semi-REV)' };
  const processors = [{ key:'microphoneEq', label:'Korektor mikrofonu' }, { key:'speechProcessor', label:'Procesor mowy' }] as const;
  const toneModes = [{ value:'OFF', label:'Wyłączony' }, { value:'TONE', label:'Ton CTCSS przy nadawaniu' }, { value:'TSQL', label:'CTCSS na nadawaniu i odbiorze' }, { value:'DCS', label:'DCS na nadawaniu i odbiorze' }, { value:'DCS-ENC', label:'DCS przy nadawaniu' }];
  import EqAudition from './EqAudition.svelte';
  import { previewBand } from '../audio/eq-reference';
  let eqDetails = $state(false);
  let showBands = $state(false);
  let eqBank = $state(119);
  const example = ['03','+06','02','04','-08','02','07','+08','02'];
  let auditionDraft = $state<Record<number,string>>({});
  function eqRaw(n:number) {
    const read = known(n);
    return drafts[n]?.raw ?? (read ? canonicalExReadValue(n,read.raw) : null) ?? auditionDraft[n] ?? example[(n-119)%9];
  }
  const auditionBands = $derived([0,1,2].map(b => previewBand(eqBank+3*b,eqRaw)));
  const eqNumbers = [110, ...Array.from({ length:18 }, (_, i) => 119 + i)];
  const offsets = [82, 83];
  let busy = $state(false);
  let feedback = $state('');
  let failure = $state(false);
  let active = true;
  onDestroy(() => { active = false; });
  let callsign = $state(readDevicePreference('station.callsign').toUpperCase());
  let locator = $state(readDevicePreference('station.locator').toUpperCase());
  let drafts = $state<Record<number, { raw:string; before:string }>>({});
  const ready = $derived(!!session && radio.status === 'ready' && radio.manualTx.phase === 'idle' && !busy);
  const writable = $derived(ready && radio.tx?.value === false && radio.vox?.value === false);
  const canTone = $derived(writable && ['FM','FM-N','C4FM'].includes(radio.mode?.value ?? ''));
  const clock = $derived(radio.status === 'ready' && radio.radioClock?.epoch === radio.epoch ? radio.radioClock.value : undefined);

  async function run(action: (control:RadioSession) => Promise<void>, success: string) {
    if (!session || busy) return;
    busy = true;
    feedback = '';
    failure = false;
    try {
      await action(session);
      if (active) feedback = success;
    } catch (error) {
      if (active) { failure = true; feedback = error instanceof Error ? error.message : 'Operacja CAT nie powiodła się.'; }
    } finally { if (active) busy = false; }
  }

  function storeLocal(key:string, value:string) {
    saveDevicePreference(key, value);
    if (readDevicePreference(key) !== value) throw new Error('Przeglądarka nie zapisała ustawień.');
  }

  function saveStation() {
    try {
      callsign = callsign.trim().toUpperCase();
      locator = locator.trim().toUpperCase();
      if (callsign && !/^[A-Z0-9]+(?:\/[A-Z0-9]+)*$/.test(callsign)) throw new Error('Znak może zawierać litery, cyfry i ukośnik.');
      if (locator && !/^[A-R]{2}[0-9]{2}(?:[A-X]{2}(?:[0-9]{2})?)?$/.test(locator)) throw new Error('Wpisz lokator Maidenhead, np. JO90AA.');
      storeLocal('station.callsign', callsign); storeLocal('station.locator', locator);
      window.dispatchEvent(new Event('webdeck:station-profile'));
      failure = false; feedback = 'Zapisano dane stanowiska w tej przeglądarce.';
    } catch (error) { failure = true; feedback = String(error instanceof Error ? error.message : error); }
  }

  function known(n:number): ExReading | undefined {
    const read = radio.ex[n];
    return radio.status === 'ready' && read?.epoch === radio.epoch && ['read', 'confirmed', 'mismatch'].includes(read.status) &&
      canonicalExReadValue(n, read.raw) !== null ? read : undefined;
  }

  function setDraft(n:number, raw:string) {
    const before = known(n);
    if (!before) return;
    if (raw === canonicalExReadValue(n, before.raw)) delete drafts[n];
    else drafts[n] = { raw, before: drafts[n]?.before ?? before.raw };
  }

  async function readSettings(control:RadioSession, numbers:number[]) {
    for (const n of numbers) {
      if (!active) return;
      await control.readEx(n);
    }
  }

  async function writeDrafts(control:RadioSession) {
    for (const [id, draft] of Object.entries(drafts)) {
      if (!active) return;
      const result = await control.writeEx(Number(id), draft.raw, draft.before);
      if (result.status !== 'confirmed') throw new Error('EX' + id + ': zapis niepotwierdzony. Pozostałe zmiany czekają.');
      delete drafts[Number(id)];
    }
  }

  const presetKey = 'settings.eq.preset.v1';
  function preset(save:boolean) {
    try {
      if (save) {
        const entries = eqNumbers.filter(n => getExDescriptor(n)?.writable).map(n => [n, drafts[n]?.raw ?? canonicalExReadValue(n, known(n)?.raw ?? '')]);
        if (entries.some(([,raw]) => typeof raw !== 'string')) throw new Error('Odczytaj cały korektor przed zapisaniem profilu.');
        storeLocal(presetKey, JSON.stringify(Object.fromEntries(entries)));
      } else {
        const stored = JSON.parse(readDevicePreference(presetKey) || 'null');
        if (!stored || typeof stored !== 'object') throw new Error('Brak zapisanego profilu korektora.');
        const incoming:Record<number, { raw:string; before:string }> = {};
        for (const n of eqNumbers.filter(n => getExDescriptor(n)?.writable)) {
          const value:unknown = stored[n];
          const before = known(n);
          if (!before || typeof value !== 'string' || !getExDescriptor(n)?.choices?.some(c => c.value === value && (!c.readOnly || canonicalExReadValue(n,before.raw) === value))) throw new Error('Odczytaj korektor i sprawdź zgodność profilu.');
          if (canonicalExReadValue(n,before.raw) !== value) incoming[n] = { raw:value, before:before.raw };
        }
        drafts = incoming;
      }
      failure = false; feedback = save ? 'Zapisano lokalny profil korektora.' : 'Wczytano profil do edycji.';
    } catch (error) { failure = true; feedback = error instanceof Error ? error.message : 'Błąd profilu.'; }
  }

  async function writeTone(key:'toneMode'|'ctcssHz'|'dcsCode', field:HTMLSelectElement) {
    const current = radio[key];
    if (!current || current.epoch !== radio.epoch) return;
    const text = field.value;
    field.value = String(current.value);
    await run(control => control.setControl(key, key === 'ctcssHz' ? Number(text) : text, current.value), 'Potwierdzono ustawienie tonów odczytem CAT.');
  }

  function currentTone(key:'toneMode'|'ctcssHz'|'dcsCode') {
    const observed = radio[key];
    return radio.status === 'ready' && observed?.epoch === radio.epoch ? observed.value : undefined;
  }
</script>

{#snippet exSelect(n:number)}
  {@const d = getExDescriptor(n)}
  {@const read = known(n)}
  {#if d}
    <label>{d.id} {d.label}
      <select aria-label={d.id + ' ' + d.label} value={drafts[n]?.raw ?? (read ? canonicalExReadValue(n,read.raw) : '')}
        disabled={!writable || !read || !d.writable} onchange={event => setDraft(n,event.currentTarget.value)}>
        {#if !read}<option value="">{t("Brak odczytu")}</option>{/if}
        {#if read && !d.choices?.some(c => c.value === canonicalExReadValue(n,read.raw))}<option disabled value={canonicalExReadValue(n,read.raw)}>RAW {read.raw}</option>{/if}
        {#each d.choices ?? [] as choice}<option value={choice.value} disabled={choice.readOnly}>{choice.label}</option>{/each}
      </select>
    </label>
  {/if}
{/snippet}

<Card title={names[section] ?? section}>
  <div class="tools">
    {#if section === 'Date/Time'}
      <p class="save-model">{t("Dane stanowiska zapisujesz lokalnie. Zegar radia zmienia dopiero przycisk Ustaw czas komputera.")}</p>
      <dl><dt>{t("Ostatni odczyt zegara UTC")}</dt><dd>{clock ? clock.date + ' ' + clock.time : t("Brak odczytu")}</dd>
        <dt>{t("Strefa radia")}</dt><dd>{clock ? 'UTC' + clock.zone : t("Brak odczytu")}</dd></dl>
      <div class="actions">
        <button disabled={!ready} onclick={() => run(async c => { await c.readClock(); }, 'Odczytano zegar radia.')}>Odczytaj zegar</button>
        <button disabled={!writable} onclick={() => run(c => c.syncClock(), 'Radio potwierdziło datę, czas UTC i strefę.')}>{t("Ustaw czas komputera")}</button>
      </div>
      <fieldset><legend>{t("Stanowisko w tej przeglądarce")}</legend><div class="fields">
        <label>{t("Znak wywoławczy")}<input maxlength="20" autocapitalize="characters" spellcheck="false" bind:value={() => callsign, v => callsign = v.toUpperCase()} /></label>
        <label>Lokator Maidenhead<input maxlength="8" autocapitalize="characters" spellcheck="false" bind:value={() => locator, v => locator = v.toUpperCase()} /></label>
      </div>{#key locator}<MaidenheadMap value={locator} onpick={v=>locator=v}/>{/key}<button onclick={saveStation}>{t("Zapisz dane stanowiska")}</button></fieldset>
    {:else if section === 'Encoder'}
      <p class="save-model">{t("Zapis od razu: wybór tonu lub kodu wysyła nastawę do radia. Wynik potwierdza odczyt CAT.")}</p>
      <button disabled={!ready} onclick={() => run(async c => {
        for (const key of ['toneMode','ctcssHz','dcsCode'] as const) { if (!active) return; await c.readControl(key); }
      }, 'Odczytano koder tonów.')}>Odczytaj koder</button>
      <div class="fields">
        <label>{t("Tryb kodera")}<select value={currentTone('toneMode') ?? ''} disabled={!canTone || currentTone('toneMode') === undefined} onchange={e => writeTone('toneMode',e.currentTarget)}>
          {#if currentTone('toneMode') === undefined}<option value="">{t("Brak odczytu")}</option>{/if}
          {#each toneModes as mode}<option value={mode.value}>{mode.label}</option>{/each}
        </select></label>
        <label>Ton CTCSS (Hz)<select value={String(currentTone('ctcssHz') ?? '')} disabled={!canTone || currentTone('ctcssHz') === undefined} onchange={e => writeTone('ctcssHz',e.currentTarget)}>
          {#if currentTone('ctcssHz') === undefined}<option value="">{t("Brak odczytu")}</option>{/if}
          {#each CTCSS_TONES_HZ as t}<option value={String(t)}>{t.toFixed(1)}</option>{/each}
        </select></label>
        <label>Kod DCS<select value={currentTone('dcsCode') ?? ''} disabled={!canTone || currentTone('dcsCode') === undefined} onchange={e => writeTone('dcsCode',e.currentTarget)}>
          {#if currentTone('dcsCode') === undefined}<option value="">{t("Brak odczytu")}</option>{/if}
          {#each DCS_CODES as code}<option value={code}>{code}</option>{/each}
        </select></label>
      </div>
      <p>{t("Wybór na liście zapisuje nastawę w radiu. Radio ma wspólny ton CTCSS dla nadawania i odbioru.")}</p>
    {:else if section === 'TX EQ'}
      <p class="save-model">{known(eqBank) ? t("Szkic: pasma korektora zapiszesz przyciskiem Zapisz zmiany w radiu. Przełączniki korektora i procesora zapisują się od razu.") : t("Odsłuch lokalny. Odczytaj korektor, aby edytować nastawy radia.")}</p>
      <div class="actions">
        <button class="eq-toggle" aria-expanded={eqDetails} onclick={()=>eqDetails=!eqDetails}>{eqDetails ? t("Pasma i odsłuch") : t("Radio i profile")}</button>
        {#if !eqDetails}<button class="bands-toggle" aria-expanded={showBands} onclick={() => showBands = !showBands}>Pasma korektora</button>{/if}
        <button class="eq-extra" class:visible={eqDetails} disabled={!ready} onclick={() => run(async c => {
          for (const item of processors) { if (!active) return; await c.readProcessor(item.key); }
          await readSettings(c,eqNumbers);
        }, 'Odczytano korektor i procesor.')}>Odczytaj korektor</button>
        <button class="eq-extra" class:visible={eqDetails} disabled={!writable || !Object.keys(drafts).length} onclick={() => run(writeDrafts,'Radio potwierdziło zmiany korektora.')}>{t("Zapisz zmiany w radiu")}</button>
      </div>
      <div class="fields eq-extra" class:visible={eqDetails}>{#each processors as item}
        {@const value = radio.status === 'ready' && radio[item.key]?.epoch === radio.epoch ? radio[item.key]?.value : undefined}
        <label>{item.label}<select aria-label={item.label} value={value === undefined ? '' : String(value)} disabled={!writable || value === undefined} onchange={e => {
          const enabled = e.currentTarget.value === 'true'; e.currentTarget.value = String(value); if (value !== undefined) void run(c => c.setProcessor(item.key,enabled,value), 'Radio potwierdziło przełączenie.');
        }}>{#if value === undefined}<option value="">{t("Brak odczytu")}</option>{/if}<option value="false">{t("Wyłączony")}</option><option value="true">{t("Włączony")}</option></select></label>
      {/each}{@render exSelect(110)}</div>
      <div class="eq-panel" class:collapsed={eqDetails} class:show-bands={showBands}>
        <label class="bank">Bank nastaw<select aria-label="Bank nastaw korektora" bind:value={eqBank}><option value={119}>Bez procesora mowy</option><option value={128}>Z procesorem mowy</option></select></label>
        <div class="band-grid">
          <span></span><strong>{t("Częstotliwość")}</strong><strong>{t("Poziom")}</strong><strong>{t("Szerokość Q")}</strong>
          {#each [0,1,2] as band}
            <strong>{['Niskie','Średnie','Wysokie'][band]}</strong>
            {#each [0,1,2] as k}
              {@const n = eqBank+band*3+k}
              {@const d = getExDescriptor(n)!}
              <select aria-label={d.id + ' ' + d.label} value={eqRaw(n)} disabled={busy || (!!known(n) && !writable)} onchange={e => {
                if (known(n)) setDraft(n,e.currentTarget.value); else auditionDraft[n]=e.currentTarget.value;
              }}>
                {#each d.choices ?? [] as c}<option value={c.value}>{c.label}</option>{/each}
              </select>
            {/each}
          {/each}
        </div>
        {#if !known(eqBank)}<small>{t("PRÓBA LOKALNA. To parametry próbki mowy, nie odczyt radia.")}</small>{/if}
        <EqAudition bands={auditionBands}/>
      </div>
      <div class="actions eq-extra" class:visible={eqDetails}><button disabled={busy} onclick={() => preset(true)}>{t("Zapisz profil lokalny")}</button><button disabled={busy} onclick={() => preset(false)}>{t("Wczytaj profil do edycji")}</button></div>
    {:else if section === 'Semi-REV'}
      <p class="save-model">{t("Odsłuch bezpośredni przełącza radio od razu. Przesunięcia poniżej są szkicem, zapisywanym dopiero przyciskiem Zapisz przesunięcia.")}</p>
      <p>{t("Sprawdź, czy sygnał rozmówcy dociera do Ciebie bez pośrednictwa przemiennika. Radio przełączy odbiór VFO A na częstotliwość nadawania rozmówcy. Podczas próby PTT jest zablokowany. Wróć do odbioru przez przemiennik przed rozłączeniem.")}</p>
      {#if radio.semiRev?.recovery}<p>{t("Sesja odsłuchu została przerwana. Ustaw ręcznie VFO A na")} {(radio.semiRev.originHz / 1e6).toFixed(3)} {t("MHz i potwierdź powrót. PTT WebDeck czeka na odczyt VFO.")}</p>
      {:else if radio.semiRev}<p>{radio.semiRev.confirmed ? t("Włączono odsłuch") : 'Przestrojenie niepotwierdzone'}{t(". Wejście")} {(radio.semiRev.inputHz / 1e6).toFixed(3)} {t("MHz, powrót na")} {(radio.semiRev.originHz / 1e6).toFixed(3)} MHz.</p>{/if}
      <button disabled={!writable} onclick={() => run(c => c.setSemiRev(!radio.semiRev), radio.semiRev ? 'Potwierdzono powrót na wyjście przemiennika.' : 'Potwierdzono VFO na wejściu przemiennika.')}>{radio.semiRev?.recovery ? t("Potwierdź ręczny powrót na wyjście") : radio.semiRev ? t("Wróć do odbioru przez przemiennik") : t("Słuchaj rozmówcy bezpośrednio")}</button>
      <fieldset><legend>{t("Przesunięcia w radiu")}</legend><div class="fields">{#each offsets as n}{@render exSelect(n)}{/each}</div><div class="actions">
        <button disabled={!ready} onclick={() => run(c => readSettings(c,offsets),'Odczytano przesunięcia.')}>{t("Odczytaj przesunięcia")}</button>
        <button disabled={!writable || !!radio.semiRev || !Object.keys(drafts).length} onclick={() => run(writeDrafts,'Radio potwierdziło przesunięcia.')}>{t("Zapisz przesunięcia")}</button>
      </div></fieldset>
    {/if}
    {#if feedback}<p role="status" class:failure>{t(feedback)}</p>{/if}
  </div>
</Card>

<style>
  .tools {display:grid;gap:14px;max-width:780px;min-width:0;}
  .fields {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:10px;}
  .actions {display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
  label {display:grid;align-content:start;gap:5px;color:var(--text-2);font-size:12px;}
  select,input {width:100%;min-width:0;padding:5px 8px;min-height:32px;}
  button {justify-self:start;min-height:32px;padding:4px 10px;}
  p,dl {margin:0;color:var(--text-2);font-size:13px;line-height:1.45;}
  dl {display:grid;grid-template-columns:auto 1fr;gap:4px 12px;} dd {margin:0;color:var(--text-1);font-family:var(--font-mono);}
  fieldset {min-width:0;border:1px solid var(--border);padding:10px;border-radius:4px;}
  legend {color:var(--text-2);font-size:12px;}
  fieldset>.actions,fieldset>button {margin-top:10px;}
  .failure {color:var(--warn);}
  .eq-panel{display:grid;gap:7px;min-width:0}.bank{display:flex;align-items:center;gap:8px}.bank select{width:auto}.band-grid{display:grid;grid-template-columns:max-content repeat(3,minmax(0,1fr));align-items:center;gap:3px 6px}.band-grid strong{font-size:11px;color:var(--text-2)}.band-grid select{min-height:28px;padding:2px 4px;font-size:12px}.eq-panel small{color:var(--text-2);font-size:11px}
  .tools:has(.eq-panel){gap:6px}.tools:has(.eq-panel) .fields{grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}.tools:has(.eq-panel) .fields label{font-size:11px}.tools:has(.eq-panel) .fields select{min-height:27px;padding:2px;font-size:11px}
  .eq-toggle,.bands-toggle{display:none}
  @media(max-width:360px) and (max-height:700px){
    .bands-toggle{display:block}
    .eq-panel:not(.show-bands) > :is(.bank,.band-grid,small){display:none}
    .tools:has(.eq-panel) .save-model{margin:0;padding:4px 6px;line-height:1.2}
  }
  @media(max-width:680px){
    .tools:has(.eq-panel) .eq-toggle{display:block}
    .tools:has(.eq-panel) .eq-extra:not(.visible),.eq-panel.collapsed{display:none}
    .tools:has(.eq-panel) .actions{gap:4px}
    .tools:has(.eq-panel) .actions button{min-height:28px;padding:3px 6px;font-size:11px}
  }
  .save-model {padding:8px 10px;border-left:3px solid var(--rx);background:var(--bg-panel-2);color:var(--text-1);font-size:12px;line-height:1.5;}
  .tools :is(input,select) {border-color:#718590;}
  @media(max-width:680px) {
    .tools :is(input:not([type=checkbox]),select,button), .tools:has(.eq-panel) .fields select, .tools:has(.eq-panel) .actions button {min-height:44px;font-size:16px;}
  }
</style>
