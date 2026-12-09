<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { onMount } from 'svelte';
  import { SWR_50W_ADMISSION, swr50WAvailable, loadSwrMaps, parseSwrMap, planSwrMap, saveSwrMap, type SwrDensity, type SwrMap, type SwrPoint, type SwrTrace } from '../features/measurements/swr-map';
  import SwrMapChart from './SwrMapChart.svelte';

  let { frequencyHz, epoch, automatic, automaticBlock, stopAutomatic }: {
    frequencyHz?: number;
    epoch?: string;
    automatic: (points: readonly SwrPoint[], tuneHz: number, originHz: number, with50W: boolean, onSample: (hz: number, trace: SwrTrace, value: number, pointType?: 'grid' | 'planned' | 'pre-tune' | 'tuned') => void, onTuneConfirmed: (hz: number, off: number) => void) => Promise<string | undefined>;
    automaticBlock: string;
    stopAutomatic: () => void;
  } = $props();
  let density = $state<SwrDensity>('fine');
  let with50W = $state(false);
  let history = $state<SwrMap[]>([]);
  let selected = $state('');
  let message = $state('');
  let importing = $state(false);
  let run = $state<SwrMap | null>(null);
  let busy = $state(false);
  let autoRunning = $state(false);
  let autoStatus = $state('');
  const plan = $derived(planSwrMap(frequencyHz, density));
  const canMeasure50W = $derived(swr50WAvailable(frequencyHz));
  const map = $derived(run ?? history.find(entry => entry.id === selected));
  const has50W = $derived(map?.points.some(point => point.on50 != null));
  const recent = $derived(history.filter((entry, index) => history.findIndex(other => other.band === entry.band && other.density === entry.density) === index));
  const mhz = (hz: number, precision = 3) => (hz / 1e6).toFixed(precision);
  const densityName = (value: SwrDensity) => value === 'fine' ? 'Dokładny' : 'Zgrubny';
  const date = (timestamp: number) => new Date(timestamp).toLocaleString('pl-PL', { dateStyle: 'short', timeStyle: 'short' });
  function minimum(entry: SwrMap, key: 'off' | 'on') {
    const values = entry.points.flatMap(point => point[key] === null ? [] : [point[key]]);
    return values.length ? Math.min(...values).toFixed(2) : 'brak';
  }
  onMount(() => {
    void loadSwrMaps().then(entries => {
      history = entries;
      if (!selected) selected = (entries.find(entry => entry.band === plan?.band) ?? entries[0])?.id ?? '';
    }).catch(error => { message = String(error); });
  });
  function startAutomatic() {
    if (!plan || !epoch || !frequencyHz || automaticBlock || busy) return;
    const startHz = frequencyHz;
    const entry = { ...plan, id: crypto.randomUUID(), createdAt: Date.now(), density };
    run = entry;
    autoRunning = true;
    autoStatus = 'Przygotowywanie radia do pomiaru.';
    void step(async () => {
      let outcome: string | undefined;
      try {
        outcome = await automatic(entry.points, entry.tuneHz, startHz, with50W && canMeasure50W, (hz, trace, value, pointType) => {
          const point = run?.points.find(item => item.hz === hz);
          if (point) point[trace] = value;
          if (pointType === 'planned' && trace === 'off' && run) run.plannedOff = value;
          if (pointType === 'tuned' && trace !== 'on50' && run?.tunePoint) run.tunePoint[trace] = value;
          autoStatus = `${pointType === 'planned' || pointType === 'pre-tune' || pointType === 'tuned' ? 'Punkt TUNE · ' : ''}${trace === 'on50' ? 'ATU ON · 50 W' : 'ATU ' + trace.toUpperCase() + ' · 5 W'} · ${mhz(hz)} MHz · SWR ${value.toFixed(2)}`;
        }, (hz, off) => {
          if (!run) return;
          run.actualTuneHz = hz;
          run.tuneFallback = hz !== run.tuneHz;
          run.tunePoint = { off, on: null };
        });
      } catch (error) {
        outcome = error instanceof Error ? error.message : String(error);
      }
      const result = run?.points.some(point => point.off !== null || point.on !== null)
        ? parseSwrMap($state.snapshot(run)) : undefined;
      run = null;
      autoRunning = false;
      if (result) {
        await saveSwrMap(result);
        history = [result, ...history];
        selected = result.id;
      }
      message = outcome || 'Pomiar zapisany. Przywrócono ustawienia radia.';
    });
  }
  async function step(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    message = '';
    try { await action(); }
    catch (error) { message = error instanceof Error ? error.message : String(error); }
    finally { busy = false; }
  }
  async function importMap(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file || importing) return;
    importing = true;
    message = '';
    try {
      if (file.size > 64 * 1024) throw new Error('Plik mapy przekracza 64 KiB.');
      const entry = parseSwrMap(JSON.parse(await file.text()));
      await saveSwrMap(entry);
      history = await loadSwrMaps();
      selected = entry.id;
      message = 'Zapisano mapę w historii.';
    } catch (error) {
      message = error instanceof Error ? error.message : 'Nie zapisano mapy.';
    } finally {
      input.value = '';
      importing = false;
    }
  }
</script>

<section class="workspace" aria-labelledby="swr-heading">
  <header>
    <h1 id="swr-heading">Mapa SWR</h1>
    <label for="density">{t("Dokładność")}</label>
    <select id="density" bind:value={density} disabled={!!run}>
      <option value="coarse">{t("Zgrubny · 10 punktów")}</option>
      <option value="fine">{t("Dokładny · 30 punktów")}</option>
    </select>
    <label class="power-option" title={`ATU ON, tylko punkty z odczytem SWR do ${SWR_50W_ADMISSION} przy 5 W`}>
      <input type="checkbox" bind:checked={with50W} disabled={!canMeasure50W || busy || !!run} />
      {t("Sprawdź też przy 50 W")}
    </label>
    <button disabled={!epoch || !plan || !!run || importing || !!automaticBlock} onclick={startAutomatic}>Zmierz {plan?.band ?? 'pasmo'}</button>
  </header>
  <p class="status">
    {#if plan}
      {plan.band} · {mhz(plan.points[0]!.hz)} - {mhz(plan.points.at(-1)!.hz)} MHz · TUNE {mhz(plan.tuneHz)} MHz.
    {:else}
      {t("Oczekiwanie na odczyt VFO obsługiwanego pasma.")}
    {/if}
    {#if !run && epoch && plan && automaticBlock}{automaticBlock}{/if}
  </p>

  {#if autoRunning}
    <section class="guide" aria-label={t("Pomiar automatyczny")}>
      <p role="status">{t(autoStatus)}</p>
      <button onclick={stopAutomatic}>{t("Przerwij pomiar SWR")}</button>
    </section>
  {:else if message}
    <p class="status" role="status">{t(message)}</p>
  {/if}
  <div class="columns">
    <article aria-label={t("Wykres pomiaru")}>
      {#if map}
        <h2>{map.band} · {densityName(map.density)} · {date(map.createdAt)}</h2>
        <p>Minimum ATU OFF {minimum(map, 'off')} · ATU ON {minimum(map, 'on')}</p>
        <SwrMapChart points={map.points} tuneHz={map.tuneHz} actualTuneHz={map.actualTuneHz} plannedOff={map.plannedOff} tunePoint={map.tunePoint} />
        {#if map.tunePoint}
          {@const delta = map.tunePoint.off !== null && map.tunePoint.on !== null ? map.tunePoint.on - map.tunePoint.off : null}
          <p class="tune-result">TUNE rzeczywisty {mhz(map.actualTuneHz ?? map.tuneHz, 6)} MHz · OFF 5 W {map.tunePoint.off?.toFixed(2) ?? t("brak")} · ON 5 W {map.tunePoint.on?.toFixed(2) ?? t("brak")} · Δ ON-OFF {delta === null ? t("brak") : `${delta > 0 ? '+' : ''}${delta.toFixed(2)}`}</p>
          {#if map.tuneFallback}<p role="note">{t("Planowany środek")} {mhz(map.tuneHz, 6)} {t("MHz nie spełnił warunku strojenia przy SWR do 3. TUNE wykonano w najbliższym zmierzonym punkcie, potwierdzonym świeżym OFF do 3.")}</p>{/if}
        {/if}
        <details>
          <summary>{t("Odczyty punktów")}</summary>
          <table><thead><tr><th>MHz</th><th>ATU OFF · 5 W</th><th>ATU ON · 5 W</th>{#if has50W}<th>ATU ON · 50 W</th>{/if}</tr></thead>
          <tbody>{#each map.points as point (point.hz)}
            <tr><td>{(point.hz / 1e6).toFixed(6)}</td><td>{point.off?.toFixed(2) ?? t("brak")}</td><td>{point.on?.toFixed(2) ?? t("brak")}</td>{#if has50W}<td>{point.on50?.toFixed(2) ?? t("brak")}</td>{/if}</tr>
          {/each}</tbody></table>
        </details>
      {:else}
        <p>{t("Historia jest pusta. Rozpocznij pomiar lub zaimportuj zapis.")}</p>
      {/if}
    </article>
    <aside aria-label={t("Historia pomiarów")}>
      <h2>Historia</h2>
      <label class="import">{t("Importuj mapę JSON")} <input type="file" accept=".json,application/json" onchange={importMap} disabled={importing || !!run} /></label>
      <ul>{#each history as entry (entry.id)}
        <li><button disabled={!!run} aria-pressed={selected === entry.id} onclick={() => selected = entry.id}>
          {entry.band} · {densityName(entry.density)}<small>{date(entry.createdAt)}</small>
        </button></li>
      {/each}</ul>
    </aside>
  </div>
  {#if recent.length}
    <h2>Ostatnie pomiary pasm</h2>
    <table><thead><tr><th>Pasmo</th><th>{t("Pomiar")}</th><th>Punkty OFF / ON</th><th>Minimum OFF / ON</th></tr></thead>
      <tbody>{#each recent as entry (entry.id)}
        <tr><td><button onclick={() => selected = entry.id}>{entry.band} · {densityName(entry.density)}</button></td><td>{date(entry.createdAt)}</td>
          <td>{entry.points.filter(point => point.off !== null).length} / {entry.points.filter(point => point.on !== null).length} z {entry.points.length}</td>
          <td>{minimum(entry, 'off')} / {minimum(entry, 'on')}</td></tr>
      {/each}</tbody>
    </table>
  {/if}
</section>

<style>
  .workspace{padding:16px;max-width:1450px;margin:auto}
  .guide{padding:10px 12px;border:1px solid var(--border,#304256);border-radius:5px}
  .guide p{margin:0 0 8px}
  .power-option{display:inline-flex;align-items:center;gap:6px}
  header{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
  h1{font-size:1.2rem;margin:0 auto 0 0}
  h2{font-size:1rem;margin:0 0 8px}
  button,select,input{font:inherit}
  button,select{border:1px solid var(--border,#304256);background:var(--bg-panel,#12202c);color:inherit;border-radius:4px;padding:5px 8px}
  button:disabled{opacity:.55}
  [aria-pressed=true]{border-color:#67b9ff}
  .status{font-size:.875rem}
  .columns{display:grid;grid-template-columns:minmax(0,1fr) minmax(200px,265px);gap:12px;margin:12px 0}
  article,aside{min-width:0;padding:12px;border:1px solid var(--border,#304256);background:var(--bg-panel,#101b25);border-radius:5px}
  ul{padding:0;list-style:none;max-height:23rem;overflow:auto}
  li button{width:100%;text-align:left;margin-bottom:4px}
  small,.import input{display:block;max-width:100%}
  small{margin-top:2px}
  table{width:100%;text-align:left;border-collapse:collapse;font-variant-numeric:tabular-nums}
  th,td{padding:5px;border-bottom:1px solid var(--border,#304256)}
  details{margin-top:12px}
  @media(max-width:720px){.columns{grid-template-columns:1fr}}
</style>
