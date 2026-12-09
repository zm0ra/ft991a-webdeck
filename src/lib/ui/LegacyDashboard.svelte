<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import type { FtActivity, FtMode } from '../features/ftx/rx';
  import { ftDial } from '../features/ftx/dial';
  import { suggestedMode } from './mode-suggestion';
  import FtReceiver from './FtReceiver.svelte';
  import VfoDigits from './VfoDigits.svelte';
  import { filterWidthModes, filterWidthOptions } from '../cat/filter-width';
  import RadioFilterPanel from './RadioFilterPanel.svelte';
  import { controlHelp, dashboardHelp } from "./control-help";
  import RadioSlider from "./RadioSlider.svelte";
  import { onMount, tick, untrack, type Snippet } from 'svelte';
  import { VsqlRadioLevels } from '../radio/vsql-levels';
  import ConsoleMeter from './ConsoleMeter.svelte';
  import VfoBandScale from './VfoBandScale.svelte';
  import ConsoleScope from './ConsoleScope.svelte';
  import PropagationPanel from './PropagationPanel.svelte';
  import './console-desk.css';
  import ManualPtt from './ManualPtt.svelte';
  import TxFilePanel from './TxFilePanel.svelte';
  import RxAudioScope from './RxAudioScope.svelte';
  import RecordingWorkspace from './RecordingWorkspace.svelte';
  import NativeVoxControls from './NativeVoxControls.svelte';
  import { loadLogbook, saveQso } from '../features/logbook/repository';
  import { bandFor, contactFrequencies } from '../features/logbook/radio-frequency';
  import { stationDirectories, stationProfileCall } from '../features/logbook/stations';
  import type { Qso } from '../features/logbook/model';
  import type { RxPcmSubscribe } from '../audio/rx-pcm';
  import type { BrowserAudioSnapshot, SpeechEnhancementMode } from '../audio/browser-audio';
  import { clampRxBand, getRxPreset, type RxAudioMode, type RxBand, type RxWorkbenchPreset } from '../audio/rx-workbench';
  import { CTCSS_TONES_HZ, DCS_CODES } from '../cat/state-codec';
  import { encodeControl, type ControlKey, type ControlValue } from '../cat/control-codec';
  import { needsNativeVoxStop, readingIsFresh, type Reading, type RadioSnapshot } from '../radio/session-types';
  import { meterCalibration, meterCurve, type MeterKey } from '../radio/meter-calibration';
  import { rawAlcToPercent, rawPowerToWatts, rawSMeterToDbOverS9, rawSMeterToUnits, rawSwrToRatio } from '../radio/meters';
  import { formatControlValue, toCatValue, toSliderValue } from '../radio/control-display';
  // Visual structure follows the GPL legacy DashboardView. Controls require fresh observations; meters may show same-session history.
  let { rttyPanel, ftMode = $bindable<FtMode>('FT8'), ftSelected=false, ftTuning=false, armFt, ftContext, ftDialHz, sendFt, stopFt, ftTransmitting = false, tuneFt, radio, now, onreplay, onstopreplay, cwPanel, onZeroIn, onCwMemory, onopen, oncontrol, audioState, getAnalyser = () => null, onvolume, onrxgate, onvsql, onrxworkbench, onnotch, onspeech, onstartmanualtx, onstopmanualtx, onstartfile, onstopfile, fileEnabled=false, fileActive=false, fileProgress='', fileBlockReason='', onconnectfile, onposition, onloadmemories, txSource, voiceReady, voicePeak = null, nativeVoxAvailable=false, onarmvox, onstopvox, callsign = $bindable(''), sentReport = $bindable(''), receivedReport = $bindable(''), rxSubscribe, txSubscribe, onRecordingChange }: {
    armFt?:()=>void;
    nativeVoxAvailable?:boolean; onarmvox:()=>Promise<void>; onstopvox:()=>Promise<void>;
    ftContext?:()=>string | undefined;
    ftDialHz?:()=>number | undefined;
    sendFt?:(mode:FtMode,text:string,toneHz:number,slotUtc:number,context:string)=>Promise<void>;
    stopFt?:()=>void;
    rttyPanel?:Snippet; ftMode?:FtMode; ftSelected?:boolean; ftTuning?:boolean; ftTransmitting?:boolean;
    tuneFt?: (mode:'FT8'|'FT4')=>Promise<string>; radio: RadioSnapshot; now: number; onreplay?:()=>void; onstopreplay?:()=>void; cwPanel?: Snippet<[boolean, boolean]>; onZeroIn?:()=>Promise<void>; onCwMemory?:(slot:number,edit?:{previous:string;text:string})=>Promise<string>; audioState?: BrowserAudioSnapshot; getAnalyser?: () => AnalyserNode | null; onvolume?: (percent: number) => void; onvsql?: (config: {mode:string;frequencyHz?:number;threshold?:number} | null, onGate:(open:boolean)=>void) => void; onrxgate?: (open: boolean) => void; onnotch?: (auto:boolean,hz:number)=>void; onspeech?: (mode: SpeechEnhancementMode) => void; onrxworkbench?: (settings:{band:RxBand;gainPercent:number;limiter:boolean}) => void; oncontrol?: (key: ControlKey, value: ControlValue) => Promise<void>; onstartfile?: (buffer:AudioBuffer,loop:boolean)=>Promise<void>; onstopfile?:()=>Promise<void>; fileEnabled?:boolean; fileActive?:boolean; fileProgress?:string; fileBlockReason?:string; onconnectfile?:()=>void|Promise<void>; onstartmanualtx: () => Promise<void>; onstopmanualtx: () => Promise<void>; onposition: (target?: number | 'mem' | 'next' | 'previous') => Promise<void>; onloadmemories: () => Promise<void>; txSource?: 'mic'|'usb'; voiceReady?: boolean; voicePeak?: number | null; onopen: (view: string) => void; callsign?: string; sentReport?: string; receivedReport?: string; rxSubscribe?: RxPcmSubscribe; txSubscribe?: RxPcmSubscribe; onRecordingChange?: (active: boolean) => void } = $props();
  const canConnectFile=$derived(radio.status==='disconnected'||radio.status==='error');
  const pttBlock=$derived.by(()=>{
    if(canConnectFile)return t('Brak połączenia CAT z radiem.');
    if(radio.status!=='ready')return 'Trwa nawiązywanie połączenia CAT.';
    if(radio.settingBusy)return 'Trwa zmiana ustawień radia.';
    if(radio.manualTx.phase==='unknown')return 'Stan PTT jest nieznany. Sprawdź radio i użyj STOP TX.';
    if(radio.manualTx.phase!=='idle')return 'Trwa poprzednia operacja PTT.';
    if(!readingIsFresh(radio,radio.tx,now))return 'Oczekiwanie na świeży odczyt stanu RX (CAT TX).';
    if(radio.tx.value)return 'Radio zgłasza nadawanie. Zwolnij PTT i wróć do odbioru.';
    if(!readingIsFresh(radio,radio.vox,now))return 'Oczekiwanie na świeży odczyt VOX (CAT VX).';
    if(radio.vox.value)return 'VOX jest włączony. Wyłącz VOX na radiu.';
    return '';
  });
  let scopeDisplay = $state('BOTH');
  let rxMode=$state<RxAudioMode>('SSB');
  let rxPreset=$state<RxWorkbenchPreset|null>('VOICE');
  let rxBand=$state<RxBand>(getRxPreset('SSB','VOICE'));
  let rxNyquistHz=$derived(Math.floor((audioState?.sampleRate??8000)/2));
  let rxMaximumHz=$derived(Math.max(100,Math.min(4000,rxNyquistHz)));
  let rxLimitLabel=$derived(rxNyquistHz<4000?`Limit Nyquista: ${rxNyquistHz} Hz.`:'Górna granica widma: 4000 Hz.');
  let rxGain=$state(100);
  let rxLimiter=$state(true);
  function applyRxWorkbench(){onrxworkbench?.({band:clampRxBand(rxBand,rxMaximumHz),gainPercent:rxGain,limiter:rxLimiter});}
  let speechMode = $state<SpeechEnhancementMode>('off');
  let vsqlThreshold = $state(3);
  let autoNotch = $state(false);
  let notchHz = $state(1000);
  let manualNotch = $state(false);
  $effect(() => onnotch?.(!cwMode && autoNotch, manualNotch ? notchHz : 0));
  let speechError = $state('');
  let speechSelected = false;
  function selectSpeechMode(mode: SpeechEnhancementMode, operatorSelected = true) {
    try {
      onspeech?.(cwMode ? 'off' : mode);
      speechMode = mode;
      if (operatorSelected) speechSelected = true;
      speechError = '';
    } catch (error) {
      speechError = error instanceof Error ? error.message : 'Nie udało się zmienić odszumiania.';
    }
  }
  function selectRxPreset(preset: RxWorkbenchPreset) {
    rxPreset = preset;
    rxBand = clampRxBand(getRxPreset(rxMode, preset), rxMaximumHz);
    rxGain = preset === 'WEAK' ? 150 : 100;
    rxLimiter = true;
    selectSpeechMode(preset === 'CLEAN' ? 'strong' : 'normal');
    applyRxWorkbench();
  }
  function changeRxBand(band:RxBand){rxBand=clampRxBand(band,rxMaximumHz);rxPreset=null;applyRxWorkbench();}
  $effect(()=>{const limited=clampRxBand(rxBand,rxMaximumHz);if(limited.lowHz!==rxBand.lowHz||limited.highHz!==rxBand.highHz){rxBand=limited;rxPreset=null;applyRxWorkbench();}});
  let vsqlLevels = $state.raw<VsqlRadioLevels | null>(null);
  let vsqlPhase = $state<'off' | 'applying' | 'on' | 'fault' | 'disconnected'>('off');
  let vsqlOpen = $state(false);
  let vsqlError = $state('');
  const vsqlEnabled = $derived(vsqlPhase === 'on');
  const vsqlRunning = $derived(audioState?.status === 'running');
  const vsqlStatusTitle = $derived(vsqlError || (vsqlEnabled
    ? vsqlThreshold === 0 ? 'Ciągły odsłuch z redukcją szumu i automatycznym usuwaniem pisku.' : 'AF i SQL radia są wyzerowane. Bramka mowy działa na odsłuchu USB.'
    : 'ON wycisza głośnik radia, otwiera SQL odbiornika i włącza bramkę mowy na USB.'));
  const unavailable = 'Zmiana nastaw CAT nie jest jeszcze podłączona do tego regulatora. Dostępne odczyty nie odblokowują sterowania.';
  const txUnavailable = 'Ta funkcja TX nie jest jeszcze podłączona. Ręczne PTT CAT działa według aktualnych nastaw radia.';
  function current<T>(reading: Reading<T> | undefined): T | undefined { return readingIsFresh(radio, reading, now) ? reading.value : undefined; }
  function remembered<T>(reading: Reading<T> | undefined): T | undefined { return radio.status === 'ready' && reading?.epoch === radio.epoch && reading.at <= now ? reading.value : undefined; }
  function readingAge(reading: Reading<unknown> | undefined): string { if (!reading || reading.epoch !== radio.epoch || reading.at > now) return ''; const seconds = Math.max(0, Math.floor((now - reading.at) / 1000)); return seconds < 60 ? `${seconds} s temu` : `${Math.floor(seconds / 60)} min temu`; }
  const sMeter = $derived(current(radio.sMeter));
  const frequencyA = $derived(current(radio.frequencyA));
  const frequencyB = $derived(current(radio.frequencyB));
  const observedMode = $derived(current(radio.mode));
  const txState = $derived(current(radio.tx));
  const voxState = $derived(current(radio.vox));
  const swrRaw = $derived(current(radio.swrRaw));
  const rememberedSwrRaw = $derived(remembered(radio.lastSwrRaw));
  function calibrated(key: MeterKey, raw: number, fallback: (value: number) => number) {
    const curve = $meterCalibration[key];
    return curve ? meterCurve(raw, curve) : fallback(raw);
  }
  const displayedSwr = (raw: number) => calibrated('SWR', raw, rawSwrToRatio);
  const displayedS = (raw: number) => Math.ceil(calibrated('S', raw, rawSMeterToUnits));
  const sMeterUnits = $derived(sMeter === undefined ? undefined : displayedS(sMeter));
  const swrRatio = $derived(swrRaw === undefined ? undefined : displayedSwr(swrRaw));
  const powerWatts = $derived(current(radio.powerOutputRaw) === undefined ? undefined : calibrated('PO', current(radio.powerOutputRaw)!, rawPowerToWatts));
  // The reference panel exposes ALC on a relative 0-100 scale; CAT has no
  // engineering calibration for this meter, so preserve its reported value.
  const alcRaw = $derived(current(radio.alcRaw));
  const alcPercent = $derived(alcRaw === undefined ? undefined : Math.round(calibrated('ALC', alcRaw, rawAlcToPercent)));
  let sMeterPeak = $state<number | undefined>();
  let sMeterPeakEpoch: string | null = null;
  $effect(() => {
    if (sMeterPeakEpoch !== radio.epoch) {
      sMeterPeakEpoch = radio.epoch;
      sMeterPeak = undefined;
    }
    if (sMeter !== undefined) {
      const units = displayedS(sMeter);
      sMeterPeak = sMeterPeak === undefined ? units : Math.max(sMeterPeak, units);
    }
  });
  const toneSupported = $derived(observedMode !== undefined && ['FM', 'FM-N', 'C4FM'].includes(observedMode));
  const ctcssHz = $derived(toneSupported ? current(radio.ctcssHz) : undefined);
  const dcsCode = $derived(toneSupported ? current(radio.dcsCode) : undefined);
  const toneMode = $derived(toneSupported ? current(radio.toneMode) : undefined);
  const shiftDirection = $derived(toneSupported ? current(radio.shiftDirection) : undefined);
  const clarifierHz = $derived(current(radio.clarifierHz));
  const ritEnabled = $derived(current(radio.ritEnabled));
  const xitEnabled = $derived(current(radio.xitEnabled));
  const vfoMode = $derived(current(radio.vfoMode));
  const memoryChannel = $derived(current(radio.memoryChannel));
  const rigMem = $derived(vfoMode === 1 || vfoMode === 2);
  const memoryFrequency = $derived(rigMem ? current(radio.operatingFrequency) : undefined);
  const modeSuggestion = $derived(suggestedMode(rigMem ? memoryFrequency : frequencyA));
  let memoryList = $state<HTMLDivElement>();
  let memSearch = $state('');
  let memError = $state('');
  const memChannels = $derived(radio.memories.epoch === radio.epoch ? radio.memories.channels.filter(channel => channel.status === 'read') : []);
  const memoryPosition = $derived(memChannels.findIndex(channel => channel.number === memoryChannel) + 1);
  const memoryBankRead = $derived(radio.memories.epoch === radio.epoch && radio.memories.status === 'complete');
  const memListChannels = $derived(memChannels.filter(channel => {
    const query = memSearch.trim().toLowerCase();
    const frequencyQuery = query.replace(/[.,\s]/g, '');
    return !query || (channel.name ?? '').toLowerCase().includes(query) ||
      String(channel.number).padStart(3, '0').includes(query) ||
      (/^[0-9]+$/.test(frequencyQuery) && channel.frequencyHz !== undefined && String(channel.frequencyHz).includes(frequencyQuery));
  }));
  const filteredPosition = $derived(memListChannels.findIndex(channel => channel.number === memoryChannel) + 1);
  async function loadMemoryBank() {
    memError = '';
    try { await onloadmemories(); }
    catch (error) { memError = error instanceof Error ? error.message : 'Nie udało się odczytać pamięci.'; }
  }
  $effect(() => {
    if (rigMem && radio.status === 'ready' && ['idle', 'cached'].includes(radio.memories.status) &&
        current(radio.tx) === false && current(radio.vox) === false && radio.manualTx.phase === 'idle') void loadMemoryBank();
  });
  const memoryName = $derived(radio.memories.epoch === radio.epoch ? radio.memories.channels.find(channel => channel.number === memoryChannel)?.name : undefined);
  const vfoModeLabel = $derived(vfoMode === undefined ? 'VFO/MEM: --' : ['VFO', 'MEM', 'MEM TUNE', 'QMB', 'QMB TUNE', 'PMS', 'HOME'][vfoMode] ?? 'VFO/MEM: --');
  function ctcssValue(direction: 'tx' | 'rx'): string {
    if (!toneSupported || toneMode === undefined) return '--';
    if (toneMode !== 'TSQL' && !(direction === 'tx' && toneMode === 'TONE')) return 'OFF';
    const hz = current(radio.ctcssHz);
    return hz === undefined ? '--' : `${hz.toFixed(1)} Hz`;
  }
  const lastResponseFresh = $derived(radio.status === 'ready' && radio.lastResponseAt !== null && radio.lastResponseAt <= now && now - radio.lastResponseAt < 6000);
  const frequency = (value: number | undefined) => value === undefined ? '--.---.---' : value.toLocaleString('de-DE', { maximumFractionDigits: 0 });
  const modes = ['LSB', 'USB', 'CW-U', 'CW-L', 'FM', 'FM-N', 'AM', 'AM-N', 'RTTY-L', 'RTTY-U', 'DATA-U', 'DATA-L', 'DATA-FM', 'C4FM'];
  // Presets follow the original DashboardView, not inferred tuning or TX admission.
  const bandPresets = [
    { label: '160m', hz: 1840000, mode: 'LSB' }, { label: '80m', hz: 3700000, mode: 'LSB' },
    { label: '60m', hz: 5357000, mode: 'USB' },
    { label: '40m', hz: 7100000, mode: 'LSB' }, { label: '30m', hz: 10136000, mode: 'DATA-U' },
    { label: '20m', hz: 14200000, mode: 'USB' }, { label: '17m', hz: 18130000, mode: 'USB' },
    { label: '15m', hz: 21300000, mode: 'USB' }, { label: '12m', hz: 24940000, mode: 'USB' }, { label: '10m', hz: 28400000, mode: 'USB' },
    { label: '6m', hz: 50150000, mode: 'USB' }, { label: '2m', hz: 145500000, mode: 'FM' },
    { label: '70cm', hz: 433500000, mode: 'FM' }
  ];
  const bands = bandPresets.map(band => band.label);
  let loggedQsos = $state<Qso[]>([]);
  let qsoError = $state('');
  let qsoSaving = $state(false);
  let callsignField: HTMLInputElement;
  let recordingQsoId = $state('');
  let recordingActive = $state(false);
  let recordingPaused = $state(false);
  let recordingAction = $state<{ id: number; action: 'start' | 'pause' | 'stop' }>({ id: 0, action: 'start' });
  const qsoOptions = $derived(loggedQsos.map(qso => ({ id: qso.id, label: `${qso.call} · ${qso.date} ${qso.timeOn} UTC` })));
  function requestRecordingAction(action: 'start' | 'pause' | 'stop') { recordingAction = { id: recordingAction.id + 1, action }; }
  onMount(() => { void refreshQsos(); });

  const vsqlAf = $derived(current(radio.afGain));
  const vsqlSql = $derived(current(radio.squelch));
  const vsqlFrequency = $derived(current(radio.operatingFrequency) ?? frequencyA);
  const vsqlCanListen = $derived(vsqlEnabled && remembered(radio.afGain) === 0 && remembered(radio.squelch) === 0 && txState === false && radio.manualTx.phase === 'idle');
  const vsqlStatus = $derived(vsqlPhase === 'applying' ? 'CAT…' : vsqlPhase === 'fault' ? 'BŁĄD CAT' :
    vsqlPhase === 'disconnected' ? 'ROZŁĄCZONO' : !vsqlRunning ? 'RX OFF' : !vsqlEnabled ? 'BYPASS' : !vsqlCanListen ? 'CZEKA NA RX CAT' : vsqlThreshold === 0 ? 'DSP CIĄGŁY' : vsqlOpen ? 'OPEN' : 'MUTED');

  async function applyVsql(levels: VsqlRadioLevels, enable: boolean) {
    if (!controlReady) return;
    const currentSession = () => radio.status === 'ready' && radio.epoch === levels.epoch && vsqlLevels === levels;
    const access = { current: currentSession, read: numericReading, write: (key: 'afGain' | 'squelch', value: number) => oncontrol!(key, value) };
    vsqlPhase = 'applying';
    vsqlError = '';
    controlBusy = true;
    vsqlOpen = false;
    if (!cwMode) onrxgate?.(false);
    try {
      if (enable) await levels.mute(access);
      else await levels.restore(access);
      if (!currentSession()) return;
      if (!speechSelected) selectSpeechMode(enable ? 'normal' : 'off', false);
      vsqlPhase = enable ? 'on' : 'off';
      if (!enable) vsqlLevels = null;
    } catch (error) {
      if (!currentSession()) return;
      vsqlPhase = 'fault';
      vsqlError = error instanceof Error ? error.message : 'Radio nie potwierdziło nastaw VSQL.';
    } finally { controlBusy = false; }
  }

  function setVsqlEnabled(enable: boolean) {
    if (!vsqlLevels && !enable) { vsqlPhase = 'off'; vsqlError = ''; return; }
    if (!controlReady) return;
    if (!vsqlLevels) {
      if (vsqlAf === undefined || vsqlSql === undefined) return;
      vsqlLevels = new VsqlRadioLevels(radio.epoch, { afGain: vsqlAf, squelch: vsqlSql });
    }
    void applyVsql(vsqlLevels, enable);
  }

  $effect(() => {
    const levels = vsqlLevels;
    if (!levels) return;
    if (radio.status !== 'ready' || levels.epoch !== radio.epoch) {
      vsqlLevels = null;
      vsqlPhase = 'disconnected';
      vsqlError = 'Sesja VSQL zakończona. Sprawdź AF i SQL na radiu.';
      return;
    }
    if (cwMode) {
      if (vsqlEnabled) vsqlPhase = 'off';
      return;
    }
    if (vsqlEnabled && vsqlCanEnable && (vsqlAf !== 0 || vsqlSql !== 0)) {
      untrack(() => void applyVsql(levels, true));
    }
  });

  $effect(() => {
    const running = vsqlRunning;
    const listen = !cwMode && vsqlCanListen;
    const config = listen ? { mode: remembered(radio.mode) ?? '', frequencyHz: vsqlFrequency, threshold:vsqlThreshold } : null;
    const bypass = cwMode || vsqlPhase === 'off';
    vsqlOpen = false;
    onvsql?.(config, open => { vsqlOpen = open; });
    onrxgate?.(running && (bypass || listen));
  });
  async function refreshQsos() { try { loggedQsos = await loadLogbook(); qsoError = ''; } catch (error) { qsoError = error instanceof Error ? error.message : 'Nie można odczytać dziennika QSO.'; } }
  type ContactSnapshot = { startedAt: number; frequencyHz?: number; rxHz?: number; mode: string; powerW?: number; sRaw?: number };
  let contact = $state<ContactSnapshot>();
  let contactSaved = $state(false);
  let contactHasRecording = false;
  let qsoNotice = $state('');
  const lookupCall = $derived(stationProfileCall(callsign));
  const canLookup = $derived(Boolean(lookupCall));
  let historyCall = $state('');
  let historyRows = $state<Qso[]>([]);
  let historyError = $state('');
  let historyRevision = 0;
  function resetHistory() {
    historyRevision++;
    historyCall = ''; historyRows = []; historyError = '';
  }
  async function showHistory() {
    resetHistory();
    if (!canLookup) return;
    const call = lookupCall;
    const revision = historyRevision;
    try {
      const records = await loadLogbook();
      if (revision !== historyRevision) return;
      historyRows = records.filter(record => record.call.trim().toUpperCase() === call && record.id !== recordingQsoId);
    } catch {
      if (revision !== historyRevision) return;
      historyError = 'Nie udało się odczytać historii.';
    }
    historyCall = call;
  }
  function typeCall(event: Event) {
    const field = event.currentTarget as HTMLInputElement;
    const start = field.selectionStart, end = field.selectionEnd;
    callsign = field.value.toUpperCase();
    if (field.value !== callsign) {
      field.value = callsign;
      field.setSelectionRange(start, end);
    }
    resetHistory();
  }
  function beginContact() {
    resetHistory();
    const startedAt = Date.now();
    const fresh = <T,>(reading?: Reading<T>) => readingIsFresh(radio, reading, startedAt) ? reading.value : undefined;
    const { rxHz, txHz } = contactFrequencies(radio, startedAt);
    const position = fresh(radio.position);
    const mode = position?.memoryMode === 0 && radio.mode && radio.mode.at >= (radio.position?.at ?? 0)
      ? fresh(radio.mode) : position?.mode;
    contact = {
      startedAt, frequencyHz: txHz, rxHz,
      mode: fresh(radio.txVfo) === 'A' ? mode ?? '' : '', powerW: fresh(radio.rfPower),
      sRaw: fresh(radio.tx) === false ? fresh(radio.sMeter) : undefined
    };
    qsoError = ''; qsoNotice = ''; contactHasRecording = false;
    recordingQsoId = '';
    if (contactSaved) { callsign = ''; sentReport = ''; receivedReport = ''; }
    contactSaved = false;
  }
  async function persistContact() {
    if (!contact || !callsign.trim()) return undefined;
    const start = new Date(contact.startedAt).toISOString();
    const end = new Date().toISOString();
    const result = await saveQso({
      id: crypto.randomUUID(), call: callsign, date: start.slice(0, 10), dateOff: end.slice(0, 10),
      timeOn: start.slice(11, 16), timeOff: end.slice(11, 16),
      band: contact.frequencyHz ? bandFor(contact.frequencyHz) : '',
      rxFrequencyMHz: contact.rxHz ? contact.rxHz / 1e6 : undefined,
      frequencyMHz: contact.frequencyHz ? contact.frequencyHz / 1e6 : undefined,
      mode: contact.mode, txPowerW: contact.powerW, sMeterRaw: contact.sRaw,
      sentReport, receivedReport, createdAt: Date.now()
    });
    recordingQsoId = result.record.id;
    contactSaved = true;
    window.dispatchEvent(new Event('webdeck:qso-saved'));
    qsoNotice = result.duplicate ? `QSO ${result.record.call} jest już w dzienniku.` : `Zapisano QSO ${result.record.call}.`;
    await refreshQsos();
    return result.record.id;
  }
  async function saveQsoNow() {
    if (qsoSaving || contactSaved) return;
    if (!callsign.trim()) { qsoError = 'Wpisz znak korespondenta, aby zapisać QSO.'; callsignField?.focus(); return; }
    qsoError = ''; qsoSaving = true;
    try { await persistContact(); }
    catch (error) { qsoError = error instanceof Error ? error.message : 'Nie można zapisać QSO.'; }
    finally { qsoSaving = false; }
  }
  async function saveRecordingQso(record: { qsoId?: string }) {
    contactHasRecording = true;
    if (record.qsoId || contactSaved || !callsign.trim()) return undefined;
    return persistContact();
  }
  const levels: Record<string, { key: ControlKey; min: number; max: number }> = {
    'AF GAIN': { key: 'afGain', min: 0, max: 100 }, 'RF GAIN': { key: 'rfGain', min: 0, max: 100 },
    SQUELCH: { key: 'squelch', min: 0, max: 100 }, 'RF POWER': { key: 'rfPower', min: 5, max: 100 },
    'MIC GAIN': { key: 'micGain', min: 0, max: 100 }, 'PROC LEVEL': { key: 'processorLevel', min: 0, max: 100 },
    MONITOR: { key: 'monitorLevel', min: 0, max: 100 }
  };
  const dspFields: { label: string; key: ControlKey; min: number; max: number; step: number }[] = [
    { label: 'Algorytm DNR', key: 'noiseReductionLevel', min: 1, max: 15, step: 1 },
    { label: 'NOTCH HZ', key: 'notchFrequency', min: 10, max: 3200, step: 10 },
    { label: 'CONTOUR HZ', key: 'contourFrequency', min: 10, max: 3200, step: 1 },
    { label: 'IF-SHIFT', key: 'ifShift', min: -1000, max: 1000, step: 20 }
  ];
  let functionPage = $state(false);
  let editVfo = $state<'A' | 'B'>('A');
  let tuningStep = $state(12500);
  let frequencyEditing = $state(false);
  let editEpoch = $state('');
  let controlBusy = $state(false);
  let controlMessage = $state('');
  let controlFailed = $state(false);
  const editingFrequency = $derived(editVfo === 'A' ? frequencyA : frequencyB);
  const frequencyKey = $derived(editVfo === 'A' ? 'frequencyA' : 'frequencyB');
  const controlReady = $derived(Boolean(oncontrol) && radio.status === 'ready' && txState === false && voxState === false && radio.manualTx.phase === 'idle' && !controlBusy);
  // An explicit read checks live TX and VX in the session before the first MT query.
  const canRequestMemoryRead = $derived(radio.status === 'ready' && radio.manualTx.phase === 'idle' && !controlBusy && !radio.settingBusy);
  const canStepMemory = $derived(controlReady && memoryChannel !== undefined &&
    (!memSearch.trim() || memListChannels.some(channel => channel.number !== memoryChannel)));
  const vsqlCanEnable = $derived(controlReady && vsqlAf !== undefined && vsqlSql !== undefined);
  const controlTitle = $derived(controlBusy ? 'Trwa zmiana i potwierdzanie nastawy.' : controlReady ? 'Zmiana CAT z odczytem potwierdzającym.' : 'Sterowanie wymaga bieżącego RX, wyłączonego VOX i zakończonego PTT.');
  function observedControl(key: ControlKey): ControlValue | undefined {
    return current((radio as unknown as Partial<Record<ControlKey, Reading<ControlValue>>>)[key]);
  }
  async function runControl(operation: () => Promise<void>, reading = false): Promise<void> {
    if (!controlReady) return;
    const epoch = radio.epoch;
    controlBusy = true; controlFailed = false; controlMessage = reading ? 'Odczytuję...' : 'Zapisuję...';
    try { await operation(); if (radio.epoch === epoch) controlMessage = reading ? 'Odczytano' : 'Zapisano'; }
    catch (error) { if (radio.epoch === epoch) { controlFailed = true; controlMessage = error instanceof Error ? error.message : 'Nie potwierdzono zmiany. Odczytaj radio przed ponowieniem.'; } }
    finally { controlBusy = false; }
  }
  function changeControl(key: ControlKey, value: ControlValue): Promise<void> {
    return runControl(async () => { encodeControl(key, value); await oncontrol!(key, value); });
  }
  async function tuneBandScale(vfo: 'A' | 'B', hz: number): Promise<boolean> {
    if (!controlReady || vfoMode !== 0 || radio.settingBusy) return false;
    const epoch = radio.epoch;
    editVfo = vfo;
    frequencyEditing = false;
    await changeControl(vfo === 'A' ? 'frequencyA' : 'frequencyB', hz);
    return radio.epoch === epoch && !controlFailed;
  }
  function numericReading(key: ControlKey) {
    const value = observedControl(key);
    return typeof value === 'number' ? value : undefined;
  }
  function toggleControl(key: ControlKey): void {
    const value = observedControl(key); if (typeof value === 'boolean') void changeControl(key, !value);
  }
  function filterKey(label: string): ControlKey | undefined {
    return ({ APF:'cwApf', KEYER:'cwKeyer', SPOT:'cwSpot', 'BK-IN':'cwBreakIn', ATT: 'attenuator', NB: 'noiseBlanker', DNR: 'noiseReduction', AN: 'autoNotch', NOTCH: 'manualNotch', CONTOUR: 'contour' } as Record<string, ControlKey>)[label];
  }
  let cwSlot=$state(1), cwDraft=$state('');
  let cwSource=$state<{slot:number;epoch:string;text:string}>();
  function loadCwMessage(save:boolean) {
    const epoch=radio.epoch, slot=cwSlot;
    const source=cwSource;
    if(!onCwMemory || (save && (!source || source.epoch!==epoch || source.slot!==slot))) return;
    void runControl(async()=>{
      const text=await onCwMemory!(slot,save ? {previous:source!.text,text:cwDraft} : undefined);
      if(radio.epoch===epoch && cwSlot===slot){cwSource={slot,epoch,text};cwDraft=text;}
    }, !save);
  }
  const preampChoices = ['IPO','AMP1','AMP2'];
  function filterValue(label:string) {
    if(preampChoices.includes(label)) return observedControl('preamp');
    const key=filterKey(label);
    return key ? observedControl(key) : undefined;
  }
  function changeFilter(label:string) {
    if(preampChoices.includes(label)) void changeControl('preamp',label);
    else { const key=filterKey(label); if(key) toggleControl(key); }
  }
  function beginFrequencyEdit(target: 'A' | 'B'): void {
    editVfo = target;
    editEpoch = radio.epoch;
    frequencyEditing = true;
  }
  async function submitFrequency(value: number): Promise<void> {
    if (!controlReady || vfoMode !== 0 || editEpoch !== radio.epoch) return;
    await changeControl(frequencyKey, value);
    if (!controlFailed) frequencyEditing = false;
  }
  function tune(direction: number): void {
    frequencyEditing = false;
    if (rigMem) void runControl(async () => {
      if (memSearch.trim()) {
        const current = memoryChannel;
        if (current === undefined) return;
        const matches = memListChannels.map(channel => channel.number);
        const target = direction > 0
          ? matches.find(number => number > current) ?? matches[0]
          : matches.reverse().find(number => number < current) ?? matches[0];
        if (target === undefined || target === current) return;
        await onposition(target);
      } else {
        await onposition(direction > 0 ? 'next' : 'previous');
      }
      await tick();
      if (!memoryList) return;
      const selected = memoryList.querySelector('[aria-current="true"]');
      if (!selected) return;
      const row = selected.getBoundingClientRect();
      const top = memoryList.getBoundingClientRect().top + memoryList.clientTop;
      const bottom = top + memoryList.clientHeight;
      if (row.top < top) memoryList.scrollTop += Math.floor(row.top - top);
      else if (row.bottom > bottom) memoryList.scrollTop += Math.ceil(row.bottom - bottom);
    });
    else if (vfoMode === 0 && editingFrequency !== undefined) void changeControl(frequencyKey, editingFrequency + direction * tuningStep);
  }
  $effect(() => { if (vfoMode !== 0 || radio.status !== 'ready' || editEpoch !== radio.epoch || txState !== false || voxState !== false) frequencyEditing = false; });
  function cycleAgc(): void {
    const choices = ['OFF', 'FAST', 'MID', 'SLOW', 'AUTO'];
    const raw = String(observedControl('agc') ?? ''); const currentChoice = raw.startsWith('AUTO-') ? 'AUTO' : raw;
    void changeControl('agc', choices[(choices.indexOf(currentChoice) + 1) % choices.length]);
  }
  function selectBand(label: string): void {
    const band = bandPresets.find(item => item.label === label); if (!band) return;
    const key = rigMem ? 'frequencyA' : frequencyKey;
    const includeMode = key === 'frequencyA';
    void runControl(async () => {
      if (ftSelected && includeMode && !rigMem && panelMode === 'DATA-U') {
        const hz = ftDial(ftMode, band.hz);
        if (!hz) throw new Error('Brak częstotliwości '+ftMode+' dla pasma '+label+'.');
        await oncontrol!(key, hz);
        return;
      }
      if (rigMem) await onposition();
      await oncontrol!(key, band.hz);
      if (includeMode) {
        try { await oncontrol!('mode', band.mode); }
        catch (error) { throw new Error(`Częstotliwość została zmieniona. Tryb nie został potwierdzony: ${error instanceof Error ? error.message : 'sprawdź radio'}`); }
      }
    });
  }
  function adjacentBand(direction: number): void {
    const value = editingFrequency; if (value === undefined) return;
    const currentIndex = bandPresets.reduce((best, band, index) => Math.abs(band.hz - value) < Math.abs(bandPresets[best].hz - value) ? index : best, 0);
    selectBand(bandPresets[(currentIndex + direction + bandPresets.length) % bandPresets.length].label);
  }

  // Keep the last confirmed mode in this connection while polling is suspended by the keyer.
  const panelMode = $derived(remembered(radio.mode));
  const txVfo = $derived(remembered(radio.txVfo));
  const txMode = $derived(txVfo === 'A' ? panelMode : txVfo === 'B' ? current(radio.modeB) : undefined);
  const analogVoiceTx = $derived(['LSB','USB','AM','AM-N','FM','FM-N'].includes(txMode ?? ''));
  const showMicGain = $derived(txSource === 'mic' && (analogVoiceTx || txMode === 'C4FM'));
  const fileMode = $derived(analogVoiceTx || ['DATA-L','DATA-U','DATA-FM'].includes(txMode ?? ''));
  const canOfferVox = $derived(nativeVoxAvailable && analogVoiceTx && txSource === 'mic');
  const stopVoxNeeded = $derived(needsNativeVoxStop(radio, now));
  const cwTxMode = $derived(txVfo === 'B' && radio.settingBusy ? remembered(radio.modeB) : txMode);
  const cwTx = $derived(cwTxMode === 'CW-U' || cwTxMode === 'CW-L');
  const ssbTx = $derived(txMode === 'USB' || txMode === 'LSB');
  const monitorTx = $derived(ssbTx || ['AM','AM-N','CW-U','CW-L'].includes(txMode ?? ''));
  const fmTones = $derived(panelMode === 'FM' || panelMode === 'FM-N');
  const adjustableIf = $derived(filterWidthModes.includes(panelMode ?? ''));
  const manualNotchSupported = $derived(adjustableIf || panelMode === 'AM' || panelMode === 'AM-N');
  const cwMode = $derived(panelMode === 'CW-U' || panelMode === 'CW-L');
  $effect(() => { if (cwMode) untrack(() => selectSpeechMode('off', false)); });
  const dataMode = $derived(panelMode === 'DATA-U' || panelMode === 'DATA-L' || panelMode === 'DATA-FM');
  let rttyOpen=$state(false);
  const nativeRtty=$derived(panelMode==='RTTY-L'||panelMode==='RTTY-U');
  const rttyAvailable=$derived((rttyOpen && fileActive) || nativeRtty || ['DATA-L','DATA-U'].includes(panelMode??'') || ['RTTY-L','RTTY-U','DATA-L','DATA-U'].includes((txVfo==='B'?remembered(radio.modeB):panelMode)??''));
  $effect(()=>{if(!rttyAvailable)rttyOpen=false;});
  let dataActivity = $state<FtActivity>();
  $effect(() => {
    if (!rxSubscribe || radio.status !== 'ready' || (panelMode && !['DATA-L','DATA-U'].includes(panelMode))) dataActivity = undefined;
  });
  let dxOpen=$state(false);
  let fftBars=$state(true);
  let scopeGain=$state(1);
  let fftGain=$state(1);
  let timeMs=$state(20);
  let dialog: HTMLDialogElement;
  let toolOpen=$state(false);
  let replayError=$state('');
  let tool=$state<'audio'|'qso'|'filters'|'vox'|'cw-key'>('audio');
  $effect(()=>{ if (!toolOpen || tool !== 'qso') onstopreplay?.(); });
  function openTool(next:'qso'|'audio'|'filters'|'vox'|'cw-key'){
    if (next === 'qso' && (!contact || (contactSaved && !recordingActive))) beginContact();
    tool=next;
    toolOpen=true;
    if(!dialog.open)dialog.showModal();
    if (next === 'qso') void tick().then(() => callsignField?.focus());
  }
  onMount(()=>{
    const record=()=>openTool('qso');
    window.addEventListener('webdeck:record',record);
    return()=>{window.removeEventListener('webdeck:record',record);};
  });

  let vfoContentHeight = $state(0);
</script>
{#snippet radioFunctions(detailed:boolean)}
{@const nar=observedControl('narrow')}
{@const width=numericReading('cwWidth')}
{@const widthOptions=typeof nar === 'boolean' ? filterWidthOptions(current(radio.mode), nar) : []}
    <div class="chip-row"><button use:controlHelp={"NAR"} class="chip" class:control-observed={observedControl('narrow') === true} disabled={!controlReady || observedControl('narrow') === undefined} title={controlTitle} onclick={() => toggleControl('narrow')}>{observedControl('narrow')===undefined ? 'NAR/WIDE ?' : observedControl('narrow') ? 'NAR' : 'WIDE'}</button><button use:controlHelp={"AGC"} class="chip" disabled={!controlReady || current(radio.agc) === undefined} title={controlTitle} onclick={cycleAgc}>AGC {current(radio.agc) ?? t("(brak odczytu)")}</button></div>

        {#if adjustableIf}<label use:controlHelp={"WIDTH"}>WIDTH <select aria-label="WIDTH" value={widthOptions.some(option=>option.index===width) ? width : -1} disabled={!controlReady || width===undefined || !widthOptions.length} onchange={e=>{const target=Number(e.currentTarget.value);e.currentTarget.value=String(width);void changeControl('cwWidth',target);}}>
          <option value={-1} disabled>{t('Brak odczytu')}</option>
          {#each widthOptions as option}<option value={option.index}>{option.index===0 ? 'Domyślna ('+option.hz+' Hz)' : option.hz+' Hz'}</option>{/each}
        </select></label>{/if}
        <label use:controlHelp={"METER"}>METER <select aria-label="METER" value={observedControl('panelMeter') ?? ''} disabled={!controlReady || observedControl('panelMeter')===undefined} onchange={e=>{const target=e.currentTarget.value;e.currentTarget.value=String(observedControl('panelMeter'));void changeControl('panelMeter',target);}}>
          <option value="" disabled>{t('Brak odczytu')}</option>{#each ['COMP','ALC','PO','SWR','ID','VDD'] as m}<option>{m}</option>{/each}
        </select></label>
    {#if cwMode || cwTx}
      <section class="instrument"><h3>{t('Funkcje CW')}</h3><fieldset class="cw-options">
        {#if cwTx}{@render filters(['KEYER','BK-IN'])}
        <small>{t("BK-IN pozwala kluczowi CW uruchomić nadawanie.")}</small>{/if}
        {#if cwMode}{@render filters(['APF','SPOT'])}
        <RadioSlider help="Przesunięcie środka APF" label={t("Przesunięcie środka APF")} caption="Środek APF (offset)" min={-250} max={250} step={10} format={v=>(v>0?'+':'')+v+' Hz'} reading={numericReading('cwApfOffsetHz')} disabled={!controlReady} commit={v=>changeControl('cwApfOffsetHz',v)} />
        <RadioSlider help="PITCH" label="PITCH" caption="PITCH" min={300} max={1050} step={10} format={v=>v+' Hz'} reading={numericReading('cwPitchHz')} disabled={!controlReady} commit={v=>changeControl('cwPitchHz',v)} />


        <label use:controlHelp={"SCAN"}>SCAN <select value={observedControl('cwScan') ?? ''} disabled={!controlReady || observedControl('cwScan')===undefined} onchange={e=>{const target=e.currentTarget.value;e.currentTarget.value=String(observedControl('cwScan')??'');void changeControl('cwScan',target);}}>
          <option value="" disabled>{t('Brak odczytu')}</option>{#each ['OFF','UP','DOWN'] as m}<option>{m}</option>{/each}
        </select></label>
        <button use:controlHelp={"ZIN"} disabled={!controlReady || !onZeroIn || vfoMode!==0} onclick={()=>void runControl(onZeroIn!)}>ZIN</button>{/if}
        {#if cwTx}<details><summary use:controlHelp={"Pamięci tekstowe CW"}>MEM</summary>
          <label use:controlHelp={"Kanał"}>{t("Kanał")} <select bind:value={cwSlot} disabled={controlBusy} onchange={()=>{cwSource=undefined;cwDraft='';}}>{#each [1,2,3,4,5] as n}<option value={n}>CH{n}</option>{/each}</select></label>
          <button use:controlHelp={"Odczytaj"} disabled={!controlReady} onclick={()=>loadCwMessage(false)}>{t("Odczytaj tekst CH")}{cwSlot}</button>
          <label use:controlHelp={"Wiadomość"}>{t("Wiadomość")} <input bind:value={cwDraft} maxlength="50" disabled={controlBusy || cwSource?.epoch!==radio.epoch || cwSource?.slot!==cwSlot}/></label>
          <button use:controlHelp={"Zapisz"} disabled={!controlReady || cwSource?.epoch!==radio.epoch || cwSource?.slot!==cwSlot || cwSource.text===cwDraft} onclick={()=>loadCwMessage(true)}>{t("Zapisz tekst CH")}{cwSlot}</button>
        </details>{/if}
      </fieldset></section>
    {/if}
    {#if controlMessage}<p role="status">{t(controlMessage)}</p>{/if}
    {#if detailed}<details><summary use:controlHelp={"F/M-LIST"}>{t("Pozostałe klawisze F/M-LIST")}</summary>
          <p>{t("W WebDeck moc RF, SQL, MONI, ATT i filtry są na pulpicie. Kanały MCH wybierzesz w Pamięciach. Ustawienia menu CW są w Ustawieniach, w zakładce Menu radia.")}</p>
          <p>{t("Na panelu radia obsłużysz krok 5/10 Hz, CH DIAL, SWEEP, HOME, GRP, DEC/DEL, SQL OFF, MUTE, nagrywanie z manipulatora i odtwarzanie CH1 do CH5 i przypisania SWAP F1 do F4. WebDeck nie obsługuje jeszcze tych klawiszy w tym widoku.")}</p>
          <p>{t("MOX odpowiada ręcznemu przejściu na TX. Funkcje mikrofonowe, przemiennikowe i cyfrowe zależą od emisji.")}</p>
    </details>{/if}
{/snippet}
{#snippet filters(labels:string[])}
  <div class="key-grid">{#each labels as label}
    {@const value=filterValue(label)}
    {@const selected=preampChoices.includes(label) ? value===label : value===true}
    <button use:controlHelp={label} class:chosen={selected} aria-pressed={value===undefined ? undefined : selected} aria-label={value===undefined ? label+' (brak odczytu)' : undefined} disabled={!controlReady || value===undefined} onclick={() => changeFilter(label)}>{label === 'AN' ? 'DNF' : label}{preampChoices.includes(label) || label==='DNR' || label==='NB' ? '' : value===undefined ? ' ?' : selected ? ' ON' : ' OFF'}</button>
  {/each}</div>
{/snippet}
{#snippet level(label:string,caption:string)}
  {@const spec=levels[label]}
  <RadioSlider help={label} {label} {caption} format={value => formatControlValue(label, value)} min={spec.min} max={spec.max}
    reading={toSliderValue(label, numericReading(spec.key))} disabled={!controlReady || (vsqlLevels !== null && (spec.key === 'afGain' || spec.key === 'squelch'))} commit={value => changeControl(spec.key, toCatValue(label, value))} />
{/snippet}
{#snippet dsp(index:number)}
  {@const field=dspFields[index]}
  <RadioSlider help={field.label} label={field.label} caption={index===0 ? 'DNR' : field.label} step={field.step} min={field.min} max={field.max}
    reading={index !== 0 || observedControl('noiseReduction') === true ? numericReading(field.key) : undefined} disabled={!controlReady || (index === 0 && observedControl('noiseReduction') !== true)} commit={value => changeControl(field.key, value)} />
{/snippet}
<div class="console-desk" use:dashboardHelp>
  <aside class="desk-rail desk-left" aria-label="Pasmo i emisja">
    {#if functionPage}<section class="instrument fm-list"><div class="small-heading"><span>F/M-LIST</span><button onclick={()=>functionPage=false}>BACK</button></div>{@render radioFunctions(false)}<button onclick={()=>onopen('settings?section=Radio%20Menu')}>MENU</button></section>{:else}
    <section class="instrument"><div class="vfo-section band-section"><div class="small-heading"><span>BAND</span><div><button class="step" disabled={ftTuning || !controlReady || editingFrequency === undefined} aria-label="Poprzednie pasmo" title={controlTitle} onclick={() => adjacentBand(-1)}>‹</button><button class="step" disabled={ftTuning || !controlReady || editingFrequency === undefined} aria-label={t("Następne pasmo")} title={controlTitle} onclick={() => adjacentBand(1)}>›</button></div></div><div class="band-grid">{#each bands as band}<button class="mode-button" class:observed-mode={editingFrequency!==undefined && bandFor(editingFrequency)===band} disabled={ftTuning || !controlReady} title={editVfo === 'A' ? `Zmień częstotliwość VFO A i tryb dla ${band}. Wymagany RX i VOX OFF.` : `Zmień częstotliwość VFO B dla ${band}, bez zmiany trybu.`} onclick={() => selectBand(band)}>{band}</button>{/each}</div></div></section>
    <section class="instrument"><div class="vfo-section"><div class="small-heading"><span>MODE</span>{#if modeSuggestion}<span class="mode-suggestion-label">{t('Sugerowany tryb')}: {modeSuggestion}</span>{/if}</div><div class="mode-grid">{#each modes as mode}<button class="mode-button" class:suggested-mode={modeSuggestion === mode} class:observed-mode={observedMode === mode} aria-pressed={observedMode === mode} disabled={!controlReady || (!rigMem && (vfoMode !== 0 || editVfo !== 'A'))} use:controlHelp={mode} onclick={() => changeControl('mode', mode)}>{mode}</button>{/each}</div></div></section>
    <section class="instrument"><h2>FT-991A</h2><div class="key-grid">
      <button class:chosen={editVfo==='A'} disabled={controlBusy} onclick={()=>{editVfo='A';frequencyEditing=false}}>{t('Edytuj')} A</button>
      <button class:chosen={editVfo==='B'} disabled={controlBusy} onclick={()=>{editVfo='B';frequencyEditing=false}}>{t('Edytuj')} B</button>
    </div><div class="key-grid"><button onclick={()=>openTool('audio')}>{t('DSP audio RX')}</button>{#if cwMode}<button onclick={()=>onopen('cw')}>{t('Telegrafia CW')}</button>{:else if cwTx}<button onclick={()=>openTool('cw-key')}>{t("Klucz CW")}</button>{/if}</div></section>
    <section class="instrument"><div class="small-heading"><span>{t('RX DSP / FILTR')}</span><button onclick={()=>openTool('filters')}>{t('Filtry radia')}</button></div>{#if adjustableIf}{@render dsp(3)}{/if}{@render filters(manualNotchSupported ? ['NOTCH','AN','CONTOUR'] : ['AN','CONTOUR'])}{#if manualNotchSupported}{@render dsp(1)}{/if}{@render dsp(2)}
      <div class="key-grid"><button use:controlHelp={'Otwiera boczny panel funkcji radia, w tym AGC, NAR i nastawy CW.'} onclick={()=>functionPage=true}>F/M-LIST</button><button use:controlHelp={'Otwiera menu konfiguracji radia z nastawami EX.'} onclick={()=>onopen('settings?section=Radio%20Menu')}>MENU</button></div>
    </section>
    <section class="instrument">{#if fmTones}<h2>{t('FM / PRZEMIENNIK')}</h2><div class="tone-panel"><div class="small-heading"><span>SHIFT: {shiftDirection ?? '--'} / CT: {toneMode ?? '--'}</span></div>{#if panelMode === 'FM'}<div class="shift-row"><div class="segmented"><button aria-pressed={shiftDirection === 'SIMPLEX'} disabled={!controlReady || observedMode !== 'FM' || shiftDirection === undefined} title={controlTitle} onclick={() => void changeControl('shiftDirection', 'SIMPLEX')}>SIMPLEX</button><button aria-pressed={shiftDirection === '-'} disabled={!controlReady || observedMode !== 'FM' || shiftDirection === undefined} title={controlTitle} onclick={() => void changeControl('shiftDirection', '-')}>− DUP</button><button aria-pressed={shiftDirection === '+'} disabled={!controlReady || observedMode !== 'FM' || shiftDirection === undefined} title={controlTitle} onclick={() => void changeControl('shiftDirection', '+')}>+ DUP</button></div><input disabled aria-label={t("Przesunięcie przemiennika")} placeholder="-" /><span>kHz</span></div>{/if}<div class="tone-pair"><label>{t('Tryb tonu')}<select aria-label={t("Tryb tonu")} disabled={!controlReady || toneMode === undefined} value={toneMode ?? ''} onchange={(event) => {
  const selected = event.currentTarget.value;
  event.currentTarget.value = toneMode ?? '';
  void changeControl('toneMode', selected);
}}>{#if toneMode === undefined}<option value="">--</option>{/if}{#each ['OFF', 'TONE', 'TSQL', 'DCS', 'DCS-ENC'] as value}<option {value}>{value}</option>{/each}</select></label><label>CTCSS<select aria-label={t("Częstotliwość CTCSS")} disabled={!controlReady || ctcssHz === undefined} value={ctcssHz?.toFixed(1) ?? ''} onchange={(event) => {
  const hz = Number(event.currentTarget.value);
  event.currentTarget.value = ctcssHz?.toFixed(1) ?? '';
  void changeControl('ctcssHz', hz);
}}>{#if ctcssHz === undefined}<option value="">--</option>{/if}{#each CTCSS_TONES_HZ as hz}<option value={hz.toFixed(1)}>{hz.toFixed(1)} Hz</option>{/each}</select></label><label>CTCSS RX<select disabled aria-label={t("CTCSS odbioru")} title={unavailable}><option>{ctcssValue('rx')}</option></select></label></div><label class="dcs-label">DCS<div class="dcs-row"><select disabled={!controlReady || dcsCode === undefined} aria-label="Kod DCS" title={controlTitle} value={dcsCode ?? ''} onchange={(event) => {
  const code = event.currentTarget.value;
  event.currentTarget.value = dcsCode ?? '';
  void changeControl('dcsCode', code);
}}>{#if dcsCode === undefined}<option value="">--</option>{/if}{#each DCS_CODES as code}<option value={code}>{code}</option>{/each}</select></div></label></div>{/if}<div class="clar-row"><span>CLAR</span><button class="chip" aria-pressed={ritEnabled === true} disabled={!controlReady || ritEnabled === undefined} title={controlTitle} onclick={() => toggleControl('ritEnabled')}>RIT {ritEnabled === undefined ? '--' : ritEnabled ? 'ON' : 'OFF'}</button><button class="chip" aria-pressed={xitEnabled === true} disabled={!controlReady || xitEnabled === undefined} title={controlTitle} onclick={() => toggleControl('xitEnabled')}>XIT {xitEnabled === undefined ? '--' : xitEnabled ? 'ON' : 'OFF'}</button><input disabled aria-label="Clarifier Hz" value={clarifierHz === undefined ? '' : String(clarifierHz)} placeholder="-" /><span>Hz</span><button class="bare" disabled title={unavailable}>SET</button><button class="bare" disabled title={unavailable}>CLR</button></div></section>
    <section class="instrument memory-shortcuts"><h2>{t('PAMIĘĆ')}</h2><div class="key-grid"><button onclick={()=>onopen('memory')}>MEM</button>{#each [1,2,3,4,5,6] as n}<button disabled={!controlReady || !rigMem || !memChannels.some(channel=>channel.number===n)} onclick={()=>void runControl(()=>onposition(n))}>M{n}</button>{/each}</div></section>

    <section class="instrument logbook-shortcut"><h2>{t('QSO / NAGRANIA')}</h2><div class="key-grid"><button onclick={()=>onopen('logbook')}>{t('Dziennik QSO')}</button></div></section>
  {/if}
  </aside>
  <div class="desk-center">

    <section class="dash-card vfo-card" aria-label={t("Częstotliwości VFO")}>
      <header class="card-heading vfo-heading">
        <h2>{vfoMode === undefined ? 'RX: ' + t('nieustalony') : rigMem ? t("Pamięć RX") : 'RX: VFO'}</h2><span>{vfoModeLabel}{memoryChannel === undefined ? '' : ' ' + String(memoryChannel).padStart(3, '0')}</span><span>{observedMode ?? t('Tryb nieustalony')}</span>
        <div class="heading-spacer"></div>
        <div class="segmented">
          <button type="button" class:chosen={vfoMode === 0} aria-pressed={vfoMode === 0} disabled={!controlReady || !rigMem} onclick={() => void runControl(() => onposition())}>VFO</button>
          <button type="button" class:chosen={rigMem} aria-pressed={rigMem} disabled={!controlReady || vfoMode !== 0} onclick={() => void runControl(() => onposition('mem'))}>MEM</button>
        </div>
        <span class="tx-vfo-reading">TX: {current(radio.txVfo) === undefined ? t('nieustalony') : 'VFO ' + current(radio.txVfo)}</span>
        <div class="vfo-edit-controls" inert={rigMem} style:visibility={rigMem ? 'hidden' : 'visible'}>
          <span class="edit-label">{t('Edytuj')}</span>
          <div class="segmented"><button class:chosen={editVfo === 'A'} aria-pressed={editVfo === 'A'} disabled={controlBusy} title={t("Wybierz VFO A do edycji")} onclick={() => { editVfo = 'A'; frequencyEditing = false; }}>A</button><button class:chosen={editVfo === 'B'} aria-pressed={editVfo === 'B'} disabled={controlBusy} title={t("Wybierz VFO B do edycji częstotliwości")} onclick={() => { editVfo = 'B'; frequencyEditing = false; }}>B</button></div>
        </div>
      </header>
      <div class="card-body vfo-body" class:memory-layout={rigMem} style:--vfo-content-height={vfoContentHeight ? vfoContentHeight + 'px' : undefined}>
        <div class="vfo-main">
          {#if rigMem}
            <div class="frequency" class:reading-live={memoryFrequency !== undefined}>{frequency(memoryFrequency)}</div>
            <div class="frequency-meta"><span>Hz</span></div>
            <div class="dash-current-memory" aria-label={t("Aktualny kanał pamięci")} aria-live="polite">
              <b class="memory-number">MEM {memoryChannel === undefined ? '?' : String(memoryChannel).padStart(3, '0')}</b> <strong>{memoryName || (radio.memories.status === 'reading' ? 'Odczytywanie nazwy…' : t("Nazwa kanału niedostępna"))}</strong>
            </div>
            <div class="memory-count">
              {#if memSearch.trim()}
                {#if filteredPosition}
                  W filtrze <strong>{filteredPosition} z {memListChannels.length}</strong>
                {:else if memListChannels.length}
                  {t("Kanał poza filtrem · Pasujące:")} <strong>{memListChannels.length}</strong>
                {:else}
                  {t("Brak wyników")}
                {/if}
                · {memoryBankRead ? t("Wszystkie") : t("Dotąd odczytane")}: <strong>{memChannels.length}</strong>
              {:else if memoryBankRead && memoryPosition}
                {t("Kanał")} <strong>{memoryPosition} z {memChannels.length}</strong>
              {:else if memoryBankRead}
                {t("Liczba odczytanych kanałów:")} <strong>{memChannels.length}</strong>
              {:else if radio.memories.status === 'cached'}
                {t("Z poprzedniego odczytu:")} <strong>{memChannels.length}</strong>
              {:else if radio.memories.status === 'error'}
                {t("Odczyt nieudany · kanały na liście:")} <strong>{memChannels.length}</strong>
              {:else if radio.memories.status === 'cancelled'}
                {t("Odczyt przerwany:")} <strong>{radio.memories.completed}/{radio.memories.total}</strong> {t("· kanały na liście:")} {memChannels.length}
              {:else}
                {t("Kanały na liście:")} <strong>{memChannels.length}</strong>
              {/if}
            </div>
            <div class="frequency-actions">
              <button class="step" disabled={!canStepMemory} aria-label={t("Następny zapisany kanał")} onclick={() => tune(1)}>⌄</button>
              <button class="step" disabled={!canStepMemory} aria-label={t("Poprzedni zapisany kanał")} onclick={() => tune(-1)}>⌃</button>
              <button type="button" onclick={() => onopen('memory')}>{t('Lista kanałów')}</button>
            </div>
          {:else}
            <div bind:offsetHeight={vfoContentHeight}>
              <div class="dash-vfo-pair">
                {#each (['A', 'B'] as const) as vfo}
                  {@const hz = vfo === 'A' ? frequencyA : frequencyB}
                  <div class="dash-vfo-readout">
                    <span class="vfo-badge" title={t("VFO A i B przechowują dwie częstotliwości. W trybie split możesz słuchać na A i nadawać na B.")}>VFO {vfo}{editVfo === vfo ? ' · ' + t('Edytujesz') : ''}{vfoMode === 0 && current(radio.txVfo) === vfo ? ' · TX' : ''}</span>
                    <div class="dash-vfo-value"><VfoDigits {vfo} {hz} enabled={controlReady && vfoMode === 0} busy={controlBusy}
                      editing={frequencyEditing && editVfo === vfo} onedit={() => beginFrequencyEdit(vfo)}
                      oncancel={() => frequencyEditing = false} onsubmit={submitFrequency}
                      onchange={(value) => { frequencyEditing = false; void changeControl(vfo === 'A' ? 'frequencyA' : 'frequencyB', value); }} /><small>Hz</small></div><VfoBandScale {hz} {vfo} epoch={radio.epoch} disabled={!controlReady || vfoMode !== 0 || hz === undefined} onchange={value => tuneBandScale(vfo, value)} />
                  </div>
                {/each}
              </div>
            <div class="frequency-meta"><span>Hz</span><span>{frequencyEditing ? t('Enter zatwierdza, Esc anuluje') : editingFrequency === undefined ? t('Brak bieżącego odczytu') : t('Kliknij częstotliwość, aby ją wpisać')}</span></div>
            <div class="frequency-actions">{#if frequencyEditing}
              <button disabled={!controlReady} type="submit" form={`frequency-editor-${editVfo}`}>{t('Ustaw Hz')}</button>
              <button type="button" disabled={controlBusy} onclick={() => frequencyEditing = false}>{t('Anuluj')}</button>
            {/if}<button class="step" disabled={!controlReady || vfoMode !== 0 || editingFrequency === undefined} aria-label={t("Częstotliwość: zmniejsz")} title={controlTitle} onclick={() => tune(-1)}>⌄</button><button class="step" disabled={!controlReady || vfoMode !== 0 || editingFrequency === undefined} aria-label={t("Częstotliwość: zwiększ")} title={controlTitle} onclick={() => tune(1)}>⌃</button><select aria-label={t("Krok strojenia")} bind:value={tuningStep} disabled={controlBusy || vfoMode !== 0}>{#each [1, 10, 100, 500, 1000, 5000, 6250, 10000, 12500, 25000, 100000] as step}<option value={step}>{step < 1000 ? `${step} Hz` : `${step / 1000} kHz`}</option>{/each}</select><button class="step" disabled aria-label={t("Zapisz częstotliwość w pamięci")} title={unavailable}>☆</button></div>
            </div>
          {/if}
        </div>
        {#if rigMem}
          <div class="dash-mem-col">
            <input type="search" aria-label={t("Szukaj kanałów pamięci")} placeholder={t("Szukaj kanałów")} bind:value={memSearch} />
            <div class="dash-mem-list" bind:this={memoryList} role="group" aria-label={t("Kanały pamięci")}>
              {#each memListChannels as channel (channel.number)}
                <button type="button" class="dash-mem-list-row" class:active={channel.number === memoryChannel}
                  aria-current={channel.number === memoryChannel ? 'true' : undefined}
                  disabled={!controlReady} onclick={() => void runControl(() => onposition(channel.number))}>
                  <span>{String(channel.number).padStart(3, '0')}</span>
                  <strong>{channel.name || '(bez nazwy)'}</strong>
                  <span>{channel.frequencyHz === undefined ? '' : frequency(channel.frequencyHz)}</span>
                </button>
              {:else}
                <p class="dash-mem-empty">{radio.memories.status === 'reading' ? t("Odczytywanie kanałów…") :
                  memSearch.trim() ? t("Brak pasujących kanałów.") : t("Brak odczytanych kanałów.")}</p>
              {/each}
            </div>
            {#if radio.memories.status === 'reading'}<small>{t("Odczyt")} {radio.memories.completed}/{radio.memories.total}</small>
            {:else}<button type="button" disabled={!canRequestMemoryRead} onclick={() => void loadMemoryBank()}>{t("Odczytaj kanały")}</button>{/if}
            {#if memError || radio.memories.error}<small role="status">{memError || radio.memories.error}</small>{/if}
          </div>

        {/if}
      </div>
    </section>
    <section class="instrument meter-panel"><ConsoleMeter openSwr={() => onopen('swr')} {radio} {now} units={sMeterUnits} over={sMeter===undefined?undefined:rawSMeterToDbOverS9(sMeter)} peak={sMeterPeak} power={txState===true?powerWatts:undefined} swr={txState===true?swrRatio:txState===false&&rememberedSwrRaw!==undefined?displayedSwr(rememberedSwrRaw):undefined} swrNote={txState===false&&rememberedSwrRaw!==undefined?'Ostatni pomiar SWR · '+readingAge(radio.lastSwrRaw):''} alc={txState===true?alcPercent:undefined}/></section>
    <nav aria-label={t("Narzędzia konsoli")} class="desk-commands">
      {#if !dataMode || panelMode === 'DATA-FM'}<button class="log-contact" aria-haspopup="dialog" onclick={()=>openTool('qso')}>{t('Loguj QSO')}</button>{/if}
      <button disabled={!controlReady || vfoMode!==0 || editingFrequency===undefined} onclick={()=>tune(-1)}>−</button><button disabled={!controlReady || vfoMode!==0 || editingFrequency===undefined} onclick={()=>tune(1)}>＋</button>
      {#each ['A/B','A=B','C.S.P.','SPLIT','VOX'] as name}{#if name==='VOX'}{#if canOfferVox || stopVoxNeeded}<button aria-haspopup="dialog" onclick={()=>openTool('vox')}>{name}</button>{/if}{:else}<button disabled title={unavailable}>{name}</button>{/if}{/each}
      <button onclick={()=>onopen('memory')}>MEM</button><button onclick={()=>openTool('audio')}>{t('DSP audio RX')}</button>
      {#if rttyAvailable && !nativeRtty}<button aria-pressed={rttyOpen} onclick={()=>rttyOpen=!rttyOpen}>Terminal RTTY</button>{/if}
      {#if txMode === 'DATA-U' && panelMode !== 'DATA-U'}<button onclick={()=>onopen('data')}>TX FT4 / FT8</button>{/if}
      {#if cwMode && controlMessage}<span class="cw-control-message" role="status" title={t(controlMessage)}>{t(controlMessage)}</span>{/if}
      {#if !cwMode && !dataMode}<button class="dx-key" class:chosen={dxOpen} aria-pressed={dxOpen} onclick={()=>dxOpen=!dxOpen}>{t('Klaster DX')}</button>{/if}
    </nav>
    {#if (nativeRtty || (rttyAvailable && rttyOpen)) && rttyPanel}
      <section class="mode-workspace rtty-workspace" aria-label="Stanowisko RTTY">{@render rttyPanel()}</section>
    {:else if dataMode}
      {#if panelMode === 'DATA-FM'}
        <section class="instrument"><h2>DATA-FM</h2><p>{t("Dekoder pakietowy jest niedostępny w tym widoku.")}</p></section>
      {:else}
        <FtReceiver bandBusy={controlBusy || radio.settingBusy} tuneOnSelect={panelMode === 'DATA-U'} bind:activity={dataActivity} bind:mode={ftMode} {armFt} {ftContext} {ftDialHz} rxAllowed={panelMode === 'DATA-U' || (txVfo === 'A' && panelMode === 'DATA-L')} sendFt={txMode === 'DATA-U' ? sendFt : undefined} {stopFt} {tuneFt} subscribe={rxSubscribe} running={panelMode === 'DATA-U' && !!rxSubscribe && audioState?.status === 'running' && (txState === false || ftTransmitting)} openAudio={()=>onopen('audio')}/>
      {/if}
    {:else if dxOpen && !cwMode}
      <section class="instrument cluster-view"><header><h2>KLASTER DX</h2><span>{t("Brak źródła spotów")}</span><button onclick={()=>dxOpen=false}>Ukryj</button></header>
        <p>{t("Spoty DX wskazują znak stacji, częstotliwość i czas zgłoszenia. Ta wersja nie pobiera zgłoszeń.")}</p>
      </section>
    {:else if cwMode && cwPanel}
      <section class="mode-workspace" aria-label="Stanowisko CW">
        {#key panelMode}{@render cwPanel(true,cwTx)}{/key}
      </section>
    {:else}
      <div class="scope-quads">
        <section class="instrument plot-card"><header><h2>AF-FFT</h2><button class:chosen={fftBars} onclick={()=>fftBars=true}>{t('Słupki')}</button><button class:chosen={!fftBars} onclick={()=>fftBars=false}>{t('Linia')}</button><label>SENS<input aria-label={t("Czułość widma")} type="range" min=".25" max="2" step=".05" bind:value={fftGain}/></label><button onclick={()=>onopen('audio')}>{t('Tory audio')}</button></header><ConsoleScope kind="fft" bars={fftBars} gain={fftGain} active={audioState?.status==='running'} {getAnalyser}/></section>
        <section class="instrument plot-card"><header><h2>{t('OSCYLOSKOP')}</h2><label>TIME<select bind:value={timeMs}>{#each [5,10,20,40] as n}<option value={n}>{n} ms</option>{/each}</select></label><label>GAIN<select bind:value={scopeGain}>{#each [1,2,4] as n}<option value={n}>{n}x</option>{/each}</select></label><small>USB RX</small></header><ConsoleScope kind="scope" gain={scopeGain} {timeMs} active={audioState?.status==='running'} {getAnalyser}/></section>
        <section class="instrument plot-card"><header><h2>{t('WODOSPAD AUDIO')}</h2><button onclick={()=>openTool('audio')}>{t('Pasmo RX')}</button><button class="chosen" onclick={()=>onopen('audio')}>Audio</button></header><ConsoleScope kind="waterfall" active={audioState?.status==='running'} {getAnalyser}/></section>
        <PropagationPanel />
      </div>
    {/if}
    {#if controlMessage && !cwMode}<p role="status" class:control-error={controlFailed}>{t(controlMessage)}</p>{/if}
  </div>
  <aside class="desk-rail desk-right" aria-label="Regulatory odbiornika i nadajnika">
    <section class="instrument">{@render level('AF GAIN','AF')}{@render level('RF POWER',t('Moc TX (W)'))}{@render level('RF GAIN','RF')}{@render level('SQUELCH','SQL')}
      {#if cwMode && vsqlLevels}
        <button disabled={!controlReady} onclick={() => setVsqlEnabled(false)}>{t("Przywróć AF i SQL radia")}</button>
      {/if}
      <div class="vsql-control">
          <div class="vsql-heading"><strong>Virtual SQL</strong><span class="chip vsql-state" class:vsql-open={audioState?.status === 'running' && vsqlEnabled && (vsqlOpen || vsqlThreshold === 0)} class:vsql-muted={audioState?.status === 'running' && vsqlEnabled && vsqlThreshold !== 0 && !vsqlOpen} role="status" aria-live="polite" aria-atomic="true" aria-label={`Stan VSQL: ${vsqlStatus}`} title={vsqlStatusTitle}><span class="chip-dot"></span>{vsqlStatus}</span></div>
          <div class="chip-row vsql-modes">
            <button class="chip" class:control-observed={vsqlEnabled} aria-pressed={vsqlEnabled} aria-label="VSQL ON" disabled={cwMode || !vsqlCanEnable || vsqlEnabled} title={t("Wycisza głośnik radia (AF 0), otwiera SQL (0) i filtruje odsłuch USB.")} onclick={() => setVsqlEnabled(true)}><span class="chip-dot"></span>ON</button>
            <button class="chip" class:control-observed={vsqlPhase === 'off'} aria-pressed={vsqlPhase === 'off'} aria-label="VSQL OFF" disabled={(vsqlPhase === 'off' && !vsqlLevels) || (vsqlLevels !== null && !controlReady)} title={t("Przywraca wcześniejsze nastawy SQL i AF w tej sesji oraz wyłącza bramkę odsłuchu.")} onclick={() => setVsqlEnabled(false)}><span class="chip-dot"></span>OFF</button>
          </div>
          <label class="vsql-threshold"><span>{t('Próg VSQL')}</span><select disabled={cwMode} bind:value={vsqlThreshold} aria-label={t("Próg VSQL")}><option value={0}>0 · {t('Ciągłe odszumianie')}</option>{#each ['Słabe sygnały','Czuły','Standard','Selektywny','Silne sygnały'] as label,i}<option value={i+1}>{i+1} · {t(label)}</option>{/each}</select></label>
          {#if vsqlError}<small role="status">{t(vsqlError)}</small>{/if}
        </div>
<h2>IPO / AMP</h2>{@render filters([...preampChoices,'ATT'])}<h2>{t('Redukcja zakłóceń')}</h2>{@render filters(['DNR','NB'])}{@render dsp(0)}</section>
    <section class="instrument">{#if showMicGain}{@render level('MIC GAIN','MIC')}{/if}{#if ssbTx}{@render level('PROC LEVEL','PROC')}{/if}
      {#if monitorTx}{@render level('MONITOR','TX MONITOR')}<div class="chip-row control-top"><button class="chip" class:control-observed={observedControl('monitorEnabled') === true} disabled={!controlReady || observedControl('monitorEnabled') === undefined} title={current(radio.monitorEnabled) === undefined ? controlTitle : t("Monitor TX radia: odsłuch własnego sygnału podczas nadawania. Nie steruje bramką VSQL RX.")} onclick={() => toggleControl('monitorEnabled')}><span class="chip-dot"></span>TX MONITOR: {current(radio.monitorEnabled) === undefined ? '--' : current(radio.monitorEnabled) ? 'ON' : 'OFF'}</button></div>{/if}
      {#if cwTx}<RadioSlider help="SPEED" label="SPEED" caption={t('Tempo CW')} min={4} max={60} reading={numericReading('cwSpeed')} format={v=>v+' WPM'} disabled={!controlReady} commit={v=>changeControl('cwSpeed',v)}/>{/if}</section>
    <section class="instrument"><h2>ATU</h2><div class="key-grid"><button disabled title={txUnavailable}>{t('WŁ.')}</button><button disabled title={txUnavailable}>{t('WYŁ.')}</button></div><button class="full-key" disabled title={txUnavailable}>TUNE</button></section>

    <section class="dash-card transmit-card" aria-label={t("Nadawanie")}>
      <header class="card-heading"><h2>{t('NADAWANIE')}</h2><span class="lock-label">{t('RĘCZNE PTT')}</span></header>
      <div class="card-body"><ManualPtt cwMode={cwMode || cwTx} {radio} {now} blocked={controlBusy} {txSource} {voiceReady} onstart={onstartmanualtx} onstop={onstopmanualtx} />{#if radio.manualTx.phase==='idle' && (pttBlock||controlBusy)}<small>{pttBlock||t("Trwa obsługa radia.")}</small>{/if}{#if fileMode || canConnectFile || fileActive}<TxFilePanel showTransmit={fileMode || fileActive} onstart={onstartfile} onstop={onstopfile} enabled={fileEnabled} active={fileActive} progress={fileProgress} blockedReason={fileBlockReason||pttBlock||(radio.semiRev?'Zakończ odsłuch wejścia przemiennika.':'Trwa inna operacja radia.')} onconnect={canConnectFile&&onconnectfile ? ()=>{if(canConnectFile)return onconnectfile?.();} : undefined} transmitting={fileActive && radio.manualTx.phase==='on'}/>{/if}</div>
    </section>
    <p class="cat-meta">CAT · {lastResponseFresh?t('bieżący odczyt'):t('Brak bieżącego odczytu')}</p>
  </aside>
    {#if recordingActive}
    <div class="mobile-recording-actions" aria-label={t("Szybkie sterowanie nagrywaniem QSO")}>
      <span class:paused={recordingPaused} class="mobile-recording-state">{recordingPaused ? 'PAUZA' : 'REC'}</span>
      <button type="button" class="mobile-pause" onclick={() => requestRecordingAction('pause')}>{recordingPaused ? t("Wznów") : 'Pauza'}</button>
      <button type="button" class="mobile-stop" onclick={() => requestRecordingAction('stop')}>Stop</button>
    </div>
  {/if}
</div>
<dialog use:dashboardHelp aria-labelledby="desk-tool-title" class:qso-dialog={tool === 'qso'} class="desk-tool" bind:this={dialog} onclose={() => {
  toolOpen = false;
  if (tool === 'qso' && !recordingActive && !contactHasRecording && !callsign.trim()) contact = undefined;
}}><header><h2 id="desk-tool-title">{tool==='audio'?'Procesor audio RX':tool==='filters'?'Filtry odbiornika FT-991A':tool==='vox'?'Natywny VOX':tool==='cw-key'?t("Klucz CW"):'Loguj QSO'}</h2><button onclick={()=>dialog.close()}>{t('Zamknij')}</button></header>
  {#if tool==='cw-key' && toolOpen && cwPanel && cwTx}{@render cwPanel(false,true)}{/if}
  {#if tool==='vox'}<NativeVoxControls {radio} {now} available={canOfferVox} busy={controlBusy||radio.settingBusy===true} onarm={onarmvox} onstop={onstopvox}/>{/if}
  {#if tool === 'filters'}
    {@render radioFunctions(true)}
    <RadioFilterPanel {adjustableIf} {manualNotchSupported} read={observedControl} write={changeControl} ready={controlReady} status={t(controlMessage)} reason={controlTitle}/>
  {/if}
  <div hidden={tool!=='audio'}><section class="dash-card scope-card" aria-label="Widmo audio">
      <header class="card-heading"><h2>AUDIO</h2><span>0-4 kHz · RX audio {audioState?.status === 'running' ? t("AKTYWNE") : t("WYŁĄCZONE")}</span><div class="heading-spacer"></div><button class="bare" onclick={() => {dialog.close();onopen('audio');}}>{audioState?.status === 'running' ? 'Ustawienia audio →' : t("Skonfiguruj odbiór USB →")}</button></header>
      <div class="card-body scope-body"><div class="audio-strip" aria-label="Szybkie ustawienia audio">
          <button class="audio-open" type="button" onclick={() => {dialog.close();onopen('audio');}} title={t("Otwórz ustawienia torów audio")}>AUDIO</button>
          <span class="audio-volume-label">{t("ODSŁUCH")}</span>
          <button class="step" type="button" disabled={!onvolume || !audioState || audioState.volume <= 0} aria-label={t("Odsłuch: ciszej")} onclick={() => onvolume?.(Math.max(0, (audioState?.volume ?? 0) - 5))}>−</button>
          <output class="strip-value">{audioState ? `${audioState.volume}%` : '--'}</output>
          <button class="step" type="button" disabled={!onvolume || !audioState || audioState.volume >= 100} aria-label={t("Odsłuch: głośniej")} onclick={() => onvolume?.(Math.min(100, (audioState?.volume ?? 0) + 5))}>+</button>
        </div><div class="scope-toolbar"><div class="segmented"><button class="chosen" aria-pressed="true" title="Widmo audio odbiornika">AF</button><button disabled title={t("Brak strumienia IQ. Ten wykres przedstawia wyłącznie audio odbiornika.")}>RF BAND</button></div><div class="segmented">{#each ['SPECTRUM', 'WATERFALL', 'BOTH'] as display}<button class:chosen={scopeDisplay === display} aria-pressed={scopeDisplay === display} onclick={() => scopeDisplay = display}>{display}</button>{/each}</div></div>
        <div class="rx-workbench" aria-label={t("Ustawienia poprawy odsłuchu RX")}>
          <button onclick={()=>openTool('filters')}>{t("Strojenie filtrów radia")}</button>
          <div class="workbench-profile">
            <label class="profile-mode">{t("TRYB")}<select disabled={cwMode} aria-label={t("Tryb profilu audio RX")} bind:value={rxMode} onchange={()=>selectRxPreset(rxPreset ?? 'VOICE')}><option value="SSB">SSB</option><option value="FM">FM</option></select></label>
            <div class="preset-group"><span class="control-caption">{rxPreset ? 'PRESET' : t("WŁASNE PASMO")}</span><div class="preset-buttons" role="group" aria-label="Presety audio RX">{#each [{value:'VOICE',label:'Mowa'},{value:'WEAK',label:'Słaby sygnał'},{value:'CLEAN',label:'Czysty odsłuch'}] as item}<button disabled={cwMode} class:chosen={rxPreset===item.value} aria-pressed={rxPreset===item.value} onclick={()=>selectRxPreset(item.value as RxWorkbenchPreset)}>{item.label}</button>{/each}</div></div>
          </div>
          <div class="workbench-level">
            <label class="gain-control"><span class="control-caption">WZMOCNIENIE</span><strong>{rxGain}%</strong><input aria-label="Wzmocnienie audio RX" type="range" min="0" max="200" step="1" value={rxGain} oninput={event=>{rxGain=Number(event.currentTarget.value);applyRxWorkbench();}}/></label>
            <label>Odszumianie mowy<select disabled={cwMode} aria-label="Odszumianie mowy" value={speechMode} onchange={event => { selectSpeechMode(event.currentTarget.value as SpeechEnhancementMode); event.currentTarget.value = speechMode; }}>
              <option value="off">{t("Wyłączone")}</option><option value="normal">Umiarkowane</option><option value="strong">Silne</option>
            </select></label>
            <label><input type="checkbox" disabled={cwMode} bind:checked={autoNotch}/> Automatyczne usuwanie pisku</label>
            <label><input type="checkbox" bind:checked={manualNotch}/> {t("Ręczny notch")}</label>
            <label>Notch {notchHz} Hz<input aria-label={t("Częstotliwość notch RX")} type="range" min="100" max="3800" step="10" disabled={!manualNotch} bind:value={notchHz}/></label>
            {#if speechError}<span role="alert">{t(speechError)}</span>{/if}
            <label class="limiter"><input aria-label={t("Limiter odsłuchu RX")} type="checkbox" bind:checked={rxLimiter} onchange={applyRxWorkbench}/><span>LIMITER</span><small>{t("Miękkie ograniczenie pików")}</small></label>
          </div>
        </div>
        <RxAudioScope active={toolOpen && tool==='audio' && audioState?.status === 'running'} {getAnalyser} display={scopeDisplay} band={rxBand} maximumHz={rxMaximumHz} onband={changeRxBand} />
      </div>
    </section>
</div><div hidden={tool!=='qso'}><section class="dash-card qso-card" aria-label="QSO i nagrania">
      <div class="card-body">
        <form id="quick-qso-form" onsubmit={event => {event.preventDefault(); void saveQsoNow();}} novalidate>
          <div class="qso-fields">
            <label>Znak korespondenta<input bind:this={callsignField} aria-label="Znak korespondenta" value={callsign} oninput={typeCall} onblur={() => void showHistory()} disabled={contactSaved} placeholder="SP0XYZ" autocomplete="off" autocapitalize="characters" maxlength="20" required /></label>
            <label>RST nadany<input aria-label={t("Raport nadany")} bind:value={sentReport} disabled={contactSaved} maxlength="10" /></label>
            <label>RST odebrany<input aria-label={t("Raport odebrany")} bind:value={receivedReport} disabled={contactSaved} maxlength="10" /></label>
          </div>
        </form>
        <button type="button" disabled={audioState?.status !== 'running' || !onreplay} onclick={()=>{
          replayError='';
          try { onreplay?.(); } catch(error) { replayError=error instanceof Error ? error.message : 'Błąd odsłuchu.'; }
        }}>{audioState?.replaying ? t("Zatrzymaj powtórkę RX") : t("Odsłuchaj ostatnie 10 s RX")}</button>
        {#if replayError}<small role="status">{t(replayError)}</small>{/if}
        <div class="qso-record"><RecordingWorkspace rxSubscribe={audioState?.status === 'running' ? rxSubscribe : undefined} txSubscribe={txSource === 'usb' && voiceReady ? txSubscribe : undefined} {qsoOptions} bind:qsoId={recordingQsoId} bind:active={recordingActive} bind:paused={recordingPaused} actionRequestId={recordingAction.id} actionRequest={recordingAction.action} {onRecordingChange}
          preRollAnchor={contact?.startedAt} onContext={() => ({ frequencyHz: contact?.frequencyHz, mode: contact?.mode })}
          onComplete={saveRecordingQso}>
          {#snippet leadingActions()}
            {#if contactSaved && !recordingActive}
              <button type="button" onclick={() => {beginContact(); void tick().then(() => callsignField.focus());}}>{t('Nowe QSO')}</button>
            {:else}
              <button type="submit" form="quick-qso-form" class="open-logbook" disabled={qsoSaving || contactSaved || recordingActive}>{qsoSaving ? 'Zapisywanie...' : t("Zapisz QSO")}</button>
            {/if}
            <button type="button" onclick={() => {dialog.close();onopen('logbook');}}>{t('Otwórz dziennik')}</button>
          {/snippet}
          {#snippet contactDetails()}
          <nav class="station-profiles" aria-label="Profile stacji">
            <span>Profile stacji</span>
            {#each stationDirectories as directory}
              {#if canLookup}
                <a href={directory.url + encodeURIComponent(lookupCall)} target="_blank" rel="noopener noreferrer" aria-label={directory.name + ' · ' + lookupCall + ' (nowa karta)'}>{directory.name} ↗</a>
              {:else}
                <span class="unavailable">{directory.name} ↗</span>
              {/if}
            {/each}
          </nav>
          {#if historyCall && historyCall === lookupCall}
            <div class="qso-history">
              <table>
                <caption>{t("Wcześniejsze łączności z")} {historyCall}</caption>
                <thead><tr><th>Data UTC</th><th>Pasmo (m)</th><th>{t("Częst. (MHz)")}</th><th>Modulacja</th></tr></thead>
                <tbody>
                  {#each historyRows as q (q.id)}
                    <tr><td>{q.date}</td><td>{q.band || '-'}</td><td>{(q.frequencyMHz ?? q.rxFrequencyMHz)?.toFixed(6) ?? '-'}</td><td>{q.mode || '-'}</td></tr>
                  {:else}
                    <tr><td colspan="4">{historyError || t("Brak wcześniejszych łączności.")}</td></tr>
                  {/each}
                </tbody>
              </table>
            </div>
          {/if}
          {#if contact}
            <dl class="qso-readings">
              <div><dt>{t("Początek UTC")}</dt><dd>{new Date(contact.startedAt).toISOString().slice(0,16).replace('T',' ')}</dd></div>
              <div><dt>{t("Częstotliwość RX")}</dt><dd>{contact.rxHz ? (contact.rxHz/1e6).toFixed(6)+' MHz' : t('Brak odczytu')}</dd></div>
              <div><dt>{t("Częstotliwość TX")}</dt><dd>{contact.frequencyHz ? (contact.frequencyHz/1e6).toFixed(6)+' MHz' : t('Brak odczytu')}</dd></div>
              <div><dt>Pasmo / emisja TX</dt><dd>{(contact.frequencyHz && bandFor(contact.frequencyHz)) || '?'} / {contact.mode || '?'}</dd></div>
              <div><dt>S-metr RX</dt><dd>{contact.sRaw === undefined ? t('Brak odczytu') : 'S'+rawSMeterToUnits(contact.sRaw)+(contact.sRaw>130?' +'+Math.round(rawSMeterToDbOverS9(contact.sRaw))+' dB':'')}</dd></div>
              <div><dt>Moc TX (nastawa)</dt><dd>{contact.powerW === undefined ? t('Brak odczytu') : contact.powerW+' W'}</dd></div>
            </dl>
          {/if}
          {/snippet}
        </RecordingWorkspace></div>
        {#if qsoNotice}<p role="status">{t(qsoNotice)}</p>{/if}

        {#if qsoError}<p class="qso-hint qso-error" role="alert">{t(qsoError)}</p>{/if}
      </div>
    </section>
</div>
</dialog>
