<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import {cwGroups} from "../features/cw-decode/vocabulary";
  import CwText from "./CwText.svelte";
  import { onDestroy, onMount, untrack } from 'svelte';
  import { readDevicePreference } from '../platform/device-preferences';
  import { cwCallingText, operatorCallsign } from '../features/cw-decode/operator';
  // UI-only adaptation of the original DigitalView.svelte and UI primitives (GPLv3).
  import ConsoleScope from './ConsoleScope.svelte';
  import CwRadio from './CwRadio.svelte';
  import CwWaterfall from './CwWaterfall.svelte';
  import CwActivityTable, { type ActivityRow } from './CwActivityTable.svelte';
  import CwQsoBar from './CwQsoBar.svelte';
  import { receivedContactKey } from '../features/logbook/radio-frequency';
  import { CwActivityReceiver } from '../features/cw-decode/activity';
  import { receiveTraceOrigin, traceOrigin, estimatedCwFrequency, TRACE_MIN_HZ, TRACE_DEFAULT_MAX_HZ, type CwAudioMaxHz } from '../features/cw-decode/trace-tuning';
  import type { CwTuneOrigin } from '../features/cw-decode/trace-tuning';
  import { CwSender } from '../features/cw-decode/selected-trace';
  import { CwTraceFollower } from '../features/cw-decode/trace-follower';
  import { CwRxEnvelope, type CwEnvelopeFrame } from '../features/cw-decode/rx-envelope';
  import CwEnvelope from './CwEnvelope.svelte';
  import { readingIsFresh } from '../radio/session-types';
  import type { ControlKey, ControlValue } from '../cat/control-codec';
  import Card from './SettingsCard.svelte';
  import Button from './SettingsButton.svelte';
  import Icon from './Icon.svelte';
  import type { RadioSnapshot } from '../radio/session-types';
  import type { RxPcmBlock, RxPcmSubscribe } from '../audio/rx-pcm';
  import { createBrowserModem, pcmToWav, type ModemClient } from '../modem/client';
  import { prepareCwWav } from '../features/cw-decode/prepare-wav';
  import { parseCwWav } from '../features/cw-decode/wav';
  import { CW_RX_BLOCK_SAMPLES, CW_RX_RATE, CwRxWorkerClient, type CwDecodedWord } from '../features/cw-decode/worker-client';
  import { validateSstvImageHeader } from '../features/sstv/image';
  import { MONO_WAV_MAX_BYTES } from '../audio/pcm-wav';
  import { parseSstvWav, SSTV_MAX_SAMPLES, SSTV_SAMPLE_RATE } from '../features/sstv/wav';
  import { validateSstvLiveBlock, validateSstvPendingSamples } from '../features/sstv/live-pcm';
  import type { SstvRxSession } from '../modem/client';
  import type { GeneratedTxPath } from '../features/transmit/generated-path';
  let { radio, now, embedded = false, liveMode=false, cwReceive=true, cwTransmit=true, onTune, onReply, mode = $bindable('SSTV'), text = $bindable(''), onopen, oncontrol, sendKeyer, startRx, subscribeTxPcm, subscribeRxPcm, getAnalyser = () => null, rxRunning = false, ontransmit, txAllowed = false, txActive = false, onstop }: {
    radio: RadioSnapshot; now: number; embedded?: boolean; liveMode?:boolean; cwReceive?:boolean; cwTransmit?:boolean; onReply?:(origin:CwTuneOrigin,toneHz:number,text:string,speed:number,signal:AbortSignal,status:(value:string)=>void,onStarted:(frequencyHz:number,at:number)=>void)=>Promise<void>; onTune?: (origin: CwTuneOrigin, toneHz: number) => Promise<void>; mode?: string; text?: string; onopen?: (view: string) => void; oncontrol?:(key:ControlKey,value:ControlValue)=>Promise<void>; sendKeyer?:(text:string,speed:number,repeats:number,pause:number,signal:AbortSignal,status:(value:string)=>void,onStarted?:(frequencyHz:number,at:number)=>void)=>Promise<void>; startRx?:()=>Promise<boolean>; subscribeTxPcm?:RxPcmSubscribe; subscribeRxPcm?: RxPcmSubscribe; getAnalyser?:()=>AnalyserNode|null; rxRunning?:boolean; ontransmit?:(pcm:Int16Array,rate:number,path:GeneratedTxPath)=>Promise<void>; txAllowed?:boolean; txActive?:boolean; onstop?:()=>Promise<void>;
  } = $props();
  let optionsDialog = $state<HTMLDialogElement>();
  let sstvMode = $state<'Martin M1' | 'Scottie S1'>('Martin M1');
  let sstvFile = $state<File | null>(null);
  let sstvPreview = $state('');
  let sstvBusy = $state(false);
  let sstvStatus = $state('Wybierz obraz do lokalnego przygotowania SSTV. Bez odtwarzania i transmisji.');
  let sstvResult = $state<{ pcm: Int16Array; rate: number } | null>(null);
  let sstvClient: ModemClient | null = null;
  let sstvRevision = 0;
  let sstvRxBusy = $state(false);
  let sstvRxLive = $state(false);
  let sstvRxStatus = $state('Wybierz lokalny WAV albo jawnie uruchom wspólny odbiór USB RX. Limit 150 sekund, bez odtwarzania i nadawania.');
  let sstvRxFileName = $state('');
  let sstvRxImageUrl = $state('');
  let sstvRxSamples = $state(0);
  let sstvRxPcm = $state<Int16Array | null>(null);
  let sstvRxClient: ModemClient | null = null;
  let sstvRxSession: SstvRxSession | null = null;
  let sstvRxUnsubscribe: (() => void) | null = null;
  let sstvRxRevision = 0;
  let sstvWavChoiceRevision = 0;
  let sstvRxQueue: Array<{ pcm: Int16Array; sampleIndex: number }> = [];
  let sstvRxPumpPromise: Promise<void> = Promise.resolve();
  let sstvRxDraining = false;
  let sstvRxFinalizing = false;
  let sstvRxStaging = new Int16Array(32768);
  let sstvRxStaged = 0;
  let sstvRxQueuedIndex = 0;
  let sstvRxPendingSamples = 0;
  let sstvRxExpectedFrame: number | null = null;
  let sstvRxAccepted = 0;
  let source = $state<'rx'|'tx'>('rx');
  let receivePitch = $state(0);
  let selectedPitch = $state<number | null>(null);
  let ident = $state<{callsign: string; pitch: number} | null>(null);
  const sender = new CwSender();
  let selectedFilter: CwTraceFollower | null = null;
  let followHz = $state<number | null>(null);
  let cwRange = $state<CwAudioMaxHz>(TRACE_DEFAULT_MAX_HZ);
  const envelope = new CwRxEnvelope();
  let envelopeFrame = $state.raw<CwEnvelopeFrame|null>(null);
  let envelopeReference = $state('');
  let envelopeUpdate = $state(0);
  let envelopeLastInput = 0, envelopeFirstFrame = Infinity, envelopeOrigin = '';
  let lastDecodedTone: {hz:number; at:number}|null = null;

  function clearEnvelope() {
    envelope.reset();
    envelopeFrame = null;
    envelopeLastInput = envelopeUpdate = 0;
    envelopeFirstFrame = Infinity;
    envelopeOrigin = '';
    lastDecodedTone = null;
  }

  function measureEnvelope(block:RxPcmBlock,gap:boolean) {
    const at = Date.now();
    if (source !== 'rx' || !rxRunning ||
        (radio.status === 'ready' && (!readingIsFresh(radio,radio.tx,at) || radio.tx.value !== false))) {
      if (envelopeLastInput) clearEnvelope();
      return;
    }
    const origin = [radio.epoch,radio.frequencyA?.value,radio.mode?.value,radio.cwPitchHz?.value].join('/');
    if (gap || origin !== envelopeOrigin || at-envelopeLastInput>1200) {
      clearEnvelope();
      envelopeOrigin = origin;
      envelopeFirstFrame = block.frame;
    }
    envelopeLastInput = at;
    const decoded = lastDecodedTone && at-lastDecodedTone.at < 10000 ? lastDecodedTone.hz : null;
    const radioPitch = readingIsFresh(radio,radio.cwPitchHz,at) ? radio.cwPitchHz.value : null;
    const hz = selectedFilter?.toneHz ?? selectedPitch ?? (receivePitch || decoded || radioPitch);
    if (!hz) { envelope.reset(); envelopeFrame = null; return; }
    const reference = selectedFilter || selectedPitch !== null ? 'Ślad' : receivePitch ? 'Filtr' : decoded ? 'Dekoder' : 'PITCH';
    const advanced = envelope.push(block.pcm,hz);
    if (advanced && at-envelopeUpdate>=60) {
      envelopeReference = reference;
      envelopeFrame = envelope.snapshot();
      envelopeUpdate = at;
    }
  }

  let identAt = $state(0);
  let selectionRevision = 0;
  let sessionSelection = -1;
  let disposed = false;

  function setCwRange(value:CwAudioMaxHz) {
    if (value === cwRange) return;
    cwRange = value;
    resetActivity();
    rows = rows.filter(row => row.pitch <= value);
    if (receivePitch > value) receivePitch = 0;
    if (selectedPitch !== null && selectedPitch > value || selectedPitch === null && receivePitch === 0)
      void selectTrace(null);
  }

  async function selectTrace(pitch: number | null) {
    // A second click at the same audio pitch can tune to a different RF carrier.
    const revision = ++selectionRevision;
    ident = null;
    sender.reset();
    selectedPitch = pitch;
    followHz = null;
    clearEnvelope();
    // The operator's manual/automatic preference survives selection and loss of a trace.
    if (!cwLiveActive || source !== 'rx') return;
    await stopCwLive('Zmieniono wybrany ślad CW.');
    if (!disposed && revision === selectionRevision && rxRunning)
      await startCwLive(false);
  }

  let accepted = $state(0);
  let transcript = $state('');
  let transcriptContact = $state<string | null>(null);
  const cwContact = $derived(embedded && source === 'rx' ? receivedContactKey(radio,Math.max(now,Date.now())) : null);
  let cwFile = $state<File | null>(null);
  let cwOfflineBusy = $state(false);
  let cwOfflineStatus = $state('Wybierz lokalny WAV PCM16 mono 48 kHz do dekodowania CW.');
  let cwWords = $state<CwDecodedWord[]>([]);
  let cwOfflineRevision = 0;
  let cwOfflineClient: CwRxWorkerClient | null = null;
  let cwLiveActive = $state(false);
  let cwLiveStatus = $state('Odbiór CW jest wyłączony. Uruchom USB RX w Audio, aby użyć wspólnego wejścia.');
  let cwLiveClient: CwRxWorkerClient | null = null;
  let cwLiveOperation: string | null = null;
  let cwLiveUnsubscribe: (() => void) | null = null;
  let cwLiveRevision = 0;
  let cwLiveQueue: Array<{ pcm: Int16Array; rate: number; frame: number; gap: boolean; contact: string | null }> = [];
  let cwLiveDraining = false;
  let cwLiveDrainPromise: Promise<void> = Promise.resolve();
  let lastCwContact: string | null = null;
  let cwLiveGapPending = false;
  let cwLastFrame: number | null = null;
  let cwLastFrameLength = 0;
  let cwStopFlight = $state.raw<Promise<void> | null>(null);
  let cwSpeed = $state(20);
  let cwPitch = $state(700);
  let cwExport = $state<{blob:Blob;url:string;duration:number;morse:string;text:string;speed:number;pitch:number}|null>(null);
  let cwExportError = $state('');
  const proto = $derived(mode.toUpperCase() === 'CW' ? 'CW' : 'SSTV');
  const prepared = $derived(cwExport?.text === text && cwExport?.speed === cwSpeed && cwExport?.pitch === cwPitch ? cwExport : null);
  let repeats=$state(1), rxPause=$state(8), keyerStatus=$state(''), keyer=$state.raw<AbortController|null>(null);
  let qsoBar = $state<CwQsoBar>();
  let rows = $state.raw<ActivityRow[]>([]);
  let queued = $state<string[]>([]), done = $state<string[]>([]), selectedId = $state('');
  let ownCall = $state('');
  let historyDialog = $state<HTMLDialogElement>();
  let activity: CwActivityReceiver | null = null;
  let activityOrigin = '';
  let lastSnapshotAt = 0;
  let latestIds = new Set<string>();
  const messages = new Map<string,string[]>();
  const tracked = $derived(rows.find(r=>r.id===selectedId));
  const liveOrigin = $derived(receiveTraceOrigin(radio,now));
  const originKey = (o:CwTuneOrigin)=>JSON.stringify([o.epoch,o.mode,o.vfoHz,o.pitchHz]);
  const highlight = $derived(tracked && liveOrigin && originKey(liveOrigin)===originKey(tracked.origin) &&
    now-tracked.at<30000 ? {pitch:tracked.pitch, callsign:tracked.sender} : null);
  onMount(() => {
    const refresh = () => { ownCall = operatorCallsign(readDevicePreference('station.callsign')); };
    const storage = (event: StorageEvent) => { if (!event.key || event.key === 'webdeck.device.station.callsign') refresh(); };
    refresh();
    window.addEventListener('webdeck:station-profile', refresh);
    window.addEventListener('storage', storage);
    return () => { window.removeEventListener('webdeck:station-profile', refresh); window.removeEventListener('storage', storage); };
  });
  function resetActivity(){
    activity?.reset(); activity=null; activityOrigin=''; latestIds.clear();
  }
  function collectActivity(block:RxPcmBlock,gap:boolean){
    if (!embedded || source!=='rx') return;
    const at=Date.now(), origin=receiveTraceOrigin(radio,at);
    if (!origin) {resetActivity();return;}
    const key=originKey(origin);
    if (gap || activityOrigin!==key) resetActivity();
    activityOrigin=key;
    activity??=new CwActivityReceiver(undefined,cwRange);
    const snapshot=activity.push(block,at);
    if(at-lastSnapshotAt<160)return;
    lastSnapshotAt=at;
    latestIds=new Set(snapshot.map(r=>r.id));
    const updated:ActivityRow[]=snapshot.map(track=>({...track, origin, frequencyHz:estimatedCwFrequency(origin,track.pitch)}));
    for (const row of updated){
      if (!row.message) continue;
      const previous=rows.find(r=>r.id===row.id);
      if (previous?.message===row.message && previous.sender===row.sender && previous.addressee===row.addressee) continue;
      const history=messages.get(row.id)??[];
      if(history.length && row.message.startsWith(history[history.length-1]+' ')) history[history.length-1]=row.message;
      else history.push(row.message);
      messages.set(row.id,history.slice(-6));
      if(row.sender && row.addressee) qsoBar?.received(row.id,row.sender,row.addressee,row.message,ownCall,row.at,row.frequencyHz);
    }
    const retained=rows.filter(r=>!latestIds.has(r.id) && (at-r.at<60000 || queued.includes(r.id) || selectedId===r.id || waiting(r)));
    rows=[...updated,...retained].sort((a,b)=>b.at-a.at).slice(0,40);
    const keep=new Set(rows.map(r=>r.id)); for (const id of messages.keys()) if(!keep.has(id))messages.delete(id);
    queued=queued.filter(id=>keep.has(id)); done=done.filter(id=>keep.has(id));
  }
  function waiting(row:ActivityRow){
    const pinned=qsoBar?.active();
    return !!pinned?.trackId && (pinned.trackId===row.id || (!!row.sender && row.sender===pinned.call &&
      pinned.frequencyHz!==undefined && Math.abs(pinned.frequencyHz-row.frequencyHz)<=50));
  }
  function nextExchange(row:ActivityRow):string{
    if(!waiting(row) || !ownCall || row.addressee!==ownCall) return '';
    const draft=qsoBar?.active();
    if(!draft?.trackId || row.at<draft.startedAt)return '';
    return draft.sentReport ? row.sender+' DE '+ownCall+' TU 73' : row.sender+' DE '+ownCall+' RST 5NN K';
  }
  function prepareExchange(row:ActivityRow){
    const proposal=nextExchange(row);
    if(!keyer && proposal)text=proposal;
  }
  function canReply(row:ActivityRow){
    const origin=traceOrigin(radio,Date.now()), current=rows.find(r=>r.id===row.id);
    return !!(cwTransmit && qsoBar && !qsoBar.active() && onReply && !keyer && !done.includes(row.id) && origin && current &&
      current.cq && current.sender && current.sender!==ownCall && /^[A-Z0-9/]{3,20}$/.test(ownCall) && /[0-9]/.test(ownCall) &&
      /[A-Z]/.test(ownCall) && latestIds.has(row.id) && Date.now()-current.at<=30000 &&
      originKey(origin)===originKey(current.origin));
  }
  function queueTrack(row:ActivityRow){queued=queued.includes(row.id)?queued.filter(id=>id!==row.id):[...queued,row.id].slice(-20);}
  async function replyToTrack(row:ActivityRow){
    if(!onReply || !qsoBar || !canReply(row))return;
    const call=row.sender, message=call+' DE '+ownCall+' K', run=new AbortController();
    keyer=run; keyerStatus='Sprawdzanie śladu i strojenie...';
    try{
      await onReply(row.origin,row.pitch,message,radio.cwSpeed?.value ?? cwSpeed,run.signal,value=>keyerStatus=value,(hz,at)=>{
        if(qsoBar?.begin(row.id,call,hz,at)){
          qsoBar.sent(message,at);
          queued=queued.filter(id=>id!==row.id);
        }
      });
    } catch(error){keyerStatus=error instanceof Error?error.message:'Błąd odpowiedzi CW.';}
    finally{keyer=null;}
  }
  function trackSaved(id:string,call:string){
    const row=rows.find(r=>r.id===id);
    done=[...new Set([...done,id,...rows.filter(r=>r.sender===call && row && Math.abs(r.frequencyHz-row.frequencyHz)<=50).map(r=>r.id)])];
  }
  async function transmitCw(){
    if(!cwTransmit || !sendKeyer || keyer || (embedded && radio.cwSpeed?.value === undefined))return;
    const run=new AbortController();
    keyer=run; keyerStatus='Sprawdzanie klucza FT-991A...';
    const message=text;
    try{await sendKeyer(message,embedded ? radio.cwSpeed?.value ?? cwSpeed : cwSpeed,repeats,rxPause,run.signal,value=>keyerStatus=value,(hz,at)=>{
      const draft=qsoBar?.active();
      if(draft?.frequencyHz && Math.abs(draft.frequencyHz-hz)<=50)qsoBar?.sent(message,at);
    });}
    catch(error){if(!run.signal.aborted || !keyerStatus.includes('BK-IN OFF'))keyerStatus=error instanceof Error?error.message:'Błąd klucza CW.';}
    finally{keyer=null;}
  }
  onDestroy(()=>{disposed = true; selectionRevision++; keyer?.abort();});
  $effect(()=>{if(mode.toUpperCase()!=='CW')keyer?.abort();});
  $effect(()=>{
    const cancel=()=>{if(document.hidden)keyer?.abort();};
    const leave=()=>keyer?.abort();
    document.addEventListener('visibilitychange',cancel);window.addEventListener('pagehide',leave);
    return ()=>{document.removeEventListener('visibilitychange',cancel);window.removeEventListener('pagehide',leave);};
  });
  function prepareCw() {
    if (cwExport) URL.revokeObjectURL(cwExport.url);
    cwExport = null; cwExportError = '';
    try {
      const result = prepareCwWav(text,cwSpeed,cwPitch);
      const blob = new Blob([result.wav],{type:'audio/wav'});
      cwExport = {blob,url:URL.createObjectURL(blob), duration:result.duration, morse:result.morse,text,speed:cwSpeed,pitch:cwPitch};
    } catch (error) { cwExportError = error instanceof Error ? error.message : 'Błąd przygotowania CW.'; }
  }
  onDestroy(() => { if (cwExport) URL.revokeObjectURL(cwExport.url); });
  onDestroy(() => { sstvRevision++; sstvClient?.dispose(); if (sstvPreview) URL.revokeObjectURL(sstvPreview); cwOfflineRevision++; cwOfflineClient?.dispose(); void stopCwLive('', false); });
  $effect(() => {
    if (proto !== 'CW') return;
    return () => { void stopCwLive('Tryb CW został zamknięty.'); };
  });
  let sstvWasActive = false;
  $effect(() => {
    const active = proto === 'SSTV';
    if (sstvWasActive && !active) void cancelSstvRx('Zmieniono tryb cyfrowy. Odbiór SSTV zatrzymano.');
    sstvWasActive = active;
  });
  $effect(() => {
    if (proto === 'SSTV' && sstvRxLive && !rxRunning) {
      void cancelSstvRx('Tor odbioru USB przestał być dostępny.');
    }
  });
  const cwLatest = $derived(cwWords.at(-1));
  const cwWordSummary = $derived(cwWords.length ? `${cwWords.length} słów · ${cwLatest?.wpm.toFixed(1)} WPM · ${cwLatest?.pitch.toFixed(0)} Hz` : t('Brak zdekodowanych słów'));

  function appendCwWords(words: CwDecodedWord[], contact: string | null = null) {
    if (!words.length) return;
    if (transcriptContact !== contact) {
      transcript = '';
      cwWords = [];
    }
    transcriptContact = contact;
    transcript += (transcript ? ' ' : '') + words.map(word=>word.text).join(' ');
    cwWords = [...cwWords, ...words].slice(-250);
  }

  function pickCwReceived(field:'call'|'receivedReport',value:string) {
    if (transcriptContact && transcriptContact === receivedContactKey(radio,Date.now()) && source === 'rx' && !keyer) {
      qsoBar?.pickReceived(field,value);
    }
  }

  let pausedThisVisit = false;
  function userStopCwLive() {
    pausedThisVisit = true;
    selectionRevision++;
    ident = null;
    void stopCwLive();
  }
  $effect(() => {
    // Attaching a decoder never opens an input merely because a view or mode changed.
    if (proto !== 'CW' || !rxRunning) return;
    untrack(() => {
      if (source === 'rx' && !pausedThisVisit) void startCwLive(false);
    });
  });

  function chooseCwFile(event: Event) {
    cwOfflineRevision++;
    cwOfflineClient?.dispose(); cwOfflineClient = null; cwOfflineBusy = false;
    cwFile = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
    cwWords = []; transcript = '';
    cwOfflineStatus = cwFile ? `${cwFile.name} wybrany. Dekodowanie rozpocznie się po kliknięciu.` : 'Wybierz lokalny WAV PCM16 mono 48 kHz do dekodowania CW.';
  }

  async function decodeCwWav(file: Blob | null = cwFile) {
    if (!file || cwOfflineBusy || cwLiveActive) return;
    const revision = ++cwOfflineRevision;
    let localClient: CwRxWorkerClient | null = null;
    cwOfflineBusy = true; cwWords = []; transcript = ''; cwOfflineStatus = 'Sprawdzanie WAV i dekodowanie lokalne...';
    try {
      if (file.size > 16 * 1024 * 1024) throw new Error('WAV przekracza limit 16 MiB.');
      const pcm = parseCwWav(await file.arrayBuffer());
      if (revision !== cwOfflineRevision) return;
      localClient = new CwRxWorkerClient(); cwOfflineClient = localClient;
      const result = await localClient.decodeOffline(pcm, samples => {
        if (revision === cwOfflineRevision) cwOfflineStatus = `Dekodowanie lokalne: ${Math.floor(samples / CW_RX_RATE)} s przetworzone.`;
      }, file === prepared?.blob ? cwPitch : receivePitch, cwRange);
      if (revision !== cwOfflineRevision) return;
      appendCwWords(result.words);
      cwOfflineStatus = result.words.length
        ? `Zdekodowano ${result.words.length} słów z ${result.samples} próbek${result.partial ? '; strumień zawierał przerwę' : ''}. Offline, bez odtwarzania.`
        : `Brak poprawnych słów CW w ${result.samples} próbkach. Offline, bez odtwarzania.`;
    } catch (error) {
      if (revision === cwOfflineRevision) cwOfflineStatus = error instanceof Error ? error.message : 'Nie udało się zdekodować CW WAV.';
    } finally {
      localClient?.dispose();
      if (cwOfflineClient === localClient) cwOfflineClient = null;
      if (revision === cwOfflineRevision) cwOfflineBusy = false;
    }
  }

  function cancelCwOffline() {
    cwOfflineRevision++;
    cwOfflineClient?.dispose(); cwOfflineClient = null; cwOfflineBusy = false; cwWords = []; transcript = '';
    cwOfflineStatus = 'Dekodowanie anulowano.';
  }

  async function startCwLive(openInput = true) {
    const subscribe = source==='rx' ? subscribeRxPcm : subscribeTxPcm;
    if (!subscribe || cwStopFlight || cwLiveActive || cwOfflineBusy) {
      if (!subscribeRxPcm) cwLiveStatus = 'Wspólny odbiór PCM nie jest dostępny.';
      return;
    }
    if (openInput) pausedThisVisit = false;
    const revision = ++cwLiveRevision;
    sessionSelection = selectionRevision;
    sender.reset();
    ident = null;
    followHz = null;
    selectedFilter = source === 'rx' && selectedPitch !== null ? new CwTraceFollower(selectedPitch, CW_RX_RATE) : null;
    const client = new CwRxWorkerClient();
    cwLiveClient = client; cwLiveActive = true; cwLiveStatus = 'Uruchamianie dekodera i wspólnego odbioru USB RX...';
    cwLiveQueue = []; lastCwContact = null; cwLiveGapPending = false; cwLastFrame = null; cwLastFrameLength = 0; cwWords = []; transcript = '';
    let operationId: string | null = null;
    try {
      accepted = 0;
      if (source==='rx' && !rxRunning && (!openInput || !startRx || !(await startRx()))) throw new Error('Nie udało się otworzyć USB RX. Sprawdź urządzenie w ustawieniach audio.');
      if (revision !== cwLiveRevision) {client.dispose();return;}
      operationId = await client.startSession(source === 'rx' ? selectedPitch ?? receivePitch : receivePitch, cwRange);
      if (revision !== cwLiveRevision) { client.dispose(); return; }
      cwLiveOperation = operationId;
      const unsubscribe = await subscribe(block => enqueueCwLiveBlock(block, revision), reason => { void stopCwLive(reason); });
      if (revision !== cwLiveRevision) { unsubscribe(); return; }
      cwLiveUnsubscribe = unsubscribe;
      cwLiveStatus = source==='rx' ? 'Dekoder nasłuchuje USB RX.' : 'Dekoder nasłuchuje lokalnej ścieżki USB TX.';
    } catch (error) {
      if (revision === cwLiveRevision) {
        cwLiveActive = false; cwLiveStatus = error instanceof Error ? error.message : 'Nie udało się uruchomić Odbiór CW.';
        if (operationId) await client.cancelSession(operationId).catch(() => undefined);
        if (cwLiveClient === client) { cwLiveClient = null; cwLiveOperation = null; }
        client.dispose();
      }
    }
  }

  function enqueueCwLiveBlock(block: RxPcmBlock, revision: number) {
    if (!cwLiveActive || revision !== cwLiveRevision) return;
    if (block.rate !== CW_RX_RATE) { void stopCwLive(`Odbiór ma ${block.rate} Hz; CW wymaga 48000 Hz.`); return; }
    if (!(block.pcm instanceof Int16Array) || block.pcm.length < 1 || !Number.isSafeInteger(block.frame) || block.frame < 0) {
      void stopCwLive('Wspólny odbiór przekazał niepoprawny blok PCM.'); return;
    }
    const contact = cwContact;
    const gap = cwLiveGapPending || (cwLastFrame !== null && (contact !== lastCwContact || block.frame !== cwLastFrame + cwLastFrameLength));
    lastCwContact = contact;
    cwLastFrame = block.frame; cwLastFrameLength = block.pcm.length;
    measureEnvelope(block,gap);
    collectActivity(block,gap);
    if (selectedFilter) {
      // A word must come wholly from a contiguous, confirmed RX interval.
      if (!readingIsFresh(radio, radio.tx) || radio.tx.value !== false) {
        ident = null; followHz = null; sender.reset(); cwLiveGapPending = true; return;
      }
    }
    const pieces: Int16Array[] = [];
    for (let offset = 0; offset < block.pcm.length; offset += CW_RX_BLOCK_SAMPLES) pieces.push(block.pcm.subarray(offset, Math.min(offset + CW_RX_BLOCK_SAMPLES, block.pcm.length)));
    if (cwLiveQueue.length + pieces.length > 8) {
      cwLiveGapPending = true;
      cwLiveStatus = 'Próbki CW odrzucono przy przeciążeniu. Dekoder zresetuje synchronizację.';
      return;
    }
    let frame = block.frame;
    pieces.forEach((pcm, index) => { cwLiveQueue.push({ pcm: new Int16Array(pcm), rate: block.rate, frame, gap: index === 0 && gap,contact }); frame += pcm.length; });
    cwLiveGapPending = false;
    drainCwLive(revision);
  }

  function drainCwLive(revision: number) {
    if (cwLiveDraining) return;
    const client = cwLiveClient, operationId = cwLiveOperation;
    if (!client || !operationId) return;
    cwLiveDraining = true;
    cwLiveDrainPromise = (async () => {
      try {
        while (cwLiveQueue.length && cwLiveActive && revision === cwLiveRevision) {
          const block = cwLiveQueue.shift()!;
          if (block.gap && selectedFilter && selectedPitch !== null) { selectedFilter = new CwTraceFollower(selectedPitch,CW_RX_RATE); sender.reset(); ident = null; }
          const pcm = selectedFilter ? selectedFilter.process(block.pcm) : block.pcm;
          followHz = selectedFilter?.measuredHz ?? null;
          const result = await client.pushBlock(operationId, { ...block, pcm });
          if (revision !== cwLiveRevision) return;
          const words = confirmedTraceWords(result.words);
          const measured = words.at(-1);
          if (measured && source === 'rx' && block.frame >= envelopeFirstFrame) lastDecodedTone = {hz:measured.pitch, at:Date.now()};
          if (block.contact === cwContact) appendCwWords(words,block.contact);
          if (selectedFilter && sessionSelection === selectionRevision && selectedPitch !== null && readingIsFresh(radio, radio.tx) && radio.tx.value === false) {
            if (result.gap) { sender.reset(); ident = null; }
            if (result.words.length && !words.length) sender.reset();
            for (const word of words) {
              const callsign = sender.read(word.text);
              if (callsign) { ident = { callsign, pitch: word.pitch }; identAt = Date.now(); }
            }
          }
          accepted += block.pcm.length;
          if (result.gap || block.gap || result.partial) cwLiveStatus = 'Przerwa w wejściu CW. Odbiór trwa po ponownej synchronizacji.';
        }
      } catch (error) {
        if (revision === cwLiveRevision) {
          cwLiveActive = false; cwLiveStatus = error instanceof Error ? `Odbiór CW zatrzymano: ${error.message}` : 'Odbiór CW zatrzymano po błędzie.';
          cwLiveQueue = []; cwLiveUnsubscribe?.(); cwLiveUnsubscribe = null;
          if (cwLiveClient === client) { cwLiveClient = null; cwLiveOperation = null; }
          void client.cancelSession(operationId).catch(() => undefined).finally(() => client.dispose());
        }
      } finally { cwLiveDraining = false; }
    })();
  }

  function confirmedTraceWords(words:CwDecodedWord[]) {
    if (!selectedFilter || !words.length) return words;
    if (selectedPitch === null || !selectedFilter.consumeWord()) return [];
    const pitch = selectedPitch, measured = Math.round(selectedFilter.toneHz);
    return words.filter(word=>Math.abs(word.pitch-pitch)<=15).map(word=>({...word,pitch:measured}));
  }

  function stopCwLive(reason = 'Odbiór CW zatrzymany.', report = true): Promise<void> {
    resetActivity();
    clearEnvelope();
    ident = null; followHz = null; sender.reset(); sessionSelection = -1;
    if (cwStopFlight) return cwStopFlight;
    const client = cwLiveClient, operationId = cwLiveOperation;
    if (!cwLiveActive && !client && !cwLiveUnsubscribe) return Promise.resolve();
    const revision = cwLiveUnsubscribe ? cwLiveRevision : ++cwLiveRevision;
    cwLiveUnsubscribe?.(); cwLiveUnsubscribe = null;
    const stopping = (async () => {
      await cwLiveDrainPromise.catch(() => undefined);
      if (client && operationId) {
        try {
          const final = await client.finishSession(operationId);
          if (lastCwContact === cwContact) appendCwWords(confirmedTraceWords(final.words),lastCwContact);
          if (final.partial && report) cwLiveStatus = 'Odbiór CW zakończono po przerwie.';
        } catch { await client.cancelSession(operationId).catch(() => undefined); }
      }
      if (cwLiveClient === client) { cwLiveClient = null; cwLiveOperation = null; }
      client?.dispose();
      cwLiveActive = false;
      if (report && revision === cwLiveRevision) cwLiveStatus = reason;
    })().finally(() => { if (cwStopFlight === stopping) cwStopFlight = null; });
    cwStopFlight = stopping;
    return stopping;
  }
  async function cancelSstvRx(message = 'Odbiór SSTV anulowano.') {
    const revision = ++sstvRxRevision;
    sstvRxLive = false; sstvRxBusy = false; sstvRxFinalizing = false;
    const unsubscribe = sstvRxUnsubscribe; sstvRxUnsubscribe = null;
    try { unsubscribe?.(); } catch { /* A stopped upstream is already detached. */ }
    const client = sstvRxClient; sstvRxClient = null; sstvRxSession = null;
    sstvRxQueue = []; sstvRxStaged = 0; sstvRxPendingSamples = 0; sstvRxExpectedFrame = null;
    sstvRxAccepted = 0; sstvRxSamples = 0;
    client?.dispose();
    await sstvRxPumpPromise.catch(() => undefined);
    if (revision === sstvRxRevision && message) sstvRxStatus = message;
  }

  function showSstvRxResult(result: Awaited<ReturnType<SstvRxSession['finish']>>) {
    if (sstvRxImageUrl) URL.revokeObjectURL(sstvRxImageUrl);
    sstvRxImageUrl = result ? URL.createObjectURL(new Blob([result.png.slice().buffer as ArrayBuffer], { type: 'image/png' })) : '';
    sstvRxStatus = result
      ? `Odebrano obraz SSTV ${result.width} x ${result.height} z ${result.samples} próbek. Dekoder wykrył VIS; offline, bez odtwarzania i nadawania.`
      : `Brak poprawnego VIS/obrazu SSTV w ${sstvRxAccepted} próbkach. Bez odtwarzania i nadawania.`;
  }

  async function chooseSstvWav(event: Event) {
    const choiceRevision = ++sstvWavChoiceRevision;
    const file = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
    await cancelSstvRx('');
    if (choiceRevision !== sstvWavChoiceRevision) return;
    sstvRxPcm = null; sstvRxFileName = file?.name ?? ''; sstvRxSamples = 0;
    if (!file) { sstvRxStatus = 'Wybierz lokalny WAV PCM16 mono 48 kHz do dekodowania SSTV.'; return; }
    if (file.size > MONO_WAV_MAX_BYTES) { sstvRxStatus = 'WAV przekracza limit 16 MiB.'; return; }
    try {
      const pcm = parseSstvWav(await file.arrayBuffer());
      if (choiceRevision !== sstvWavChoiceRevision) return;
      sstvRxPcm = pcm; sstvRxSamples = pcm.length;
      sstvRxStatus = `${file.name}: ${pcm.length} próbek mono 48 kHz. Dekodowanie rozpocznie się po kliknięciu.`;
    } catch (error) {
      if (choiceRevision === sstvWavChoiceRevision) sstvRxStatus = error instanceof Error ? error.message : 'Niepoprawny WAV SSTV.';
    }
  }

  async function decodeSstvWav() {
    if (!sstvRxPcm || sstvRxBusy || sstvRxLive) return;
    const revision = ++sstvRxRevision;
    const pcm = sstvRxPcm;
    let client: ModemClient | null = null;
    sstvRxBusy = true; sstvRxStatus = `Lokalne dekodowanie SSTV: ${pcm.length} próbek, do ${Math.ceil(pcm.length / SSTV_SAMPLE_RATE)} s...`;
    try {
      client = createBrowserModem('sstv'); sstvRxClient = client;
      const result = await client.decodeSstv(pcm);
      if (revision !== sstvRxRevision) return;
      sstvRxAccepted = pcm.length; showSstvRxResult(result);
    } catch (error) {
      if (revision === sstvRxRevision) sstvRxStatus = error instanceof Error ? error.message : 'Nie udało się zdekodować SSTV WAV.';
    } finally {
      client?.dispose();
      if (sstvRxClient === client) sstvRxClient = null;
      if (revision === sstvRxRevision) sstvRxBusy = false;
    }
  }

  function failSstvLive(message: string, revision: number) {
    if (revision !== sstvRxRevision) return;
    void cancelSstvRx(message);
  }

  function queueSstvRxBlock(pcm: Int16Array, revision: number) {
    sstvRxQueue.push({ pcm, sampleIndex: sstvRxQueuedIndex });
    sstvRxQueuedIndex += pcm.length;
    drainSstvRx(revision);
  }

  function enqueueSstvLiveBlock(block: RxPcmBlock, revision: number) {
    if (!sstvRxLive || revision !== sstvRxRevision || sstvRxFinalizing) return;
    try {
      validateSstvLiveBlock(block, sstvRxExpectedFrame, sstvRxAccepted);
      validateSstvPendingSamples(sstvRxPendingSamples, block.pcm.length);
    } catch (error) { failSstvLive(error instanceof Error ? error.message : 'Niepoprawny blok SSTV.', revision); return; }
    sstvRxExpectedFrame = block.frame + block.pcm.length;
    sstvRxAccepted += block.pcm.length; sstvRxPendingSamples += block.pcm.length; sstvRxSamples = sstvRxAccepted;
    let source = 0;
    while (source < block.pcm.length) {
      const count = Math.min(sstvRxStaging.length - sstvRxStaged, block.pcm.length - source);
      sstvRxStaging.set(block.pcm.subarray(source, source + count), sstvRxStaged);
      sstvRxStaged += count; source += count;
      if (sstvRxStaged === sstvRxStaging.length) {
        queueSstvRxBlock(sstvRxStaging, revision);
        sstvRxStaging = new Int16Array(32768); sstvRxStaged = 0;
      }
    }
    sstvRxStatus = `Odbiór SSTV na żywo: ${Math.floor(sstvRxAccepted / SSTV_SAMPLE_RATE)} s / 150 s. Jeden lokalny dekoder, bez odtwarzania i nadawania.`;
  }

  function drainSstvRx(revision: number): Promise<void> {
    if (sstvRxDraining) return sstvRxPumpPromise;
    const session = sstvRxSession;
    if (!session) return Promise.reject(new Error('Brak aktywnego dekodera SSTV.'));
    sstvRxDraining = true;
    sstvRxPumpPromise = (async () => {
      try {
        while (sstvRxQueue.length && revision === sstvRxRevision) {
          const block = sstvRxQueue[0];
          await session.push(block.pcm, block.sampleIndex);
          if (revision !== sstvRxRevision) return;
          sstvRxQueue.shift(); sstvRxPendingSamples -= block.pcm.length;
        }
      } catch (error) {
        if (revision === sstvRxRevision) failSstvLive(`Odbiór SSTV zatrzymano: ${error instanceof Error ? error.message : 'błąd bloku PCM.'}`, revision);
      } finally { sstvRxDraining = false; }
    })();
    return sstvRxPumpPromise;
  }

  async function finishSstvLive(reason = '') {
    if (sstvRxFinalizing || !sstvRxSession) return;
    if (reason) { await cancelSstvRx(`Wspólny odbiór PCM zakończył się: ${reason}`); return; }
    const revision = sstvRxRevision; const session = sstvRxSession; const client = sstvRxClient;
    sstvRxFinalizing = true; sstvRxLive = false; sstvRxBusy = true;
    const unsubscribe = sstvRxUnsubscribe; sstvRxUnsubscribe = null;
    try { unsubscribe?.(); } catch { /* Continue with the bounded captured prefix. */ }
    sstvRxStatus = `Końcowe dekodowanie SSTV: ${sstvRxAccepted} próbek. Bez odtwarzania i nadawania.`;
    try {
      await sstvRxPumpPromise;
      if (revision !== sstvRxRevision) return;
      if (sstvRxStaged) {
        queueSstvRxBlock(sstvRxStaging.slice(0, sstvRxStaged), revision);
        sstvRxStaged = 0;
      }
      await sstvRxPumpPromise;
      if (revision !== sstvRxRevision) return;
      const result = await session.finish();
      if (revision !== sstvRxRevision) return;
      sstvRxSession = null; sstvRxClient = null; client?.dispose();
      showSstvRxResult(result);
    } catch (error) {
      if (revision === sstvRxRevision) sstvRxStatus = error instanceof Error ? `Odbiór SSTV zatrzymano: ${error.message}` : 'Odbiór SSTV zakończył się błędem.';
      client?.dispose(); if (sstvRxClient === client) sstvRxClient = null; sstvRxSession = null;
    } finally {
      if (revision === sstvRxRevision) { sstvRxBusy = false; sstvRxLive = false; sstvRxFinalizing = false; }
    }
  }

  async function startSstvLive() {
    if (!subscribeRxPcm || sstvRxBusy || sstvRxLive) {
      if (!subscribeRxPcm) sstvRxStatus = 'Wspólny odbiór PCM nie jest podłączony.';
      return;
    }
    const revision = ++sstvRxRevision;
    const client = createBrowserModem('sstv'); sstvRxClient = client;
    sstvRxLive = true; sstvRxBusy = true; sstvRxFinalizing = false; sstvRxStatus = 'Uruchamianie lokalnego dekodera SSTV i wspólnego USB RX...';
    sstvRxQueue = []; sstvRxPumpPromise = Promise.resolve(); sstvRxDraining = false; sstvRxStaging = new Int16Array(32768); sstvRxStaged = 0; sstvRxQueuedIndex = 0; sstvRxPendingSamples = 0; sstvRxExpectedFrame = null; sstvRxAccepted = 0; sstvRxSamples = 0;
    try {
      const session = await client.startSstvRx();
      if (revision !== sstvRxRevision) { client.dispose(); return; }
      sstvRxSession = session;
      const unsubscribe = await subscribeRxPcm(block => enqueueSstvLiveBlock(block, revision), reason => { void finishSstvLive(reason); });
      if (revision !== sstvRxRevision || !sstvRxLive || sstvRxFinalizing) { unsubscribe(); return; }
      sstvRxUnsubscribe = unsubscribe;
      sstvRxStatus = 'Odbiór SSTV na żywo. Zatrzymaj, aby zamknąć strumień i zdekodować lokalnie.';
    } catch (error) {
      if (revision === sstvRxRevision) await cancelSstvRx(error instanceof Error ? error.message : 'Nie udało się uruchomić Odbiór SSTV.');
    }
  }

  onDestroy(() => {
    void cancelSstvRx('');
    if (sstvRxImageUrl) URL.revokeObjectURL(sstvRxImageUrl);
  });

  function clearSstvResult(message: string) {
    sstvRevision++;
    sstvClient?.dispose(); sstvClient = null; sstvBusy = false; sstvResult = null; sstvStatus = message;
  }
  async function chooseSstvFile(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
    clearSstvResult(file ? 'Obraz wybrany. Przygotuj lokalny sygnał.' : 'Wybierz obraz do lokalnego przygotowania SSTV.');
    const revision = sstvRevision;
    if (sstvPreview) URL.revokeObjectURL(sstvPreview);
    sstvPreview = ''; sstvFile = null;
    if (!file) return;
    if (file.size > 8 * 1024 * 1024) { sstvStatus = 'Plik przekracza limit 8 MiB.'; return; }
    try {
      validateSstvImageHeader(new Uint8Array(await file.arrayBuffer()));
      if (revision !== sstvRevision) return;
      const bitmap = await createImageBitmap(file);
      const valid = bitmap.width > 0 && bitmap.height > 0 && bitmap.width <= 4096 && bitmap.height <= 4096 && bitmap.width * bitmap.height <= 4_194_304;
      bitmap.close();
      if (revision !== sstvRevision) return;
      if (!valid) { sstvStatus = 'Obraz przekracza limit 4096 x 4096 i 4 megapiksele.'; return; }
      sstvFile = file; sstvPreview = URL.createObjectURL(file);
    } catch { if (revision === sstvRevision) sstvStatus = 'Nie udało się odczytać obrazu.'; }
  }
  async function prepareSstv() {
    if (!sstvFile) return;
    const revision = ++sstvRevision;
    sstvResult = null; sstvBusy = true; sstvStatus = 'Skalowanie obrazu i kodowanie lokalne...';
    try {
      const bitmap = await createImageBitmap(sstvFile);
      const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 256;
      const context = canvas.getContext('2d', { alpha: false });
      if (!context) throw new Error('Brak canvas 2D.');
      context.fillStyle = '#000'; context.fillRect(0, 0, 320, 256);
      const scale = Math.min(320 / bitmap.width, 256 / bitmap.height);
      const width = Math.max(1, Math.round(bitmap.width * scale)); const height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, (320 - width) / 2, (256 - height) / 2, width, height); bitmap.close();
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('Nie udało się przygotować PNG.')), 'image/png'));
      if (blob.size > 8 * 1024 * 1024) throw new Error('PNG przekracza limit 8 MiB.');
      if (revision !== sstvRevision) return;
      sstvClient ??= createBrowserModem('sstv');
      const result = await sstvClient.encodeSstv(new Uint8Array(await blob.arrayBuffer()), sstvMode);
      if (revision !== sstvRevision) return;
      sstvResult = result; sstvStatus = `Sygnał ${sstvMode} gotowy: ${result.pcm.length} próbek, ${result.rate} Hz. Bez odtwarzania i transmisji.`;
    } catch (error) {
      if (revision !== sstvRevision) return;
      sstvStatus = error instanceof Error ? error.message : 'Nie udało się przygotować SSTV.';
      sstvClient?.dispose(); sstvClient = null;
    } finally { if (revision === sstvRevision) sstvBusy = false; }
  }
  function saveSstvWav() {
    if (!sstvResult) return;
    const url = URL.createObjectURL(new Blob([pcmToWav(sstvResult.pcm, sstvResult.rate, 150)], { type: 'audio/wav' }));
    const link = document.createElement('a'); link.href = url; link.download = `ft991a-${sstvMode.toLowerCase().replaceAll(' ', '-')}.wav`; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function transmitSstv() {
    if (!sstvResult || !ontransmit || !txAllowed || txActive) return;
    try { await ontransmit(sstvResult.pcm, sstvResult.rate, 'sstv'); }
    catch (error) { sstvStatus = error instanceof Error ? error.message : 'Nadawanie SSTV zostało zablokowane.'; }
  }
</script>

{#snippet stat(label: string, value: string)}<div class="ds-stat"><span class="ds-stat-label">{t(label)}</span><span class="ds-stat-value">{value}</span></div>{/snippet}
{#snippet liveScope(kind:'fft'|'waterfall')}
  <Card title={kind === 'fft' ? 'Widmo CW' : 'Wodospad SSTV'} meta={rxRunning ? 'USB RX' : t("USB RX wyłączony")}>
    <div class="live-scope"><ConsoleScope {kind} {getAnalyser} active={rxRunning}/></div>
  </Card>
{/snippet}
{#snippet waterfall()}
  <CwWaterfall maxHz={cwRange} onRange={setCwRange} {followHz} {radio} {now} {getAnalyser} {rxRunning} {onTune} ident={rxRunning && cwLiveActive && source === 'rx' && now - identAt < 60000 ? ident : null} ontrack={selectTrace} {highlight}/>
{/snippet}
{#snippet decodedWords()}
  <details open><summary>{t("Parametry ostatnich słów")}</summary><ol class="cw-decoded-words" aria-label={t("Zdekodowane słowa CW")}>{#each cwWords as word, index (`${index}-${word.text}`)}<li><code><CwText text={word.text}/></code><small>{word.wpm.toFixed(1)} WPM · {word.pitch.toFixed(0)} Hz</small></li>{/each}</ol></details>
{/snippet}
{#snippet decoder()}
  <CwEnvelope frame={rxRunning && cwLiveActive && source === 'rx' && now-envelopeUpdate<1200 ? envelopeFrame : null} reference={envelopeReference}/>
  {#if cwWords.length}
            <p class="transcript" aria-label={t("Tekst transmisji")}><CwText text={transcript} {ownCall} onpick={cwReceive && cwContact && cwContact === transcriptContact && !keyer ? pickCwReceived : undefined}/></p>{#if transcript.includes('□')}<small>□ oznacza znak o niepewnym rytmie.</small>{/if}
            {#if !embedded}{@render decodedWords()}{/if}
          {:else}<div class="cw-empty"><Icon name="ear" size={18} color="var(--text-3)" /><span>{t("Brak odebranych znaków CW")}</span></div>{/if}
          <div class="cw-decoder-foot">{@render stat('Prędkość', cwLatest ? `${cwLatest.wpm.toFixed(1)} WPM` : '-')}{@render stat('Ton', followHz !== null ? followHz+' Hz' : cwLatest ? `${cwLatest.pitch.toFixed(0)} Hz` : '-')}{@render stat('Ton / tło', cwLatest?.snr !== undefined ? cwLatest.snr.toFixed(1)+' dB' : '--')}{@render stat('Śledzenie', cwLiveActive ? source.toUpperCase() : '-')}</div>
{/snippet}
{#snippet rxSettings()}
  <label>{t("Ton odbioru")} <select value={selectedPitch ?? receivePitch} onchange={event=>{receivePitch = Number(event.currentTarget.value); void selectTrace(null);}} disabled={cwLiveActive || cwOfflineBusy}>{#if selectedPitch !== null && selectedPitch % 25 !== 0}<option value={selectedPitch}>{selectedPitch} Hz</option>{/if}<option value={0}>{t("Automatycznie (300-")}{cwRange} Hz)</option>{#each Array.from({length:(cwRange-TRACE_MIN_HZ)/25+1},(_,i)=>TRACE_MIN_HZ+i*25) as hz}<option value={hz}>{hz} Hz</option>{/each}</select></label>
          <label>{t("Źródło dekodera")} <select bind:value={source} disabled={cwLiveActive || cwOfflineBusy}><option value="rx">{t("Radio USB RX")}</option><option value="tx" disabled={!subscribeTxPcm}>{t("Własny sygnał USB TX")}</option></select></label>
          <p class="cw-stop-hint">{t("Odbiór na żywo korzysta ze wspólnego strumienia USB RX. Start otwiera zapisane wejście RX. Dekodowanie lokalne obsługuje WAV PCM16 mono 48 kHz do 150 sekund. Bez odtwarzania i sterowania CAT lub kluczem.")}</p>
{/snippet}
{#snippet rxActions()}
  <div class="cw-rx-actions"><Button variant="primary" ariaLabel={t("Rozpocznij odbiór CW")} size={embedded ? 'sm' : 'md'} onclick={() => void startCwLive()} disabled={!(source==='rx'?subscribeRxPcm:subscribeTxPcm) || cwLiveActive || cwOfflineBusy}>{embedded ? 'Start RX' : t("Rozpocznij odbiór CW")}</Button><Button variant="danger" ariaLabel={t("Zatrzymaj odbiór CW")} size={embedded ? 'sm' : 'md'} onclick={userStopCwLive} disabled={!cwLiveActive}>{embedded ? 'Stop RX' : t("Zatrzymaj odbiór CW")}</Button></div>
{/snippet}
{#snippet rxStatus()}
  <span role="status" aria-live="polite" class="cw-stop-hint">{t(cwLiveStatus)} {#if cwLiveActive}Przetworzono {Math.floor(accepted/48000)} s.{/if}</span>
{/snippet}
{#snippet wavImport()}
  <label class="sstv-file">{t("Lokalny plik WAV CW")}<input type="file" aria-label={t("Lokalny plik WAV CW")} accept=".wav,audio/wav,audio/x-wav" onchange={chooseCwFile} disabled={cwOfflineBusy || cwLiveActive} /></label>
          <div class="cw-rx-actions"><Button variant="primary" onclick={() => void decodeCwWav()} disabled={!cwFile || cwOfflineBusy || cwLiveActive}>Dekoduj WAV CW</Button><Button variant="danger" onclick={cancelCwOffline} disabled={!cwOfflineBusy}>Anuluj dekodowanie</Button></div>
          <span role="status" aria-live="polite" class="cw-stop-hint">{t(cwOfflineStatus)}</span>
{/snippet}
{#snippet draft()}
  <label>{t("Wiadomość CW")}<textarea disabled={!!keyer} bind:value={text} maxlength="240" rows={embedded ? 2 : 3} oninput={()=>cwExportError=''}></textarea></label>
{/snippet}
{#snippet calling()}
  <button type="button" disabled={!ownCall || !!text.trim()} title={ownCall ? t("Wstaw lokalny tekst CQ ze znakiem stanowiska, bez nadawania") : t("Najpierw zapisz znak w danych stanowiska")} onclick={()=>{text=cwCallingText(ownCall);cwSpeed=16;}}>{t("Wstaw wywołanie")}{ownCall ? ' ' + ownCall : ''}</button>
{/snippet}
{#snippet operatorIdentity()}
  <div class="cw-identity"><span>{t("Mój znak:")} <strong>{ownCall || 'nieustalony'}</strong></span><button type="button" onclick={()=>{optionsDialog?.close();onopen?.('settings?section=Date%2FTime');}}>{t("Dane stanowiska")}</button></div>
{/snippet}
{#snippet macros()}
  <div class="cw-macros">{#each ['CQ','DE','RST 599','TU','AGN','73'] as macro}<button type="button" class="cw-macro" disabled={text.length+macro.length+(text.trimEnd()?1:0)>240} onclick={()=>{text=[text.trimEnd(),macro].filter(Boolean).join(' ');cwExportError='';}}>{macro}</button>{/each}<select aria-label={t("Wstaw skrót CW")} value="" onchange={event=>{const el=event.currentTarget;if(el.value)text=[text.trimEnd(),el.value].filter(Boolean).join(' ');el.value='';cwExportError='';}}><option value="">{t("Skróty")}</option>{#each cwGroups as group}<optgroup label={group.label}>{#each group.words.split(' ').filter(w=>!w.startsWith('<')) as word}<option value={word} disabled={text.trimEnd().length+word.length+(text.trimEnd()?1:0)>240}>{word}</option>{/each}</optgroup>{/each}</select></div>
{/snippet}
{#snippet keyControls()}
  <div class="cw-controls"><label>{embedded ? t("Tempo pliku WAV (WPM)") : t("Prędkość (WPM)")}<input type="number" min="8" max="40" bind:value={cwSpeed}/></label>
            <label>Ton (Hz)<input type="number" min="300" max="1000" bind:value={cwPitch}/></label></div>
          <div class="cw-controls"><label>{t("Powtórzenia")}<select bind:value={repeats} disabled={!!keyer}>{#each [1,2,3,4,5] as n}<option value={n}>{n}</option>{/each}</select></label>
            {#if repeats>1}<label>Przerwa RX (s)<input type="number" min="3" max="60" bind:value={rxPause} disabled={!!keyer}/></label>{/if}</div>
{/snippet}
{#snippet keyActions()}
  {#if cwTransmit}<Button variant="primary" onclick={transmitCw} disabled={!sendKeyer || (embedded && radio.cwSpeed?.value === undefined) || radio.status!=='ready' || !text.trim() || !!keyer}>Nadaj CW</Button>{/if}
          {#if keyer}<Button variant="danger" onclick={()=>keyer?.abort()}>Stop CW</Button>{/if}
          <span role="status">{t(keyerStatus)}</span>
{/snippet}
{#snippet wavExport()}
  <Button onclick={prepareCw} disabled={!text.trim()}>Przygotuj WAV CW</Button>
          {#if cwExportError}<span role="alert">{t(cwExportError)}</span>{/if}
          {#if prepared}<button disabled={cwLiveActive || cwOfflineBusy} onclick={()=>decodeCwWav(prepared!.blob)}>{t("Dekoduj własny WAV")}</button><code class="morse">{prepared.morse}</code><a href={prepared.url} download="ft991a-cw.wav">{t("Pobierz WAV CW (")}{prepared.duration.toFixed(1)} s)</a>{/if}
{/snippet}
  <div class="view-digital" class:embedded>

  {#if proto === 'SSTV'}
    <div class="side-grid side-grid--300">
      <div class="col-main">
        {#if liveMode}{@render liveScope('waterfall')}{/if}
        <Card title={sstvRxImageUrl ? 'Odebrany obraz' : t("Podgląd obrazu")} tone="rx" bodyStyle="padding:8px;display:flex;flex-direction:column;gap:8px;flex:1;min-height:0;">
          {#snippet actions()}{#if sstvRxImageUrl}<a href={sstvRxImageUrl} download="ft991a-sstv.png">{t("Pobierz PNG")}</a>{/if}{/snippet}
          <div class="sstv-frame">{#if sstvRxImageUrl}<img class="sstv-image" src={sstvRxImageUrl} alt="Zdekodowany obraz SSTV" />{:else if sstvPreview}<img class="sstv-image" src={sstvPreview} alt={t("Wybrany obraz SSTV")} />{:else}<div class="sstv-empty"><Icon name="image" size={22} color="var(--text-3)" /><span>{t("Wybierz obraz SSTV")}</span></div>{/if}</div>
        </Card>
      </div>
      <div class="col-side">
        <Card title="Przygotowanie SSTV" bodyStyle="display:flex;flex-direction:column;gap:10px;">
          <label class="ds-select-wrap"><span class="ds-select-label">{t("Tryb SSTV")}</span><span class="ds-select-shell"><select class="ds-select-el" bind:value={sstvMode} onchange={() => { clearSstvResult('Tryb zmieniony. Przygotuj sygnał ponownie.'); void cancelSstvRx('Tryb SSTV zmieniony. Odbiór zatrzymano.'); }} disabled={sstvBusy || sstvRxBusy} title={t("Obsługiwane: Martin M1 i Scottie S1.")}><option>Martin M1</option><option>Scottie S1</option></select><span class="ds-select-chevron"><Icon name="chevron-down" size={12} color="var(--text-3)" strokeWidth={2.5} /></span></span></label>
          <label class="sstv-file">{t("Plik obrazu")}<input type="file" accept="image/png,image/jpeg" onchange={chooseSstvFile} disabled={sstvBusy} /></label>
          <div class="sstv-actions"><button type="button" onclick={prepareSstv} disabled={!sstvFile || sstvBusy}>{t("Przygotuj plik WAV")}</button><button type="button" onclick={() => clearSstvResult('Przygotowanie anulowane. Brak odtwarzania i transmisji.')} disabled={!sstvBusy && !sstvResult}>{t('Anuluj')}</button><button type="button" onclick={saveSstvWav} disabled={!sstvResult}>{t("Zapisz WAV")}</button>{#if ontransmit}<button type="button" onclick={txActive ? onstop : transmitSstv} disabled={txActive ? !onstop : !sstvResult || !txAllowed}>{txActive ? 'STOP TX' : 'Nadaj SSTV'}</button>{/if}</div>
          {#if ontransmit}<span class="cw-stop-hint" role="status">{txActive ? t("SSTV korzysta ze wspólnej bramki TX.") : txAllowed ? t("TX SSTV gotowy po sprawdzeniu warunków radia.") : t("Brak zaakceptowanego profilu TX SSTV z dowodem cutoff i no-rekey. Nadawanie zablokowane.")}</span>{/if}
          <span class="cw-stop-hint" role="status">{t(sstvStatus)}</span>
          <span class="cw-stop-hint">{t("WAV zawiera mono PCM 48 kHz. Nic nie jest odtwarzane ani nadawane.")}</span>
        </Card>
        <Card title="Dekoder SSTV" bodyStyle="display:flex;flex-direction:column;gap:8px;">
          <label class="sstv-file">{t("Lokalny plik PCM WAV")}<input aria-label="SSTV WAV file" type="file" accept=".wav,audio/wav,audio/x-wav" onchange={chooseSstvWav} disabled={sstvRxBusy} /></label>
          {#if sstvRxFileName}<span class="cw-stop-hint">{sstvRxFileName} · {sstvRxSamples} {t("próbek")}</span>{/if}
          <div class="sstv-rx-actions"><button type="button" onclick={decodeSstvWav} disabled={!sstvRxPcm || sstvRxBusy}>Dekoduj WAV</button>{#if liveMode}<button type="button" onclick={startSstvLive} disabled={!subscribeRxPcm || sstvRxBusy} title={!subscribeRxPcm ? t("Wspólny odbiór PCM nie jest podłączony.") : t("Uruchamia jawnie istniejący odbiór USB RX.")}>{t("Rozpocznij odbiór na żywo")}</button><button type="button" onclick={() => void finishSstvLive()} disabled={!sstvRxLive}>{t("Zatrzymaj i dekoduj")}</button>{/if}<button type="button" onclick={() => void cancelSstvRx()} disabled={!sstvRxBusy}>{t('Anuluj')}</button></div>
          <span class="cw-stop-hint" role="status">{t(sstvRxStatus)}</span>
          <span class="cw-stop-hint">{t("Dekodowanie odbywa się lokalnie w Go/WASM. Limit wejścia: mono PCM16 48 kHz, maksymalnie 150 sekund. Nie otwiera mikrofonu, nie odtwarza audio i nie nadaje.")}</span>
        </Card>
      </div>
    </div>
  {:else if embedded}
    <div class="cw-desk" class:tx-only={!cwReceive}>
      {#if cwReceive}<section class="cw-mini cw-reception" aria-label={t("Sterowanie odbiorem CW")}>
        <strong>Dekoder CW · {source === 'rx' ? 'USB RX' : t("własny USB TX")} · {cwLiveActive ? t("odbiór aktywny") : 'zatrzymany'}</strong>
        {@render rxActions()}{@render rxStatus()}
      </section>
      {@render waterfall()}
      <section class="cw-mini cw-rx" aria-label="Dekoder CW">
        <header><h2>Dekoder CW</h2><button aria-haspopup="dialog" onclick={()=>optionsDialog?.showModal()}>Opcje CW</button></header>
        {@render decoder()}
      </section>
      {/if}
      {#if cwTransmit || keyer}<section class="cw-mini cw-tx" aria-label={t("Klucz CW")}>
        <header><h2>{t("Klucz CW")}</h2><span>{radio.cwSpeed?.value ?? '--'} WPM</span></header>
        {@render draft()}
        {@render macros()}
        <small>{t("Pamięć CW 5 · do 49 znaków · BK-IN")}</small>
        <div class="key-actions">{@render keyActions()}</div>
      </section>{/if}
    </div>
    {#if cwReceive}<CwQsoBar {radio} pending={!!keyer && !qsoBar?.active()} bind:this={qsoBar} onsaved={trackSaved}/>
    <CwActivityTable {rows} {selectedId} {queued} {done} {waiting} select={r=>{selectedId=r.id;}} queue={queueTrack} reply={replyToTrack} {canReply} {ownCall} {nextExchange} prepare={prepareExchange} busy={!!keyer} onHistory={()=>historyDialog?.showModal()}/>
    <dialog class="cw-options" bind:this={historyDialog} aria-label={t("Historia śladu CW")}>
      <header><h2>{tracked?.sender || t("Ślad CW")}</h2><button onclick={()=>historyDialog?.close()}>{t('Zamknij')}</button></header>
      {#each (tracked && messages.get(tracked.id)) || [] as line}<p><CwText text={line}/></p>{/each}
    </dialog>
    <dialog class="cw-options" bind:this={optionsDialog} aria-label="Opcje CW">
      <header><h2>Opcje CW</h2><button onclick={()=>optionsDialog?.close()}>{t('Zamknij')}</button></header>
      <div class="cw-option-columns">
        <section><h3>{t("Odbiór")}</h3>{@render rxActions()}{@render rxSettings()}<button onclick={()=>{optionsDialog?.close();onopen?.('audio');}}>Ustawienia audio RX</button>
          {#if cwWords.length}{@render decodedWords()}{/if}
          <h3>{t("Dekodowanie pliku")}</h3>{@render wavImport()}
        </section>
        {#if cwTransmit}<section><h3>{t("Klucz")}</h3>{@render operatorIdentity()}{@render keyControls()}<small>{t("Nadaj zapisuje tekst w pamięci CW 5 radia (TEXT, do 49 znaków) i włącza BK-IN na czas transmisji.")}</small>
          {@render calling()}<CwRadio {radio} {now} write={oncontrol}/>
          <h3>{t("Generowanie pliku")}</h3>{@render wavExport()}
        </section>{/if}
      </div>
    </dialog>{/if}
  {:else}
    <div class="side-grid cw-workspace">
      {#if cwReceive}<div class="col-main">
        <Card title={t("Wejście CW")} bodyStyle="display:flex;flex-direction:column;gap:8px;">
          {@render rxActions()}{@render rxStatus()}
          {@render rxSettings()}
          <Button variant="secondary" onclick={() => onopen?.('audio')}>Ustawienia audio RX</Button>
          <div class="cw-file-options">{@render wavImport()}</div>
        </Card>
      </div>
      <div class="col-main cw-monitor">
        <CwRadio {radio} {now} write={oncontrol}/>
        {@render waterfall()}
        <Card title={t('Dekoder')} meta={cwLiveActive ? t("Odbiór na żywo") : cwWordSummary} pad={false} bodyStyle="display:flex;flex-direction:column;min-height:0;flex:1;">
          {@render decoder()}
        </Card>
      </div>
      {/if}<div class="col-side">
        <Card title={t("Nadawanie CW")} meta={t("Klucz FT-991A")} bodyStyle="display:grid;gap:8px;">
          {@render operatorIdentity()}
          {@render draft()}
          {@render calling()}
          {@render macros()}
          {@render keyControls()}
          <small>{t("Nadaj zapisuje tekst w pamięci CW 5 radia (TEXT, do 49 znaków) i włącza BK-IN na czas transmisji.")}</small>
          {@render keyActions()}
          {@render wavExport()}
        </Card>
      </div>
    </div>
  {/if}
</div>

<style>
  .cw-reception {grid-column:1/-1;gap:7px;}
  .cw-reception>strong {font-size:12px;}
  .cw-identity {display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12px;}
  .cw-identity strong {font-family:var(--font-mono);}
  .cw-file-options {display:grid;gap:6px;border-top:1px solid var(--border);padding-top:8px;}
  .view-digital :global(button), .cw-options :global(button) {min-height:28px;}
  .cw-macros select{width:7ch;min-width:0;padding:1px;font-size:10px;height:24px}

  .cw-desk { display:grid; grid-template-columns:minmax(0,1.08fr) minmax(0,1fr) minmax(0,1fr); gap:5px; align-items:stretch; }
  .view-digital.embedded { padding:0; }
  .cw-mini,.cw-options {border:1px solid var(--border);border-radius:5px;background:var(--bg-panel);color:var(--text-2)}
  .cw-mini {display:flex;flex-direction:column;min-width:0;gap:5px;padding:7px}
  .cw-mini header,.cw-options header {display:flex;align-items:center;justify-content:space-between;gap:5px}
  .cw-mini header span {font:11px var(--font-mono);color:var(--text-2)}
  .cw-mini .transcript,.cw-mini .cw-empty {padding:5px;min-height:32px;height:40px;margin:0;background:var(--bg-input);border-radius:3px;box-sizing:border-box;overflow:auto}
  .cw-mini .cw-decoder-foot {padding:0;gap:4px 10px;border:0}
  .cw-mini .cw-decoder-foot .ds-stat-label {font-size:9px}
  .cw-mini .cw-decoder-foot .ds-stat-value {font-size:11px}
  .cw-mini label:has(textarea) {display:grid;gap:2px}
  .cw-mini textarea {box-sizing:border-box;min-height:36px;height:42px}
  .cw-mini .cw-macros,.key-actions,.cw-mini .cw-rx-actions {display:flex;flex-wrap:wrap;gap:3px}
  .cw-mini .cw-macros button {font-size:10px;padding:1px 5px}
  .cw-mini .cw-rx-actions :global(button), .key-actions :global(button) {min-height:23px;height:auto;padding:3px 6px;font-size:11px;}
  .cw-mini .cw-stop-hint {font-size:10px;overflow-wrap:anywhere;}
  .cw-options {max-width:min(660px,94vw);max-height:85dvh;padding:12px}
  .cw-options::backdrop {background:#020706bc}
  .cw-options header {margin-bottom:8px}
  .cw-option-columns {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:15px}
  .cw-option-columns section {display:grid;align-content:start;gap:6px;min-width:0}
  .cw-option-columns h3 {margin:5px 0}
  .cw-desk.tx-only {grid-template-columns:1fr;}
  @container(max-width:600px) { .cw-desk,.cw-option-columns {grid-template-columns:1fr} }
  .embedded { container-type:inline-size; }
  @container(max-width:680px) { .embedded .side-grid {grid-template-columns:minmax(0,1fr);} }
  .transcript :global(button.decoded-token){min-height:0;height:auto;font:inherit}
  .transcript{padding:12px;line-height:1.55;max-height:16rem;overflow:auto;overflow-wrap:anywhere;font-family:monospace}
  .live-scope{height:104px;position:relative;}
  .cw-controls{display:grid;grid-template-columns:1fr 1fr;gap:8px}.cw-controls label,.col-side label:has(textarea){display:grid;gap:4px;min-width:0}.cw-controls input,textarea{width:100%;min-width:0}.morse{overflow-wrap:anywhere}
	
	.view-digital { padding: 6px 10px; display: flex; flex-direction: column; gap: 6px; min-height: 0; min-width: 0; --panel-pad: 7px 11px; }
	.side-grid { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 8px; min-height: 0; min-width: 0; flex: 1; }
	.col-main, .col-side { display: flex; flex-direction: column; gap: 8px; min-height: 0; min-width: 0; }

	.cw-empty, .sstv-empty { min-height: 70px; display: flex; align-items: center; justify-content: center; gap: 8px; color: var(--text-3); font-size: 12px; }
	.sstv-frame { min-height: 230px; display: flex; align-items: center; justify-content: center; background: var(--bg-panel-2); border-radius: 4px; overflow: hidden; }
	.sstv-image { max-width: 100%; max-height: 320px; object-fit: contain; }
	.sstv-file, .sstv-actions { display: flex; flex-direction: column; gap: 6px; font-size: 11px; color: var(--text-2); }
	.sstv-actions { flex-direction: row; flex-wrap: wrap; }.sstv-actions button, .sstv-rx-actions button { border: 1px solid var(--border); background: var(--bg-panel-2); color: var(--text-1); border-radius: 4px; padding: 6px 8px; cursor: pointer; }.sstv-actions button:disabled, .sstv-rx-actions button:disabled { opacity: .45; cursor: not-allowed; }
	.sstv-rx-actions { display: flex; flex-wrap: wrap; gap: 6px; }
	.cw-decoder-foot { display: flex; flex-wrap: wrap; gap: 18px; row-gap: 8px; padding: 8px 12px; border-top: 1px solid var(--border); }.cw-macros { display: flex; flex-wrap: wrap; gap: 6px; }.cw-macro { padding: 5px 9px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-panel-2); color: var(--text-2); cursor: pointer; font-size: 11px; }.cw-macro:disabled { opacity: .4; cursor: not-allowed; }.cw-stop-hint { color: var(--text-3); font-size: 11px; }
	@media (max-width: 900px) { .side-grid { grid-template-columns: minmax(0, 1fr); }.col-side { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); } }

.ds-select-wrap {display:flex;flex-direction:column;gap:4px;min-width:0;}
.ds-select-label {font-family:var(--font-ui);font-size:var(--fs-1);font-weight:var(--fw-semibold);letter-spacing:var(--tracking-label);text-transform:uppercase;color:var(--text-3);}
.ds-select-shell {position:relative;display:flex;}
.ds-select-el {appearance:none;width:100%;height:var(--control-h);background:var(--surface-field);border:1px solid var(--border-strong);border-radius:var(--radius-xs);box-shadow:var(--inset-well);color:var(--text-1);font:var(--fs-3) var(--font-ui);padding:0 28px 0 8px;}
.ds-select-chevron {position:absolute;right:8px;top:50%;transform:translateY(-50%);pointer-events:none;display:inline-flex;}
.ds-stat {display:flex;flex-direction:column;gap:2px;min-width:0;}
.ds-stat-label {font-family:var(--font-ui);font-size:var(--fs-0);font-weight:600;letter-spacing:var(--tracking-label);text-transform:uppercase;color:var(--text-3);}
.ds-stat-value {font:600 var(--fs-4) var(--font-mono);white-space:nowrap;color:var(--text-1);}
@media(max-width:1180px){.ds-select-el{min-height:44px;height:44px;}.ds-select-el{font-size:16px;}}
  .cw-mini .cw-rx-actions :global(button), .key-actions :global(button) {min-height:28px;}
  @media(max-width:900px) {
    .view-digital :global(button), .view-digital :global(select), .view-digital :global(input),
    .cw-options :global(button), .cw-options :global(select), .cw-options :global(input) {min-height:44px;font-size:16px;}
    .cw-options .cw-option-columns {grid-template-columns:1fr;}
    .cw-mini .cw-rx-actions :global(button), .key-actions :global(button) {min-height:44px;padding:8px;font-size:16px;}
    .cw-mini .cw-macros button,.cw-macros select {min-height:44px;height:auto;font-size:16px;padding:6px;}
  }
  @media(min-width:1000px) {
    .cw-workspace {
      grid-template-columns:minmax(230px,0.8fr) minmax(330px,1.7fr) minmax(250px,0.9fr);
      align-items:start;
    }
    .cw-monitor .transcript {max-height:12vh;margin:0;}
    .cw-monitor .cw-decoded-words {max-height:8vh;overflow:auto;margin-block:4px;}
    .cw-workspace .morse {max-height:6vh;overflow:auto;}
    .cw-reception {flex-direction:row;align-items:center;flex-wrap:wrap;}
  }
  @media(min-width:901px) and (max-width:999px) {
    .cw-workspace {grid-template-columns:repeat(2,minmax(0,1fr));}
  }
</style>
