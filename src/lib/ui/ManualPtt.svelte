<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import { onMount, onDestroy } from 'svelte';
  import Icon from './Icon.svelte';
  import { readingIsFresh, type RadioSnapshot } from '../radio/session-types';
  let { radio, now, blocked=false, cwMode=false, txSource = 'usb', voiceReady = false, onstart, onstop }: {
    radio: RadioSnapshot; now: number; blocked?:boolean; cwMode?:boolean;
    txSource?: 'mic' | 'usb'; voiceReady?: boolean;
    onstart: () => Promise<void>; onstop: () => Promise<void>;
  } = $props();
  let held = $state(false);
  let latched = $state(false);
  let localError = $state('');
  let pointerId: number | null = null;
  let source: 'pointer' | 'keyboard' | 'shortcut' | null = null;
  let activeKey = '';
  let holdTimer: ReturnType<typeof setTimeout> | null = null;
  let txIntent = false;
  let button: HTMLButtonElement;
  const phase = $derived(radio.manualTx.phase);
  const freshRx = $derived(readingIsFresh(radio, radio.tx, now) && radio.tx.value === false);
  const freshVoxOff = $derived(readingIsFresh(radio, radio.vox, now) && radio.vox.value === false);
  const canPress = $derived(radio.status === 'ready' && !blocked && !radio.settingBusy && phase === 'idle' && freshRx && freshVoxOff);
  const phaseLabel = $derived(phase === 'idle' ? (txIntent ? t('URUCHAMIANIE TX') : latched ? t('PTT WŁĄCZONE') : 'PTT') : ({ checking: t('SPRAWDZANIE RADIA'), starting: t('URUCHAMIANIE TX'),
    on: t('NADAWANIE CAT'), stopping: t('ZATRZYMYWANIE TX'), unknown: t('STAN TX NIEZNANY')
  }[phase]));

  function transmit() {
    if (txIntent) return;
    txIntent = true;
    localError = '';
    void onstart().catch(error => {
      localError = error instanceof Error ? error.message : t('Nie potwierdzono rozpoczęcia nadawania.');
      stopTransmit();
    });
  }
  function clearIntent(): boolean {
    const shouldStop = held || latched || txIntent;
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = null;
    held = false;
    latched = false;
    txIntent = false;
    const captured = pointerId;
    pointerId = null;
    source = null;
    activeKey = '';
    if (captured !== null && button?.hasPointerCapture(captured)) button.releasePointerCapture(captured);
    return shouldStop;
  }
  function cancelIntent() { clearIntent(); }
  function stopTransmit() {
    if (clearIntent()) void onstop().catch(error => { localError = error instanceof Error ? error.message : t('Nie potwierdzono zakończenia TX. Użyj STOP TX i sprawdź radio.'); });
  }
  function begin(kind: 'pointer' | 'keyboard' | 'shortcut', key = ''): boolean {
    if (held || (!latched && !canPress)) return false;
    held = true;
    source = kind;
    activeKey = key;
    if (!latched) holdTimer = setTimeout(() => { holdTimer = null; transmit(); }, 220);
    return true;
  }
  function release() {
    if (!held) return;
    const wasLatched = latched;
    const isHold = holdTimer === null && txIntent;
    if (holdTimer) clearTimeout(holdTimer);
    holdTimer = null;
    held = false;
    const captured = pointerId;
    pointerId = null;
    source = null;
    activeKey = '';
    if (captured !== null && button?.hasPointerCapture(captured)) button.releasePointerCapture(captured);
    if (wasLatched || isHold) stopTransmit();
    else { latched = true; transmit(); }
  }
  function pointerDown(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    if (!begin('pointer')) return;
    pointerId = event.pointerId;
    button.focus();
    try { button.setPointerCapture(event.pointerId); } catch { /* Window release listeners still cancel the intent. */ }
  }
  function pointerEnd(event: PointerEvent) {
    if (source === 'pointer' && pointerId === event.pointerId) release();
  }
  function keyDown(event: KeyboardEvent) {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    if (cwMode && event.key === ' ') return;
    if (!event.repeat) begin('keyboard', event.key);
  }
  function keyUp(event: KeyboardEvent) {
    if (source === 'keyboard' && event.key === activeKey) { event.preventDefault(); release(); }
  }
  function spaceDown(event: KeyboardEvent) {
    if (event.code !== 'Space' && event.key !== ' ') return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || cwMode) return;
    if (event.target instanceof Element && event.target.closest('button, a, summary, input, textarea, select, [contenteditable], [role=button], [role=slider], [role=link], [data-local-keyboard]')) return;
    if (event.target instanceof Element && event.target.matches('[tabindex]:not([tabindex="-1"])')) return;
    if (button?.closest('[hidden], [inert]') || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    if (!event.repeat) begin('shortcut', event.code || event.key);
  }
  function spaceUp(event: KeyboardEvent) {
    if (event.code !== 'Space' && event.key !== ' ') return;
    if (source !== 'shortcut') return;
    event.preventDefault();
    release();
  }
  function escape(event: KeyboardEvent) { if (event.key === 'Escape') stopTransmit(); }
  function hidden() { if (document.visibilityState === 'hidden') stopTransmit(); }
  onMount(() => {
    window.addEventListener('webdeck:ptt-cancel', cancelIntent);
    window.addEventListener('pointerup', pointerEnd, true);
    window.addEventListener('pointercancel', pointerEnd, true);
    window.addEventListener('keyup', keyUp, true);
    window.addEventListener('keydown', spaceDown, true);
    window.addEventListener('keyup', spaceUp, true);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', stopTransmit);
    window.addEventListener('pagehide', stopTransmit);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('webdeck:ptt-cancel', cancelIntent);
      window.removeEventListener('pointerup', pointerEnd, true);
      window.removeEventListener('pointercancel', pointerEnd, true);
      window.removeEventListener('keyup', keyUp, true);
      window.removeEventListener('keydown', spaceDown, true);
      window.removeEventListener('keyup', spaceUp, true);
      window.removeEventListener('keydown', escape, true);
      window.removeEventListener('blur', stopTransmit);
      window.removeEventListener('pagehide', stopTransmit);
      document.removeEventListener('visibilitychange', hidden);
    };
  });
  onDestroy(stopTransmit);
  $effect(() => { if ((held || latched) && radio.status !== 'ready') stopTransmit(); });
</script>

<div class="manual-ptt">
  <p class="ptt-source">{t('Mikrofon')}: <strong>{txSource === 'mic' ? t("radio") : t(t('przeglądarka przez USB'))}</strong></p>
  {#if txSource === 'usb'}<small class="source-readiness">{voiceReady ? t('Tor USB przygotowany') : t('PTT najpierw sprawdzi i przygotuje tor USB')}</small>{/if}
  <button bind:this={button} type="button" class="ptt" class:held class:on-air={phase === 'on'} class:uncertain={phase === 'unknown'} aria-label={latched && phase === 'on' ? t('PTT włączone, kliknij aby zakończyć') : t('PTT, kliknij aby nadać lub przytrzymaj')} aria-keyshortcuts={cwMode ? "Enter" : "Space Enter"} disabled={!held && !latched && !canPress} onpointerdown={pointerDown} onpointerup={pointerEnd} onpointercancel={() => stopTransmit()} onlostpointercapture={pointerEnd} onkeydown={keyDown} onkeyup={keyUp} onblur={stopTransmit}>
    <span><Icon name="mic" size={15} />{phaseLabel}</span>
  </button>
  <p class="ptt-hint">{t('Przytrzymaj: nadawaj · kliknij: zatrzaśnij TX')}</p>
  {#if localError || radio.manualTx.error}<p class="ptt-error" role="status">{localError || radio.manualTx.error}</p>{/if}
</div>

<style>
  .manual-ptt { margin-bottom:0; }
  .ptt-source {margin:0 0 4px;font-size:12px}.source-readiness {display:block;margin-bottom:5px;color:var(--text-2)}
  .ptt { width:100%; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:8px; min-height:82px; padding:14px 8px; border:1px solid var(--rx); border-radius:4px; background:var(--rx-wash); color:var(--rx); cursor:pointer; touch-action:none; user-select:none; -webkit-user-select:none; }
  .ptt>span { display:flex; align-items:center; justify-content:center; gap:8px; font:650 17px var(--font-ui); letter-spacing:.035em; }
  .ptt:disabled { color:var(--text-3); border-color:var(--border-strong); background:var(--bg-panel-2); cursor:not-allowed; }
  .ptt.held { color:var(--warn); border-color:var(--warn); background:#292115; }
  .ptt.on-air { color:var(--danger); border-color:var(--danger); background:#32171a; }
  .ptt.uncertain { color:var(--warn); border-color:var(--warn); }
  .ptt:focus-visible { outline:2px solid var(--rx); outline-offset:3px; }
  .ptt-error { padding:7px; border:1px solid var(--warn-dim); background:var(--warn-wash); color:var(--warn); font-size:10px; line-height:1.5; margin:9px 0 0; overflow-wrap:anywhere; }
  .ptt-hint { margin:8px 0 0; color:var(--text-2); font-size:12px; line-height:1.4; text-align:center; }
</style>
