<script lang="ts">
  import { t } from '../i18n/language.svelte';
  // Legacy FT-991A WebControl EXEditor layout; browser-local CAT replaces its store IO.
  import { onMount, onDestroy } from 'svelte';
  import ExOptionsPreview from './ExOptionsPreview.svelte';
  import RadioPanelPreview from './RadioPanelPreview.svelte';
  import ExValueSelect from './ExValueSelect.svelte';
  import ExMenuName from './ExMenuName.svelte';
  import Card from './SettingsCard.svelte';
  import Button from './SettingsButton.svelte';
  import Icon from './Icon.svelte';
  import { exDescriptors, encodeExWrite, formatExValue, canonicalExReadValue, compareExFactoryDefault, type ExDescriptor } from '../cat/ex-profile';
  import { selectFunction } from '../radio/catalog';
  import { catalogText } from '../radio/catalog-i18n';
  import { readingIsFresh, type RadioSnapshot, type ExReading } from '../radio/session-types';
  let { radio, now, active: visible = true, query = $bindable(''), selectedId = $bindable('EX001'), onreadex, onwriteex }: {
    radio: RadioSnapshot; now: number; active?: boolean; query?: string; selectedId?: string;
    onreadex: (number: number) => Promise<ExReading>;
    onwriteex: (number: number, raw: string, expectedRaw: string) => Promise<ExReading>;
  } = $props();
  const categories = ['ALL','AGC/NB','COLOR','CW','AM','FM','DATA','RTTY','SSB','RPT','ARS','PC-USB','PC-RS','MIC','TX','OTHER'] as const;
  type Category = typeof categories[number];
  function categoryOf(n: number): Category {
    if (n <= 3 || n >= 23 && n <= 25) return 'AGC/NB';
    if ([4,6,7,8,9,115,116,117,118].includes(n)) return 'COLOR';
    if (n >= 12 && n <= 22 || n >= 50 && n <= 61 || n === 111) return 'CW';
    if (n >= 41 && n <= 49) return 'AM';
    if (n >= 74 && n <= 79) return 'FM';
    if (n >= 62 && n <= 73) return 'DATA';
    if (n >= 92 && n <= 101) return 'RTTY';
    if (n >= 102 && n <= 110) return 'SSB';
    if (n >= 80 && n <= 83 || n === 86) return 'RPT';
    if (n === 84 || n === 85) return 'ARS';
    if (n >= 31 && n <= 33) return 'PC-USB';
    if (n >= 28 && n <= 30) return 'PC-RS';
    if (n >= 119 && n <= 136) return 'MIC';
    if (n === 36 || n >= 137 && n <= 151) return 'TX';
    return 'OTHER';
  }
  let activeCategory = $state<Category>('ALL');
  let diffOnly = $state(false);
  let stagedOnly = $state(false);
  let hideReadonly = $state(false);
  let drafts = $state<Record<number, string>>({});
  let baselines = $state<Record<number, { raw: string; epoch: string }>>({});
  let feedback = $state<Record<number, { state: string; message: string }>>({});
  let operation = $state<'idle'|'read'|'write'>('idle');
  let previewNumber = $state<number | null>(null);
  let activeRow = $state<number | null>(null);
  let progress = $state('');
  let searchHeight = $state(85);
  let searchElement: HTMLDivElement;
  let generation = 0;
  let disposed = false;
  let observedEpoch = '';
  const ready = $derived(radio.status === 'ready');
  const manualIdle = $derived(radio.manualTx.phase === 'idle');
  const rx = $derived(readingIsFresh(radio, radio.tx, now) && radio.tx.value === false);
  const voxOff = $derived(readingIsFresh(radio, radio.vox, now) && radio.vox.value === false);
  onMount(() => {
    const observer = new ResizeObserver(() => { searchHeight = searchElement.getBoundingClientRect().height; });
    observer.observe(searchElement);
    return () => observer.disconnect();
  });
  onDestroy(() => { disposed = true; generation++; });
  $effect(() => {
    if (observedEpoch !== radio.epoch) {
      observedEpoch = radio.epoch;
      generation++;
      operation = 'idle';
      activeRow = null;
      previewNumber = null;
      drafts = {};
      baselines = {};
      feedback = {};
      progress = '';
    }
    if (operation !== 'idle' && (!visible || !ready || !manualIdle)) cancel('Zmiana połączenia lub użycie PTT przerwało operację. Sprawdź odczyty przed ponowieniem.');
  });
  function current(n: number): ExReading | undefined {
    const value = radio.ex[n];
    return ready && value?.epoch === radio.epoch && ['read','confirmed','mismatch'].includes(value.status) ? value : undefined;
  }
  function newOf(d: ExDescriptor): string {
    const reading = current(d.number);
    return drafts[d.number] ?? (reading ? canonicalExReadValue(d.number, reading.raw) ?? '' : '');
  }
  function validation(d: ExDescriptor): string {
    try { encodeExWrite(d.number, newOf(d)); return ''; }
    catch { return 'Wybierz wartość z listy.'; }
  }
  function isChanged(d: ExDescriptor): boolean { return drafts[d.number] !== undefined && drafts[d.number] !== (baselines[d.number] ? canonicalExReadValue(d.number,baselines[d.number].raw) : null); }
  function validContext(d: ExDescriptor): boolean {
    const baseline = baselines[d.number];
    const reading=current(d.number);
    const observed=reading?canonicalExReadValue(d.number,reading.raw):null;
    return !!baseline && baseline.epoch === radio.epoch && observed!==null && observed===canonicalExReadValue(d.number,baseline.raw);
  }
  function writeReason(d: ExDescriptor): string {
    if (!d.writable) return d.reason ?? 'Pozycja tylko do odczytu.';
    if (!ready) return 'Najpierw połącz radio.';
    if (!manualIdle) return 'Zapis zablokowany podczas PTT lub niepotwierdzonego STOP.';
    if (!rx || !voxOff) return 'Wymagane są świeże odczyty RX i VOX OFF.';
    if (!validContext(d)) return 'Bieżący odczyt zmienił się lub wygasł kontekst. Odrzuć szkic i wprowadź zmianę ponownie.';
    return validation(d);
  }
  function panelLabels(d: ExDescriptor): string[] {
    // OM2111A front-panel settings differ from CAT1711D read codes on these rows.
    // Both rows are read-only; these labels never encode a write.
    if (d.number === 58) return ['2 ms', '4 ms'];
    if (d.number === 110) return ['100-3000 Hz', '100-2900 Hz', '200-2800 Hz', '300-2700 Hz', '400-2600 Hz'];
    return d.choices?.map(choice => choice.label) ?? [];
  }
  function rangeOf(d: ExDescriptor, labels: string[]): string {
    if (d.number === 27) return 'UTC-12:00 do UTC+14:00, co 30 min';
    if (!labels.length) {
      if (d.number === 87) return 'Identyfikator radia';
      if (d.number === 151) return 'Zależny od regionu';
      return selectFunction(d.id)?.parameters.display_range ?? 'Nieustalony';
    }
    if (labels.length <= 8) return labels.join(' / ');
    // Only collapse consecutive physical display values with the same unit and step.
    // OFF, indexed CAT codes and gaps in the operator's menu remain distinct.
    const values = labels.map(label => /^([^0-9+.-]*)([+-]?\d+(?:\.\d+)?)([^0-9]*)$/.exec(label));
    const parts: string[] = [];
    let start = 0;
    while (start < labels.length) {
      const first = values[start];
      const next = values[start + 1];
      let end = start;
      if (first && next && first[1] === next[1] && first[3] === next[3]) {
        const step = Number(next[2]) - Number(first[2]);
        for (let i = start + 1; step > 0 && i < labels.length; i++) {
          const item = values[i];
          if (!item || item[1] !== first[1] || item[3] !== first[3] ||
              Math.abs(Number(item[2]) - (Number(first[2]) + (i - start) * step)) > 1e-7) break;
          end = i;
        }
        if (end - start >= 2) {
          const increment = Number(step.toFixed(5));
          parts.push(`${first[1]}${first[2]} - ${values[end]![2]}${first[3]}${increment === 1 ? '' : `, krok ${increment}${first[3]}`}`);
          start = end + 1;
          continue;
        }
      }
      parts.push(labels[start++]);
    }
    return parts.join(' / ');
  }
  const menus = new Map(exDescriptors.map(d => {
    const labels = panelLabels(d);
    return [d.number, {labels, range: rangeOf(d, labels)}];
  }));
  function stage(d: ExDescriptor, value: string) {
    const reading = current(d.number);
    if (!d.writable || !reading || !d.choices?.some(choice => choice.value === value && !choice.readOnly) || canonicalExReadValue(d.number,reading.raw)===null) return;
    if (!baselines[d.number]) baselines[d.number] = { raw: reading.raw, epoch: reading.epoch };
    drafts[d.number] = value;
    previewNumber = d.number;
    delete feedback[d.number];
  }
  function factoryComparison(d:ExDescriptor):'same'|'different'|'unknown' {
    const reading=current(d.number);
    return reading?compareExFactoryDefault(d.number,reading.raw):'unknown';
  }
  function editableRead(d:ExDescriptor):boolean {const reading=current(d.number);return !!reading && canonicalExReadValue(d.number,reading.raw)!==null;}
  function discard(n: number) { if (previewNumber === n) previewNumber = null; delete drafts[n]; delete baselines[n]; delete feedback[n]; }
  const changed = $derived(exDescriptors.filter(d => d.writable && isChanged(d)));
  const rows = $derived(exDescriptors.filter(d => !diffOnly || factoryComparison(d)==='different').filter(d=>!stagedOnly || isChanged(d)).filter(d => !hideReadonly || d.writable).filter(d => activeCategory === 'ALL' || categoryOf(d.number) === activeCategory).filter(d => {
    const q = query.trim().toLowerCase();
    return !q || d.label.toLowerCase().includes(q) || d.id.toLowerCase().includes(q) || d.description.toLowerCase().includes(q) || Number(q) === d.number;
  }));
  const previewValues = $derived.by(()=>{
    if (previewNumber === null) return {};
    return Object.fromEntries(exDescriptors.map(d=>[d.number,newOf(d)]).filter(([,raw])=>raw));
  });
  const canWrite = $derived(operation === 'idle' && changed.length > 0 && changed.every(d => !writeReason(d)));
  function rowStatus(d: ExDescriptor): { label: string; tone: string; message: string } {
    const value = radio.ex[d.number];
    if (operation !== 'idle' && activeRow === d.number || value?.status === 'pending') return {label:'W toku',tone:'neutral',message:operation === 'read' ? 'Odczytywanie...' : 'Trwa odczyt po zapisie.'};
    if (value?.status === 'mismatch') return {label:'Niezgodny odczyt',tone:'warn',message:value.error ?? 'Radio zwróciło inną wartość.'};
    if (value?.status === 'unknown' || value?.status === 'error') return {label:value.status === 'error' ? 'Błąd' : 'Nieustalony',tone:'warn',message:value.error ?? 'Wynik zapisu niepotwierdzony.'};
    if (baselines[d.number] && !validContext(d)) return {label:'Odczyt zmieniony',tone:'warn',message:'Odrzuć szkic i sprawdź aktualny odczyt.'};
    if (feedback[d.number]?.state === 'error') return {label:'Błąd',tone:'warn',message:feedback[d.number].message};
    if (!value) return {label:'Brak odczytu',tone:'neutral',message:''};
    if (value.epoch !== radio.epoch || !ready) return {label:'Historyczny',tone:'warn',message:'Odczyt nie należy do aktywnego połączenia.'};
    if (isChanged(d)) return {label:validation(d) ? 'Błędna wartość' : 'Szkic',tone:'warn',message:validation(d)};
    if (canonicalExReadValue(d.number,value.raw)===null) return {label:'Wartość surowa',tone:'warn',message:'Radio zwróciło wartość spoza profilu. Zapis zablokowany.'};
    if (value.status === 'confirmed') return {label:'Potwierdzono',tone:'ok',message:''};
    return {label:'Odczytano',tone:'neutral',message:''};
  }
  function cancel(message = 'Przerwano kolejne kroki. Wynik trwającej próby sprawdź w kolumnie Odczyt.') { generation++; operation = 'idle'; activeRow = null; progress = message; }
  function active(ticket: number, epoch: string): boolean { return !disposed && ticket === generation && radio.epoch === epoch && ready && manualIdle; }
  async function readItems(items: readonly ExDescriptor[]) {
    if (operation !== 'idle' || !ready || !manualIdle) return;
    const ticket = ++generation;
    const epoch = radio.epoch;
    operation = 'read';
    let completed = 0;
    let errors = 0;
    progress = `Odczyt 0 / ${items.length}`;
    try {
      for (const d of items) {
        if (!active(ticket,epoch)) break;
        activeRow = d.number;
        try {
          const result = await onreadex(d.number);
          if (!active(ticket,epoch)) break;
          if (result.epoch !== epoch || !['read','confirmed','mismatch'].includes(result.status)) throw new Error(result.error ?? 'Brak potwierdzonego odczytu.');
          delete feedback[d.number];
        } catch (error) {
          if (!active(ticket,epoch)) break;
          feedback[d.number] = {state:'error',message:error instanceof Error ? error.message : 'Błąd odczytu.'};
          errors++;
        }
        completed++;
        progress = `Odczyt ${completed} / ${items.length}${errors ? `, błędy: ${errors}` : ''}`;
      }
    } finally { if (ticket === generation && !disposed) { operation = 'idle'; activeRow = null; } }
  }
  async function writeChanged() {
    if (!canWrite) return;
    const ticket = ++generation;
    const epoch = radio.epoch;
    const items = changed.map(d => ({descriptor:d,raw:newOf(d),expectedRaw:baselines[d.number].raw}));
    operation = 'write';
    let completed = 0;
    progress = `Zapis 0 / ${items.length}`;
    try {
      for (const item of items) {
        const d = item.descriptor;
        if (!active(ticket,epoch)) break;
        if (writeReason(d) || baselines[d.number]?.raw !== item.expectedRaw) { progress = `${d.id}: kontekst zmienił się. Zapis kolejnych pozycji przerwany.`; break; }
        activeRow = d.number;
        try {
          const result = await onwriteex(d.number,item.raw,item.expectedRaw);
          if (!active(ticket,epoch)) break;
          if (result.epoch !== epoch || result.status !== 'confirmed' || canonicalExReadValue(d.number,result.raw) !== item.raw) { progress = `${d.id}: ${result.error ?? 'Odczyt nie potwierdził zapisu. Zapis kolejnych pozycji przerwany.'}`; break; }
          delete drafts[d.number]; delete baselines[d.number]; delete feedback[d.number];
          completed++;
          progress = `Zapis ${completed} / ${items.length}, potwierdzone odczytem.`;
        } catch (error) {
          if (!active(ticket,epoch)) break;
          feedback[d.number] = {state:'error',message:error instanceof Error ? error.message : 'Nie potwierdzono zapisu.'};
          progress = `${d.id}: brak potwierdzenia, zapis kolejnych pozycji przerwany. Nie zakładaj przywrócenia nastaw.`;
          break;
        }
      }
    } finally { if (ticket === generation && !disposed) { operation = 'idle'; activeRow = null; } }
  }
  function categoryKeys(event: KeyboardEvent) {
    const index = categories.indexOf(activeCategory);
    let next = index;
    if (event.key === 'ArrowRight') next = (index+1)%categories.length;
    else if (event.key === 'ArrowLeft') next = (index+categories.length-1)%categories.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = categories.length-1;
    else return;
    event.preventDefault(); activeCategory = categories[next];
    (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  }
</script>

<div class="editor" style:--search-height={`${searchHeight}px`}>
  <Card pad={false} title={t("Menu radia")} meta={`${rows.length} / ${exDescriptors.length}`} style="flex:1;min-width:0;min-height:0;" bodyStyle="overflow:auto;min-height:0;">
    {#snippet actions()}
      <Button size="sm" variant="ghost" disabled={!ready || !manualIdle || operation !== 'idle'} onclick={() => void readItems(exDescriptors)} ariaLabel={t("Odczytaj wszystkie pozycje EX")}>{#snippet icon()}<Icon name="download" size={14} />{/snippet}Odczytaj</Button>
      <Button size="sm" variant="success" disabled={!canWrite} onclick={() => void writeChanged()}>{#snippet icon()}<Icon name="upload" size={14} />{/snippet}{changed.length ? `${t('Zapisz')} (${changed.length})` : t('Zapisz')}</Button>
      {#if operation !== 'idle'}<Button size="sm" variant="warning" onclick={() => cancel()}>Przerwij</Button>{/if}
    {/snippet}
    <div class="exe-search" bind:this={searchElement}>
      <div class="categories" role="radiogroup" aria-label="Kategorie menu EX" tabindex="-1" onkeydown={categoryKeys}>
        {#each categories as category}
          <button type="button" role="radio" aria-checked={category === activeCategory} tabindex={category === activeCategory ? 0 : -1} class:active={category === activeCategory} onclick={() => activeCategory = category}>{category === 'ALL' ? t("Wszystkie") : category}</button>
        {/each}
      </div>
      <div class="filters">
        <select class="category-select" aria-label="Kategoria menu EX" bind:value={activeCategory}>
          {#each categories as category}<option value={category}>{category === 'ALL' ? t("Wszystkie kategorie") : category}</option>{/each}
        </select>
        <input type="search" bind:value={query} aria-label={t("Szukaj w menu radia")} placeholder={t("Szukaj nazwy lub numeru")} />
        <div class="toggles">
          <button type="button" aria-pressed={diffOnly} onclick={() => diffOnly = !diffOnly}>{t("Różnice fabryczne")}</button>
          <button type="button" aria-pressed={stagedOnly} onclick={() => stagedOnly = !stagedOnly}>{t("Szkice")}</button>
          <button type="button" aria-pressed={hideReadonly} onclick={() => hideReadonly = !hideReadonly}>{t("Edytowalne")}</button>
        </div>
      </div>
      {#if progress}<span class="batch-progress" aria-live="polite">{t(progress)}</span>{/if}
    </div>
    <div class="table-scroll">
      <table class="exe-table">
        <colgroup><col class="col-no" /><col class="col-name" /><col class="col-range" /><col class="col-value" /><col class="col-value" /><col class="col-new" /><col /></colgroup>
        <thead><tr>{#each ['Nr','Nazwa','Zakres','Fabryczna','Odczyt','Nowa','Stan'] as heading}<th scope="col">{t(heading)}</th>{/each}</tr></thead>
        <tbody>
          {#each rows as d,i (d.number)}
            {@const menu = menus.get(d.number)!}
            {@const value = radio.ex[d.number]}
            {@const observed = current(d.number)}
            {@const status = rowStatus(d)}
            {@const comparison = factoryComparison(d)}
            {@const draft = newOf(d)}
            {@const draftComparison = draft ? compareExFactoryDefault(d.number, draft) : 'unknown'}
            <tr class:zebra={i % 2 === 1}>
              <td class="c-dim number">{String(d.number).padStart(3,'0')}</td>
              <td class="c-name"><ExMenuName descriptor={d} active={visible} onselect={() => selectedId = d.id} /></td>
              <td class="range" data-label={t("Zakres")}>{catalogText(menu.range)}</td>
              <td class="c-default" class:factory-known={d.factoryDefaultRaw !== undefined} data-label={t("Fabryczna")} title={t(d.factoryDefaultNote ?? 'Wartość fabryczna z instrukcji OM2111A.')}>{d.factoryDefaultRaw !== undefined ? formatExValue(d.number, d.factoryDefaultRaw) : t(d.factoryDefault ?? 'Nieustalona')}</td>
              <td class="current" data-label={t("Odczyt")} class:factory-same={comparison === 'same'} class:factory-different={comparison === 'different'}>
                {value?.raw ? value.display || value.raw : '-'}
                {#if value?.raw && !observed}<small>{value.status === 'pending' ? t("Ostatni odczyt") : t("Historyczny")}</small>{/if}
              </td>
              <td class="c-new" data-label={t("Nowa")}>
                {#if d.writable && d.choices}
                  <ExValueSelect descriptor={d} value={draft} describedby={`ex-status-${d.number}`}
                    comparison={draftComparison} placeholder={observed ? t("Nieznana wartość") : t("Brak odczytu")}
                    onchange={raw => stage(d,raw)} disabled={!editableRead(d) || operation !== 'idle'} />
                {:else if menu.labels.length}
                  <ExOptionsPreview descriptor={d} labels={menu.labels} />
                {:else}
                  <span class="readonly" title={d.reason ? t(d.reason) : undefined}>{t("Tylko odczyt")}</span>
                {/if}
              </td>
              <td class="status-cell">
                <div id={`ex-status-${d.number}`} class="exe-status">
                  <span class="status-label" class:warn={status.tone === 'warn'} class:ok={status.tone === 'ok'}>{t(status.label)}</span>
                  <button class="row-read" disabled={!ready || !manualIdle || operation !== 'idle'} aria-label={`${t('Odczytaj')} ${d.id}`} onclick={() => { selectedId=d.id; void readItems([d]); }}>Odczytaj</button>
                  {#if drafts[d.number] !== undefined}<button class="row-read" disabled={operation !== 'idle'} aria-label={`${t('Odrzuć szkic')} ${d.id}`} onclick={() => discard(d.number)}>{t("Odrzuć")}</button>{/if}
                  {#if status.message}<small>{t(status.message)}</small>{/if}
                </div>
              </td>
            </tr>
            {#if previewNumber === d.number}
              <tr class="preview-row"><td colspan="7">
                <button class="preview-close" aria-label={t("Zamknij podgląd panelu")} onclick={()=>previewNumber=null}>{t("Zamknij podgląd")}</button>
                <RadioPanelPreview number={d.number} values={previewValues} />
              </td></tr>
            {/if}
          {/each}
          {#if !rows.length}<tr><td class="exe-empty" colspan="7">{t("Brak pasujących funkcji. Zmień filtr, nazwę lub numer.")}</td></tr>{/if}
        </tbody>
      </table>
    </div>
  </Card>
</div>

<style>
  .editor { display:flex; flex:1; flex-direction:column; min-width:0; min-height:0; height:100%; container-type:inline-size; }
  .editor :global(.ds-card-header) { flex-wrap:wrap; }
  .editor :global(.ds-card-actions) { flex-wrap:wrap; min-width:0; }
  .exe-search { padding:8px 10px; border-bottom:1px solid var(--border); background:var(--bg-panel); position:sticky; top:0; z-index:2; }
  .categories,.filters,.toggles { display:flex; align-items:center; flex-wrap:wrap; gap:4px; }
  .categories { gap:2px; margin-bottom:6px; }
  .categories button,.toggles button { min-height:28px; padding:3px 7px; color:var(--text-2); font:600 11px var(--font-ui); }
  .categories button { border-color:transparent; background:transparent; }
  .categories button.active,.toggles button[aria-pressed=true] { border-color:var(--rx-dim); color:var(--rx); background:var(--rx-wash); }
  .category-select { display:none; }
  .filters input { width:min(250px,100%); }
  .filters input,.category-select { height:32px; padding:4px 7px; font-size:12px; }
  .batch-progress { display:block; margin-top:5px; font-size:12px; }
  .exe-table { width:100%; table-layout:fixed; white-space:normal; font-family:var(--font-mono); }
  .col-no { width:5%; }.col-name { width:21%; }.col-range { width:17%; }.col-value { width:12%; }.col-new { width:16%; }
  .exe-table th { position:sticky; top:var(--search-height); z-index:1; background:var(--bg-panel-2); font:600 10px var(--font-ui); letter-spacing:.06em; }
  .exe-table th,.exe-table td { padding:7px 8px; overflow-wrap:anywhere; }
  .exe-table td { border-top:1px solid var(--border); color:var(--text-2); font-size:12px; }
  .exe-table tbody tr { height:46px; }
  .exe-table tr.zebra { background:var(--bg-panel-2); }
  .exe-table .range,.exe-table .number,.readonly { color:var(--text-3); font-size:11px; }
  .range,.readonly,.status-cell { font-family:var(--font-ui); }
  .exe-table .factory-known,.exe-table .factory-same { color:#83c1fa; }
  .exe-table .factory-different { color:var(--warn); font-weight:600; }
  .current small,.exe-status small { display:block; width:100%; color:var(--text-3); font:11px/1.35 var(--font-ui); }
  .exe-status { display:flex; flex-wrap:wrap; align-items:center; gap:4px 8px; }
  .status-label { color:var(--text-3); font:600 10px var(--font-ui); }
  .status-label.warn { color:var(--warn); }.status-label.ok { color:var(--ok); }
  .row-read { min-height:28px; padding:2px 6px; font:11px var(--font-ui); }
  .preview-row td {grid-column:1/-1;} .preview-close {display:block;margin:0 auto 5px;}
  .exe-table .exe-empty { padding:28px 12px; text-align:center; font-family:var(--font-ui); }
  @container (max-width:760px) {
    .categories { display:none; }.category-select { display:block; flex:1 1 130px; }
    .filters input { flex:2 1 140px; width:0; }
    .toggles { flex-wrap:wrap; }
    .exe-table,.exe-table tbody { display:block; }
    .exe-table colgroup { display:none; }
    .exe-table thead { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
    .exe-table tbody tr { display:grid; height:auto; grid-template-columns:repeat(3,minmax(0,1fr)); gap:7px 10px; padding:10px; border-bottom:1px solid var(--border); }
    .exe-table td { display:block; padding:0; border:0; min-width:0; }
    .number { grid-column:1/-1; grid-row:1; align-self:center; justify-self:start; }
    .c-name { grid-column:1/-1; grid-row:1; margin-left:32px; }
    .range { grid-column:1/-1; }
    td[data-label]::before { content:attr(data-label); display:block; font:500 10px var(--font-ui); color:var(--text-3); margin-bottom:3px; }
    td.range::before { display:inline; margin-right:6px; }
    .status-cell,.exe-empty { grid-column:1/-1; }
  }
  @container (max-width:440px) {
    .editor :global(.ds-card-header) { align-items:flex-start; flex-direction:column; gap:5px; }
    .editor :global(.ds-card-titlewrap) { flex:none; width:100%; justify-content:space-between; }
    .editor :global(.ds-card-actions) { width:100%; }
  }
  @media(max-height:550px) { .exe-search { position:static; }.exe-table th { top:0; } }
</style>
