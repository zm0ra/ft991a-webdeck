<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import { onMount } from 'svelte';
  import { fetchPropagationFeed, geomagneticLabel, geomagneticObservations, observationStale, propagationFeeds, solarObservations, type GeomagneticObservation, type Observation } from './propagation';

  const readingGuide = t('F10.7 opisuje aktywność słoneczną, Kp zaburzenia pola Ziemi. Wzrost Kp może utrudniać łączności HF, szczególnie na trasach polarnych. Warunki konkretnej trasy zależą też od pory dnia, pasma i położenia stacji.');
  let { ondx }: { ondx?: () => void } = $props();
  let solar = $state<Observation>();
  let geomagnetic = $state<GeomagneticObservation[]>([]);
  let busy = $state(false);
  let errors = $state<string[]>([]);
  let now = $state(Date.now());
  let controller: AbortController | undefined;
  const kp = $derived(geomagnetic.at(-1));
  const solarOld = $derived(solar ? observationStale(solar, 36, now) : false);
  const kpOld = $derived(kp ? observationStale(kp, 6, now) : false);
  const stamp = (time: number) => new Date(time).toLocaleString('pl-PL', { timeZone: 'UTC', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' UTC';

  async function refresh() {
    if (busy) return;
    busy = true;
    errors = [];
    const current = new AbortController();
    controller = current;
    const timeout = setTimeout(() => current.abort(), 12_000);
    const result = await Promise.allSettled([
      fetchPropagationFeed(propagationFeeds.solar, current.signal),
      fetchPropagationFeed(propagationFeeds.geomagnetic, current.signal)
    ]);
    clearTimeout(timeout);
    if (controller !== current) return;
    now = Date.now();
    const latestSolar = result[0].status === 'fulfilled' ? solarObservations(result[0].value, now).at(-1) : undefined;
    const latestKp = result[1].status === 'fulfilled' ? geomagneticObservations(result[1].value, now) : [];
    if (latestSolar) solar = latestSolar;
    else errors.push(t('Nie udało się odświeżyć F10.7.'));
    if (latestKp.length) geomagnetic = latestKp.slice(-8);
    else errors.push(t('Nie udało się odświeżyć Kp.'));
    busy = false;
  }

  onMount(() => {
    void refresh();
    const clock = setInterval(() => { now = Date.now(); }, 60_000);
    return () => { controller?.abort(); controller = undefined; clearInterval(clock); };
  });
</script>

<section class="instrument plot-card propagation-panel" aria-label={t('Propagacja i warunki jonosferyczne')}>
  <header><h2>{t('PROPAGACJA')}</h2><button disabled={busy} onclick={refresh}>{t(busy ? 'Pobieranie…' : 'Odśwież')}</button>{#if ondx}<button onclick={ondx}>{t('Klaster DX')}</button>{/if}</header>
  <div class="conditions">
    <div class="indices">
      <div class:old={solarOld}><span>F10.7 / SFI</span><strong>{solar?.value.toFixed(0) ?? '--'} <small>sfu</small></strong><time>{solar ? stamp(solar.time) : t('Brak pomiaru')}</time>{#if solarOld}<small>{t('Pomiar nieaktualny')}</small>{/if}</div>
      <div class:old={kpOld}><span>Kp (3 h)</span><strong>{kp?.value.toFixed(2) ?? '--'}</strong><time>{kp ? stamp(kp.time) : t('Brak pomiaru')}</time>{#if kpOld}<small>{t('Pomiar nieaktualny')}</small>{/if}</div>
    </div>
    {#if kp}
      <div class="field-status" class:warning={kp.value >= 4 || kpOld}>{kpOld ? t('Ostatni znany stan') + ': ' : ''}{t(geomagneticLabel(kp.value))}</div>
      <div class="history" role="img" aria-label={t('Historia Kp: ') + geomagnetic.map(item => `${stamp(item.time)}: ${item.value}`).join('; ')}>
        {#each geomagnetic as item}<div title={`${stamp(item.time)}: Kp ${item.value}`}><i class:storm={item.value >= 5} style:height={`${Math.max(3, item.value / 9 * 100)}%`}></i><small>{new Date(item.time).getUTCHours().toString().padStart(2, '0')}</small></div>{/each}
      </div>
      <small class="legend">{t('Ostatnie pomiary Kp, godziny UTC')}</small>
    {/if}

    <p class="reading-guide">{readingGuide}</p>
    {#if errors.length}<p class="error" role="status">{errors.join(' ')}{solar || kp ? t(' Wyświetlono ostatnie odebrane pomiary z podanym czasem.') : t(' Sprawdź połączenie z NOAA.')}</p>{/if}
    <a title={readingGuide} href="https://www.swpc.noaa.gov/products/planetary-k-index" target="_blank" rel="noreferrer">{t('Źródło')}: NOAA SWPC</a>
  </div>
</section>

<style>
  .conditions{padding:0 8px 8px;display:flex;flex-direction:column;gap:7px;min-height:0;overflow:auto;flex:1}
  .indices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}
  .indices>div{border:1px solid var(--border);border-radius:4px;padding:8px;display:flex;flex-direction:column;gap:5px;min-width:0;background:var(--bg-panel)}
  .indices span{color:var(--text-2);font-size:11px}.indices strong{font:700 26px var(--font-mono,monospace);color:var(--data-color)}
  time,.indices small,.legend{font-size:10px;color:var(--text-3);line-height:1.35}.indices strong small{font-size:12px}
  .indices .old strong,.indices .old>small,.field-status.warning{color:#e6c77e}.field-status{font-size:12px;color:var(--rx)}
  .history{height:45px;display:flex;gap:6px;align-items:stretch}.history>div{flex:1;position:relative;border-bottom:1px solid var(--border-strong);margin-bottom:13px}
  .history i{display:block;position:absolute;bottom:0;width:100%;background:var(--data-color);min-height:2px}.history i.storm{background:#d7ad64}.history small{position:absolute;top:100%;left:0;font:9px var(--font-mono,monospace);color:var(--text-3)}
  p{margin:0;color:var(--text-2);font-size:11px;line-height:1.4}.error{color:#e6c77e}a{font-size:10px;color:var(--text-2);align-self:flex-start}
  @media(max-width:450px){.indices{gap:4px}.indices>div{padding:5px}.indices strong{font-size:21px}}
  @media(min-width:1101px){
    .reading-guide{display:none}
    .conditions{gap:3px;padding:0 6px 4px}
    .indices>div{display:grid;grid-template-columns:1fr auto;align-items:center;padding:3px 5px;gap:2px}
    .indices strong{font-size:18px}.indices time{grid-column:1/-1}
    .history{min-height:22px;height:28px}.legend,a{line-height:1.1}
  }
</style>
