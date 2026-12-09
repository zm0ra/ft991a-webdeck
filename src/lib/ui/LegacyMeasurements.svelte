<script module lang="ts">
  import { t } from '../i18n/language.svelte';
  let retained: import('./rx-monitor').RxSample[] = [];
</script>
<script lang="ts">
  import { untrack,onDestroy } from 'svelte';
  import Card from './SettingsCard.svelte';
  import type { RadioSnapshot } from '../radio/session-types';
  import { csvSamples,rxSample,type RxSample } from './rx-monitor';
  let { radio,now }:{radio:RadioSnapshot;now:number}=$props();
  let samples=$state.raw<RxSample[]>(retained), capturing=$state(false);
  onDestroy(()=>{if(typeof window!=='undefined') retained=samples;});
  let epoch='', started=0;
  const current=$derived(rxSample(radio,now));
  const graph=$derived(samples.slice(-120));
  const points=$derived(graph.map(r=>[(r.at-graph[0].at)/Math.max(1,graph[graph.length-1].at-graph[0].at)*600,127.5-r.raw/2].join(',')).join(' '));
  function capture(){
    samples=[]; epoch=radio.epoch; started=Date.now(); capturing=true;
  }
  $effect(()=>{
    const sample=current;
    if(capturing && (epoch!==radio.epoch || radio.status!=='ready')) {capturing=false;return;}
    if(capturing && sample && sample.at>=started) untrack(()=>{
      if(sample.at>(samples.at(-1)?.at??0)) samples=[...samples.slice(-3599),sample];
    });
  });
  const stamp=(n:number)=>new Date(n).toISOString().slice(11,23);
  function download(){
    const url=URL.createObjectURL(new Blob([csvSamples(samples)],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='FT991A-RX-'+new Date(samples[0].at).toISOString().replaceAll(':','-')+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
</script>
<div class="measure">
  <div class="main">
    <Card title="Rejestrator S-metru RX" meta="CAT SM0">
      <p>{t("Śledź poziom odbieranego sygnału i zapisz odczyty z czasem UTC do pliku CSV.")}</p>
      <strong class="reading">{current?.raw??'--'}</strong> / 255
      <p>{current ? stamp(current.at)+' UTC' : t("Brak świeżego odczytu w odbiorze.")}</p>
      <meter min="0" max="255" value={current?.raw??0} aria-label={t("Poziom sygnału RX")}></meter>
    </Card>
    <Card title={t("Trend odbioru")} meta={t("Ostatnie 120 próbek")}>
      {#if graph.length>1}
        <svg viewBox="0 0 600 128" preserveAspectRatio="none" role="img" aria-label={t("Poziom SM0 według czasu, skala od 0 do 255")}><polyline {points} fill="none" stroke="var(--accent,#83c1fa)" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
        <div class="times"><span>{stamp(graph[0].at)} UTC</span><span>{stamp(graph[graph.length-1].at)} UTC</span></div>
      {:else}<p>{t("Wykres pojawi się po zebraniu dwóch próbek.")}</p>{/if}
    </Card>
    <Card title={t("Historia próbek")} meta={String(samples.length)+' / 3600'}>
      {#if samples.length}<div class="history"><table><thead><tr><th>UTC</th><th>SM0</th><th>MHz</th><th>{t("Tryb")}</th></tr></thead><tbody>
        {#each samples.slice(-120).reverse() as row}<tr><td>{stamp(row.at)}</td><td>{row.raw}</td><td>{row.hz?(row.hz/1e6).toFixed(6):'--'}</td><td>{row.mode??'--'}</td></tr>{/each}
      </tbody></table></div>{:else}<p>{t("Brak zarejestrowanych próbek.")}</p>{/if}
    </Card>
  </div>
  <Card title={t("Zapis odczytów S-metru")}>
    <p>{t("Skala SM0 obejmuje wartości od 0 do 255. W tabeli widać ostatnie 120 próbek. CSV zawiera do 3600 ostatnich próbek bieżącego zapisu. Wyjście z widoku zatrzymuje rejestrację. Próbki są dostępne do zamknięcia lub odświeżenia karty.")}</p>
    {#if capturing}<button onclick={()=>capturing=false}>{t("Zatrzymaj rejestrację")}</button>{:else}
      <button disabled={!current || samples.length>0} onclick={capture}>{t("Rozpocznij rejestrację RX")}</button>{/if}
    <button disabled={!samples.length} onclick={download}>{t("Zapisz próbki do CSV")}</button>
    <button disabled={capturing || !samples.length} onclick={()=>samples=[]}>{t("Wyczyść historię")}</button>
  </Card>
</div>
<style>
  .measure {padding:12px 16px;display:grid;grid-template-columns:minmax(0,1fr) minmax(15rem,20rem);align-items:start;gap:12px}.main {display:grid;gap:12px;min-width:0}.reading {font:2rem var(--font-mono)}meter,svg {display:block;width:100%}svg {height:140px;background:var(--bg-panel-2)}.times {display:flex;justify-content:space-between;font:11px var(--font-mono)}.history {overflow:auto;max-height:34vh}table {width:100%;text-align:left;font:12px var(--font-mono)}p {font-size:13px}button {margin:3px} @media(max-width:850px){.measure {grid-template-columns:minmax(0,1fr);padding:10px}}
</style>
