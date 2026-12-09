<script lang="ts">
  import {t} from '../i18n/language.svelte';
  import { onDestroy } from 'svelte';
  import type { MemoryChannel } from '../cat/memory-codec';
  import { readingIsFresh, type RadioSnapshot } from '../radio/session-types';
  import { MemoryScanner, selectMemoryScanChannels, type MemoryScanFilter, type MemoryScanParams, type MemoryScanState } from '../features/scan/memory';

  let { radio, now, channels, onrecall, onsignal, onreadpms, onstartpms, onstoppms }:{radio:RadioSnapshot;now:number;channels:MemoryChannel[];onrecall:(n:number)=>Promise<void>;onsignal:()=>Promise<number>;onreadpms:()=>Promise<MemoryChannel[]>;onstartpms:(pair:number,direction:1|2)=>Promise<void>;onstoppms:()=>Promise<void>}=$props();
  let filter=$state<MemoryScanFilter>('ALL');
  let dwellMs=$state(750);
  let threshold=$state(60);
  let scanState: MemoryScanState = $state({phase:'stopped'});
  let pmsPair=$state(1),pmsDirection=$state<1|2>(1),pmsBusy=$state(false),pmsStatus=$state('');
  const pmsScanning=$derived(radio.pmsScan?.value==='active'||radio.pmsScan?.value==='unknown');
  const selected=$derived(selectMemoryScanChannels(channels,filter));
  const ready=$derived(radio.status==='ready'&&radio.manualTx.phase==='idle'&&readingIsFresh(radio,radio.tx,now)&&radio.tx.value===false&&readingIsFresh(radio,radio.vox,now)&&radio.vox.value===false&&!radio.settingBusy);
  const scanner=new MemoryScanner({
    recall:number=>onrecall(number),
    readSignal:()=>onsignal(),
    available:(expected)=>ready&&!radio.settingBusy&&(expected===undefined||(readingIsFresh(radio,radio.memoryChannel,now)&&radio.memoryChannel.value===expected)),
    onState:value=>scanState=value
  });
  const running=$derived(scanState.phase==='scanning'||scanState.phase==='holding');
  async function start():Promise<void>{
    if(!ready||running||!selected.length)return;
    const params:MemoryScanParams={filter,dwellMs,resumeMs:1000,threshold,stopMode:'Carrier',priorityChannel:0,direction:1};
    void scanner.start(selected,params).catch(error=>{scanState={phase:'error',error:error instanceof Error?error.message:'Nie udało się uruchomić skanowania.'};});
  }
  async function stop():Promise<void>{await scanner.stop();}
  async function readPms():Promise<void>{if(!ready||pmsBusy)return;pmsBusy=true;pmsStatus='Odczyt P-1L/U ...';try{const edges=await onreadpms();pmsStatus=`Odczytano ${edges.filter(edge=>edge.status==='read').length}/18 granic PMS.`;}catch(error){pmsStatus=error instanceof Error?error.message:'Nie udało się odczytać granic PMS.';}finally{pmsBusy=false;}}
  async function startPms():Promise<void>{if(!ready||pmsBusy||pmsScanning)return;pmsBusy=true;pmsStatus=`Uruchamiam PMS P-${pmsPair}...`;try{await onstartpms(pmsPair,pmsDirection);pmsStatus=`Radio potwierdziło PMS P-${pmsPair} ${pmsDirection===1?'UP':'DOWN'}.`;}catch(error){pmsStatus=error instanceof Error?error.message:'Nie potwierdzono startu PMS.';}finally{pmsBusy=false;}}
  async function stopPms():Promise<void>{pmsBusy=true;pmsStatus='Zatrzymuję skan i sprawdzam SC0...';try{await onstoppms();pmsStatus='Radio potwierdziło SC0. Skan PMS zatrzymany.';}catch(error){pmsStatus=error instanceof Error?error.message:'Nie potwierdzono zatrzymania. Stan pozostaje nieznany.';}finally{pmsBusy=false;}}
  onDestroy(()=>{void scanner.stop();});
</script>

<section class="scan-panel" aria-label={t('Skan pamięci RX')}>
  <h2>{t('Skan pamięci')}</h2>
  <div class="controls">
    <label>{t('Zakres')}<select bind:value={filter} disabled={running}>
      <option value="ALL">{t('Wszystkie odczytane')}</option><option value="2M">2 m</option><option value="70CM">70 cm</option><option value="HF">HF</option>
    </select></label>
    <label>{t('Czas postoju (ms)')}<input type="number" min="100" max="60000" step="100" bind:value={dwellMs} disabled={running}/></label>
    <label>{t('Próg S-metra (raw)')}<input type="number" min="0" max="255" step="1" bind:value={threshold} disabled={running}/></label>
    {#if running}<button type="button" onclick={()=>void stop()}>{t('STOP skan')}</button>{:else}<button type="button" disabled={!ready||!selected.length} onclick={()=>void start()}>{t('Start skanu')}</button>{/if}
    {#if scanState.phase==='holding'}<button type="button" onclick={()=>scanner.skip()}>{t('Pomiń kanał')}</button>{/if}
  </div>
  <p role={scanState.phase==='error'?'alert':'status'}>
    {#if scanState.phase==='scanning'}{t("Skan CH")}{String(scanState.channel).padStart(3,'0')} · {((scanState.frequencyHz??0)/1e6).toFixed(6)} MHz
    {:else if scanState.phase==='holding'}{t("Sygnał CH")}{String(scanState.channel).padStart(3,'0')} · S-metr {scanState.signal}
    {:else if scanState.phase==='error'}{t("Skan zatrzymany:")} {scanState.error}
    {:else}{t("Odbiorczy skan programowych pamięci. Kanały z nieustalonym scan-skip nie są pomijane automatycznie.")}{/if}
  </p>
  <div class="pms-controls" aria-label={t('Natywne skanowanie PMS')}>
    <h3>{t('Natywne PMS radia')}</h3>
    <button type="button" disabled={!ready||pmsBusy||pmsScanning} onclick={()=>void readPms()}>{t('Odczytaj 18 granic PMS')}</button>
    <label>{t('Para')}<select bind:value={pmsPair} disabled={pmsBusy||pmsScanning}>{#each Array.from({length:9},(_,i)=>i+1) as pair}<option value={pair}>P-{pair}L/U</option>{/each}</select></label>
    <label>{t('Kierunek')}<select bind:value={pmsDirection} disabled={pmsBusy||pmsScanning}><option value={1}>{t('W górę')}</option><option value={2}>{t('W dół')}</option></select></label>
    {#if pmsScanning}<button type="button" disabled={pmsBusy} onclick={()=>void stopPms()}>STOP PMS</button>{:else}<button type="button" disabled={!ready||pmsBusy||!radio.memories.pmsEdges?.some(edge=>edge.number===100+(pmsPair-1)*2&&edge.status==='read')||!radio.memories.pmsEdges?.some(edge=>edge.number===101+(pmsPair-1)*2&&edge.status==='read')} onclick={()=>void startPms()}>{t('Start PMS')}</button>{/if}
    {#if radio.memories.pmsEdges?.length}<span>{String(radio.memories.pmsEdges.find(edge=>edge.number===100+(pmsPair-1)*2)?.frequencyHz??0)} / {String(radio.memories.pmsEdges.find(edge=>edge.number===101+(pmsPair-1)*2)?.frequencyHz??0)} Hz</span>{/if}
  </div>
  <p class="pms-note" aria-live="polite">{pmsStatus||t("Granice są odczytywane przez MT100-MT117. Start wybiera P-nL i uruchamia SC1/SC2; STOP wymaga potwierdzonego SC0. Utrata CAT może uniemożliwić programowy STOP.")}</p>
</section>

<style>
  .scan-panel{display:grid;gap:8px;padding:12px;border:1px solid var(--border-strong);border-radius:8px;background:var(--bg-panel)}h2,h3{font-size:14px;margin:0}.controls,.pms-controls{display:flex;align-items:end;gap:8px;flex-wrap:wrap}.pms-controls{border-top:1px solid var(--border-strong);padding-top:8px}label{display:grid;gap:3px;font-size:12px}select,input,button{min-height:32px;background:var(--bg-panel-2);color:var(--text-1);border:1px solid var(--border-strong);border-radius:5px;padding:4px 8px}button:disabled{opacity:.5}.scan-panel p{margin:0;font-size:12px}.pms-note{color:var(--text-2)}
</style>
