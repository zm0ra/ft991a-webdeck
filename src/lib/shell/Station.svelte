<script lang="ts">
  import { isDesktopLinux, isDesktopWindows } from '../serial/linux-cat';
  import { isNamedAudioOutput, selectRadioOutput, suggestedAudioRoutes } from '../audio/radio-codec';
  import AppUpdate from "../ui/AppUpdate.svelte";
  import ThemePicker from "../ui/ThemePicker.svelte";
  import LanguagePicker from "../ui/LanguagePicker.svelte";
  import {t} from "../i18n/language.svelte";
  import { anchorStop } from "./anchor-stop";
  import { theme, toggleLight } from '../ui/theme.svelte';
import { readDevicePreference, saveDevicePreference } from '../platform/device-preferences';
  import { onMount, onDestroy } from 'svelte';
  import { page } from '$app/state';
  import { goto, beforeNavigate } from '$app/navigation';
  import { rawVddToVolts } from '../radio/meters';
  import './console.css';
  import packageInfo from '../../../package.json';
  import { ftDial } from '../features/ftx/dial';
  import { slotSeconds, type FtMode } from '../features/ftx/rx';
  import { encodeFt } from '../features/ftx/encode';
  import FtReceiver from '../ui/FtReceiver.svelte';
  import LegacyDashboard from '../ui/LegacyDashboard.svelte';
  import SwrSweepPanel from '../ui/SwrSweepPanel.svelte';
  import { radioSessionSweep } from '../features/measurements/radio-session-sweep';
  import { runAutomaticSwr } from '../features/measurements/automatic-swr';
  import { swr50WAvailable, swrOperatingRange, type SwrPoint, type SwrTrace } from '../features/measurements/swr-map';
  import Icon from '../ui/Icon.svelte';
  import ConnectionPanel from '../ui/ConnectionPanel.svelte';
  import RadioConfiguration from '../ui/RadioConfiguration.svelte';
  import LegacyLogbook from '../ui/LegacyLogbook.svelte';
  import LegacyDigital from '../ui/LegacyDigital.svelte';
  import {fskFrame,validateFskPttRouting} from '../features/rtty/standard-port';
  import {StandardWorkerClient,type GrantedStandardPort} from '../features/rtty/standard-worker-client';
  import RttyTerminal from '../ui/RttyTerminal.svelte';
  import LegacyAprs from '../ui/LegacyAprs.svelte';
  import { admitGeneratedTx, supportsModemMode, type GeneratedTxPath } from '../features/transmit/generated-path';
  import { DiagnosticTimeline } from '../features/diagnostics/timeline';
  import { loadMeterCalibration } from '../radio/meter-calibration';
  import LegacySystem from '../ui/LegacySystem.svelte';
  import MemoryPanel from '../ui/MemoryPanel.svelte';
  import { createMemoryWorkspace } from '../ui/memory-workspace';
  let memoryWorkspace = $state(createMemoryWorkspace());
  import { BrowserAudioController, emptyAudioSnapshot } from '../audio/browser-audio';
  import BrowserVoice from '../ui/BrowserVoice.svelte';
  import { TxGraphController, type TxGraphState } from '../audio/tx-graph';
  import type { RxPcmSubscribe } from '../audio/rx-pcm';
  import type { TxGateTarget } from '../audio/tx-gate';
  import type { MemoryPatch } from '../cat/memory-edit';
  import type { ControlKey, ControlValue } from '../cat/control-codec';
  import { RadioSession,InterruptedQuery } from '../radio/session';
  import { emptySnapshot, readingIsFresh, type ConnectionOptions, type ExReading } from '../radio/session-types';

  const directUrl = (view:string) => '/' + view;
  const viewGroups = [
    { label: 'Obsługa radia', links: [
      { key: 'dashboard', label: 'Pulpit' }, { key: 'memory', label: 'Pamięci' },
      { key: 'logbook', label: 'Dziennik QSO' }, { key: 'swr', label: 'Mapa SWR' }
    ] },
    { label: 'Cyfrowe', links: [{ key: 'cw', label: 'Telegrafia CW' }, { key: 'data', label: 'Emisje cyfrowe' }] },
    { label: 'Ustawienia', links: [
      { key: 'settings', label: 'Konfiguracja radia' }, { key: 'audio', label: 'Audio' }, { key: 'atlas', label: 'Atlas radia' }
    ] },
    { label: 'System', links: [
      { key: 'system', label: 'Stan i połączenie' }
    ] }
  ];
  const tabs = viewGroups.flatMap(group => group.links);
  const active = $derived(tabs.some(tab => '/' + tab.key === page.url.pathname) ? page.url.pathname.slice(1) : 'dashboard');
  const dataMode = $derived(page.url.searchParams.get('mode'));
  const settingsOpen = $derived(['settings','atlas','audio'].includes(active));
  let returnView = $state('dashboard');
  let returnSearch = $state('');
  let settingsDialog = $state<HTMLDialogElement>();
  let audioSetup = $state(false);
  let audioSetupError = $state('');
  let moreMenu = $state<HTMLDetailsElement>();
  beforeNavigate(({from,to,cancel}) => {
    const source = from?.url.pathname.slice(1) || 'dashboard';
    if (source === 'audio' && to?.url.pathname !== '/audio') audioSetup = false;
    if (['settings','atlas','audio'].includes(to?.url.pathname.slice(1) || '') && !['settings','atlas','audio'].includes(source)) {
      returnView = source;
      returnSearch = from?.url.search ?? '';
    }
    if (moreMenu) moreMenu.open = false;
  });
  $effect(() => {
    if (settingsOpen && settingsDialog && !settingsDialog.open) settingsDialog.showModal();
  });
  async function openRecorder() {
    if (active !== 'dashboard') await goto(directUrl('dashboard'));
    window.dispatchEvent(new Event('webdeck:record'));
  }
  let clock = $state('--:--:--');
  let now = $state(Date.now());
  const diagnosticTimeline = new DiagnosticTimeline();
  let radio = $state(emptySnapshot());
  let session = $state.raw<RadioSession | null>(null);
  let audioController = $state<BrowserAudioController|null>(null);
  let audioState = $state(emptyAudioSnapshot());
  let voice = $state<TxGraphController | null>(null);
  let voiceState = $state<TxGraphState | null>(null);
  let txSource = $state<'mic' | 'usb'>('usb');
  // Physical station identity and accepted APRS/SSTV path evidence have not been recorded.
  // Keep the shared admission policy authoritative; no static profile check may grant TX.
  function modemMode(path: GeneratedTxPath, side: 'rx' | 'tx') {
    const current = (value: typeof radio.mode) => readingIsFresh(radio, value, now) ? value.value : undefined;
    if (side === 'rx') return supportsModemMode(path, current(radio.mode));
    if (!readingIsFresh(radio, radio.txVfo, now)) return false;
    return supportsModemMode(path, current(radio.txVfo.value === 'B' ? radio.modeB : radio.mode));
  }
  function generatedTxAdmission(path: GeneratedTxPath, atWriter = false) {
    return admitGeneratedTx({
      connected: radio.status === 'ready', owner: Boolean(session), epoch: radio.epoch || null,
      binding: null, profile: null, profileConfirmed: false, radio: null,
      audio: { microphone: false, txOutput: false, generator: true },
      inhibited: false, stopUnconfirmed: radio.manualTx.phase === 'unknown',
      busy: Boolean(stopFlight) || (!atWriter && (ownManualIntent || manualPending)), now
    }, path);
  }
  const aprsTxAllowed = $derived(generatedTxAdmission('aprs').allowed);
  const sstvTxAllowed = $derived(generatedTxAdmission('sstv').allowed);
  const voiceReady = $derived(voiceState?.status === 'ready' || voiceState?.status === 'open');
  let fileGraph = $state.raw<TxGraphController | null>(null);
  let fileState = $state<TxGraphState | null>(null);
  const standardFsk=new StandardWorkerClient(undefined,error=>{
    fskReady=false;fskCancel++;fskConnectionStatus=String(error);
    if(fskActive)void session?.stopManualTx(false).catch(failure=>{connectionNotice=String(failure);});
  });
  let fskCancel=0;
  let fskReady=$state(false),fskActive=$state(false);
  let fskShift:'DTR'|'RTS'='DTR',fskPtt:'DTR'|'RTS'|'separate'='separate';
  let fskConnecting=$state(false);
  let fskConnectRevision=0;
  let fskConnectionStatus=$state('Standard USB niepołączony.');
  let fskGranted=$state.raw<GrantedStandardPort[]>([]);
  async function listFskPorts(){
    fskGranted=await standardFsk.list();
    fskConnectionStatus=fskGranted.length
      ? 'Wybierz udostępniony port Standard. Lista obejmuje zamknięte porty USB radia.'
      : 'Chrome nie udostępnia zamkniętego portu USB radia. Użyj wyboru Standard.';
  }
  async function connectFsk(existing?:GrantedStandardPort){
    if(!session || radio.status!=='ready')throw Error('Połącz CAT.');
    if(fskConnecting) return;
    const target=session,epoch=radio.epoch,revision=++fskConnectRevision;
    const serial=(navigator as unknown as {serial:{requestPort(options:{filters:{usbVendorId:number;usbProductId:number}[]}):Promise<unknown>}}).serial;
    // Permission stays in the user gesture; worker port selection is explicit.
    const choosing=existing?Promise.resolve():serial.requestPort({filters:[{usbVendorId:0x10c4,usbProductId:0xea70}]});
    fskConnecting=true;fskConnectionStatus='Wybierz port Standard w oknie Chrome.';
    try{
      await choosing;
      if(revision!==fskConnectRevision || session!==target || radio.epoch!==epoch)throw Error('Anulowano łączenie Standard.');
      if(!existing){await listFskPorts();return;}
      fskConnectionStatus='Sprawdzanie przypisań PTT i SHIFT.';
      const routing=await Promise.all([47,60,71,76,108].map(number=>target.readEx(number)));
      validateFskPttRouting(routing.map(value=>value.raw));
      const [shift,ptt]=await Promise.all([target.readEx(96),target.readEx(60)]);
      if(!['1','2'].includes(shift.raw)||!['0','1','2','3'].includes(ptt.raw))throw Error('Sprawdź SHIFT PORT i PC KEYING.');
      fskShift=shift.raw==='1'?'DTR':'RTS';fskPtt=ptt.raw==='3'?'DTR':ptt.raw==='2'?'RTS':'separate';
      if(revision!==fskConnectRevision || session!==target || radio.epoch!==epoch)throw Error('Anulowano łączenie Standard.');
      fskConnectionStatus='Otwieranie Standard USB.';
      await standardFsk.connect(existing.id,fskShift,fskPtt);
      await target.checkManualPtt('fsk');
      if(revision!==fskConnectRevision || session!==target || radio.epoch!==epoch)throw Error('Anulowano łączenie Standard.');
      fskReady=true;fskConnectionStatus='Standard USB połączony. CAT potwierdza RX.';
    }catch(error){
      await standardFsk.close();fskReady=false;
      fskConnectionStatus=error instanceof Error && error.name==='NotFoundError'
        ? 'Nie wybrano portu Standard w oknie Chrome.'
        : String(error);
      throw error;
    }finally{fskConnecting=false;}
  }
  async function sendFsk(text:string){
    const target=session,route=rttyRoute,cancel=fskCancel;
    if(!target||!fskReady||fskActive)throw Error('Połącz port Standard.');
    const runs=fskFrame(text);
    const grant=target.armFtTx();
    const ready=()=>cancel===fskCancel&&standardFsk.ready&&route===rttyRoute&&radio.status==='ready';
    fskActive=true;
    try{
      const [polarity,shift,ptt,spacing,mark]=await Promise.all([target.readEx(98),target.readEx(96),target.readEx(60),target.readEx(100),target.readEx(101)]);
      const settings=JSON.stringify(['EX060'+ptt.raw+';','EX096'+shift.raw+';','EX098'+polarity.raw+';','EX100'+spacing.raw+';','EX101'+mark.raw+';']);
      if(shift.raw!==(fskShift==='DTR'?'1':'2'))throw Error('Zmieniono przypisanie SHIFT. Połącz port ponownie.');
      if(!['0','1'].includes(polarity.raw))throw Error('Nieznana polaryzacja FSK.');
      await standardFsk.send(runs,fskShift,fskPtt,polarity.raw==='1',
        async()=>{await target.checkManualPtt('fsk');if(!ready())throw Error('Zmieniono VFO TX.');},
        async()=>{
          try{await target.startFskTx(grant,ready,proof=>ready()&&proof.fskSettings===settings&&proof.mode===rttyTxMode&&proof.frequencyHz===rttyHz);}
          catch(error){
            // Canonical intent cancellation crosses the worker boundary. The
            // client reports successful STOP only for operator intent + RX proof.
            if(error instanceof InterruptedQuery)throw Error('FSK zatrzymane.');
            throw error;
          }
        },
        ()=>target.stopManualTx(false));
    }finally{target.disarmFtTx();fskActive=false;}
  }
  let rttyDraft=$state('');
  let rttyActive=$state(false);
  const rttyVfo=$derived(radio.txVfo?.value);
  const rttyTxMode=$derived(rttyVfo==='A'?radio.mode?.value:rttyVfo==='B'?radio.modeB?.value:undefined);
  const rttyHz=$derived(rttyVfo==='B'?radio.frequencyB?.value:radio.operatingFrequency?.value);
  const rttyRxContext = $derived.by(() => {
    const { epoch, frequencyA, mode, position, cwWidth, ifShift, narrow } = radio;
    if (!epoch || !frequencyA || !mode || !position || !cwWidth || !ifShift || !narrow) return null;
    const rx = position.value;
    return JSON.stringify([
      epoch, frequencyA.value, mode.value, rx.frequencyHz, rx.mode, rx.memoryMode,
      rx.memoryMode === 0 ? 0 : rx.memoryChannel, rx.rit, rx.rit ? rx.offsetHz : 0,
      cwWidth.value, ifShift.value, narrow.value
    ]);
  });
  const rttyRoute=$derived(JSON.stringify([radio.epoch,rttyVfo,rttyTxMode,rttyHz]));
  async function sendRtty(buffer:AudioBuffer,route:string){
    if (!rttyHz || route!==rttyRoute || !['DATA-U','DATA-L'].includes(rttyTxMode??'')) throw Error('Zmieniono tor RTTY.');
    await startManualTx({buffer,loop:false,rtty:{route,mode:rttyTxMode!,hz:rttyHz}});
  }
  let generatedTxActivePath = $state<GeneratedTxPath | null>(null);
  let ftArmedContext = '';
  let ftGrant: symbol | undefined;
  let ftMode = $state<FtMode>('FT8');
  let ftSelected = $state(false);
  $effect(() => {
    if (radio.status !== 'ready' || radio.mode?.value !== 'DATA-U' || radio.vfoMode?.value !== 0) ftSelected = false;
  });
  let ftTransmitting = $state(false);
  type FtFrame = {
    slotUtc: number; startUtc: number; dial: number;
    signal: AbortSignal; ended: () => void; authorized: () => boolean;
  };
  let ftAbort: AbortController | null = null;
  let ftReleasing = false;
  let gateGraph: TxGraphController | null = null;
  let voiceTarget: TxGateTarget | null = null;
  let voiceRenewal: ReturnType<typeof setInterval> | undefined;
  let disposed = false;
  let ownManualIntent = false;
  let ownIntentTicket = 0;
  let stopTicket = 0;
  let stopFlight: Promise<void> | null = null;
  const manualPhase = $derived(radio.manualTx.phase);
  const manualPending = $derived(manualPhase !== 'idle');
  const observedTx = $derived(readingIsFresh(radio, radio.tx, now) ? radio.tx.value : undefined);
  const dataRxReady = $derived(audioState.status === 'running' && observedTx === false);
  const txLabel = $derived(manualPhase === 'unknown' ? 'TX UNKNOWN' : manualPhase === 'checking' || manualPhase === 'starting' ? 'PTT CHECK' : manualPhase === 'stopping' ? 'STOPPING' : manualPhase === 'on' ? 'TX CAT' : observedTx ? 'RADIO TX' : radio.status === 'ready' ? 'PTT MANUAL' : 'PTT OFF');
  beforeNavigate(() => { stopFt(); void stopOwnTx().catch(() => {}); });
  const connecting = $derived(['choosing', 'connecting', 'identifying'].includes(radio.status));
  const catLive = $derived(radio.status === 'ready' && radio.lastResponseAt !== null && radio.lastResponseAt <= now && now - radio.lastResponseAt < 6000);
  let connectionNotice = $state('');
  let preflightResult = $state('');
  let audioNotice = $state('');
  let savedAudioStart = $state.raw<Promise<boolean> | null>(null);
  const startingSavedAudio = $derived(savedAudioStart !== null);
  let preflightBusy = $state(false);
  let headerConnectionPending = $state(false);
  let catalogueQuery = $state('');
  let selectedFunctionId = $state('EX001');
  let qsoCall = $state('');
  let qsoSent = $state('');
  let qsoReceived = $state('');
  let recordingActive = $state(false);
  let digitalText = $state('');
  let linuxCat = $state(false);
  let windowsCat = $state(false);
  let firefoxCat = $state(false);
  let capabilities = $state({ secure: false, serial: false, audio: false, worklet: false });
  const version = packageInfo.version;

  onMount(() => {
    loadMeterCalibration();
    const savedTxSource = readDevicePreference('tx.source');
    if (savedTxSource === 'mic' || savedTxSource === 'usb') txSource = savedTxSource;
    session = new RadioSession({ onState: (state) => {
      if (disposed) return;
      if (ftAbort && !ftReleasing && (state.status !== 'ready' ||
          (radio.manualTx.phase === 'on' && state.manualTx.phase !== 'on'))) {
        ftAbort.abort();
      }
      if (voiceTarget && (state.status !== 'ready' || state.manualTx.phase !== 'on')) {
        closeVoiceGate();
        if (fileGraph) { ownManualIntent = false; ownIntentTicket++; releaseFileGraph(); }
      }
      if (fileGraph && state.status !== 'ready') { ownManualIntent = false; ownIntentTicket++; releaseFileGraph(); }
      if (state.status !== 'ready' && radio.status === 'ready') void voice?.stop();
      now = Date.now();
      diagnosticTimeline.observe('cat', state.status, Boolean(state.error));
      diagnosticTimeline.observe('ptt', state.manualTx.phase, Boolean(state.manualTx.error));
      radio = state;
    } });
    voice = new TxGraphController({
      onState: state => { if (!disposed) voiceState = state; },
      onFault: () => { if (!disposed && txSource === 'usb') void stopOwnTx().catch(() => {}); }
    });
    audioController = new BrowserAudioController({
      onState: state => {
        if (disposed) return;
        diagnosticTimeline.observe('rxAudio', state.status, Boolean(state.error));
        audioState = state;
        if (state.status === 'running') audioNotice = '';
      },
      isReservedOutput: deviceId => deviceId === readDevicePreference('tx.output') || [voiceState,fileState].some(state => state && ['preparing','ready','open'].includes(state.status) && state.outputDeviceId === deviceId)
    });
    linuxCat = isDesktopLinux(navigator);
    windowsCat = isDesktopWindows(navigator);
    firefoxCat = /Firefox\//.test(navigator.userAgent);
    capabilities = { secure: window.isSecureContext, serial: 'serial' in navigator, audio: Boolean(navigator.mediaDevices?.getUserMedia), worklet: 'AudioWorkletNode' in window };
    const updateClock = () => { now = Date.now(); clock = new Date(now).toLocaleTimeString('pl-PL', { hour12: false }); };
    updateClock();
    const timer = setInterval(updateClock, 1000);
    const stopForLifecycle = () => { stopFt(); void stopOwnTx().catch(() => {}); };
    const closeForPage = () => { fskConnectRevision++;stopForLifecycle();void standardFsk.close();fskReady=false; };
    const stopWhenBlurred = () => { stopFt(); if (!activeSweep) void stopOwnTx().catch(() => {}); };
    const stopWhenHidden = () => { if (document.visibilityState === 'hidden') { stopForLifecycle(); void stopVoice().catch(() => {}); } };
    const escapeStop = (event: KeyboardEvent) => { if (event.key === 'Escape') stopForLifecycle(); };
    window.addEventListener('blur', stopWhenBlurred);
    window.addEventListener('pagehide', closeForPage);
    window.addEventListener('keydown', escapeStop);
    document.addEventListener('visibilitychange', stopWhenHidden);
    return () => {
      clearInterval(timer);
      window.removeEventListener('blur', stopWhenBlurred);
      window.removeEventListener('pagehide', closeForPage);
      window.removeEventListener('keydown', escapeStop);
      document.removeEventListener('visibilitychange', stopWhenHidden);
    };
  });

  onDestroy(() => { fskConnectRevision++;void standardFsk.close();stopFt(); void stopOwnTx().catch(() => {}); disposed = true; voice?.dispose(); audioController?.dispose(); session?.dispose(); });

  function closeVoiceGate(): void {
    clearInterval(voiceRenewal);
    voiceRenewal = undefined;
    if (!voiceTarget) return;
    const target = voiceTarget;
    voiceTarget = null;
    gateGraph?.closeGate(target);
    gateGraph = null;
  }
  async function stopVoice(): Promise<void> {
    closeVoiceGate();
    const stopping = stopOwnTx();
    await Promise.all([stopping, voice?.stop()]);
  }
  function selectTxSource(source: 'mic' | 'usb'): void {
    if (ownManualIntent || radio.manualTx.phase !== 'idle' || txSource === source) return;
    preflightResult = '';
    txSource = source;
    saveDevicePreference('tx.source', source);
  }
  function releaseFileGraph() {
    const graph = fileGraph;
    fileGraph = null;
    generatedTxActivePath = null; rttyActive=false;
    fileState = null;
    graph?.dispose();
  }
  async function startFileTx(buffer: AudioBuffer, loop: boolean) {
    await startManualTx({buffer, loop});
  }
  async function startGeneratedTx(pcm: Int16Array, rate: number, path: GeneratedTxPath): Promise<void> {
    const admission = generatedTxAdmission(path);
    if (!modemMode(path, 'tx')) throw new Error('Tryb VFO nadawczego nie obsługuje tej emisji.');
    if (!admission.allowed) {
      throw new Error(`Nadawanie ${path.toUpperCase()} zablokowane: ${admission.reason}.`);
    }
    if (!(pcm instanceof Int16Array) || pcm.length < 1 || pcm.length > 48000 * 150 || rate !== 48000) {
      throw new Error('Modem zwrócił niepoprawne audio TX.');
    }
    const offline = new OfflineAudioContext(1, pcm.length, rate);
    const buffer = offline.createBuffer(1, pcm.length, rate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i]! / 32768;
    await startManualTx({buffer, loop: false, generatedPath: path});
  }
  async function startManualTx(file?: {buffer: AudioBuffer; loop: boolean; ft?: FtFrame; rtty?:{route:string;mode:string;hz:number}; generatedPath?: GeneratedTxPath}): Promise<void> {
    const ft = file?.ft;
    if (!ft && ftAbort) throw new Error('Najpierw zatrzymaj sekwencję FT.');
    if (!session || radio.status !== 'ready') throw new Error('Najpierw połącz radio.');
    if (ownManualIntent || stopFlight || manualPending) throw new Error('Zakończ poprzednią sesję PTT.');
    const usb = Boolean(file) || txSource === 'usb';
    const graph = file ? new TxGraphController({
      onState: state => { if (!disposed) fileState = state; },
      onFault: reason => {
        if (fileGraph !== graph) return;
        connectionNotice = reason;
        void stopOwnTx().catch(error => { connectionNotice = String(error); });
      }
    }) : voice;
    if (file) {
      fileGraph = graph; rttyActive=Boolean(file.rtty);
      generatedTxActivePath = file.generatedPath ?? null;
    }
    ownManualIntent = true;
    const ticket = ++ownIntentTicket;
    const current = () => ownManualIntent && ticket === ownIntentTicket && (!file || fileGraph === graph);
    try {
      if (usb && !graph) throw new Error('Tor głosowy USB jest niedostępny. Odśwież stronę i sprawdź Audio.');
      if (usb && graph && !graph.isReady()) {
        if (file && voice && ['ready','preparing','open'].includes(voice.state.status)) await voice.stop();
        if (!current()) return;
        let devices = await graph.enumerateDevices();
        if (!file && !devices.some(isNamedAudioOutput)) {
          if (!current()) return;
          devices = await graph.discoverDevicesForTransmit();
        }
        if (!current()) return;
        const preferredInput = readDevicePreference('tx.input') || 'default';
        const inputDeviceId = devices.some(device => device.kind === 'audioinput' && device.deviceId === preferredInput) ? preferredInput :
          devices.some(device => device.kind === 'audioinput' && device.deviceId === 'default') ? 'default' : '';
        if (!file && !inputDeviceId) throw new Error('Wybierz mikrofon operatora w Ustawienia > Audio > Mikrofon i wyjście USB do nadawania.');
        const preferredOutput = readDevicePreference('tx.output');
        const outputDeviceId = selectRadioOutput(devices, preferredOutput, audioState.inputDeviceId || readDevicePreference('rx.input'));
        if (!outputDeviceId) throw new Error('Wybierz wyjście radia z listy w Ustawienia > Audio > Mikrofon i wyjście USB do nadawania.');
        if (!current()) return;
        if (['running', 'starting'].includes(audioState.status) && audioState.outputDeviceId === outputDeviceId) throw new Error('Wyjście odsłuchu RX jest zajęte. Wybierz głośniki lub słuchawki do odsłuchu.');
        if (file) {
          await graph.prepareFile({...file, outputDeviceId, slot: ft && {startUtc:ft.startUtc, authorized:ft.authorized}, onEnded: () => {
            if (ft && current()) { ft.ended(); return; }
            if (current()) void stopOwnTx().catch(error => { connectionNotice = String(error); });
          }});
        } else {
          await graph.prepare({ inputDeviceId, outputDeviceId, radioRxInputDeviceId: audioState.inputDeviceId || readDevicePreference('rx.input') });
          saveDevicePreference('tx.input', inputDeviceId);
        }
        if (!current()) { await graph.stop(); return; }
      }
      if (!current()) return;
      if (ft) {
        const ready = () => current() && ft.authorized() && graph?.isReady() === true;
        await waitFt(Math.max(0, ft.slotUtc - 600 - Date.now()), ft.signal);
        if (!ready() || Date.now() >= ft.startUtc - 50) throw new Error('Slot FT wygasł przed sprawdzeniem PTT.');
        ftTransmitting = true;
        if (!ftGrant) throw new Error('Brak aktywnej zgody na FT.');
        await session.startFtTx(ftGrant, ft.dial, ready, () => Date.now() < ft.startUtc - 50);
      } else await session.startManualTx(usb ? {
        source: file?.rtty ? 'rtty' : file ? 'file' : 'usb', ready: () => current() && graph?.isReady() === true,
        beforeKey: file?.rtty ? proof=>file.rtty!.route===rttyRoute && proof.mode===file.rtty!.mode && proof.frequencyHz===file.rtty!.hz : file?.generatedPath ? proof => supportsModemMode(file.generatedPath!, proof.mode) && generatedTxAdmission(file.generatedPath!, true).allowed : undefined
      } : undefined);
      if (!usb || !graph || !current() || radio.manualTx.phase !== 'on') return;
      const target = { epoch: 0, generation: ticket };
      gateGraph = graph;
      voiceTarget = target;
      if (!graph.openGate(target)) throw new Error('Nie udało się otworzyć bramy głosowej.');
      voiceRenewal = setInterval(() => {
        try {
          if ((!ft || ft.authorized()) && current() && voiceTarget === target && radio.manualTx.phase === 'on' && graph.renewGate(target)) return;
        } catch { /* A failed renewal must also release CAT PTT. */ }
        void stopOwnTx().catch(() => {});
      }, 60);
    } catch (error) {
      if (current() && radio.manualTx.phase !== 'idle') await stopOwnTx().catch(() => {});
      if (file && fileGraph === graph) releaseFileGraph();
      if (ticket === ownIntentTicket && radio.manualTx.phase === 'idle') ownManualIntent = false;
      throw error;
    }
  }
  const sweepBlock = $derived(radio.status !== 'ready' ? 'Połącz radio przez CAT.'
    : !swrOperatingRange(radio.frequencyA?.value) ? 'Pomiar z wewnętrznym ATU obejmuje pasma HF i 6 m.'
    : '');
  let activeSweep: { cancel: () => void; settled: Promise<string | undefined> } | null = null;

  async function startSweep(
    points: readonly SwrPoint[], tuneHz: number, originHz: number,
    with50W: boolean, onSample: (hz: number, trace: SwrTrace, value: number, pointType?: 'grid' | 'planned' | 'pre-tune' | 'tuned') => void,
    onTuneConfirmed: (hz: number, off: number) => void
  ) {
    const controller = session;
    const range = swrOperatingRange(originHz);
    const mode = originHz < 50_000_000 ? 'CW-U' : 'FM';
    if (!controller || sweepBlock || activeSweep || !range || tuneHz !== Math.round((range[0] + range[1]) / 2)) {
      throw new Error(sweepBlock || 'Brak gotowości do pomiaru SWR.');
    }
    const token = controller.reserveTxSweep();
    const abort = new AbortController();
    const cancel = () => { controller.cancelTxSweep(token); abort.abort(); };
    let powerW: 5 | 50 = 5;
    const sweep = radioSessionSweep(controller, { operatorRangeHz: range, mode, now: Date.now, powerW: () => powerW }, token);
    let tunerOn = false;
    const operation = runAutomaticSwr({
      sweep: { ...sweep, key: async canSubmit => {
        await controller.confirmSweepTuner(token, tunerOn);
        await sweep.key(canSubmit);
      } },
      prepare: () => controller.prepareAutomaticSwr(token, mode, originHz),
      with50W: with50W && swr50WAvailable(originHz) ? async measure => {
        try {
          await controller.setAutomaticSwrPower(token, 50);
          powerW = 50;
          await measure();
        } finally {
          await controller.setAutomaticSwrPower(token, 5);
          powerW = 5;
        }
      } : undefined,
      setTuner: async on => { await controller.setAutomaticSwrTuner(token, on); tunerOn = on; },
      confirmTuner: async on => { await controller.confirmSweepTuner(token, on); },
      tuneAt: async (hz, afterTune) => {
        const before = await sweep.observe();
        if (before.frequencyHz !== originHz) throw new Error('Zmieniono częstotliwość przed TUNE.');
        await sweep.tune(hz, () => !abort.signal.aborted);
        try {
          const state = await sweep.observe();
          if (state.frequencyHz !== hz || !sweep.canTune(state)) throw new Error('Brak potwierdzenia częstotliwości lub warunków TUNE.');
          await controller.tuneAutomaticSwr(token, abort.signal, () => sweep.canTune(state), 8000);
          tunerOn = true;
          await afterTune();
        } finally {
          const after = await sweep.observe();
          if (after.frequencyHz === hz && after.ptt === false && after.vox === false) {
            await sweep.tune(originHz, () => true);
          } else throw new Error('Nie potwierdzono powrotu do RX na środku pasma. Sprawdź radio.');
        }
      }
    }, points, tuneHz, {
      allowedModes: [mode],
      allowedRangesHz: [range],
      maxPowerW: 5, maxSWR: 5, maxObservationAgeMs: 6000,
      maxTxOnMs: 4000, stopTimeoutMs: 2000, signal: abort.signal
    }, onSample, Date.now, onTuneConfirmed);
    const settled = operation.finally(() => {
      controller.releaseTxSweep(token);
      activeSweep = null;
    });
    activeSweep = { cancel, settled };
    return settled;
  }

  function stopRttyByOperator(): Promise<void> {
    if(fskActive){fskCancel++;return standardFsk.stopByOperator();}
    return stopOwnTx();
  }
  function stopOwnTx(): Promise<void> {
    if(fskActive){fskCancel++;return standardFsk.stop();}
    if (activeSweep) { activeSweep.cancel(); return activeSweep.settled.then(() => undefined); }
    closeVoiceGate();
    releaseFileGraph();
    if (!session) return Promise.resolve();
    if (stopFlight && stopTicket === ownIntentTicket) return stopFlight;
    ownIntentTicket++;
    ownManualIntent = false;
    stopTicket = ownIntentTicket;
    const flight: Promise<void> = (async()=>{
      let voxError:unknown;
      try { await session.stopOwnedNativeVox(); } catch(error) { voxError=error; }
      if(radio.manualTx.phase!=='idle') await session.stopManualTx(false);
      if(voxError) throw voxError;
    })().finally(() => { if (stopFlight === flight) stopFlight = null; });
    stopFlight = flight;
    return flight;
  }
  function emergencyStop() {
    fskCancel++;void standardFsk.stopByOperator().catch(error=>{connectionNotice=String(error);});
    if (activeSweep) { activeSweep.cancel(); void activeSweep.settled.catch(error => { connectionNotice = String(error); }); return; }
    ftArmedContext = ''; ftGrant = undefined; session?.disarmFtTx(); ftAbort?.abort();
    window.dispatchEvent(new Event('webdeck:ptt-cancel'));
    closeVoiceGate();
    releaseFileGraph();
    ownIntentTicket++;
    ownManualIntent = false;
    if (!session) return;
    const ticket = ownIntentTicket;
    void (async()=>{
      let voxError:unknown;
      try { await session.stopOwnedNativeVox(); } catch(error) { voxError=error; }
      await session.stopManualTx(true);
      if(voxError) throw voxError;
    })().then(() => { if (ticket === ownIntentTicket) ownManualIntent = false; }).catch(error => { connectionNotice = error instanceof Error ? error.message : 'Nie potwierdzono STOP TX/VOX. Sprawdź radio.'; });
  }

  async function connectRadio(options: ConnectionOptions): Promise<void> {
    connectionNotice = '';
    preflightResult = '';
    ownManualIntent = false;
    ownIntentTicket++;
    if (!session) throw new Error('Kontroler CAT nie jest jeszcze gotowy.');
    const audioWasRunning = audioState.status === 'running';
    // Start RX synchronously from the same click before CAT awaits the browser's port chooser.
    const catOnly = active === 'swr';
    const rxStart = !catOnly && hasSavedRx() ? startSavedAudio() : Promise.resolve(false);
    try { await session.connect(options); }
    catch (error) {
      const started = await rxStart;
      if (!audioWasRunning && started) await audioController?.stopRx();
      throw error;
    }
    const epoch = session.state.epoch;
    const rxStarted = await rxStart;
    if (!catOnly && active !== 'swr' && capabilities.audio && session.state.status === 'ready' && session.state.epoch === epoch &&
        (!rxStarted || !hasSavedAudio())) {
      audioSetupError = '';
      audioSetup = true;
      if (active !== 'audio') await goto(directUrl('audio'));
    }
  }
  function hasSavedRx(): boolean {
    return Boolean(readDevicePreference('rx.input') && readDevicePreference('rx.output'));
  }
  function hasSavedAudio(): boolean {
    return hasSavedRx() && (txSource === 'mic' || Boolean(readDevicePreference('tx.input') && readDevicePreference('tx.output')));
  }
  function closeAudioSetup(skip: boolean): void {
    const devices = audioState.devices;
    const storedInput = readDevicePreference('rx.input');
    const suggested = suggestedAudioRoutes(devices, storedInput);
    const rxInput = devices.some(device => device.kind === 'audioinput' && device.label && device.deviceId === storedInput)
      ? storedInput : suggested.radioInput;
    const savedOutput = (key: string) => {
      const id = readDevicePreference(key);
      return devices.some(device => isNamedAudioOutput(device) && device.deviceId === id) ? id : '';
    };
    const rxOutput = savedOutput('rx.output') || suggested.monitor;
    const txOutput = savedOutput('tx.output') || suggested.radioOutput;
    if (!skip && (!rxInput || !rxOutput || (txSource === 'usb' && (!readDevicePreference('tx.input') || !txOutput || txOutput === rxOutput)) || audioState.status === 'error')) {
      audioSetupError = audioState.status === 'error'
        ? 'Wybierz dostępne urządzenia i ponownie uruchom odbiór RX.'
        : 'Wybierz wejście radia i wyjście odsłuchu oraz, dla nadawania przez USB, mikrofon i wyjście radia.';
      return;
    }
    if (!skip) {
      saveDevicePreference('rx.input', rxInput);
      saveDevicePreference('rx.output', rxOutput);
      if (txSource === 'usb') saveDevicePreference('tx.output', txOutput);
    }
    audioSetup = false;
    audioSetupError = '';
    if (skip) audioNotice = '';
    openView(returnView + returnSearch);
  }
  async function disconnectRadio(): Promise<void> {
    audioSetup = false;
    audioNotice = '';
    fskConnectRevision++;fskCancel++;await standardFsk.close();fskReady=false;
    try {await stopVoice();} finally {
      try {await session?.disconnect();} finally {await audioController?.stopRx();}
    }
  }
  function ftDialHz(): number | undefined {
    if (radio.status !== 'ready' || radio.vfoMode?.value !== 0) return undefined;
    if (radio.txVfo?.value === 'B' && radio.modeB?.value === 'DATA-U') return radio.frequencyB?.value;
    if (radio.txVfo?.value === 'A' && radio.mode?.value === 'DATA-U') return radio.operatingFrequency?.value;
  }
  function ftContext(): string | undefined {
    const dial = ftDialHz();
    if (!dial || document.visibilityState === 'hidden' ||
        radio.semiRev || radio.settingBusy || radio.vox?.value !== false ||
        radio.position?.value.rit || radio.position?.value.xit ||
        (!ftTransmitting && (radio.tx?.value !== false || manualPending))) return undefined;
    return JSON.stringify([radio.epoch, radio.txVfo?.value, radio.mode?.value, radio.operatingFrequency?.value, dial, active, audioState.inputDeviceId, audioState.outputDeviceId, readDevicePreference('tx.output')]);
  }
  function armFt(): void {
    if ((typeof window.AudioContext === 'undefined' || typeof Reflect.get(AudioContext.prototype, 'setSinkId') !== 'function')) {
      throw new Error('FT4/FT8 wymaga znacznika czasu bezpośredniego wyjścia USB. Przeglądarka nie podaje go dla tego toru.');
    }
    const ctx = ftContext();
    if (!navigator.userActivation?.isActive || !ctx || ftAbort || ownManualIntent) throw new Error('Do uzbrojenia FT wymagany jest aktywny odbiór USB DATA-U i kliknięcie operatora.');
    if (!session) throw new Error('Brak sesji CAT.');
    ftGrant = session.armFtTx();
    ftArmedContext = ctx;
  }
  function stopFt(): void {
    session?.disarmFtTx(); ftGrant = undefined;
    ftArmedContext = '';
    if (ftAbort) {
      ftAbort.abort();
      void stopOwnTx().catch(error => { connectionNotice = String(error); });
    }
  }
  function waitFt(ms:number, signal:AbortSignal):Promise<void> {
    return new Promise((resolve,reject) => {
      const cancel = () => { clearTimeout(timer); reject(new Error('Sekwencja FT zatrzymana.')); };
      const timer = setTimeout(() => { signal.removeEventListener('abort',cancel); resolve(); },ms);
      if (signal.aborted) cancel();
      else signal.addEventListener('abort',cancel,{once:true});
    });
  }
  async function sendFt(mode:FtMode,text:string,toneHz:number,slotUtc:number,context:string):Promise<void> {
    const period = slotSeconds(mode)*1000;
    const startUtc = slotUtc + 500;
    const dial = ftDialHz();
    if (!dial || !context || ftArmedContext !== context || ftContext() !== context || ftAbort || ownManualIntent ||
        !Number.isSafeInteger(slotUtc) || slotUtc % period !== 0 || slotUtc-Date.now() > 2*period+1000 || Date.now() >= startUtc-50) {
      throw new Error('Brak aktualnej intencji lub pasującego slotu FT.');
    }
    const controller = new AbortController();
    ftAbort = controller;
    const clockOffset = Date.now()-performance.now();
    const authorized = () => !controller.signal.aborted && ftArmedContext === context && ftContext() === context &&
      Math.abs(Date.now()-performance.now()-clockOffset) < 100;
    let ended!:()=>void;
    const finished = new Promise<void>(resolve => { ended = resolve; });
    let watchdog:ReturnType<typeof setInterval> | undefined;
    try {
      const buffer = await encodeFt(mode,text,toneHz);
      if (!authorized() || startUtc + buffer.duration*1000 > slotUtc + period) throw new Error('Ramka FT nie mieści się w slocie albo zmieniono tor.');
      watchdog = setInterval(() => {
        if (!authorized() || Date.now() > startUtc+buffer.duration*1000+400) stopFt();
      },50);
      await startManualTx({buffer,loop:false,ft:{slotUtc,startUtc,dial,signal:controller.signal,ended,authorized}});
      if (!authorized() || radio.manualTx.phase !== 'on') throw new Error('Radio nie potwierdziło transmisji FT.');
      const cancelled = new Promise<never>((_, reject) => {
        const cancel = () => reject(new Error('Przerwano ramkę FT.'));
        if (controller.signal.aborted) cancel();
        else controller.signal.addEventListener('abort',cancel,{once:true});
      });
      await Promise.race([finished,cancelled]);
      ftReleasing = true;
      clearInterval(watchdog);
      await stopOwnTx();
      if (controller.signal.aborted || session?.state.manualTx.phase !== 'idle' || session.state.txOrigin?.value !== 'rx') throw new Error('Brak potwierdzenia zakończenia ramki i powrotu do RX.');
    } catch (error) {
      ftArmedContext = ''; ftGrant = undefined; session?.disarmFtTx();
      await stopOwnTx().catch(() => {});
      throw error;
    } finally { clearInterval(watchdog); ftReleasing = false; ftTransmitting = false; if (ftAbort === controller) ftAbort = null; }
  }
  let ftTuning = $state(false);
  async function tuneFt(mode: FtMode): Promise<string> {
    if (ftTuning) throw new Error('Trwa strojenie FT.');
    ftTuning = true;
    try { return await tuneFtDial(mode); }
    finally { ftTuning = false; }
  }
  async function tuneFtDial(mode: FtMode): Promise<string> {
    const activeSession = session;
    const epoch = radio.epoch;
    if (!activeSession || radio.status !== 'ready') return '';
    if (!readingIsFresh(radio, radio.vfoMode, Date.now()) || radio.vfoMode.value !== 0 ||
        !readingIsFresh(radio, radio.frequencyA, Date.now())) throw new Error('Strojenie wymaga odczytu VFO A w trybie VFO.');
    const hz = ftDial(mode, radio.frequencyA.value);
    if (!hz) throw new Error('Brak częstotliwości '+mode+' dla bieżącego pasma.');
    if (!readingIsFresh(radio, radio.mode, Date.now()) || radio.mode.value !== 'DATA-U') await activeSession.setControl('mode','DATA-U');
    if (session !== activeSession || radio.epoch !== epoch || !readingIsFresh(radio, radio.frequencyA, Date.now()) ||
        ftDial(mode, radio.frequencyA.value) !== hz) throw new Error('Zmieniono pasmo lub połączenie CAT.');
    await activeSession.setControl('frequencyA',hz);
    ftSelected = true;
    return mode+' · DATA-U · '+(hz/1e6).toFixed(6)+' MHz';
  }
  function setControl(key:ControlKey,value:ControlValue):Promise<void> {return session?session.setControl(key,value):Promise.reject(new Error('Brak połączenia CAT.'));}
  const subscribeRxPcm: RxPcmSubscribe = (onBlock, onEnd) =>
    audioController?.subscribePcm(onBlock, onEnd) ?? Promise.reject(new Error('Odbiór USB RX jest niedostępny.'));
  const subscribeCwRx: RxPcmSubscribe = (onBlock, onEnd) =>
    audioController?.subscribePcm(onBlock, onEnd, true) ?? Promise.reject(new Error('Odbiór USB RX jest niedostępny.'));
  const subscribeTxPcm: RxPcmSubscribe = (onBlock, onEnd) =>
    (fileGraph ?? voice)?.subscribePcm(onBlock, onEnd) ?? Promise.reject(new Error('Tor głosowy USB TX jest niedostępny.'));
  function getAnalyser():AnalyserNode|null{return audioController?.getAnalyser()??null;}
  function setAudioVolume(percent:number):void{audioController?.setVolume(percent);}
  function setRxWorkbench(settings:{band:{lowHz:number;highHz:number};gainPercent:number;limiter:boolean}):void{audioController?.setRxWorkbench(settings);}
  function setRxGateOpen(open:boolean):void{audioController?.setRxGateOpen(open);}

  function refreshRadio(): Promise<void> {
    return session ? session.refresh() : Promise.reject(new Error('Brak kontrolera CAT.'));
  }
  function readEx(number: number): Promise<ExReading> {
    return session ? session.readEx(number) : Promise.reject(new Error('Brak połączenia z radiem.'));
  }
  function writeEx(number: number, raw: string, expectedRaw: string): Promise<ExReading> {
    return session ? session.writeEx(number, raw, expectedRaw) : Promise.reject(new Error('Brak połączenia z radiem.'));
  }
  function readMemories(details = true): Promise<void> {
    return session ? session.readMemories(details) : Promise.reject(new Error('Brak połączenia CAT.'));
  }
  function writeMemory(number:number,patch:MemoryPatch,expectedRaw:string):Promise<void>{return session?session.writeMemory(number,patch,expectedRaw):Promise.reject(new Error('Brak CAT.'));}
  function cancelMemoryRead(): void { session?.cancelMemoryRead(); }
  function headerConnect(choosePort = false) {
    if (connecting || headerConnectionPending) return;
    connectionNotice = '';
    headerConnectionPending = true;
    const operation = radio.status === 'ready' ? disconnectRadio() :
      connectRadio({ baudRate: 38400, flowControl: 'none', autodetect: true, reuseConfirmedPort: !choosePort });
    void operation.catch(error => { connectionNotice = error instanceof Error ? error.message : 'Operacja CAT nie powiodła się.'; })
      .finally(() => { headerConnectionPending = false; });
  }
  async function checkPttWithoutKeying() {
    if (!session || preflightBusy) return;
    preflightBusy = true; preflightResult = '';
    const epoch = radio.epoch;
    try {
      const result = await session.checkManualPtt(txSource);
      if (radio.epoch === epoch) preflightResult = `Kontrola PTT zaliczona: ${result.mode}, ${(result.frequencyHz / 1e6).toFixed(6)} MHz${result.memoryMode ? `, pamięć ${String(result.memoryChannel).padStart(3, '0')}` : ''}.`;
    } catch (error) {
      if (radio.epoch === epoch) preflightResult = error instanceof Error ? error.message : 'Kontrola PTT nie powiodła się.';
    } finally { preflightBusy = false; }
  }

  async function startSavedAudio(): Promise<boolean> {
    if (!audioController) return false;
    if (audioState.status === 'running') return true;
    if (savedAudioStart) return savedAudioStart;
    const controller = audioController;
    savedAudioStart = openSavedRx(controller).finally(() => { savedAudioStart = null; });
    return savedAudioStart;
  }
  async function openSavedRx(controller: NonNullable<typeof audioController>): Promise<boolean> {
    audioNotice = '';
    try {
      const inputDeviceId = readDevicePreference('rx.input');
      const outputDeviceId = readDevicePreference('rx.output');
      if (!inputDeviceId || !outputDeviceId) throw new Error('Najpierw wybierz urządzenia odsłuchu.');
      await controller.startRx({inputDeviceId, outputDeviceId});
      return audioState.status === 'running';
    } catch (error) {
      audioNotice = error instanceof Error ? error.message : 'Nie udało się uruchomić odsłuchu.';
      return false;
    }
  }
  const monitorAudible = $derived(audioState.status === 'running' && audioState.volume > 0);
  const speakerAction = $derived(monitorAudible ? 'Wycisz odsłuch' : 'Włącz odsłuch');
  async function openAudio() {
    if (startingSavedAudio || !audioController) return;
    if (audioState.status === 'running') { audioController.toggleMonitorMute(); return; }
    if (await startSavedAudio() && audioState.volume === 0) audioController.toggleMonitorMute();
  }
  async function selectPosition(number?: number | 'mem' | 'next' | 'previous') {
    if (!session) throw new Error('Brak połączenia CAT.');
    preflightResult = '';
    await session.selectOperatingPosition(number);
  }
  async function readMemoryScanSignal(): Promise<number> {
    if (!session) throw new Error('Brak połączenia CAT.');
    return session.readMemoryScanSignal();
  }
  async function readPmsEdges(): Promise<import('../cat/memory-codec').MemoryChannel[]> {
    if (!session) throw new Error('Brak połączenia CAT.');
    return session.readPmsEdges();
  }
  async function startPmsScan(pair:number,direction:1|2): Promise<void> {
    if (!session) throw new Error('Brak połączenia CAT.');
    await session.startPmsScan(pair,direction);
  }
  async function stopPmsScan(): Promise<void> {
    if (!session) throw new Error('Brak połączenia CAT.');
    await session.stopPmsScan();
  }
  function openView(view: string) {
    void goto(view);
  }
</script>

<svelte:head>
  <title>FT-991A WebDeck</title>
  <meta name="description" content="Panel operatorski i konfiguracja FT-991A przez przeglądarkę." />
</svelte:head>

<div class="shell">
  <a class="skip-link" href="#main-content">{t('Przejdź do zawartości')}</a>
  <header class="console-bar">
    <a class="console-brand" href={'/dashboard'} aria-label={t("FT-991A WebDeck, strona główna")}>FT-991A<span>WebDeck</span></a>
    <nav class="console-tools" aria-label="Widoki stacji">
      <a class:chosen={settingsOpen} href={'/settings'}><Icon name="settings" size={13}/>{t('Ustawienia')}</a>
      <a class:chosen={active === 'logbook'} href={'/logbook'}><Icon name="book-open" size={13}/>{t('Dziennik QSO')}</a>
      <a href={'/memory'} class:chosen={active === 'memory'}>{t('Pamięci')}</a>
      <a href={'/atlas'}>{t('Pomoc')}</a>
      <details class="console-menu" bind:this={moreMenu}><summary>{t('Widoki')} ▾</summary><div>{#each viewGroups as group}<section aria-label={t(group.label)}><h2>{t(group.label)}</h2>{#each group.links as tab}<a href={'/' + tab.key} aria-current={active === tab.key ? 'page' : undefined} class:chosen={active === tab.key}>{t(tab.label)}</a>{/each}</section>{/each}</div></details>
      <div class="appearance-tools"><LanguagePicker/>
        <ThemePicker/>
        <button type="button" aria-label={t('Tryb jasny')} aria-pressed={theme.light} title={theme.light ? t("Przełącz na tryb ciemny") : t("Przełącz na tryb jasny")} onclick={toggleLight}>{theme.light ? '☾' : '☀'}</button>
      </div>
      <div class="volume"><button type="button" class="mute" aria-label={speakerAction} title={speakerAction} aria-pressed={monitorAudible} disabled={!audioController || startingSavedAudio} onclick={() => void openAudio()}><Icon name={monitorAudible ? 'audio' : 'volume-x'} size={15}/></button><input aria-label={t("Głośność odsłuchu")} type="range" min="0" max="100" value={audioState.volume} oninput={e => setAudioVolume(Number(e.currentTarget.value))}/><b>{audioState.volume}</b></div>
    </nav>
    <div class="console-instruments">
      <span class="telemetry">PA IDD <b>-- <small>A</small></b></span>
      <span class="telemetry voltage">VDD <b>{readingIsFresh(radio, radio.vddRaw, now) && radio.vddRaw ? rawVddToVolts(radio.vddRaw.value).toFixed(1) : '--'} <small>V</small></b></span>
      <span class="console-clock"><small>{t('Lokalny')}</small>{clock.slice(0,5)}</span>
      <span class="console-clock"><small>UTC</small>{new Date(now).toISOString().slice(11,16)}</span>
      <span class="stop-slot"><button type="button" use:anchorStop={emergencyStop} class="stop-lamp" disabled={radio.status !== 'ready' && !manualPending} aria-label="STOP TX" title={'STOP TX · ' + txLabel}><i></i><span>STOP TX</span></button></span>
    </div>
  </header>
  {#if connectionNotice && !catLive}
    <div class="cat-connect-alert">
      <p role="status"><strong>{t('Nie połączono z radiem.')}</strong> {t(connectionNotice || '')}</p>
      <button onclick={() => headerConnect(true)} disabled={connecting || headerConnectionPending}>{t('Wybierz port Enhanced CAT')}</button>
    </div>
  {/if}
  <main id="main-content" class="content" tabindex="-1">

    {#snippet digitalPanel(panelMode:string, embedded:boolean, enabled=true, cwTransmit=true)}
      <LegacyDigital {radio} {now} cwReceive={enabled} {cwTransmit} onReply={(...args)=>session ? session.replyCwTrace(...args) : Promise.reject(new Error('Brak połączenia CAT.'))} sendKeyer={(...args)=>session ? session.sendCwText(...args) : Promise.reject(new Error('Brak połączenia CAT.'))} oncontrol={setControl} startRx={startSavedAudio} subscribeTxPcm={txSource==='usb' && voiceReady ? subscribeTxPcm : undefined} subscribeRxPcm={panelMode === 'CW' ? subscribeCwRx : subscribeRxPcm} {getAnalyser} rxRunning={enabled && audioState.status === 'running'} mode={panelMode} {embedded} onTune={(expected,toneHz) => enabled && session ? session.tuneCwTrace(expected,toneHz) : Promise.reject(new Error("Brak połączenia CAT."))} bind:text={digitalText} onopen={openView} />
    {/snippet}
    {#snippet dashboardCw(enabled:boolean,cwTransmit:boolean)}
      {@render digitalPanel('CW', true, enabled,cwTransmit)}
    {/snippet}
    <div style:display={active === 'dashboard' || settingsOpen && returnView !== 'logbook' ? 'contents' : 'none'} hidden={active !== 'dashboard' && !(settingsOpen && returnView !== 'logbook')} inert={settingsOpen}>
      <h1 class="sr-only">{t('Praca z radiem')}</h1>
      {#snippet rttyPanel()}
        <RttyTerminal {radio} {now} audioReady={audioState.status==='running'} {getAnalyser} receiving={radio.status==='ready' && observedTx===false} rxContext={rttyRxContext} rxChanging={radio.settingBusy === true} rxMode={radio.mode?.value} txMode={rttyTxMode} route={rttyRoute} subscribe={subscribeRxPcm}
          startAudio={startSavedAudio} openAudio={()=>openView('audio')} send={sendRtty} stopTx={stopRttyByOperator}
          txReady={radio.status==='ready' && !manualPending && observedTx===false && radio.vox?.value===false && !radio.settingBusy && !radio.semiRev}
          txActive={rttyActive || fskActive} {fskReady} {fskConnecting} {fskConnectionStatus} {fskGranted} {listFskPorts} {connectFsk} {sendFsk} bind:draft={rttyDraft}/>
      {/snippet}
      <LegacyDashboard {rttyPanel} bind:ftMode {ftSelected} {ftTuning} {ftTransmitting} {armFt} {ftContext} {ftDialHz} {sendFt} {stopFt} {tuneFt} onreplay={()=>audioController?.replayRecent()} onstopreplay={()=>audioController?.stopReplay()} onZeroIn={()=>session!.zeroInCw()} onCwMemory={(slot,edit)=>session!.cwMemory(slot,edit)} cwPanel={active === 'dashboard' ? dashboardCw : undefined} {radio} {now} {audioState} {getAnalyser} onvolume={setAudioVolume} onrxgate={setRxGateOpen} onnotch={(auto,hz) => audioController?.setRxNotch(auto,hz)} onvsql={(config, notify) => audioController?.setVirtualSquelch(config, notify)} onrxworkbench={setRxWorkbench} onspeech={mode => audioController?.setSpeechEnhancement(mode)} oncontrol={setControl} onstartmanualtx={() => startManualTx()} onstartfile={startFileTx} onconnectfile={() => { if (!connecting && radio.status !== 'ready') headerConnect(); }} onstopfile={stopOwnTx} fileEnabled={radio.status === 'ready' && !manualPending && !radio.semiRev && !radio.settingBusy && observedTx === false && readingIsFresh(radio, radio.vox, now) && radio.vox.value === false} fileProgress={manualPhase === 'checking' ? 'Sprawdzanie stanu radia przez CAT.' : manualPhase === 'starting' ? 'Wysyłanie PTT i oczekiwanie na potwierdzenie TX z radia.' : fileGraph ? 'Przygotowywanie wyjścia USB radia.' : ''} fileActive={Boolean(fileGraph)} onstopmanualtx={stopOwnTx} nativeVoxAvailable={false} onarmvox={()=>session!.armNativeVox(()=>false)} onstopvox={()=>session!.stopNativeVox()} onposition={selectPosition} onloadmemories={() => readMemories(false)} rxSubscribe={active === 'dashboard' ? subscribeRxPcm : undefined} txSubscribe={subscribeTxPcm} onRecordingChange={value => { recordingActive = value; }} {txSource} {voiceReady} voicePeak={voiceState?.peak ?? null} onopen={openView} />
    </div>
    {#if active === 'settings' || active === 'atlas' || active === 'audio'}
      <dialog bind:this={settingsDialog} class="console-dialog" aria-label={audioSetup ? t('Konfiguracja audio') : t('Ustawienia')} oncancel={e => { e.preventDefault(); if (!audioSetup) openView(returnView + returnSearch); }}>
      <header class="settings-bar">
        <h1>{audioSetup ? t('Konfiguracja audio') : t('Ustawienia')}</h1>
        {#if audioSetup}
          <button class="settings-close" onclick={() => closeAudioSetup(false)}>{t('Gotowe')}</button>
          <button class="settings-close" onclick={() => closeAudioSetup(true)}>{t('Pomiń na tę sesję')}</button>
        {:else}
          <button class="settings-close" onclick={() => openView(returnView + returnSearch)}>{t('Zamknij')}</button>
        {/if}
      </header>
      <div class="dialog-body">{#key active}
        {#if audioSetupError}<p role="alert">{audioSetupError}</p>{/if}
        <RadioConfiguration {session} {radio} {now} {audioController} {audioState} {txSource} {voiceReady} {audioSetup} onsource={selectTxSource} txAudio={voiceControls} connection={connectionControls} initialSection={active === 'audio' ? 'Audio' : 'Connection'} onreadex={readEx} onwriteex={writeEx} onopen={openView} showAtlas={active === 'atlas'} bind:query={catalogueQuery} bind:selectedId={selectedFunctionId} />
      {/key}</div>

      </dialog>
    {:else if active === 'swr'}
      <SwrSweepPanel
        frequencyHz={readingIsFresh(radio, radio.frequencyA, now) ? radio.frequencyA.value : undefined}
        epoch={radio.status === 'ready' ? radio.epoch : undefined}
        automatic={startSweep} automaticBlock={sweepBlock} stopAutomatic={() => activeSweep?.cancel()}
      />
    {:else if active === 'memory'}
      <MemoryPanel workspace={memoryWorkspace} {radio} {now} onread={readMemories} oncancel={cancelMemoryRead} onwrite={writeMemory} onrecall={selectPosition} onscanmeter={readMemoryScanSignal} onreadpms={readPmsEdges} onstartpms={startPmsScan} onstoppms={stopPmsScan} />
    {:else if active === 'cw'}
      {@const rxCw = radio.mode?.value === 'CW-U' || radio.mode?.value === 'CW-L'}
      {@const txMode = radio.txVfo?.value === 'A' ? radio.mode?.value : radio.txVfo?.value === 'B' ? radio.modeB?.value : undefined}
      {@render digitalPanel('CW', false, radio.status !== 'ready' || rxCw, txMode === 'CW-U' || txMode === 'CW-L')}
    {:else if active === 'data'}
      <nav class="data-modes" aria-label={t("Wybór emisji cyfrowej")}>
        <a href={directUrl('data')} aria-current={dataMode !== 'aprs' && dataMode !== 'sstv' ? 'page' : undefined}>FT8 / FT4</a>
        <a href={directUrl('data?mode=aprs')} aria-current={dataMode === 'aprs' ? 'page' : undefined}>APRS</a>
        <a href={directUrl('data?mode=sstv')} aria-current={dataMode === 'sstv' ? 'page' : undefined}>SSTV</a>
      </nav>
      {#if dataMode === 'aprs'}
      <LegacyAprs {radio} {now} liveMode={modemMode('aprs', 'rx')} rxRunning={dataRxReady && modemMode('aprs', 'rx')} {subscribeRxPcm} onopen={openView} ontransmit={modemMode('aprs', 'tx') || generatedTxActivePath === 'aprs' ? startGeneratedTx : undefined} txAllowed={aprsTxAllowed} txActive={generatedTxActivePath === 'aprs'} onstop={stopOwnTx} />
      {:else if dataMode === 'sstv'}
        <LegacyDigital {radio} {now} mode="SSTV" liveMode={modemMode('sstv', 'rx')} rxRunning={dataRxReady && modemMode('sstv', 'rx')} subscribeRxPcm={dataRxReady && modemMode('sstv', 'rx') ? subscribeRxPcm : undefined} {getAnalyser} onopen={openView} ontransmit={modemMode('sstv', 'tx') || generatedTxActivePath === 'sstv' ? startGeneratedTx : undefined} txAllowed={sstvTxAllowed} txActive={generatedTxActivePath === 'sstv'} onstop={stopOwnTx}/>
      {:else}
        <FtReceiver bind:mode={ftMode} allowFile rxAllowed={radio.mode?.value === 'DATA-U'} {armFt} {ftContext} {ftDialHz} sendFt={ftDialHz() ? sendFt : undefined} {stopFt} {tuneFt} subscribe={subscribeRxPcm} running={audioState.status === 'running' && (observedTx === false || ftTransmitting) && radio.mode?.value === 'DATA-U'} openAudio={()=>openView('audio')}/>
      {/if}
    {:else if active === 'system'}
      <LegacySystem timeline={diagnosticTimeline} {radio} {now} {version} {capabilities} {audioState} onrefresh={refreshRadio}>
        {#snippet connection()}
          {@render connectionControls()}
          {#if radio.status === 'ready'}
            <button type="button" disabled={preflightBusy || radio.manualTx.phase !== 'idle'} onclick={() => void checkPttWithoutKeying()}>{t("Sprawdź PTT bez kluczowania")}</button>
            {#if preflightResult}<p role="status">{preflightResult}</p>{/if}
          {/if}
        {/snippet}
      </LegacySystem>
    {/if}
    <div style:display={active === 'logbook' || settingsOpen && returnView === 'logbook' ? 'contents' : 'none'} hidden={active !== 'logbook' && !(settingsOpen && returnView === 'logbook')}>
      <LegacyLogbook active={active === 'logbook'} {radio} {now}
        bind:callsign={qsoCall} bind:sentReport={qsoSent} bind:receivedReport={qsoReceived} />
    </div>
  </main>
  <footer class="console-footer">
    <span class="link-state" class:live={catLive}><i></i>{connecting ? t('Łączenie…') : catLive ? 'CAT · ' + (observedTx === undefined ? 'RX/TX ?' : observedTx ? 'TX' : 'RX') : t('Brak połączenia')}</span>
    <button disabled={connecting || headerConnectionPending || radio.status === 'ready'} onclick={() => headerConnect()}>{t('Połącz radio')}</button>
    <button disabled={headerConnectionPending || radio.status !== 'ready'} onclick={() => headerConnect()}>{t('Rozłącz')}</button>
    {#if connectionNotice && catLive || radio.connectionProgress || radio.status === 'choosing'}
      <p class="notice" role="status">{t((catLive && connectionNotice) || radio.connectionProgress || 'Wybierz port oznaczony Enhanced.')}</p>
    {/if}
    {#if audioNotice}<p class="notice" role="status">{t(audioNotice || '')} <a href={'/audio'}>{t('Ustawienia audio')}</a></p>{/if}
    {#if recordingActive}<button onclick={() => void openRecorder()} class="chosen">Trwa nagranie QSO</button>{/if}
    <AppUpdate {version} canReload={radio.status === 'disconnected' && !headerConnectionPending && !connecting &&
        !recordingActive && !startingSavedAudio && audioState.status !== 'running' && audioState.status !== 'starting'} />
    <a class="console-version" href={'/system'}>FT-991A WebDeck · {version}</a>
    <a class="console-credit" href="https://sp1zmo.pl" target="_blank" rel="noopener noreferrer">© SP1ZMO</a>
  </footer>
</div>

{#snippet voiceControls()}
  <BrowserVoice {audioSetup} controller={voice} state={voiceState} radioRxInputDeviceId={audioState.inputDeviceId || readDevicePreference('rx.input')}
    audioNamesVisible={audioState.devices.some(device => Boolean(device.label))}
    monitorOutputDeviceId={audioState.status === 'running' || audioState.status === 'starting' ? audioState.outputDeviceId : ''}
    enabled={radio.status === 'ready' && radio.manualTx.phase === 'idle'} onstop={stopVoice} />
{/snippet}

{#snippet connectionControls()}
  <ConnectionPanel {radio} {now} {linuxCat} {windowsCat} {firefoxCat} serialAvailable={capabilities.serial} secure={capabilities.secure} onconnect={connectRadio} ondisconnect={disconnectRadio} onrefresh={refreshRadio} />
{/snippet}

<style>
.cat-connect-alert{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;padding:8px 14px;border-bottom:1px solid var(--warn,#e3b862);background:var(--bg-panel);color:var(--text-1);flex:none}
.cat-connect-alert p{margin:0}.cat-connect-alert button{padding:7px 12px;border:1px solid var(--warn,#e3b862);border-radius:5px;color:inherit;background:var(--bg-panel-2)}
</style>
