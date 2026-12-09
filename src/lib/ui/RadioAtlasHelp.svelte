<script lang="ts">
  import {t} from '../i18n/language.svelte';
  import {catalogText, exLabel} from '../radio/catalog-i18n';
  import RadioPanelPreview from './RadioPanelPreview.svelte';
  import RadioAtlas from './RadioAtlas.svelte';
  import StatusBadge from './StatusBadge.svelte';
  import { radioFunctions, searchFunctions, selectFunction } from '../radio/catalog';
  import { getExDescriptor, canonicalExReadValue } from '../cat/ex-profile';
  import type { RadioSnapshot } from '../radio/session-types';

  let { query = $bindable(''), selectedId = $bindable('EX001'), radio }: {
    query?: string; selectedId?: string; radio: RadioSnapshot;
  } = $props();
  const results = $derived(searchFunctions(query, catalogText));
  const selected = $derived(selectFunction(selectedId));
  const atlasSelected = $derived((selected?.location.hotspot_reference ? selectFunction(selected.location.hotspot_reference)?.functionId : undefined) ?? selected?.functionId);
  const descriptor = $derived(selected && /^EX[0-9]{3}$/.test(selected.id) ? getExDescriptor(Number(selected.id.slice(2))) : undefined);
  const currentEx = $derived(descriptor ? radio.ex[descriptor.number] : undefined);
  const currentObserved = $derived(radio.status === 'ready' && currentEx !== undefined && currentEx.epoch === radio.epoch && ['read','confirmed','mismatch'].includes(currentEx.status));
  const previewValues = $derived.by(() => {
    const result: Record<number,string> = {};
    for (const [key,reading] of Object.entries(radio.ex)) {
      if (radio.status !== 'ready' || !reading || reading.epoch !== radio.epoch || !['read','confirmed','mismatch'].includes(reading.status)) continue;
      const canonical = canonicalExReadValue(Number(key), reading.raw);
      if (canonical) result[Number(key)] = canonical;
    }
    return result;
  });
  const menuCount = radioFunctions.filter(row => row.kind === 'menu').length;
  const displayValue = (value: unknown) => value === null || value === undefined ? t('Nieustalona') : typeof value === 'string' ? catalogText(value) : JSON.stringify(value);
  function selectFromAtlas(functionId: string) {
    const record = selectFunction(functionId);
    if (record) selectedId = record.id;
  }
  function readingStatus(): string {
    if (!currentEx) return 'unknown';
    if (currentEx.epoch !== radio.epoch || radio.status !== 'ready') return 'stale';
    return ['read','confirmed'].includes(currentEx.status) ? 'readback' : currentEx.status;
  }
  const ctext = (value: string) => catalogText(value);
</script>

<div class="view-heading">
  <div><p class="eyebrow">{t("Radio / CAT / menu EX")}</p><h1>{t('Poznaj FT-991A')}</h1><p>{t('Wybierz element na panelu lub wyszukaj funkcję. Atlas jest pomocą tylko do odczytu. Nie wysyła poleceń do radia.')}</p></div>
  <span class="quiet mono">{radioFunctions.length} {t('opisów')} / {menuCount} EX</span>
</div>
<div class="configuration-grid">
  <section class="surface"><RadioAtlas selectedId={atlasSelected} onselect={selectFromAtlas} />
    <details class="atlas-preview"><summary>{t('Symulator ekranu i diod')}</summary><RadioPanelPreview controls number={6} values={previewValues}/></details>
  </section>
  <section class="surface function-panel">
    {#if selected}
      <div class="card-heading"><span>{selected.id}</span><StatusBadge status={descriptor ? readingStatus() : 'unknown'} label={t('Odczyt')} /></div>
      <h2>{descriptor ? exLabel(selected.name) : ctext(selected.name)}</h2><p>{ctext(selected.description)}</p>
      <dl>
        <dt>{t('Gdzie znaleźć')}</dt><dd>{selected.location.path.map(catalogText).join(' → ')}</dd>
        <dt>{t('Zakres i opcje')}</dt><dd>{catalogText(selected.parameters.display_range ?? 'Zależne od funkcji i profilu')}</dd>
        <dt>{t('Fabryczna wartość według dokumentacji')}</dt><dd>{displayValue(selected.factoryDefault)}</dd>
        <dt>{t('Kiedy używać')}</dt><dd>{ctext(selected.tradeoffs)}</dd>
        <dt>{t('Aktualna wartość radia')}</dt><dd>{#if currentObserved && currentEx}<strong>{currentEx.display || currentEx.raw}</strong> <span class="mono">(P2: {currentEx.raw})</span><small>{t('Odczyt')}: {new Date(currentEx.at).toLocaleTimeString(undefined, { hour12: false })}. {t('Dotyczy bieżącego połączenia.')}</small>{:else}{t('Nieustalona. Brak potwierdzonego odczytu w bieżącym połączeniu.')}{/if}</dd>
      </dl>
      <div class="readback-notice">{t('Wartość fabryczna z instrukcji nie jest odczytem Twojego radia.')} {t('Atlas pokazuje opisy i wcześniej odebrane dane.')} {t('Odczyt i zapis wykonasz w Menu radia.')}</div>
      {#if descriptor}
        <p><a class="menu-link" href={'/settings?section=Radio%20Menu&ex=' + descriptor.id}>{t('Otwórz')} {descriptor.id} {t('w Menu radia')}</a></p>
      {/if}
      <details><summary>{t('Zależności i źródła')}</summary>
        <ul>{#each selected.dependencies as dependency}<li>{catalogText(dependency)}</li>{/each}</ul>
        <ul>{#each selected.sources as source}<li>{source.source_id}{source.printed_page ? `, ${catalogText('strona')} ${source.printed_page}` : ''}</li>{/each}</ul>
      </details>
    {/if}
  </section>
</div>
<section class="surface catalogue">
  <div class="catalogue-heading"><h2>{t('Wszystkie funkcje')}</h2><label>{t('Wyszukaj')}<input type="search" bind:value={query} placeholder={t('Nazwa, zastosowanie, EX lub przycisk')} /></label><span class="quiet" aria-live="polite">{t('Wyników')}: {results.length}</span></div>
  <div class="catalogue-results">
    {#each results as row}<button class:selected={selected?.id === row.id} onclick={() => selectedId = row.id}><span class="catalogue-id">{row.id}</span><span><strong>{(/^EX\d{3}$/.test(row.id)) ? exLabel(row.name) : catalogText(row.name)}</strong><small>{catalogText(row.description)}</small></span></button>{/each}
    {#if results.length === 0}<p>{t("Brak pasujących funkcji. Zmień nazwę lub numer.")}</p>{/if}
  </div>
</section>

<style>
  dd small { display:block; margin-top:4px; color:var(--text-3); }
  .menu-link {display:inline-flex;align-items:center;min-height:36px;padding:4px 10px;border:1px solid var(--border-strong);border-radius:4px;color:var(--rx);}
  @media(max-width:680px) {.menu-link{min-height:44px;font-size:16px;}}
</style>
