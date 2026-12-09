<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import {onDestroy} from 'svelte';
  import Card from './SettingsCard.svelte';
  import AprsPreview from './AprsPreview.svelte';
  import AprsWavDecode from './AprsWavDecode.svelte';
  import {landPath} from './maidenhead-land';
  import {heardFrame,heardStations,type HeardFrame} from '../features/aprs/monitor';
  import {receiveAprs} from '../features/aprs/live';
  import type {GeneratedTxPath} from '../features/transmit/generated-path';
  import type {RxPcmSubscribe} from '../audio/rx-pcm';
  import type {RadioSnapshot} from '../radio/session-types';
  let {subscribeRxPcm,liveMode=false,rxRunning=false,onopen,ontransmit,txAllowed=false,txActive=false,onstop}:{radio:RadioSnapshot;now:number;subscribeRxPcm?:RxPcmSubscribe;liveMode?:boolean;rxRunning?:boolean;onopen?:(view:string)=>void;ontransmit?:(pcm:Int16Array,rate:number,path:GeneratedTxPath)=>Promise<void>;txAllowed?:boolean;txActive?:boolean;onstop?:()=>Promise<void>}=$props();
  let frames=$state.raw<HeardFrame[]>([]),active=$state(false),status=$state('Monitor zatrzymany.'),filter=$state('wszystkie');
  let controller:AbortController|undefined;
  const visible=$derived(frames.filter(f=>filter==='wszystkie'||f.source===filter));
  const stations=$derived(heardStations(visible));
  const points=$derived(stations.filter(s=>s.point));
  const bounds=$derived.by(()=>{
    if(!points.length)return {x:0,y:0,w:360,h:180};
    const xs=points.map(s=>s.point!.lon+180),ys=points.map(s=>90-s.point!.lat);
    const x=Math.min(...xs),y=Math.min(...ys);
    const w=Math.min(360,Math.max(4,(Math.max(...xs)-x)*1.25,2*(Math.max(...ys)-y)*1.25)),h=w/2;
    return {x:Math.max(0,Math.min(360-w,(x+Math.max(...xs)-w)/2)),y:Math.max(0,Math.min(180-h,(y+Math.max(...ys)-h)/2)),w,h};
  });
  const stamp=(n:number)=>new Date(n).toISOString().slice(11,19);
  function append(texts:string[],source:HeardFrame['source']){
    const at=Date.now();
    const rows=texts.map(text=>heardFrame(text,source,at)).filter((f):f is HeardFrame=>!!f);
    frames=[...frames,...rows].slice(-1000);
  }
  function stop(reason='Monitor zatrzymany.'){
    controller?.abort();controller=undefined;active=false;status=reason;
  }
  onDestroy(()=>controller?.abort());
  $effect(()=>{if(active && !rxRunning)stop('Tor audio RX został zatrzymany.');});
  async function start(){
    if(active||!subscribeRxPcm||!rxRunning)return;
    const run=new AbortController();controller=run;active=true;status='Podłączanie do PCM odbiornika...';
    try{
      await receiveAprs(subscribeRxPcm,rows=>append(rows,'USB RX'),stop,run.signal);
      if(!run.signal.aborted)status='Monitor odbiera AX.25 z USB RX, 1200 Bd.';
    }catch(error){if(!run.signal.aborted)stop(error instanceof Error?error.message:'Błąd odbiornika APRS.');}
  }
</script>
<div class="aprs-grid">
  <div class="column">
    <Card title={t("Usłyszane stacje")} meta={points.length+' pozycji'}>
      <svg class="map" viewBox={`${bounds.x} ${bounds.y} ${bounds.w} ${bounds.h}`} aria-label="Mapa pozycji APRS" role="img">
        <path d={landPath} fill="#71837a"/>
        {#each points as station}
          <circle cx={station.point!.lon+180} cy={90-station.point!.lat} r={bounds.w*.009} fill={station.source==='WAV'?'#ffbf6b':'#70dfff'} stroke="#172d40" stroke-width={bounds.w*.002}><title>{station.call} · {station.source}</title></circle>
        {/each}
      </svg>
      {#if !points.length}<p>{t("Brak odebranych pozycji.")}</p>{:else}<small>{t("Punkty niebieskie: USB RX. Pomarańczowe: plik WAV.")}</small>{/if}
    </Card>
    <Card title="Monitor" meta={visible.length+' ramek'}>
      <div class="actions"><label>{t("Źródło")} <select bind:value={filter}><option>wszystkie</option><option>USB RX</option><option>WAV</option></select></label>
        <button disabled={!frames.length} onclick={()=>frames=[]}>{t("Wyczyść monitor i stacje")}</button></div>
      {#if visible.length}<ol aria-label="Historia ramek APRS">{#each visible.slice().reverse() as row}<li><small>{stamp(row.at)} UTC · {row.source}</small><code>{row.text}</code></li>{/each}</ol>{:else}<p>{t("Brak odebranych ramek.")}</p>{/if}
    </Card>
  </div>
  <div class="column">
    {#if liveMode}<Card title={t("Odbiór APRS")}>
      <p>{t("Monitor korzysta z uruchomionego toru audio USB RX 48 kHz. Historia mieści 1000 ramek. Godzina wskazuje moment dekodowania.")}</p>
      <div class="actions"><button disabled={active||!rxRunning||!subscribeRxPcm} onclick={start}>{t("Rozpocznij odbiór APRS")}</button>
        <button disabled={!active} onclick={()=>stop()}>{t("Zatrzymaj odbiór APRS")}</button>
        {#if !rxRunning}<button onclick={()=>onopen?.('audio')}>{t("Otwórz dźwięk")}</button>{/if}</div>
      <p role="status">{t(status)}</p>
    </Card>{/if}
    <Card title="Stacje" meta={String(stations.length)}>
      {#if stations.length}<ul>{#each stations as s}<li><strong>{s.call}</strong> · {s.source} · {s.count}×
        <small>{stamp(s.at)} UTC{s.point?' · '+s.point.lat.toFixed(5)+', '+s.point.lon.toFixed(5):t(" · brak pozycji")}</small></li>{/each}</ul>{:else}<p>{t("Brak stacji.")}</p>{/if}
    </Card>
    <details open><summary>{t("Lokalne APRS i plik WAV")}</summary><AprsPreview embedded {ontransmit} {txAllowed} {txActive} {onstop}/><AprsWavDecode onframes={rows=>append(rows,'WAV')}/></details>
  </div>
</div>
<style>
  .aprs-grid {padding:12px;display:grid;grid-template-columns:minmax(0,1fr) minmax(17rem,25rem);gap:12px;align-items:start}.column {display:grid;gap:12px;min-width:0}.map {width:100%;aspect-ratio:2/1;background:#172d40;display:block}.actions {display:flex;align-items:center;flex-wrap:wrap;gap:6px}p,small,li {font-size:13px}ol,ul {max-height:35vh;overflow:auto;padding-left:1.6rem}li {margin:5px 0}li small,code {display:block;overflow-wrap:anywhere}code {white-space:pre-wrap}details {padding:10px;background:var(--bg-panel);border:1px solid var(--border)}summary {cursor:pointer}@media(max-width:850px){.aprs-grid{grid-template-columns:minmax(0,1fr)}}
</style>
