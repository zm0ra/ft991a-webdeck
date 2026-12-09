<script lang="ts">
  import {t} from '../i18n/language.svelte';
  import { isNamedAudioOutput, selectRadioOutput, suggestedAudioRoutes } from '../audio/radio-codec';
  import { outputPicker } from '../audio/media-output';
  import { onDestroy, onMount, untrack } from 'svelte';
  import { readDevicePreference, saveDevicePreference } from '../platform/device-preferences';
  import Button from './SettingsButton.svelte';
  import type { AudioDeviceChoice } from '../audio/browser-audio';
  import type { TxGraphController, TxGraphState } from '../audio/tx-graph';

  let { controller, state: graphState, radioRxInputDeviceId, monitorOutputDeviceId, audioNamesVisible, enabled, audioSetup = false, onstop }: {
    controller: TxGraphController | null; state: TxGraphState | null; radioRxInputDeviceId: string;
    monitorOutputDeviceId: string; audioNamesVisible: boolean; enabled: boolean; audioSetup?: boolean; onstop: () => Promise<void>;
  } = $props();
  let input = $state('default');
  let output = $state('');
  let devices = $state<AudioDeviceChoice[]>([]);
  let error = $state('');
  let canPickOutput = $state(false);
  onMount(() => {
    canPickOutput = Boolean(outputPicker());
    input = readDevicePreference('tx.input') || (audioSetup ? '' : 'default');
    output = readDevicePreference('tx.output');
  });
  let working = $state(false);
  let heldPeak = $state<number | null>(null);
  let clipping = $state(false);
  let holdTimer: ReturnType<typeof setTimeout>;
  let clipTimer: ReturnType<typeof setTimeout>;
  function dbfs(peak:number) {
    return peak > 0 ? Math.max(-60,20*Math.log10(peak)) : -60;
  }
  $effect(() => {
    const peak = graphState?.peak;
    const clipped = graphState?.clipping ?? false;
    untrack(() => {
      if (peak == null) {
        clearTimeout(holdTimer);
        clearTimeout(clipTimer);
        heldPeak = null;
        clipping = false;
        return;
      }
      if (heldPeak === null || peak >= heldPeak) {
        heldPeak = peak;
        clearTimeout(holdTimer);
        holdTimer = setTimeout(() => { heldPeak = graphState?.peak ?? null; },1500);
      }
      if (clipped) {
        clipping = true;
        clearTimeout(clipTimer);
        clipTimer = setTimeout(() => { clipping = false; },1500);
      }
    });
  });
  onDestroy(() => {
    clearTimeout(holdTimer);
    clearTimeout(clipTimer);
  });
  const selectionReady = $derived(devices.some(device => device.kind === 'audioinput' && device.deviceId === input && (device.label || device.deviceId === 'default') && input !== radioRxInputDeviceId) &&
    devices.some(device => isNamedAudioOutput(device) && device.deviceId === output && output !== monitorOutputDeviceId));
  const active = $derived(graphState?.status === 'ready' || graphState?.status === 'open' || graphState?.status === 'preparing');
  $effect(() => {
    if (controller && audioNamesVisible) void list();
  });

  async function list() {
    if (!controller) return;
    working = true;
    error = '';
    try {
      devices = await controller.enumerateDevices();
      const savedOutput = readDevicePreference('tx.output');
      output = audioSetup ? devices.find(device => device.deviceId === savedOutput && isNamedAudioOutput(device))?.deviceId ?? suggestedAudioRoutes(devices, radioRxInputDeviceId).radioOutput
        : selectRadioOutput(devices, savedOutput, radioRxInputDeviceId || readDevicePreference('rx.input'));
      if (!audioSetup && !devices.some(device => device.kind === 'audioinput' && device.deviceId === input) && devices.some(device => device.kind === 'audioinput' && device.deviceId === 'default')) {
        input = 'default';
        saveDevicePreference('tx.input', input);
      }
    }
    catch (cause) { error = cause instanceof Error ? cause.message : t('Nie można odczytać urządzeń audio.'); }
    finally { working = false; }
  }

  async function pickOutput() {
    const pick = outputPicker();
    if (!pick || !controller || active || working) return;
    working = true;
    error = '';
    try {
      const device = await pick();
      devices = await controller.enumerateDevices();
      if (device.deviceId === monitorOutputDeviceId || !devices.some(candidate => candidate.deviceId === device.deviceId && isNamedAudioOutput(candidate))) {
        throw new Error(t('Wybierz osobne, konkretne wyjście USB radia.'));
      }
      output = device.deviceId;
      saveDevicePreference('tx.output', output);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : t('Nie wybrano wyjścia USB radia.');
    } finally { working = false; }
  }

  function prepare() {
    error = '';
    if (!controller || !enabled) return;
    if (output === monitorOutputDeviceId) {
      error = t('Wyjście TX musi być inne niż wyjście odsłuchu RX.');
      return;
    }
    void controller.prepare({ inputDeviceId: input, outputDeviceId: output, radioRxInputDeviceId }).catch(cause => {
      error = cause instanceof Error ? cause.message : t('Nie można przygotować toru głosowego.');
    });
  }
</script>

<section class="voice" aria-label={t("Nadawanie głosem przez USB")}>
  <strong>{audioSetup ? t("Mikrofon i wyjście USB radia") : t("Nadawanie głosem przez USB")}</strong>
  {#if !audioSetup}
  <p>{t('Jeśli wyjście nie zostało dobrane automatycznie, wybierz wyjście radia z listy urządzeń systemu.')}</p>
  <p>{t('Przygotowanie uruchamia wybrany mikrofon i sprawdza wyjście USB radia. Dźwięk nie trafia do radia przed osobnym PTT i potwierdzeniem CAT.')}</p>
  <div class="actions">
    <Button disabled={!controller || working || active} onclick={list}>{t('Odśwież urządzenia')}</Button>
    {#if canPickOutput}<Button disabled={!controller || working || active} onclick={pickOutput}>{t('Wybierz wyjście TX w przeglądarce')}</Button>{/if}
  </div>
  {/if}
  <div class="devices">
    <label>Mikrofon
      <select aria-label="Mikrofon TX" bind:value={input} onchange={event => saveDevicePreference('tx.input', event.currentTarget.value)} disabled={active}>
        <option value="">{t('Wybierz mikrofon')}</option>
        {#each devices.filter(device => device.kind === 'audioinput' && (device.label || device.deviceId === 'default') && device.deviceId !== radioRxInputDeviceId) as device (device.deviceId)}
          <option value={device.deviceId}>{device.deviceId === 'default' ? t("Domyślny mikrofon systemu") : device.label}</option>
        {/each}
      </select>
    </label>
    <label>{t("Wyjście USB radia")}
      <select aria-label={t("Wyjście USB TX radia")} bind:value={output} onchange={event => saveDevicePreference('tx.output', event.currentTarget.value)} disabled={active}>
        <option value="">{t('Wybierz wyjście USB radia')}</option>
        {#each devices.filter(device => isNamedAudioOutput(device) && device.deviceId !== monitorOutputDeviceId) as device (device.deviceId)}
          <option value={device.deviceId}>{device.label}</option>
        {/each}
      </select>
    </label>
  </div>
  {#if !audioSetup}<div class="actions">
    <Button variant="primary" disabled={!controller || !enabled || active || !selectionReady} onclick={prepare}>{t('Przygotuj tor głosu')}</Button>
    <Button disabled={!active} onclick={() => void onstop().catch(cause => { error = cause instanceof Error ? cause.message : t('Nie potwierdzono zatrzymania.'); })}>{t('Zamknij tor głosu')}</Button>
  </div>
  <label class="gain">
    <span>Wzmocnienie mikrofonu <output>{graphState?.gainPercent ?? 100}%</output></span>
    <input type="range" aria-label={t("Wzmocnienie mikrofonu przeglądarki")} min="0" max="400" step="1" value={graphState?.gainPercent ?? 100}
      disabled={!controller} oninput={(event) => controller?.setGainPercent(event.currentTarget.valueAsNumber)} />
  </label>
  {#if graphState?.peak != null}
    <div class="mic-level">
      <div class="mic-scale">
        <meter min="-60" max="0" value={dbfs(graphState.peak)} aria-label={t("Poziom mikrofonu po wzmocnieniu w dBFS")}></meter>
        {#if heldPeak !== null}<span class="held-peak" aria-hidden="true" style:left={(dbfs(heldPeak)+60)/60*100+'%'}></span>{/if}
      </div>
      <span>{t('Poziom')} {Math.round(dbfs(graphState.peak))} dBFS · Szczyt {Math.round(dbfs(heldPeak ?? graphState.peak))} dBFS</span>
      {#if clipping}<strong class="clipping" role="status">{t('Przesterowanie mikrofonu')}</strong>{/if}
    </div>
  {/if}
  {#if !enabled}<p>{t('Połącz CAT i zwolnij PTT, aby przygotować tor głosu.')}</p>{/if}
  {#if graphState?.status === 'ready' || graphState?.status === 'open'}
    <p role="status">{graphState.status === 'open' ? t('Bramka głosu otwarta.') : t('Mikrofon aktywny, bramka głosu zamknięta.')} {t('Źródło PTT ustawisz w Ustawienia > Audio. Zamknij mikrofon przyciskiem powyżej po próbie.')}</p>
  {/if}
  {/if}
  {#if error || graphState?.error}<p role="alert">{error || graphState?.error}</p>{/if}
</section>

<style>
  .voice { display:grid; gap:10px; }
  .voice p { margin:0; font:var(--fs-2)/1.45 var(--font-ui); color:var(--text-3); }
  .actions { display:flex; flex-wrap:wrap; gap:8px; }
  .devices { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr)); gap:10px; }
  .devices label { display:grid; gap:5px; min-width:0; }
  .gain { display:grid; gap:5px; }
  .gain output { margin-left:8px; }
  .gain input, .voice meter { width:100%; }
  .mic-level {display:grid;gap:4px;font:var(--fs-2) var(--font-mono);}
  .mic-scale {position:relative;}
  .mic-scale meter {display:block;}
  .held-peak {position:absolute;top:0;bottom:0;border-left:2px solid var(--text-1);transform:translateX(-1px);}
  .clipping {color:var(--tx);}
  .devices select { width:100%; min-width:0; }
</style>
