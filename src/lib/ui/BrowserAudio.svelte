<script lang="ts">
  import {t} from '../i18n/language.svelte';
  import { outputPicker } from '../audio/media-output';
  import { isNamedAudioOutput, isRadioCodec, suggestedAudioRoutes } from '../audio/radio-codec';
  import { onDestroy, onMount } from 'svelte';
  import { readDevicePreference, saveDevicePreference } from '../platform/device-preferences';
  import { bufferChoices, preRollSeconds, setPreRollSeconds } from '../features/recording/pre-roll';
  import Button from './SettingsButton.svelte';
  import Icon from './Icon.svelte';
  import type { BrowserAudioController, BrowserAudioSnapshot } from '../audio/browser-audio';
  let { controller, state: audio, audioSetup = false }: {controller:BrowserAudioController|null;state:BrowserAudioSnapshot;audioSetup?:boolean}=$props();
  let input=$state('');
  let output=$state('');
  let localError=$state('');
  let enumerating=$state(false);
  let canPickOutput=$state(false);
  
  let alive=true;
  const discovery = new AbortController();
  onMount(() => {
    canPickOutput = Boolean(outputPicker());
    input = readDevicePreference('rx.input');
    output = readDevicePreference('rx.output');
    void list();
  });
  onDestroy(()=>{alive=false;discovery.abort();});
  $effect(()=>{if(audio.status === 'running'){input=audio.inputDeviceId;output=audio.outputDeviceId;}});
  const busy=$derived(audio.status==='starting'||audio.status==='running');
  const inputs=$derived(audio.devices.filter(device=>device.kind==='audioinput'));
  const outputs=$derived(audio.devices.filter(device=>device.kind==='audiooutput' && !isRadioCodec(device)));
  const radioInputs=$derived(inputs.filter(device=>isRadioCodec(device)));
  $effect(() => {
    if (audioSetup && !busy && !outputs.some(device => device.deviceId === output && device.label)) {
      output = suggestedAudioRoutes(audio.devices, input).monitor;
    }
    if (!busy && !inputs.some(device => device.deviceId === input && device.label)) {
      input = radioInputs.length === 1 ? radioInputs[0].deviceId : '';
    }
  });
  const selectionReady = $derived(inputs.some(device => device.label && device.deviceId === input) &&
    outputs.some(device => device.label && device.deviceId === output));
  const statusText=$derived(audio.status==='running'?t('RX WŁ.'):audio.status==='starting'?t('Uruchamianie RX'):audio.status==='error'?t('Audio zatrzymane: błąd'):t('RX WYŁ.'));
  async function list(requestPermission = false) {
    if(!controller || enumerating)return;
    enumerating=true;localError='';
    try {
      if (requestPermission) await controller.discoverDevices(discovery.signal);
      else await controller.enumerateDevices();
    } catch(error){if(alive)localError=error instanceof Error?error.message:t('Nie udało się pobrać listy urządzeń.');}
    finally{if(alive)enumerating=false;}
  }
  async function pickOutput() {
    const pick=outputPicker();
    if(!controller || !pick || busy || enumerating)return;
    enumerating=true;localError='';
    try {
      const device=await pick();
      const available=await controller.enumerateDevices();
      if(!alive)return;
      if(!available.some(candidate=>candidate.deviceId===device.deviceId && isNamedAudioOutput(candidate) && !isRadioCodec(candidate))) {
        throw new Error(t('Wybierz konkretne słuchawki lub głośniki do odsłuchu.'));
      }
      output=device.deviceId;
      saveDevicePreference('rx.output',output);
    } catch(error) {
      if(alive)localError=error instanceof Error?error.message:t('Nie wybrano wyjścia odsłuchu.');
    } finally { if(alive)enumerating=false; }
  }
  function start() {
    if(!controller)return;
    localError='';
    // Invoke capture directly from this click; no enumeration or unrelated await first.
    const selection = {inputDeviceId:input,outputDeviceId:output};
    void controller.startRx(selection).then(() => {
      if (controller?.state.status !== 'running') return;
      saveDevicePreference('rx.input', selection.inputDeviceId);
      saveDevicePreference('rx.output', selection.outputDeviceId);
    }).catch(error=>{if(alive)localError=error instanceof Error?error.message:t('Nie udało się uruchomić odbioru.');});
  }
  function stop() {if(controller)void controller.stopRx().catch(error=>{if(alive)localError=error instanceof Error?error.message:'Nie potwierdzono zatrzymania audio.';});}
  function volume(value:number){try{controller?.setVolume(value);}catch(error){localError=error instanceof Error?error.message:t('Błąd głośności.');}}
</script>

<div class="browser-audio">
  <div class="group-head"><span class="group-title">{t('Odsłuch RX')}</span><span class="audio-badge" class:running={audio.status==='running'}>{statusText}</span></div>
  <div class="row">
    {#if !audioSetup || (inputs.some(device => device.label) && outputs.some(device => device.label))}<Button variant="ghost" disabled={!controller||enumerating} onclick={()=>void list()}>{#snippet icon()}<Icon name="refresh-cw" size={14}/>{/snippet}{enumerating?'Odczytywanie listy...':t("Odśwież urządzenia audio")}</Button>{/if}
    {#if canPickOutput}<Button disabled={!controller||busy||enumerating} onclick={pickOutput}>{t('Wybierz wyjście odsłuchu w przeglądarce')}</Button>{/if}
    {#if !inputs.some(device => device.label) || !outputs.some(device => device.label)}
      <Button disabled={!controller||busy||enumerating} onclick={()=>void list(true)}>{audioSetup ? t('Wykryj urządzenia') : t('Zezwól na wykrywanie audio')}</Button>
    {/if}
  </div>
  <div class="device-grid">
    <label>{t('Wejście USB radia')}<select aria-label={t('Wejście USB RX radia')} bind:value={input} onchange={event => saveDevicePreference('rx.input', event.currentTarget.value)} disabled={busy}><option value="">{t('Wybierz wejście USB radia')}</option>{#each inputs as device}<option value={device.deviceId} disabled={!device.label}>{device.label||t('Nazwa wejścia ukryta przez przeglądarkę')}</option>{/each}</select></label>
    <label>{t('Wyjście odsłuchu')}<select aria-label={t('Wyjście odsłuchu operatora')} bind:value={output} onchange={event => saveDevicePreference('rx.output', event.currentTarget.value)} disabled={busy}><option value="">{t('Wybierz słuchawki lub głośniki')}</option>{#each outputs as device}<option value={device.deviceId} disabled={!device.label}>{device.label||t('Nazwa wyjścia ukryta przez przeglądarkę')}</option>{/each}</select></label>
  </div>
  {#if !inputs.some(device => device.label) || !outputs.some(device => device.label)}
      <p class="hint">{audioSetup ? t('Przeglądarka udostępni nazwy po zezwoleniu na wykrywanie.') : t('Wykrywanie na chwilę otwiera domyślne wejście, aby odczytać nazwy urządzeń.')}</p>
  {:else if !radioInputs.length}
    <p class="hint">{t('Nie znaleziono wejścia o nazwie USB Audio CODEC lub PCM2903B. Sprawdź wejścia w ustawieniach dźwięku systemu lub wybierz właściwy interfejs, jeśli występuje pod inną nazwą.')}</p>
  {/if}
  <div class="row"><Button variant="primary" disabled={!controller||busy||enumerating||!selectionReady} onclick={start}>{#snippet icon()}<Icon name="volume-2" size={14}/>{/snippet}{t("Uruchom odbiór RX")}</Button><Button disabled={!controller||!busy} onclick={stop}>{#snippet icon()}<Icon name="square" size={14}/>{/snippet}{t("Zatrzymaj RX")}</Button></div>
  {#if !audioSetup}<label>Bufor RX przed nagraniem QSO<select aria-label="Bufor RX przed nagraniem QSO" value={$preRollSeconds} onchange={event => setPreRollSeconds(Number(event.currentTarget.value))}>{#each bufferChoices as seconds}<option value={seconds}>{seconds ? seconds + ' s' : t("Wyłączony")}</option>{/each}</select></label>
  <div class="slider-row"><div class="slider-head"><label for="rx-monitor-volume">{t('Głośność RX')}</label><span>{audio.volume}%</span></div><input id="rx-monitor-volume" aria-label={t('Głośność RX')} type="range" min="0" max="100" step="1" value={audio.volume} disabled={!controller} oninput={(event)=>volume(Number(event.currentTarget.value))}/></div>
  <div class="slider-row"><div class="slider-head"><span>{t('Poziom wejścia USB')}</span><span>{audio.rms===null?t("Nieaktywne"):`${Math.round(audio.rms*100)}% RMS`}</span></div>{#if audio.rms!==null}<div class="meter" role="meter" aria-label={t('Poziom wejścia USB RX')} aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.min(100,Math.round(audio.rms*100))}><span style:width={`${Math.min(100,audio.rms*100)}%`}></span></div>{:else}<div class="meter" aria-label={t('Wejście USB RX nieuruchomione')}></div>{/if}</div>
  {/if}
  {#if audio.error||localError}<p class="audio-error" role="alert">{localError||audio.error}</p>{/if}
</div>

<style>
  .browser-audio {display:flex;flex-direction:column;gap:8px;}
  .group-head {display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;}.group-title {font:600 var(--fs-1) var(--font-ui);letter-spacing:var(--tracking-label);text-transform:uppercase;color:var(--text-3);}
  .audio-badge {padding:2px 6px;border:1px solid var(--border-strong);border-radius:var(--radius-xs);color:var(--text-3);font:600 var(--fs-0) var(--font-ui);}.audio-badge.running {color:var(--ok);border-color:var(--ok-dim);}
  .row {display:flex;align-items:center;gap:8px;flex-wrap:wrap;}.device-grid {display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;}
  label {display:flex;flex-direction:column;gap:5px;min-width:0;font:600 var(--fs-1) var(--font-ui);letter-spacing:var(--tracking-label);text-transform:uppercase;color:var(--text-3);}
  select {min-width:0;width:100%;max-width:100%;height:var(--control-h);padding:5px 8px;font:var(--fs-3) var(--font-ui);}
  .hint {margin:0;font:var(--fs-2)/1.45 var(--font-ui);color:var(--text-3);}
  .slider-row {display:flex;flex-direction:column;gap:6px;}.slider-head {display:flex;align-items:center;justify-content:space-between;gap:8px;color:var(--text-3);font:var(--fs-1) var(--font-mono);}.slider-head>span:first-child {text-transform:uppercase;letter-spacing:var(--tracking-label);font-family:var(--font-ui);font-weight:600;}
  input[type='range'] {width:100%;height:6px;min-height:6px;padding:0;accent-color:var(--rx);}
  .meter {height:12px;border:1px solid var(--border-strong);border-radius:var(--radius-pill);background:var(--bg-input);overflow:hidden;}.meter span {display:block;height:100%;background:var(--ok);}
  .audio-error {padding:8px 10px;margin:0;border:1px solid var(--danger);border-radius:var(--radius-xs);color:var(--danger);background:var(--danger-wash);font-size:var(--fs-2);overflow-wrap:anywhere;}
  @media(max-width:760px){.device-grid {grid-template-columns:minmax(0,1fr);}select {min-height:44px;height:44px;font-size:16px;}}
</style>
