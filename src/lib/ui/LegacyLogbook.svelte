<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import { goto } from '$app/navigation';
  import { tick, onMount } from 'svelte';
  import ConsoleGlobe from './ConsoleGlobe.svelte';
  import Icon from './Icon.svelte';
  import { readingIsFresh, type RadioSnapshot } from '../radio/session-types';
  import { deleteQso, loadLogbook, replaceLogbook, saveQso, updateQso } from '../features/logbook/repository';
  import { exportAdif, importAdif } from '../features/logbook/formats';
  import { downloadQsoFiles } from '../features/logbook/download';
  import { lookupStation, type StationSource } from '../features/logbook/stations';
  import { contactFrequencies } from '../features/logbook/radio-frequency';
  import type { Qso } from '../features/logbook/model';
  let { radio, now, active = true, callsign = $bindable(''), sentReport = $bindable(''), receivedReport = $bindable('') }: {
    radio: RadioSnapshot; now: number; active?: boolean; callsign?: string; sentReport?: string; receivedReport?: string;
  } = $props();
  let records = $state<Qso[]>([]);
  let date = $state(new Date().toISOString().slice(0, 10));
  let timeOn = $state(new Date().toISOString().slice(11, 16));
  let timeOff = $state(new Date().toISOString().slice(11, 16));
  let band = $state('');
  let mode = $state('');
  let comment = $state('');
  let stationName = $state('');
  let qth = $state('');
  let grid = $state('');
  let country = $state('');
  let sessionKey = $state('');
  let looking = $state(false);
  let lookupVersion = 0;
  let txPowerW = $state<number | undefined>();
  let sMeterRaw = $state<number | undefined>();
  let editedRxMHz = $state<number | undefined>();
  let editedMHz = $state<number | undefined>();
  let dateOff = $state('');
  let draftStarted = $state(false);
  let endEdited = $state(false);
  let filter = $state('');
  let message = $state('');
  let error = $state('');
  let busy = $state(false);
  let editingId = $state('');
  const radioMode = $derived(readingIsFresh(radio, radio.txVfo, now) && radio.txVfo.value === 'A' && readingIsFresh(radio, radio.position, now) ? radio.position.value.mode : '');
  const frequencies = $derived(contactFrequencies(radio, now));
  const frequencyHz = $derived(frequencies.txHz);

  const clock = $derived(new Date(now).toLocaleTimeString('en-GB', { timeZone: 'UTC', hour12: false }));
  const visible = $derived(records.filter(q => `${q.call} ${q.band} ${q.mode} ${q.comment ?? ''}`.toLowerCase().includes(filter.toLowerCase())));
  type LoggerTab = 'dashboard' | 'records' | 'map';
  let tab = $state<LoggerTab>('dashboard');
  const recent = $derived(records.slice(0,8));
  $effect(() => {
    if (active && !draftStarted && !editingId) {
      const utc = new Date(now).toISOString();
      date = utc.slice(0,10); timeOn = utc.slice(11,16); timeOff = timeOn;
    }
  });
  function startDraft() {
    if (draftStarted || editingId) return;
    const utc = new Date(now).toISOString();
    date = utc.slice(0,10); timeOn = utc.slice(11,16); timeOff = timeOn;
    draftStarted = true;
  }
  let surface: HTMLElement;
  let callInput = $state<HTMLInputElement>();
  let searchInput = $state<HTMLInputElement>();
  const keys = ['Pomoc','Dziennik','Szukaj','Mapa','Odśwież','POTA','Dyplomy','Propag.','Eksport','Ustaw.','Pełny','QSO'];
  const workingKeys = [2,3,4,5,9,10,11,12];
  async function shortcut(index: number) {
    switch (index) {
      case 2: openTab('records'); break;
      case 3: openTab('records'); await tick(); searchInput?.focus(); break;
      case 4: openTab('map'); break;
      case 5: await refresh(); break;
      case 9: exportFormat(); break;
      case 10: await goto('/settings'); break;
      case 11:
        try { if (document.fullscreenElement) await document.exitFullscreen(); else await surface.requestFullscreen(); }
        catch { error = 'Przeglądarka zablokowała tryb pełnoekranowy.'; }
        break;
      case 12: openTab('dashboard'); await tick(); callInput?.focus(); break;
    }
  }
  function onKey(event: KeyboardEvent) {
    if (!surface || surface.closest('[hidden], [inert]') || document.querySelector('dialog[open]')) return;
    const index = Number(event.key.match(/^F(\d+)$/)?.[1]);
    if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || !workingKeys.includes(index)) return;
    event.preventDefault(); void shortcut(index);
  }
  const todayCount = $derived(records.filter(q => q.date === new Date(now).toISOString().slice(0, 10)).length);
  function openTab(value: LoggerTab) {
    tab = value;
    try { sessionStorage.setItem('webdeck.logger.tab', value); } catch { /* Optional display preference. */ }
  }
  onMount(() => {
    try { const saved = sessionStorage.getItem('webdeck.logger.tab'); if (saved === 'records' || saved === 'map') tab = saved; } catch { /* Optional display preference. */ }
    if (callsign) openTab('dashboard');
    void refresh();
    window.addEventListener('webdeck:qso-saved', refresh);
    return () => window.removeEventListener('webdeck:qso-saved', refresh);
  });
  async function refresh() { try { records = await loadLogbook(); error = ''; } catch (e) { error = e instanceof Error ? e.message : 'Nie można odczytać dziennika.'; } }
  function clearStation() {
    lookupVersion++;
    looking = false;
    stationName = ''; qth = ''; grid = ''; country = '';
  }
  async function enrich(source: StationSource) {
    const call = callsign.trim().toUpperCase();
    const version = ++lookupVersion;
    looking = true; error = ''; message = '';
    try {
      const data = await lookupStation(source, call, sessionKey);
      if (version !== lookupVersion || call !== callsign.trim().toUpperCase()) return;
      stationName = data.stationName ?? stationName; qth = data.qth ?? qth;
      grid = data.grid ?? grid; country = data.country ?? country;
      message = `Pobrano dane ${call} z ${source}. Sprawdź je przed zapisaniem QSO.`;
    } catch (e) {
      if (version === lookupVersion) error = e instanceof Error ? e.message : 'Błąd pobierania danych stacji.';
    } finally { if (version === lookupVersion) looking = false; }
  }
  function newEntry() {
    editingId = ''; callsign = ''; sentReport = ''; receivedReport = ''; comment = '';
    clearStation(); editedRxMHz = undefined; editedMHz = undefined; txPowerW = undefined; sMeterRaw = undefined;
    band = ''; mode = ''; dateOff = ''; draftStarted = false; endEdited = false;
    const utc = new Date().toISOString();
    date = utc.slice(0, 10); timeOn = utc.slice(11, 16); timeOff = timeOn;
    openTab('dashboard');
  }
  async function downloadEntry(q: Qso) {
    error = ''; message = '';
    try { await downloadQsoFiles(q); }
    catch (e) { error = e instanceof Error ? e.message : 'Nie udało się pobrać QSO.'; }
  }
  async function add() {
    error = ''; message = '';
    try {
      busy = true;
      const original = editingId ? records.find(q => q.id === editingId) : undefined;
      if (!editingId && !endEdited) {
        const utc = new Date(now).toISOString();
        timeOff = utc.slice(11,16);
        dateOff = utc.slice(0,10) === date ? '' : utc.slice(0,10);
      }
      const selectedMode = mode || (editingId ? '' : radioMode);
      const draft: Qso = { ...original, id: editingId || crypto.randomUUID(), call: callsign, date, timeOn, timeOff, band, stationName, qth, grid, country, dateOff: dateOff || undefined, txPowerW, sMeterRaw, rxFrequencyMHz: editedRxMHz ?? (!editingId && frequencies.rxHz ? frequencies.rxHz / 1e6 : undefined), frequencyMHz: editedMHz ?? (!editingId && frequencyHz ? frequencyHz / 1e6 : undefined), mode: selectedMode, adifMode: original?.mode === selectedMode ? original.adifMode : undefined, adifSubmode: original?.mode === selectedMode ? original.adifSubmode : undefined, sentReport, receivedReport, comment, createdAt: original?.createdAt ?? Date.now() };
      const result = editingId ? { record: await updateQso(draft), duplicate: false } : await saveQso(draft);
      await refresh();
      message = result.duplicate ? 'Duplikat: wpis już istnieje.' : 'QSO zapisano lokalnie.';
      if (!result.duplicate) { newEntry(); openTab('records'); }
    } catch (e) { error = e instanceof Error ? e.message : 'Zapis nie powiódł się.'; }
    finally { busy = false; }
  }
  async function remove(id: string) {
    const entry = records.find(q => q.id === id);
    if (!entry || !window.confirm(`Usunąć QSO ${entry.call} z ${entry.date} ${entry.timeOn} UTC? Tego działania nie można cofnąć. Pliki nagrań pozostaną w archiwum.`)) return;
    try { await deleteQso(id); await refresh(); message = 'Wpis usunięto.'; } catch (e) { error = e instanceof Error ? e.message : 'Usuwanie nie powiodło się.'; } }
  function edit(q: Qso) {
    clearStation(); stationName = q.stationName ?? ''; qth = q.qth ?? ''; grid = q.grid ?? ''; country = q.country ?? '';
    dateOff = q.dateOff ?? ''; txPowerW = q.txPowerW; sMeterRaw = q.sMeterRaw; editedMHz = q.frequencyMHz; editedRxMHz = q.rxFrequencyMHz;
    draftStarted = true; endEdited = true;
    openTab('dashboard'); editingId = q.id; callsign = q.call; date = q.date; timeOn = q.timeOn; timeOff = q.timeOff; band = q.band; mode = q.mode; sentReport = q.sentReport; receivedReport = q.receivedReport; comment = q.comment ?? ''; }
  function download(name: string, content: string) { const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  function exportFormat() {
    const result = exportAdif(records);
    download('webdeck-log.adi', result.content);
    message = result.omittedIntlComments ? `Eksport ADI pominął ${result.omittedIntlComments} komentarzy z znakami spoza ASCII. Komentarze pozostają w lokalnym dzienniku.` : 'Eksport ADI gotowy.';
    error = '';
  }
  async function importFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0]; if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('Plik importu przekracza limit 5 MiB.');
      const text = await file.text();
      if (!/\.adi(f)?$/i.test(file.name)) throw new Error('Obsługiwany jest wyłącznie import ADIF.');
      const batch = importAdif(text);
      const result = await replaceLogbook(batch); await refresh();
      message = `Import: ${result.imported} nowych, ${result.duplicates} duplikatów.`; error = '';
    } catch (e) { error = e instanceof Error ? e.message : 'Import nie powiódł się. Dziennik bez zmian.'; }
    finally { input.value = ''; }
  }
</script>

<svelte:window onkeydown={onKey}/>
<section bind:this={surface} class="logger" aria-label="Logger">
  <nav class="tabs" aria-label={t('Widok loggera')}>
    {#each [['dashboard','table','Nowe QSO'],['records','file-input','Dziennik QSO'],['map','radio-tower','Mapa']] as entry}
      <button class:active={tab === entry[0]} aria-pressed={tab === entry[0]} onclick={() => openTab(entry[0] as LoggerTab)}><Icon name={entry[1]} size={14}/>{t(entry[2])}</button>
    {/each}
    <a href="/settings"><Icon name="gauge" size={14}/>{t('Ustawienia')}</a>
    <a class="close" aria-label={t('Zamknij logger')} href="/dashboard">×</a>
  </nav>

  {#if error}<p class="notice error" role="alert">{t(error)}</p>{/if}
  {#if message}<p class="notice" role="status">{t(message)}</p>{/if}
  {#if tab === 'records'}
    <div class="records panel">
      <header><h2>{t('Dziennik QSO')}</h2><span>{records.length} {t("wpisów lokalnych")}</span>
      <button onclick={exportFormat}>ADIF</button><label class="import">{t('Import')} ADIF<input type="file" accept=".adi,.adif" onchange={importFile}/></label>
      <button onclick={newEntry}>{t('Nowe QSO')}</button></header>
      <label class="filter">{t("Filtr")}<input bind:this={searchInput} bind:value={filter} placeholder={t("Znak, pasmo lub emisja")}/></label>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard access to horizontal table scrolling.) -->
    <div class="log-table-scroll" role="region" aria-label={t('Tabela dziennika QSO')} tabindex="0">
      <table class="log-table">
        <thead><tr>{#each ['Czas UTC', 'Znak', 'Pasmo', 'Emisja', 'RST nad.', 'RST odebr.'] as heading}<th>{t(heading)}</th>{/each}<th><span class="sr-only">{t("Działania")}</span></th></tr></thead>
        <tbody>
          {#each visible as q (q.id)}<tr><td>{q.date} {q.timeOn}</td><td>{q.call}</td><td>{q.band}</td><td>{q.mode}</td><td>{q.sentReport || '-'}</td><td>{q.receivedReport || '-'}</td><td><button class="row-edit" type="button" aria-label={`${t('Edytuj')} QSO ${q.call}`} onclick={() => edit(q)}>{t('Edytuj')}</button><button type="button" aria-label={`${t('Pobierz QSO z audio')} ${q.call}`} onclick={() => downloadEntry(q)}>{t("Pobierz QSO z audio")}</button><button class="row-delete" type="button" aria-label={`${t('Usuń')} QSO ${q.call}`} onclick={() => remove(q.id)}>{t('Usuń')}</button></td></tr>
          {:else}<tr class="log-empty-row"><td colspan="7"><div class="log-empty"><Icon name="inbox" size={20} color="var(--text-3)" /><span>{filter ? t("Brak pasujących wpisów") : t("Dziennik jest pusty")}</span></div></td></tr>{/each}
        </tbody>
      </table>
    </div>

    </div>
  {:else if tab === 'map'}
    <div class="map-view panel"><ConsoleGlobe /></div>
  {:else}
    <div class="stats">
      <div class="stat panel"><Icon name="book-open" size={18}/><div><h3>{t('QSO dzisiaj')}</h3><strong>{todayCount}</strong><small>{t('Data UTC')}</small></div></div>
      <div class="stat panel"><Icon name="file-input" size={18}/><div><h3>{t('W dzienniku')}</h3><strong>{records.length}</strong><small>{t("Wpisy lokalne w tej przeglądarce")}</small></div></div>
    </div>
    <div class="workspace">
      <form class="editor panel" onfocusin={startDraft} onsubmit={event => {event.preventDefault(); void add();}}>
        <header><div><h3>{t("Wpis lokalny")}</h3><h2>{editingId ? t('Edycja QSO') : t("Nowe QSO")}</h2></div><b class="chip">CAT {frequencyHz ? 'OK' : '-'}</b></header>
        <label>{t('Znak stacji')}<input bind:this={callInput} class="callsign" oninput={clearStation} bind:value={callsign} placeholder="SP9ABC / DL1ABC" maxlength="20" autocomplete="off"/></label>
        <div class="station"><Icon name="radio" size={17}/><div><strong>{callsign.toUpperCase() || t('Wpisz znak stacji')}</strong><small>{clock} UTC</small></div></div>
        <div class="fields"><label>{t('Data UTC')}<input type="date" bind:value={date}/></label>
          <label>{t("Początek UTC")}<input type="time" bind:value={timeOn}/></label>
          <label>{t("Koniec UTC")}<input type="time" bind:value={timeOff} oninput={() => {endEdited = true;}}/></label></div>
        <div class="two"><label>{t("Częstotliwość TX (MHz)")}<input type="number" step="any" min="0" bind:value={editedMHz} placeholder={!editingId && frequencyHz ? String(frequencyHz / 1e6) : 'MHz'}/></label><label>{t('Pasmo')}<input bind:value={band} placeholder="20 m"/></label></div>
        <label>{t('Emisja')}<input bind:value={mode} placeholder={radioMode || 'USB'}/></label>
        <div class="chips">
          {#each ['USB','LSB','CW','FT8','FT4','RTTY','FM'] as preset}<button type="button" class:selected={mode === preset} onclick={() => mode = preset}>{preset}</button>{/each}
        </div>
        <div class="two"><label>{t("Raport nadany")}<input bind:value={sentReport} placeholder="59"/></label><label>{t("Raport odebrany")}<input bind:value={receivedReport} placeholder="59"/></label></div>
        <details class="station-details">
          <summary>{t("Dane stacji i pomiary")}</summary>
          <div class="detail-body">
            <label>{t("Częstotliwość RX (MHz)")}<input type="number" step="any" min="0" bind:value={editedRxMHz} placeholder={!editingId && frequencies.rxHz ? String(frequencies.rxHz / 1e6) : 'MHz'}/></label>
            <label>{t("Imię i nazwisko")}<input bind:value={stationName} maxlength="255"/></label>
            <div class="two"><label>QTH<input bind:value={qth} maxlength="255"/></label><label>{t('Lokator')}<input bind:value={grid} maxlength="12"/></label></div>
            <label>{t('Kraj')}<input bind:value={country} maxlength="255"/></label>
            <button type="button" disabled={!callsign.trim() || looking} onclick={() => enrich('HamDB')}>{t("Pobierz z HamDB")}</button>
            {#if /^[A-Za-z0-9/]{1,20}$/.test(callsign.trim())}<a href={'https://www.qrz.com/db/' + encodeURIComponent(callsign.trim().toUpperCase())} target="_blank" rel="noopener noreferrer">{t("Profil")} {callsign.toUpperCase()} {t('w QRZ')}</a>{/if}
            <label>{t("Klucz sesji QRZ XML")}<input type="password" bind:value={sessionKey} maxlength="128" autocomplete="off"/></label>
            <small>{t("Zaloguj się do usługi QRZ XML i skopiuj wartość z pola <Session> / <Key>. Klucz wygasa i różni się od klucza Logbook API.")} <a href="https://www.qrz.com/docs/xml/current_spec.html" target="_blank" rel="noopener noreferrer">{t('Instrukcja QRZ XML')}</a>.</small>
            <button type="button" disabled={!callsign.trim() || !sessionKey.trim() || looking} onclick={() => enrich('QRZ')}>{t("Pobierz z QRZ")}</button>
            <div class="two"><label>{t('Moc TX (W)')}<input type="number" min="0" step="any" bind:value={txPowerW}/></label><label>S-metr CAT (0..255)<input type="number" min="0" max="255" bind:value={sMeterRaw}/></label></div>
            <label>{t("Data zakończenia UTC")}<input type="date" bind:value={dateOff} oninput={() => {endEdited = true;}}/></label>
          </div>
        </details>
        <label>{t('Komentarz')}<input bind:value={comment} maxlength="250"/></label>
        <button class="save" type="submit" disabled={busy}>{editingId ? t("Zapisz zmiany") : t("Zapisz QSO lokalnie")} <kbd>Enter</kbd></button>
      </form>
      <section class="recent panel" aria-label={t("Ostatnie łączności")}>
        <header><h2>{t("Ostatnie łączności")}</h2><button onclick={() => openTab('records')}>{t("Cały dziennik")}</button></header>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard access to the recent-QSO table.) -->
        <div class="log-table-scroll" role="region" aria-label="Ostatnie wpisy QSO" tabindex="0">
          <table class="log-table"><thead><tr><th>UTC</th><th>Znak</th><th>{t('Pasmo')}</th><th>{t('Emisja')}</th></tr></thead><tbody>
            {#each recent as q(q.id)}<tr><td>{q.date}<br/>{q.timeOn}</td><td><button type="button" onclick={() => edit(q)} aria-label={`Edytuj ostatnie QSO ${q.call}`}>{q.call}</button></td><td>{q.band}</td><td>{q.mode}</td></tr>
            {:else}<tr><td colspan="4"><p class="log-empty">{t("Dziennik jest pusty. Wpisz znak w formularzu i zapisz pierwszą łączność.")}</p></td></tr>{/each}
          </tbody></table>
        </div>
        <p class="local-note">{t("Dane pozostają w tej przeglądarce. Eksport ADIF jest dostępny w zakładce Dziennik QSO.")}</p>
      </section>
    </div>
    <div class="keys panel"><h3>KLAWISZE FUNKCYJNE</h3>
      <div>{#each keys as key,i}<button disabled={!workingKeys.includes(i+1)} onclick={() => shortcut(i+1)}>F{i+1}<small>{t(key)}</small></button>{/each}</div>
    </div>
  {/if}
</section>
<style>
.logger{--edge:var(--border-strong);--muted:var(--text-2);--accent:var(--rx);background:var(--bg-panel);color:var(--text-1);display:flex;flex-direction:column;gap:10px;padding:0 8px 12px;min-width:0;min-height:100%;font:13px var(--font-ui,system-ui)}
.logger :is(h2,h3,p){margin:0}.logger h2,.logger h3{line-height:1.35}.logger h3{font:700 11px var(--font-mono,monospace);letter-spacing:.08em;color:var(--accent);text-transform:uppercase}.logger h2{color:var(--text-1);font-size:15px;margin-top:3px}.logger small{display:block;color:var(--muted);font-size:12px}
.panel{min-width:0;border:1px solid var(--edge);border-radius:6px;background:linear-gradient(145deg,var(--bg-panel-2),var(--bg-panel) 66%)}
.logger button,.import,.tabs a{min-height:32px;border:1px solid var(--border-strong);background:linear-gradient(var(--bg-elevated),var(--bg-panel-2));color:var(--text-1);border-radius:4px;padding:5px 9px;cursor:pointer;font:600 12px var(--font-ui,system-ui);text-decoration:none}.logger :is(button,a):focus-visible,.import:focus-within{outline:2px solid var(--accent);outline-offset:2px}.logger button:disabled{opacity:.52;cursor:default}
.tabs{display:flex;align-items:stretch;min-height:45px;padding:0 8px;border-block:1px solid var(--edge);background:linear-gradient(var(--bg-elevated),var(--bg-panel));overflow-x:auto}
.tabs button,.tabs a{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;background:none;border:0;border-bottom:2px solid transparent;border-radius:0;padding:0 16px}.tabs .active{border-bottom-color:var(--accent);color:var(--text-1)}.tabs :global(svg){color:var(--accent)}.tabs .close{margin-left:auto;font-size:22px}
.stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.stat{display:flex;align-items:center;gap:12px;padding:10px;min-height:55px}.stat :global(svg){color:var(--accent)}.stat strong,.station strong{font:700 18px var(--font-mono,monospace)}
.workspace{display:grid;grid-template-columns:minmax(320px,1fr) minmax(0,1fr);gap:12px;align-items:start}
.editor,.recent{padding:14px;display:flex;flex-direction:column;min-width:0;gap:10px}.logger header{display:flex;align-items:center;gap:8px;justify-content:space-between}.chip{color:var(--accent);font:700 11px var(--font-mono,monospace);padding:4px 7px;border:1px solid var(--border-strong);border-radius:5px;background:var(--bg-panel-2)}
.logger label:not(.import){display:flex;flex-direction:column;gap:5px;color:var(--text-2);font:600 12px var(--font-ui,system-ui)}
.logger input:not([type=file]){min-height:36px;width:100%;min-width:0;background:var(--bg-panel);color:var(--text-1);border:1px solid var(--border-strong);border-radius:4px;padding:5px 8px;font:14px var(--font-mono,monospace);color-scheme:dark;box-sizing:border-box}.logger input.callsign{font-size:20px;font-weight:700}
.station{display:flex;align-items:center;gap:10px;padding:9px 10px;border:1px solid var(--edge);background:var(--bg-panel-2);border-radius:5px;color:var(--text-2)}.station strong{font-size:16px}.fields,.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.fields{grid-template-columns:1.35fr 1fr 1fr}.chips{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.chips button.selected{box-shadow:inset 0 -2px var(--accent)}
.station-details summary{cursor:pointer;color:var(--accent);padding-block:8px}.detail-body{display:grid;gap:8px;padding-block:6px}.editor .save{background:var(--border);border-color:var(--rx);color:white;font-weight:750;min-height:40px}.save kbd{background:var(--bg-elevated);padding:2px 6px;border-radius:3px;margin-left:10px;font-size:11px}
.map-view{position:relative;min-height:65vh;overflow:hidden}.map-view :global(.sky){position:absolute;inset:0}.local-note{font-size:12px;color:var(--muted);line-height:1.5}
.keys{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:45px;padding:10px 14px;flex-wrap:wrap}.keys h3{color:var(--muted)}.keys>div{display:flex;gap:6px;flex-wrap:wrap}.keys button{min-width:46px;font:700 11px var(--font-mono,monospace)}.keys button small{font-size:10px}
.records{padding:12px}.records header{justify-content:flex-start;flex-wrap:wrap}.records header span{margin-right:auto}.import{position:relative;display:inline-flex;align-items:center}.import input{position:absolute;inset:0;opacity:0;width:100%;cursor:pointer}.filter{max-width:330px;margin:12px 0}.log-table-scroll{overflow:auto;min-width:0}.log-table{border-collapse:collapse;width:100%}.log-table th,.log-table td{padding:9px;border-bottom:1px solid var(--edge);text-align:left}.log-table th{font-size:12px;color:var(--muted)}.log-table td{font:13px var(--font-mono,monospace)}.log-empty{padding:18px;text-align:center;color:var(--muted);line-height:1.5}.sr-only{position:absolute;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}.notice{padding:9px;color:var(--accent)}.error{color:#ff9797}
@media(max-width:900px){.workspace{grid-template-columns:1fr}.keys{gap:12px}}
@media(max-width:640px){.logger{padding-inline:3px}.tabs{min-height:44px}.tabs button,.tabs a{padding-inline:10px}.logger :is(button,.import),.logger input:not([type=file]){min-height:44px}.logger input:not([type=file]){font-size:16px}.fields{grid-template-columns:1fr 1fr}.fields>label:first-child{grid-column:1/-1}.stats small{font-size:11px}.editor,.recent{padding:10px}.keys>div{justify-content:center}.records header{flex-wrap:wrap}}
</style>
