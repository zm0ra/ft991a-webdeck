<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { MONO_WAV_MAX_BYTES } from '../audio/pcm-wav';
  import type { RxPcmSubscribe } from '../audio/rx-pcm';
  import { FtSlots, slotSeconds, type FtMode, type FtActivity, type FtMessage } from '../features/ftx/rx';

  import { readDevicePreference } from '../platform/device-preferences';
  import { FtQso, selectableStation, estimatedFtReport } from '../features/ftx/qso';
  import FtClock from './FtClock.svelte';
  import { ftActivitySnapshot } from '../features/ftx/activity';
  import { ftSender, ftStation } from '../features/ftx/station';
  import { loadLogbook, saveQso } from '../features/logbook/repository';
  import { exportAdif } from '../features/logbook/formats';
  import type { Qso } from '../features/logbook/model';

  let {activity = $bindable<FtActivity | undefined>(), mode = $bindable<FtMode>('FT8'), allowFile = false, rxAllowed = true, bandBusy=false, tuneOnSelect=false, armFt, ftContext, ftDialHz, sendFt, stopFt, subscribe, running, openAudio, tuneFt}: {
    activity?:FtActivity; mode?:FtMode; allowFile?:boolean; rxAllowed?:boolean; bandBusy?:boolean; tuneOnSelect?:boolean; armFt?:()=>void; ftContext?:()=>string|undefined; ftDialHz?:()=>number|undefined;
    sendFt?:(mode:FtMode,text:string,toneHz:number,slotUtc:number,context:string)=>Promise<void>;
    stopFt?:()=>void;
tuneFt?:(mode:FtMode)=>Promise<string>; subscribe?:RxPcmSubscribe; running:boolean; openAudio:()=>void} = $props();
  let live = $state(false);
  let busy = $state(false);
  let file = $state<File>();
  let status = $state('');
  type Row = FtMessage & { at:string; source:string; utc?:number; context?:string; generation:number };
  let rows = $state.raw<Row[]>([]);
  let own = $state(''), grid = $state(''), report = $state('');

  let logged = $state.raw<Map<string,Qso[]>>(new Map());
  onMount(()=>{
    let revision=0;
    async function refreshHistory() {
      const current=++revision;
      try {
        const records=await loadLogbook();
        if(current!==revision) return;
        const byCall=new Map<string,Qso[]>();
        for(const record of records) {
          const key=record.call.toUpperCase();
          if(!byCall.has(key)) byCall.set(key,[]);
          byCall.get(key)!.push(record);
        }
        logged=byCall;
      } catch { /* Live decoding also works when IndexedDB is unavailable. */ }
    }
    void refreshHistory();
    window.addEventListener('webdeck:qso-saved',refreshHistory);
    return ()=>{revision++;window.removeEventListener('webdeck:qso-saved',refreshHistory);};
  });
  let nowUtc = $state(Date.now());
  let filter = $state<'all'|'cq'|'qso'>('all');
  let showHistory = $state(false);
  $effect(()=>{
    if (!live) return;
    nowUtc=Date.now();
    const timer=setInterval(()=>nowUtc=Date.now(),1000);
    return ()=>clearInterval(timer);
  });
  const currentRows=$derived(rows.filter(row=>row.generation===generation && row.context===ftContext?.()));
  const band=$derived(ftActivitySnapshot(currentRows, mode, nowUtc, filter));
  const visibleRows=$derived(activity==='wav' ? rows.filter(row=>row.source==='WAV') : showHistory ? band.history : band.stations.map(s=>s.row));
  const stationRows=$derived.by(()=>{
    const grids=new Map<string,string>();
    // Keep WAV observations separate from live radio observations.
    for(const row of (activity==='wav' ? visibleRows : currentRows)) {
      const sender=ftSender(row.text);
      if(sender?.grid && !grids.has(row.source+sender.call)) grids.set(row.source+sender.call,sender.grid);
    }
    return visibleRows.map(row=>{
      const sender=ftSender(row.text);
      const history=sender && logged.get(sender.call);
      const prior=history?.find(record=>record.grid);
      const observed=sender && grids.get(row.source+sender.call);
      const station=ftStation(row.text,grid,observed || prior?.grid);
      const gridSource=sender?.grid ? 'Lokator z tej ramki' : observed ? 'Lokator z innej odebranej ramki' : 'Lokator z dziennika QSO';
      return {row,station,gridSource,history};
    });
  });
  let chosen = $state.raw<Row>();
  const chosenCall = $derived(chosen ? selectableStation(chosen.text, own)?.call : undefined);
  let activeQso = $state.raw<FtQso>();
  let finished = $state.raw<Qso>();
  let unsaved = $state(false), saving = $state(false);
  let qsoStatus = $state('');
  const canBeginQso = $derived(!!chosen && eligiblePeer(chosen) && !!own.trim() && !!grid.trim() && !!report.trim() && !activeQso && !saving && !unsaved);
  let expiry:ReturnType<typeof setTimeout>;
  function cancelQso(reason:string) {
    if (!activeQso) return;
    activeQso=undefined;
    clearTimeout(expiry);
    chosen=undefined;
    stopFt?.();
    qsoStatus=reason;
  }
  onMount(()=>{
    const refresh = () => {
      own=readDevicePreference('station.callsign').trim().toUpperCase();
      grid=readDevicePreference('station.locator').trim().toUpperCase();
    };
    refresh();
    window.addEventListener('webdeck:station-profile',refresh);
    window.addEventListener('storage',refresh);
    const cancel=()=>cancelQso('Przerwano QSO.');
    const hide=()=>{if(document.hidden) cancel();};
    window.addEventListener('webdeck:ptt-cancel',cancel);
    window.addEventListener('pagehide',cancel);
    document.addEventListener('visibilitychange',hide);
    return ()=>{
      window.removeEventListener('webdeck:station-profile',refresh);
      window.removeEventListener('storage',refresh);
      window.removeEventListener('webdeck:ptt-cancel',cancel);
      window.removeEventListener('pagehide',cancel);
      document.removeEventListener('visibilitychange',hide);
    };
  });
  $effect(()=>{
    if(activeQso && ftContext?.()!==activeQso.exchange.context) cancelQso('Zmieniono ustawienia radia. QSO przerwane.');
  });
  async function persist(record:Qso) {
    finished=record; unsaved=true; saving=true;
    try {
      const result=await saveQso(record);
      window.dispatchEvent(new Event('webdeck:qso-saved'));
      unsaved=false;
      qsoStatus=result.duplicate?'Podobny wpis jest już w dzienniku.':'Zakończono i zapisano QSO.';
    } catch(error) {qsoStatus=error instanceof Error?error.message:'Błąd zapisu QSO.';}
    finally {saving=false;}
  }
  function download(record:Qso) {
    const url=URL.createObjectURL(new Blob([exportAdif([record]).content],{type:'text/plain'}));
    const a=document.createElement('a');
    a.href=url; a.download=record.call+'_'+record.mode+'_'+record.date+'.adi'; a.click();
    setTimeout(()=>URL.revokeObjectURL(url),60000);
  }
  function finishQso(record:Qso) {
    clearTimeout(expiry); activeQso=undefined; chosen=undefined;
    stopFt?.();
    return persist(record);
  }
  async function transmit(exchange:FtQso) {
    if (activeQso!==exchange || !sendFt) return;
    try {
      if (!live || !running || document.hidden || ftContext?.()!==exchange.exchange.context)
        throw new Error('Warunki QSO się zmieniły. Wybierz stację ponownie.');
      const frame=exchange.transmit(Date.now());
      if (!frame) return;
      qsoStatus='TX '+new Date(frame.slot).toISOString().slice(11,23)+' UTC · '+frame.text;
      await sendFt(exchange.exchange.mode,frame.text,exchange.exchange.hz,frame.slot,exchange.exchange.context);
      if (activeQso!==exchange) return;
      const record=exchange.sent(Date.now());
      if(record) {
        await finishQso(record);
      } else qsoStatus='Oczekiwanie na odpowiedź '+exchange.exchange.peer+'.';
    } catch(error) {if(activeQso===exchange) cancelQso(error instanceof Error?error.message:'Przerwano QSO.');}
  }
  let queuedCalls = $state.raw<string[]>([]);
  const latestPeers=$derived.by(()=>{
    const byCall=new Map<string,Row>();
    const context=ftContext?.();
    for(const row of rows) {
      if(row.generation!==generation || row.context!==context) continue;
      const call=ftSender(row.text)?.call;
      if(call && !byCall.has(call)) byCall.set(call,row);
    }
    return byCall;
  });
  function latestPeer(call:string) {
    return latestPeers.get(call);
  }
  function eligiblePeer(row:Row) {
    const peer=selectableStation(row.text,own);
    if(!live || !running || !sendFt || !peer || peer.call===own || row.utc===undefined ||
        !row.context || row.context!==ftContext?.() || row.generation!==generation) return false;
    const latest=latestPeer(peer.call);
    return latest?.utc===row.utc && !!selectableStation(latest?.text ?? '',own) &&
      Math.max(nowUtc,Date.now())-row.utc<=4*slotSeconds(mode)*1000;
  }
  function queuePeer(row:Row) {
    const call=selectableStation(row.text,own)?.call;
    if(!call || !eligiblePeer(row) || call===activeQso?.exchange.peer || queuedCalls.includes(call)) return;
    if(queuedCalls.length>=8) {qsoStatus='Kolejka jest pełna (8 stacji).';return;}
    queuedCalls=[...queuedCalls,call];
  }
  function removeQueued(call:string) {
    queuedCalls=queuedCalls.filter(entry=>entry!==call);
  }
  function selectPeer(row:Row) {
    if (activeQso || !eligiblePeer(row)) return;
    report=estimatedFtReport(row.snrDb);
    chosen=row;
    const peer=selectableStation(row.text,own)?.call;
    const rxSlot=Math.floor(row.utc!/(1000*slotSeconds(mode)));
    const parity=rxSlot%2===0?'nieparzyste':'parzyste';
    qsoStatus='Wybrano '+peer+' · ton TX '+Math.round(row.hz)+' Hz · sloty '+parity+'. Naciśnij Rozpocznij QSO, aby odpowiedzieć.';
  }
  function beginQso() {
    if(activity==='wav' || activeQso || !chosen || !eligiblePeer(chosen) || !live || !running || !sendFt || document.hidden || saving || unsaved) return;
    const peer=selectableStation(chosen.text,own),context=ftContext?.(),dialHz=ftDialHz?.();
    if(!peer || !context || chosen.context!==context || chosen.generation!==generation || !dialHz || chosen.utc===undefined) {
      qsoStatus='Wybierz świeże wywołanie z bieżącego odbioru USB.'; return;
    }
    try {
      const exchange=new FtQso({mode,directed:peer.directed,own:own.trim().toUpperCase(),grid:grid.slice(0,4),stationGrid:grid,report,
        peer:peer.call,peerGrid:peer.grid,hz:Math.round(chosen.hz),dialHz,cqUtc:chosen.utc,context},Date.now());
      armFt?.();
      activity='qso'; finished=undefined;activeQso=exchange; removeQueued(peer.call);
      expiry=setTimeout(()=>cancelQso('Upłynął czas QSO.'),exchange.expires-Date.now());
      void transmit(exchange);
    } catch(error) {qsoStatus=error instanceof Error?error.message:'Nie można rozpocząć QSO.';}
  }
  let worker: Worker | undefined;
  let detach: (()=>void) | undefined;
  let generation = $state(0);

  function stop(message='Odbiór zatrzymany.') {
    cancelQso(message || 'Przerwano QSO.');
    chosen=undefined; queuedCalls=[]; report='';
    generation++;
    detach?.();
    detach = undefined;
    worker?.terminate();
    worker = undefined;
    live = false;
    busy = false;
    status = message;
  }
  let framePending = $state(false);
  let frameText = $state('');
  async function transmitFrame() {
    const context = ftContext?.();
    if (!context || !armFt || !sendFt || framePending || !frameText.trim()) return;
    try {
      armFt();
      framePending = true;
      status = 'Oczekiwanie na slot ' + mode;
      const period = slotSeconds(mode) * 1000;
      const slot = Math.ceil((Date.now() + 1500) / period) * period;
      await sendFt(mode, frameText.trim().toUpperCase(), 1500, slot, context);
      status = 'Wysłano ramkę ' + mode;
    } catch (error) {
      status = error instanceof Error ? error.message : 'Przerwano nadawanie.';
    } finally {
      framePending = false;
      stopFt?.();
    }
  }
  onDestroy(()=>{ if (framePending) stopFt?.(); stop(); });
  $effect(()=>{ if (!rxAllowed && (activity === 'listen' || activity === 'qso')) chooseActivity(); });
  $effect(()=>{ if (live && !running) stop('Tor USB RX jest niedostępny.'); });

  let tuning = $state(false);
  let dialStatus = $state('');
  $effect(()=>{
    if ((activity==='listen' || activity==='qso') && running && subscribe && !tuning) untrack(()=>void start());
  });
  function chooseActivity() {
    if (tuning || activeQso || saving || unsaved) return;
    stop('');
    activity=undefined;
    qsoStatus='';
    dialStatus='';
    rows=[];
  }
  async function selectMode(next:FtMode) {
    if (tuning || framePending) return;
    if (!tuneOnSelect || !rxAllowed || !tuneFt) { mode=next; status=''; return; }
    tuning=true;
    try {
      status=await tuneFt(next);
      mode=next;
    } catch (error) {
      status=error instanceof Error ? error.message : 'Brak potwierdzenia strojenia.';
    } finally { tuning=false; }
  }
  async function enter(next:FtActivity) {
    if (tuning || activeQso || (next==='wav' && !allowFile)) return;
    stop('');
    rows=[]; qsoStatus=''; dialStatus='';
    if(next==='wav') { activity='wav'; return; }
    tuning=true;
    try {
      dialStatus=await tuneFt?.(mode) ?? '';
      activity=next;
    } catch (error) {
      status=error instanceof Error ? error.message : 'Brak potwierdzenia strojenia CAT.';
    } finally { tuning=false; }
  }

  function decode(request:{wav:ArrayBuffer}|{pcm:Int16Array;rate:number}, started:number, utc?:number) {
    const current = generation, context = utc === undefined ? undefined : ftContext?.();
    worker ??= new Worker(new URL('../../workers/ft-rx.worker.ts', import.meta.url), {type:'module'});
    busy = true;
    worker.onerror = () => { if (current === generation) stop('Nie udało się uruchomić dekodera FT.'); };
    worker.onmessage = ({ data }:MessageEvent<{error?:string; rows:(FtMessage & {slot:number})[]; slots:number}>) => {
      if (current !== generation) return;
      const elapsedMs = Math.round(performance.now()-started);
      if (data.error) { stop(data.error); return; }
      busy = false;
      const decoded = data.rows.map(message => ({
        ...message, utc, context, generation:current, source:utc === undefined ? 'WAV' : 'USB RX',
        at:utc === undefined ? '+'+(message.slot*slotSeconds(mode)).toFixed(1)+' s' : new Date(utc).toISOString().slice(11,23)
      }));
      if (activeQso && utc!==undefined && context===activeQso.exchange.context) {
        try {
          const next=activeQso.receive(utc,decoded,Date.now());
          if(next===true) void transmit(activeQso);
          else if(next) void finishQso(next);
        } catch(error) {cancelQso(error instanceof Error?error.message:'Przerwano QSO.');}
      }
      rows = [...decoded,...rows].slice(0,200);
      if(chosen && !activeQso) {
        const call=selectableStation(chosen.text,own)?.call;
        const latest=call && latestPeer(call);
        if(latest && eligiblePeer(latest)) {
          chosen=latest;
          report=estimatedFtReport(latest.snrDb);
        } else {chosen=undefined; report='';}
      }
      status = 'Zdekodowane wiadomości: '+decoded.length+' · sloty: '+data.slots+' · '+(utc === undefined ? 'od kliknięcia: ' : 'od zebrania slotu: ')+elapsedMs+' ms';
    };
    if ('wav' in request) {
      worker.postMessage({mode,...request}, [request.wav]);
    } else {
      worker.postMessage({mode,...request,replyPriority:!!activeQso,replyHz:activeQso?.exchange.hz}, [request.pcm.buffer]);
    }
  }

  async function decodeFile() {
    const started = performance.now();
    if (!file || busy || live) return;
    if (file.size > MONO_WAV_MAX_BYTES) { status = 'Limit WAV wynosi 16 MiB.'; return; }
    const current = generation;
    busy = true;
    status = 'Dekodowanie WAV…';
    try {
      const wav = await file.arrayBuffer();
      if (current === generation) decode({wav},started);
    } catch (error) {
      if (current === generation) stop(error instanceof Error ? error.message : 'Błąd odczytu WAV.');
    }
  }

  async function start() {
    if (!activity || activity==='wav' || !subscribe || !running || busy || live) return;
    const current = generation;
    let streamContext=ftContext?.(), slots=new FtSlots(mode,()=>!!activeQso);
    live = true;
    status = 'Oczekiwanie na pełny slot UTC.';
    try {
      const off = await subscribe(block=>{
        if (generation !== current) return;
        try {
          const context=ftContext?.();
          if (context!==streamContext) {
            if (activeQso) {stop('Zmieniono warunki odbioru podczas QSO.');return;}
            streamContext=context;
            slots=new FtSlots(mode,()=>!!activeQso);
            chosen=undefined; queuedCalls=[];
          }
          slots.push(block, Date.now(), (pcm,utc)=>{
            if (busy) { stop('Dekoder nie ukończył poprzedniego slotu.'); return; }
            decode({pcm,rate:block.rate},performance.now(),utc);
          });
        } catch (error) { stop(error instanceof Error ? error.message : 'Błąd strumienia USB RX.'); }
      }, reason=>{ if (generation === current) stop(reason); });
      if (current === generation) detach = off;
      else off();
    } catch (error) {
      if (current === generation) stop(error instanceof Error ? error.message : 'Błąd USB RX.');
    }
  }
</script>
<section class="instrument ft-receiver" aria-label="Stanowisko DATA">
  <header>
    <nav aria-label={t("Zakładki DATA")}>
      <button class:chosen={!activity} aria-pressed={!activity} disabled={tuning || !!activeQso || saving || unsaved} onclick={chooseActivity}>{t("Wybór DATA")}</button>
      {#if activity}<button class="chosen" aria-pressed="true" disabled>{mode} · {activity==='qso' ? 'QSO' : activity==='listen' ? t("Nasłuch") : 'WAV'}</button>{/if}
    </nav>
    {#if activity}<h2>{activity==='wav' ? 'Dekoder' : t("Odbiór")} {mode}</h2>{/if}
  </header>
  {#if !activity}
    <fieldset><legend>Emisja</legend>
      {#each ['FT8','FT4'] as option}<button disabled={bandBusy || tuning || framePending} aria-pressed={mode===option} class:chosen={mode===option} onclick={()=>selectMode(option as FtMode)}>{option}</button>{/each}
    </fieldset>
    <fieldset><legend>Praca</legend>
      {#if rxAllowed}<button disabled={tuning || framePending} title={t("Dostraja radio i uruchamia dekoder USB.")} onclick={()=>enter('listen')}>{t("Nasłuch USB")}</button>{/if}
      {#if rxAllowed && sendFt}<button disabled={tuning || framePending} title={t("Odbiera wywołania. Nadawanie wymaga wyboru stacji i rozpoczęcia QSO.")} onclick={()=>enter('qso')}>Pojedyncze QSO</button>{/if}
      {#if framePending}<button onclick={()=>stopFt?.()}>STOP TX</button>
      {:else if !rxAllowed && sendFt}
        <label>{t("Wiadomość")} {mode} <input bind:value={frameText} /></label>
        <button disabled={!ftContext?.() || !frameText.trim()} onclick={transmitFrame}>{t("Nadaj jedną ramkę")} {mode} na B</button>
      {/if}
      {#if allowFile}<button disabled={tuning || framePending} title={t("Dekoduje lokalne nagranie bez strojenia radia.")} onclick={()=>enter('wav')}>{t("Dekoduj plik WAV")}</button>{/if}
    </fieldset>
    {#if status}<p role="status">{t(status)}</p>{/if}
  {:else}
  <div class="tools">
    {#if activity!=='wav' && running && !live && !busy && !tuning && status}<button onclick={start}>{t("Wznów odbiór")}</button>{/if}
    {#if !running && activity!=='wav'}<button title={t("Wybiera wejście USB radia i wyjście odsłuchu.")} onclick={openAudio}>Ustawienia audio</button>{/if}
    {#if activity==='wav' && allowFile}
    <input type="file" title={t("Wczytuje lokalne nagranie PCM16 mono. Początek nagrania powinien odpowiadać początkowi slotu.")} aria-label={t("Plik WAV FT")} accept=".wav,audio/wav" disabled={busy || live} onchange={event=>file=event.currentTarget.files?.[0]}/>
    <button title={t("Wyszukuje wiadomości w wybranym nagraniu, dzieląc je na sloty protokołu.")} disabled={!file || live} aria-disabled={!file || busy || live} onclick={decodeFile}>Dekoduj WAV</button>
    {/if}
    {#if live || busy}<button title={t("Przerywa dekodowanie lub odłącza odbiornik FT od strumienia audio.")} disabled={!busy && !live} onclick={()=>stop()}>Stop</button>{/if}
  </div>
  {#if dialStatus}<p role="status">{t(dialStatus)}</p>{/if}
  <p role="status">{status || (activity==='wav' ? t("Wybierz WAV PCM16 mono.") : 'Oczekiwanie na tor USB RX.')}</p>
  {#if activity!=='wav' && (live && sendFt || finished)}
    <div class="tools qso">
      {#if live && sendFt}
        {#if !own || !grid}<span>{t("Uzupełnij znak i lokator w ustawieniach stanowiska.")}</span>{:else if chosen && !report}<span>{t("Brak pomiaru S/N. Wybierz kolejne wywołanie.")}</span>{/if}
        {#if !activeQso}
        <button class:chosen={canBeginQso} disabled={!canBeginQso} title={t("Rozpoczyna jedną łączność z wybraną stacją w przeciwnych slotach UTC.")} onclick={beginQso}>Rozpocznij QSO {chosenCall ?? ''}</button>
        {:else}<button title="Anuluje kolejne sloty, zamyka audio TX i zwalnia PTT." onclick={()=>cancelQso('Operator przerwał QSO.')}>Przerwij QSO</button>{/if}
      {/if}
      {#if queuedCalls.length}
        <details class="ft-queue"><summary>Kolejka ({queuedCalls.length})</summary>
          <div class="queue-list">{#each queuedCalls as call (call)}
            {@const latest=latestPeer(call)}
            <div><button aria-label={'Wybierz '+call+' z kolejki'} disabled={!!activeQso || !latest || !eligiblePeer(latest)} onclick={()=>latest && selectPeer(latest)}>{call}</button>
              <button aria-label={'Usuń '+call+' z kolejki'} onclick={()=>removeQueued(call)}>×</button></div>
          {/each}</div>
        </details>
      {/if}
      {#if finished}<button title="Pobiera ten wpis dziennika w formacie ADIF." onclick={()=>download(finished!)}>{t("Pobierz .adi")}</button>{#if unsaved}<button disabled={saving} onclick={()=>persist(finished!)}>{t("Ponów zapis")}</button>{/if}{/if}
    </div>
  {/if}
  {#if qsoStatus}<p role="status">{t(qsoStatus)}</p>{/if}
  {#if activity!=='wav'}
    <div class="tools activity-bar" aria-label={t("Aktywność na paśmie")}>
      {#each (['all','cq','qso'] as const) as key}
        <button class:chosen={!showHistory && filter===key} aria-pressed={!showHistory && filter===key} onclick={()=>{filter=key;showHistory=false;}}>{key==='all' ? 'Stacje' : key==='cq' ? 'CQ' : 'W QSO'} {band.counts[key]}</button>
      {/each}
      <small>Ostatnie {4*slotSeconds(mode)} s</small>
      <button class:chosen={showHistory} aria-pressed={showHistory} onclick={()=>showHistory=!showHistory}>Historia</button>
      <FtClock />
    </div>
  {/if}
  <div class="messages"><table aria-label="Odebrane ramki"><thead><tr>
    <th>{activity==='wav' ? t("Czas WAV") : 'UTC'}</th><th>{t("Wiadomość")}</th><th>Nadawca</th><th>Kraj / DXCC</th><th>Lokator</th><th>km</th><th>S/N</th><th>Hz</th><th>Δt (s)</th>{#if activity!=='wav' && !showHistory}<th>{t("Akcja")}</th>{/if}
  </tr></thead>
  <tbody>{#each stationRows as {row,station,gridSource,history} (row)}
    <tr>
      <td>{row.at}</td>
      <td>{row.text}</td>
      <td>{#if station}<div class="station-cell"><a href={station.links.find(link=>link.name==='QRZ')?.url} target="_blank" rel="noopener noreferrer" title={'QRZ · '+station.call}>{station.call}</a><details class="station-info"><summary aria-label={'Dane i profile '+station.call} title={t("Dane i inne profile")}></summary>
        {#if station.continent}<small>{station.continent}{station.cqZone ? ' · CQ '+station.cqZone : ''}</small>{/if}
        {#if station.bearingDeg!==undefined}<small>Azymut {station.bearingDeg}°</small>{/if}
        <div>{#each station.links as link}<a href={link.url} target="_blank" rel="noopener noreferrer">{link.name}</a> {/each}</div>
        {#if history?.length}<small>QSO: {history.length} · {history[0].date} {history[0].mode}</small>{/if}
        {#if history?.some(q=>q.stationName || q.qth)}<small>{history.find(q=>q.stationName)?.stationName ?? ''} {history.find(q=>q.qth)?.qth ?? ''}</small>{/if}
      </details></div>{:else}·{/if}</td>
      <td title={station?.country ? [station.country,station.continent,station.cqZone && 'CQ '+station.cqZone].filter(Boolean).join(' · ') : undefined}>{station?.flag ?? ''} {station?.country ?? '·'}</td>
      <td title={station?.grid ? gridSource : undefined}>{station?.grid ?? '·'}</td>
      <td title={t("Odległość między środkami lokatorów")}>{station?.distanceKm ?? '·'}</td>
      <td title={t("Stosunek sygnału do szumu w dB")}>{estimatedFtReport(row.snrDb) || '·'}</td>
      <td>{Math.round(row.hz)}</td><td>{row.timeSec.toFixed(2)}</td> {#if activity!=='wav' && !showHistory}<td>{#if station && eligiblePeer(row)}
        <button aria-label={(chosenCall === station.call ? 'Wybrano ' : 'Wybierz ') + station.call} aria-pressed={chosenCall === station.call} class:chosen={chosenCall === station.call} disabled={!!activeQso} onclick={()=>selectPeer(row)}>{chosenCall === station.call ? 'Wybrano' : t("Wybierz")}</button>
        <button aria-label={'Do kolejki '+station.call} disabled={queuedCalls.includes(station.call)} onclick={()=>queuePeer(row)}>+ Kolejka</button>
      {:else}·{/if}</td>{/if}
    </tr>{/each}</tbody></table>
  </div>
  {/if}
</section>
<style>
  .ft-receiver {max-height:100%;box-sizing:border-box;display:flex;flex-direction:column;min-height:0;gap:4px;overflow:hidden;padding:7px}
  header nav {display:flex;gap:4px}
  fieldset {margin:0;border:1px solid var(--border);padding:4px 8px 8px}
  fieldset button {margin-right:4px}
  header,.tools {display:flex;align-items:center;gap:5px;flex-wrap:wrap}
  input {max-width:180px;min-width:0}
  h2,p {margin:0}
  .messages {min-height:0;overflow:auto}
  table {width:100%;border-collapse:collapse;font:inherit}
  .ft-receiver .messages :is(th,td) {height:auto;line-height:1.2;white-space:nowrap;vertical-align:middle}
  .ft-receiver .station-info {display:inline-block;margin:0;padding:0;border:0}
  .ft-receiver .station-info summary {display:list-item;min-height:0;padding:0;margin:0}
  .station-cell {display:flex;align-items:baseline;gap:4px}
  .station-info summary {cursor:pointer;color:var(--accent);white-space:nowrap}
  .station-info a,.station-info small {display:block}
  th {position:sticky;top:0;background:var(--panel,#101618)}
  th,td {vertical-align:top;padding:2px 4px;text-align:left}
  .ft-queue {position:relative}
  .ft-queue summary {cursor:pointer}
  .queue-list {position:absolute;top:100%;left:0;z-index:5;display:grid;gap:2px;max-height:7rem;overflow:auto;background:var(--panel,#15191b);padding:4px;box-shadow:0 2px 6px #0009}
  .queue-list div {display:flex;justify-content:space-between}
</style>
