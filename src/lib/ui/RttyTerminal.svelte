<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import {FskCancelledError,type GrantedStandardPort} from '../features/rtty/standard-worker-client';
  import {onDestroy,untrack} from 'svelte';
  import ConsoleScope from './ConsoleScope.svelte';
  import CwQsoBar from './CwQsoBar.svelte';
  import CwText from './CwText.svelte';
  import {receivedContactKey} from '../features/logbook/radio-frequency';
  import type {RadioSnapshot} from '../radio/session-types';
  import {createBrowserModem,RTTY_TUNE_SAMPLES,type RttyRxStatus,type RttyTuning} from '../modem/client';
  import type {RxPcmSubscribe} from '../audio/rx-pcm';

  let {radio,now,audioReady=false,getAnalyser=()=>null,fskReady=false,fskConnecting=false,fskConnectionStatus='',fskGranted=[],listFskPorts,connectFsk,sendFsk,rxContext,rxChanging=false,rxMode,txMode,route,receiving,subscribe,openAudio,startAudio,send,stopTx,txActive,txReady,draft=$bindable('')} : {
    radio:RadioSnapshot;now:number;audioReady?:boolean;getAnalyser?:()=>AnalyserNode|null;fskReady?:boolean;fskConnecting?:boolean;fskConnectionStatus?:string;fskGranted?:GrantedStandardPort[];listFskPorts:()=>Promise<void>;connectFsk:(port?:GrantedStandardPort)=>Promise<void>;sendFsk:(text:string)=>Promise<void>;rxContext:string|null;rxChanging?:boolean;rxMode?:string;txMode?:string;route:string;receiving:boolean;subscribe?:RxPcmSubscribe;openAudio:()=>void;
    startAudio:()=>Promise<boolean>;send:(audio:AudioBuffer,route:string)=>Promise<void>;stopTx:()=>Promise<void>;
    txActive:boolean;txReady:boolean;draft?:string;
  }=$props();
  let qsoBar=$state<CwQsoBar>();
  let rxProfile=$state('ham');
  const rxBaud=$derived(rxProfile==='dwd'?50:45.45),rxShift=$derived(rxProfile==='dwd'?450:170);
  let rxTone=$state<number | undefined>(2125),rxSignal=$state<RttyRxStatus|null>(null);
  let received=$state('');
  let receivedContext=$state<string | null>(null);
  const contactContext=$derived(receivedContactKey(radio,Math.max(now,Date.now())));
  let status=$state(''), rxReverse=$state(false), txReverse=$state(false);
  let live=$state(false), preparing=$state(false);
  let rxPaused=$state(false),rxFault=$state(false),waitingForAudio=false;
  function pauseRx(){rxPaused=true;stopRx();}
  function resumeRx(){rxPaused=false;rxFault=false;waitingForAudio=false;}
  let fskRun=0,fskFailureRun:number|undefined;
  async function transmitFsk(){
    const run=++fskRun;fskFailureRun=undefined;status='';
    try{await sendFsk(draft);if(run===fskRun)status='FSK zakończone. CAT potwierdza RX.';}
    catch(e){if(run===fskRun){
      if(e instanceof FskCancelledError)status='Nadawanie zatrzymane.';
      else{fskFailureRun=run;status=String(e);}
    }}
  }
  async function stopTransmission(){
    const run=fskRun;if(fskFailureRun!==run)status='';
    try{await stopTx();if(run===fskRun && fskFailureRun!==run)status='Nadawanie zatrzymane.';}
    catch(e){if(run===fskRun){fskFailureRun=run;status=String(e);}}
  }
  let prepared=$state.raw<{buffer:AudioBuffer; text:string;route:string;reverse:boolean}|null>(null);
  let rxRun=0, prepRun=0;
  let decoder:ReturnType<typeof createBrowserModem>|undefined, encoder:ReturnType<typeof createBrowserModem>|undefined;
  let detach:(()=>void)|undefined;
  const canRx=$derived(['DATA-L','DATA-U','RTTY-L','RTTY-U'].includes(rxMode??''));
  const canTx=$derived(txMode==='DATA-L'||txMode==='DATA-U');
  const ready=$derived(prepared && prepared.text===draft && prepared.route===route && prepared.reverse===txReverse && txReady);
  let tuning = $state(false), suggestion = $state<RttyTuning | null>(null), tuneMessage = $state('');
  let tuneContext: string | undefined;
  let toneInput = $state<HTMLInputElement>();
  let applyButton = $state<HTMLButtonElement>();
  let capture: { pcm: Int16Array; written: number } | undefined;
  let tuneTimer: ReturnType<typeof setTimeout>;
  let tuner: ReturnType<typeof createBrowserModem> | undefined;
  function cancelTune() {
    clearTimeout(tuneTimer);
    tuneContext = undefined;
    capture = undefined;
    tuner?.dispose();
    tuner = undefined;
    suggestion = null;
    tuning = false;
    tuneMessage = '';
  }
  function tuneIsCurrent() {
    return tuneContext === rxContext && !rxChanging && receiving;
  }
  function restoreTuneFocus() {
    if (applyButton && document.activeElement === applyButton) toneInput?.focus({ preventScroll: true });
  }
  function invalidateTune() {
    if (tuneContext === undefined || tuneIsCurrent()) return;
    restoreTuneFocus();
    cancelTune();
    tuneMessage = 'Zmieniły się ustawienia odbioru. Uruchom Auto RTTY ponownie.';
  }
  $effect(() => {
    // Track CAT context, not the age of individual poll replies.
    void rxContext;
    void rxChanging;
    void receiving;
    untrack(invalidateTune);
  });
  function beginTune() {
    if (!live || !rxSignal || tuning || rxChanging || !receiving || rxContext === null) return;
    cancelTune();
    tuneContext = rxContext;
    tuning = true;
    tuneMessage = 'Analiza 3 sekund audio RX.';
    capture = { pcm: new Int16Array(RTTY_TUNE_SAMPLES), written: 0 };
    tuneTimer = setTimeout(() => {
      cancelTune();
      tuneMessage = 'Za mało ciągłych próbek audio RX.';
    }, 5500);
  }
  function feedTune(pcm: Int16Array) {
    invalidateTune();
    if (!capture) return;
    const count = Math.min(pcm.length, capture.pcm.length - capture.written);
    capture.pcm.set(pcm.subarray(0, count), capture.written);
    capture.written += count;
    if (capture.written < capture.pcm.length) return;
    const samples = capture.pcm;
    capture = undefined;
    clearTimeout(tuneTimer);
    const client = tuner = createBrowserModem('rtty');
    void client.tuneRtty(samples).then(result => {
      invalidateTune();
      if (tuner !== client) return;
      suggestion = result;
      if (!result) tuneContext = undefined;
      tuneMessage = result ? 'Wykryto ramki RTTY. Sprawdź propozycję strojenia.' : 'Brak jednoznacznego profilu RTTY.';
    }).catch(error => {
      if (tuner === client) {
        tuneContext = undefined;
        tuneMessage = error instanceof Error ? error.message : 'Analiza RTTY nie powiodła się.';
      }
    }).finally(() => {
      client.dispose();
      if (tuner === client) { tuner = undefined; tuning = false; }
    });
  }
  function applyTuning(value: RttyTuning) {
    invalidateTune();
    if (suggestion !== value || !tuneIsCurrent()) return;
    restoreTuneFocus();
    rxTone = value.toneHz;
    rxProfile = value.shiftHz === 450 ? 'dwd' : 'ham';
    rxReverse = value.reverse;
    cancelTune();
  }
  function pickRttyReceived(field:'call'|'receivedReport',value:string) {
    if (receivedContext && receivedContext === receivedContactKey(radio,Date.now()) && receiving && !txActive) {
      qsoBar?.pickReceived(field,value);
    }
  }
  function stopRx(){
    restoreTuneFocus();
    cancelTune();
    rxRun++;live=false;rxSignal=null;detach?.();detach=undefined;decoder?.dispose();decoder=undefined;
  }
  async function receive(){
    if(!canRx || !subscribe || live || rxTone === undefined)return;
    const run=++rxRun,mode=rxMode,reverse=rxReverse,toneHz=rxTone,baud=rxBaud,shiftHz=rxShift;
    live=true;if(fskFailureRun!==fskRun)status='';
    const fail=(reason:string)=>{if(run===rxRun){stopRx();rxFault=true;status=reason;}};
    try {
      if(!await startAudio()){waitingForAudio=true;throw Error('Wybierz wejście USB radia i wyjście odsłuchu w ustawieniach audio.');}
      if(run!==rxRun || mode!==rxMode || !receiving)return;
      const startDecoder = () => {
        decoder?.dispose();
        decoder=createBrowserModem('rtty');
        return decoder.startTextRx(reverse,{toneHz,baud,shiftHz,onRttyStatus:value=>{if(run===rxRun)rxSignal=value;}});
      };
      let push=await startDecoder();
      let decoderContext: string | null = contactContext;
      let next:number|undefined, backlog=0, queue=Promise.resolve();
      if(run!==rxRun)return;
      const off=await subscribe(block=>{
        if(run!==rxRun || !receiving)return;
        if(block.rate!==48000 || (next!==undefined && next!==block.frame) || backlog>=32){fail('Przerwa w strumieniu USB RX.');return;}
        const context=contactContext;
        next=block.frame+block.pcm.length;backlog++;
        feedTune(block.pcm);
        queue=queue.then(async()=>{
          if(run!==rxRun)return;
          if(context !== decoderContext) {
            decoderContext = context;
            push = await startDecoder();
            if(run!==rxRun)return;
          }
          const rows=await push(block.pcm);
          if(run!==rxRun || !rows.length || context !== contactContext)return;
          if(receivedContext !== context) received = '';
          receivedContext = context;
          received=(received+rows.join('')).slice(-16000);
        }).catch(e=>fail(String(e))).finally(()=>{backlog--;});
      },fail);
      if(run===rxRun)detach=off;else off();
    }catch(e){fail(e instanceof Error?e.message:String(e));}
  }
  // Native RTTY sideband sets the initial demodulator polarity. A manual
  // override survives TX-VFO, tone and profile changes until A changes mode.
  $effect(()=>{
    const mode=rxMode;
    if(mode==='RTTY-L'||mode==='RTTY-U')untrack(()=>{rxReverse=mode==='RTTY-U';});
  });
  $effect(()=>{
    const mode=rxMode,polarity=rxReverse,tone=rxTone,profile=rxProfile;
    untrack(()=>{void mode;void polarity;void tone;void profile;stopRx();rxPaused=false;rxFault=false;waitingForAudio=false;});
  });
  $effect(()=>{
    const mode=rxMode,polarity=rxReverse,tone=rxTone,profile=rxProfile;
    const enabled=rxTone !== undefined && Number.isInteger(rxTone) && rxTone>=600 && rxTone<=3000 && canRx && receiving && Boolean(subscribe) && !rxPaused && !rxFault;
    untrack(()=>{void mode;void polarity;void tone;void profile;if(enabled)void receive();else stopRx();});
  });
  $effect(()=>{
    if(audioReady)untrack(()=>{if(waitingForAudio){waitingForAudio=false;rxFault=false;}});
  });
  $effect(()=>{const key=route;return ()=>{void key;prepared=null;prepRun++;encoder?.dispose();encoder=undefined;preparing=false;};});
  onDestroy(()=>{stopRx();prepRun++;encoder?.dispose();if(txActive)void stopTx();});
  async function prepare(){
    if(!canTx||preparing)return;
    const run=++prepRun,text=draft,key=route,polarity=txReverse;
    const client=encoder=createBrowserModem('rtty');
    prepared=null;preparing=true;status='';
    try{
      const {pcm}=await client.encodeText(text,polarity);
      if(run!==prepRun || key!==route)return;
      const buffer=new AudioBuffer({numberOfChannels:1,sampleRate:48000,length:pcm.length});
      const samples=buffer.getChannelData(0);
      for(let i=0;i<pcm.length;i++)samples[i]=pcm[i]!/32768;
      prepared={buffer,text,route:key,reverse:polarity};
    }catch(e){if(run===prepRun)status=String(e);}
    finally{client.dispose();if(run===prepRun){encoder=undefined;preparing=false;}}
  }
  async function transmit(){
    if(!ready||!prepared)return;
    const frame=prepared;prepared=null;
    try{await send(frame.buffer,frame.route);}catch(e){status=String(e);}
  }
</script>
<section class="instrument terminal" aria-label="Terminal RTTY">
  <header><h2>Terminal RTTY</h2>{#if canRx}<small>Dekoder RX: ITA2 · {rxBaud.toLocaleString('pl-PL')} Bd · {rxShift} Hz</small>{:else}<small>{t("Nadawanie: ITA2 · 45,45 Bd · 170 Hz")}</small>{/if}</header>
  <div class="terminal-panes">
  {#if canRx}
    <div class="rx-pane"><h3>{t("Odbiór · VFO A ·")} {rxMode}</h3>
    <label class="rx-profile">{t("Profil odbioru")}<select aria-label={t("Profil odbioru")} bind:value={rxProfile}><option value="ham">Amatorski: 45,45 Bd / 170 Hz</option><option value="dwd">DWD: 50 Bd / 450 Hz</option></select></label>
    <label class="polarity"><input type="checkbox" bind:checked={rxReverse}/> {t("Odwróć MARK/SPACE RX")}</label>
    <div class="rx-tuning"><label>Dolny ton RX (Hz)<input type="number" min="600" max="3000" step="5" bind:this={toneInput} bind:value={rxTone}/></label><button onclick={()=>rxTone=1275}>1275</button><button onclick={()=>rxTone=2125}>2125</button>{#if rxTone !== undefined}<small>{rxTone}/{rxTone+rxShift} Hz</small>{/if}</div>
    <div class="rx-quality">
      <span role="status">{rxPaused ? t("Odbiór zatrzymany") : rxFault ? t("Błąd odbioru") : rxSignal?.locked ? 'Synchronizacja RTTY' :
        !rxSignal ? t("Oczekiwanie na próbki RX") :
        rxSignal.lowerSeen && rxSignal.upperSeen ? t("Oba tony, brak synchronizacji RTTY") :
        rxSignal.lowerSeen ? t("Tylko dolny ton") : rxSignal.upperSeen ? t("Tylko górny ton") : t("Brak rozróżnialnych tonów")}</span>
      {#if rxSignal}<span>Ramki: {rxSignal.accepted} poprawnych / {rxSignal.rejected} odrzuconych</span>{/if}
    </div>
    {#if rxSignal?.locked}
      <small aria-label={t("Korekta częstotliwości dekodera RTTY")}>Korekta RX {Math.round(rxSignal.offsetHz).toLocaleString('pl-PL', {signDisplay:'exceptZero'})} Hz</small>
    {/if}
    <div class="rx-tones" aria-label={t("Poziomy tonów RTTY")}>
      {#each rxTone === undefined ? [] : [rxTone, rxTone+rxShift] as hz,index}
        {@const level = index === 0 ? rxSignal?.lowerDbFS : rxSignal?.upperDbFS}
        {@const tone = index === Number(rxReverse) ? 'MARK' : 'SPACE'}
        <label>{tone} {hz} Hz
          <meter aria-label={tone + ' ' + hz + ' Hz'} min="-100" max="0" value={level ?? -100} aria-valuetext={level === undefined ? 'Brak próbek' : Math.round(level)+' dBFS'}></meter>
          <span>{level === undefined ? '-' : Math.round(level)+' dBFS'}</span>
        </label>
      {/each}
    </div>
    <div class="auto-tune">
      <button type="button" disabled={!live || !rxSignal || tuning || rxChanging || rxContext === null} onclick={beginTune}>Auto RTTY</button>
      {#if suggestion}
        <button bind:this={applyButton} type="button" onclick={() => { if (suggestion) applyTuning(suggestion); }}>
          Zastosuj {suggestion.toneHz}/{suggestion.toneHz + suggestion.shiftHz} Hz · {suggestion.baud.toLocaleString('pl-PL')} Bd · {suggestion.reverse ? t("odwrócona") : 'normalna'}
        </button>
      {/if}
      <span role="status">{tuneMessage || (live && rxContext === null ? t("Oczekiwanie na odczyt filtrów CAT.") : '')}</span>
    </div>
    <div class="rx-spectrum" aria-label="Widmo audio RX RTTY"><ConsoleScope kind="fft" active={audioReady && receiving && !rxPaused} {getAnalyser} tonePair={{
      tone: rxTone, shift: rxShift, enabled: !rxChanging,
      change: value => { rxTone = value; }
    }}/></div>
    <pre aria-label={t("Odebrany tekst RTTY")}><CwText text={received} kind="RTTY" onpick={receiving && !txActive && contactContext && contactContext === receivedContext ? pickRttyReceived : undefined}/></pre>
    <div>{#if live}<button onclick={pauseRx}>{t("Zatrzymaj odbiór RTTY")}</button>{:else if rxPaused || rxFault}<button disabled={!receiving} onclick={resumeRx}>{t("Wznów odbiór RTTY")}</button>{:else}<span class="rx-state" role="status">{receiving?'Uruchamianie dekodera RTTY…':'Oczekiwanie na RX'}</span>{/if} <button onclick={openAudio}>Ustawienia audio</button> <button onclick={()=>received=''}>{t("Wyczyść tekst")}</button></div>
    </div>
  {/if}
  <div class="tx-pane"><h3>{t("Nadawanie ·")} {txMode ?? t("tryb nieustalony")}</h3>
  {#if canTx}
    <label class="polarity"><input type="checkbox" bind:checked={txReverse} disabled={preparing||txActive}/> {t("Odwróć MARK/SPACE TX")}</label>
    <label>{t("Tekst do nadania")} <textarea bind:value={draft} maxlength="150" rows="2"></textarea></label>
    <div><button disabled={preparing||!draft.trim()||txActive} onclick={prepare}>Przygotuj RTTY</button> <button disabled={!ready||txActive} onclick={transmit}>Nadaj RTTY</button></div>
  {:else if txMode==='RTTY-L'||txMode==='RTTY-U'}
    <label>{t("Tekst do nadania FSK")}<textarea bind:value={draft} maxlength="150" rows="2"></textarea></label>
    <div class="port-actions"><button disabled={fskReady||fskConnecting||txActive} onclick={async()=>{status='';try{await connectFsk();}catch(e){status=String(e);}}}>{t("Połącz port Standard USB")}</button>
    <button disabled={fskConnecting||fskReady||txActive} onclick={async()=>{status='';try{await listFskPorts();}catch(e){status=String(e);}}}>{t("Sprawdź udostępnione porty USB")}</button>
    {#each fskGranted as port,index}
      <button disabled={fskConnecting||fskReady||txActive} onclick={async()=>{status='';try{await connectFsk(port);}catch(e){status=String(e);}}}>{t("Połącz udostępniony port USB")} {index+1}</button>
    {/each}
    </div><p class="connection-status" role="status">{t(fskConnectionStatus)}</p>
    <button disabled={!fskReady||!txReady||txActive||!draft.trim()} onclick={transmitFsk}>Nadaj FSK</button>
  {:else}<p>{t("FSK wymaga RTTY-L lub RTTY-U na VFO nadawczym.")}</p>
  {/if}
  </div></div>
  {#if canRx}<CwQsoBar {radio} kind="RTTY" pending={txActive} bind:this={qsoBar}/>{/if}
  {#if txActive}<button onclick={stopTransmission}>STOP TX RTTY</button>{/if}
  {#if status}<p role="status">{t(status)}</p>{/if}
</section>
<style>
  .terminal{display:flex;flex:1;flex-direction:column;gap:6px;min-height:0;min-width:0;overflow:hidden;padding:7px;box-sizing:border-box}
  header{display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;flex:none}
  header small{font-size:10px;color:var(--text-3)}
  .terminal-panes{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;flex:1;min-height:0}
  .terminal-panes:not(:has(.rx-pane)){grid-template-columns:1fr}
  .rx-profile{flex-direction:row;align-items:center;flex:none}.rx-profile select{width:auto;min-width:0;height:24px;min-height:24px;padding:2px 4px;font-size:11px}
  .rx-tuning{display:flex;align-items:end;gap:4px;flex-wrap:wrap}.rx-tuning label{max-width:125px}.rx-tuning input{height:24px;min-height:24px;padding:2px 4px}.rx-quality{font-size:10px;line-height:1.2}
  .rx-quality{display:flex;flex-wrap:wrap;justify-content:space-between;gap:3px 8px;flex:none}
  .rx-tones{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 8px;flex:none}
  .rx-tones label{display:grid;grid-template-columns:minmax(0,1fr) auto;font-size:10px}
  .rx-tones meter{width:100%;height:8px;grid-column:1;grid-row:2;align-self:center;accent-color:var(--rx)}
  .rx-tones span{grid-row:2;text-align:right;font-variant-numeric:tabular-nums}
  .auto-tune{display:flex;align-items:center;gap:4px 8px;flex-wrap:wrap;font-size:10px;flex:none}
  .rx-spectrum{display:flex;height:60px;min-height:60px;flex:none;border:1px solid var(--border);border-radius:4px}
  .rx-spectrum :global(.plot){min-height:0;height:100%;margin:0}
  .rx-pane,.tx-pane{display:flex;flex-direction:column;gap:5px;min-width:0;min-height:0;overflow:auto;scrollbar-width:thin}
  h3{margin:0;font-size:11px;color:var(--text-3)}
  .polarity{display:flex;align-items:center;gap:5px;flex:none;font-size:11px}
  .polarity input{appearance:auto;width:14px;height:14px;min-height:14px;padding:0;margin:0;flex:0 0 14px;accent-color:var(--rx)}
  label{display:flex;flex-direction:column;gap:3px;min-height:0;font-size:11px}
  label.polarity{flex-direction:row}
  pre,textarea{white-space:pre-wrap;overflow-wrap:anywhere;width:100%;box-sizing:border-box;font:12px var(--font-mono)}
  pre{min-height:52px;flex:1;overflow:auto;margin:0;background:var(--bg-input);border:1px solid var(--border);border-radius:4px;padding:5px}
  textarea{height:52px;min-height:40px;padding:4px;resize:vertical}
  .port-actions{display:flex;flex-wrap:wrap;align-items:center;gap:4px;flex:none}
  .connection-status{font-size:10px;line-height:1.3}
  p[role=status]{flex:none;overflow-wrap:anywhere;font-size:11px;line-height:1.3}
  @media(max-width:760px){.terminal{min-height:300px;overflow:auto}.terminal-panes{grid-template-columns:1fr;min-height:240px}}
</style>
