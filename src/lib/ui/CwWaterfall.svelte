<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { dataHue } from './theme.svelte';
  import StationProfileDialog from './StationProfileDialog.svelte';
  let profiles=$state<StationProfileDialog>();
  import { onDestroy, tick, untrack } from 'svelte';
  import { readingIsFresh, type RadioSnapshot } from '../radio/session-types';
  import { waterfallContrast, snapTrace } from "../features/cw-decode/waterfall";
  import { cwPeaks, estimatedCwFrequency, cwTunedVfo, traceOrigin, TRACE_MIN_HZ, TRACE_DEFAULT_MAX_HZ, TRACE_MAX_HZ, type CwAudioMaxHz, type CwPeak, type CwTuneOrigin } from '../features/cw-decode/trace-tuning';

  let { radio, now, getAnalyser, rxRunning, onTune, maxHz = TRACE_DEFAULT_MAX_HZ, onRange, followHz = null, ident = null, highlight = null, ontrack } : {
    radio: RadioSnapshot; now: number; getAnalyser: () => AnalyserNode | null; rxRunning: boolean;
    onTune?: (origin: CwTuneOrigin, toneHz: number) => Promise<void>;
    followHz?:number|null; maxHz?: CwAudioMaxHz; onRange?: (maxHz:CwAudioMaxHz) => void;
    highlight?: {callsign:string;pitch:number}|null;
    ident?: {callsign: string; pitch: number} | null;
    ontrack?: (pitch: number | null) => void;
  } = $props();

  const range = $derived(maxHz - TRACE_MIN_HZ);
  const percent = (hz: number) => (hz - TRACE_MIN_HZ) * 100 / range;
  const ref = $derived(traceOrigin(radio, Math.max(now, Date.now())));
  const pitch = $derived(readingIsFresh(radio, radio.cwPitchHz, Math.max(now, Date.now())) ? radio.cwPitchHz.value : null);
  const key = $derived.by(() => {
    const when = Math.max(now, Date.now());
    if (!readingIsFresh(radio, radio.position, when) || !readingIsFresh(radio, radio.frequencyA, when) ||
        !readingIsFresh(radio, radio.mode, when) || !readingIsFresh(radio, radio.cwPitchHz, when) ||
        !readingIsFresh(radio, radio.txVfo, when) || !readingIsFresh(radio, radio.operatingFrequency, when)) return '';
    const p = radio.position.value;
    if (p.memoryMode !== 0 || p.rit || p.xit || p.shift !== 0 || radio.semiRev ||
        radio.txVfo.value !== 'A' || !['CW-U','CW-L'].includes(p.mode) || p.mode !== radio.mode.value ||
        p.frequencyHz !== radio.operatingFrequency.value || p.frequencyHz !== radio.frequencyA.value) return '';
    // This fixed simplex route is shared by RX and TX; TX only suspends measurements.
    return JSON.stringify([radio.epoch, p.mode, p.frequencyHz, radio.cwPitchHz.value]);
  });
  let canvas = $state<HTMLCanvasElement>();
  let notice = $state(''), busy = $state(false);
  let noticeKey = '';
  let picked = $state<{ key: string; hz: number } | null>(null);
  const selected = $derived(picked?.key === key ? picked.hz : null);
  let measuredHz = $state<number | null>(null);
  let sampleAfter = Infinity, lastMark = 0;
  const residual = $derived(measuredHz !== null && selected !== null ? measuredHz - (pitch ?? selected) : null);
  const label = $derived(residual !== null && selected !== null && ident && Math.abs(ident.pitch - (followHz ?? selected)) <= 15 ? ident.callsign : '');
  type Row = { peaks: CwPeak[]; time: number; key: string };
  let history: Row[] = [];
  let live = true;
  onDestroy(() => { live = false; });

  $effect(() => {
    const originKey = key, active = rxRunning, upper = maxHz;
    untrack(() => {
      if (noticeKey !== originKey) { notice=''; noticeKey=originKey; }
      if (keyboardHz>upper) keyboardHz=upper;
      if (picked && (!active || (!busy && picked.key !== originKey))) { picked = null; ontrack?.(null); }
    });
    const target = canvas, source = active ? getAnalyser() : null;
    history = []; measuredHz = null; lastMark = 0;
    if (!target) return;
    const ctx = target.getContext('2d');
    ctx?.clearRect(0, 0, target.width, target.height);
    if (!ctx || !source) return;
    // Dedicated FFT leaves the shared scope and audio control path untouched.
    const fft = source.context.createAnalyser();
    fft.fftSize = 8192; fft.smoothingTimeConstant = 0;
    source.connect(fft);
    const bins = new Float32Array(fft.frequencyBinCount), binHz = source.context.sampleRate / fft.fftSize;
    const contrast = new Float32Array(bins.length);
    let last = 0, frame = 0, paintedHue = -1;
    function draw(time: number) {
      frame = requestAnimationFrame(draw);
      if (!target || !ctx || time - last < 65) return;
      last = time;
      const w = target.clientWidth, h = target.clientHeight;
      if (!w || !h) return;
      if (target.width !== w || target.height !== h) {
        target.width = w; target.height = h; history = [];
      }
      fft.getFloatFrequencyData(bins);
      waterfallContrast(bins,binHz,contrast,upper);
      const peaks = cwPeaks(bins, binHz, upper).filter(p=>contrast[Math.round(p.hz/binHz)]>=11);
      history.unshift({ peaks, time, key: originKey });
      if (ref && selected !== null && !busy && time >= sampleAfter) {
        const expectedHz = followHz ?? selected;
        const close = peaks.filter(p => Math.abs(p.hz - expectedHz) <= 25);
        if (close.length === 1) {
          measuredHz = Math.round(close[0].hz); lastMark = time;
        } else if (close.length > 1 || time - lastMark > 900) {
          measuredHz = null;
        }
      } else measuredHz = null;
      history.length = Math.min(history.length, Math.ceil(h / 3));
      const hue = dataHue();
      if (paintedHue !== hue) {
        ctx.clearRect(0, 0, w, h);
        history.length = 1;
        paintedHue = hue;
      }
      ctx.drawImage(target, 0, 0, w, h - 3, 0, 3, w, h - 3);
      for (let x = 0; x < w; x++) {
        const bin = Math.round((TRACE_MIN_HZ + x * range / w) / binHz);
        const intensity = Math.min(1, Math.max(0, (contrast[bin] - 8) / 27));
        ctx.fillStyle = 'hsl(' + hue + ' 64% ' + (5 + 65 * intensity) + '%)';
        ctx.fillRect(x, 0, 1, 3);
      }
    }
    frame = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(frame);
      try { source.disconnect(fft); } catch { /* Audio graph may already be closed. */ }
      fft.disconnect();
      history = [];
    };
  });

  async function tune(hz: number, row?: Row, radius=30) {
    if (busy || !key || !ref || !rxRunning || !onTune || !getAnalyser() || radio.settingBusy) return;
    if (!Number.isFinite(hz) || hz < TRACE_MIN_HZ || hz > maxHz) {
      notice='Wybierz ton w widocznym zakresie wodospadu.'; return;
    }
    const reference = ref, t = performance.now();
    const recent = history.filter(r => r.key === key && t - r.time < 1400);
    const nearby = row ? history.filter(r=>r.key===key && Math.abs(r.time-row.time)<=450) : recent;
    const candidate = snapTrace(nearby.map(r=>r.peaks),hz,radius);
    const peak = candidate && snapTrace(recent.map(r=>r.peaks),candidate.hz,10);
    if (!peak) {
      notice = 'Brak świeżego śladu w tym miejscu. Kliknij, gdy rozmówca nadaje.'; return;
    }
    busy = true;
    try {
      const target = cwTunedVfo(reference, peak.hz);
      await onTune(reference, peak.hz);
      await tick();
      if (!live || !rxRunning || !key || radio.epoch !== reference.epoch || radio.mode?.value !== reference.mode ||
          radio.frequencyA?.value !== target || radio.cwPitchHz?.value !== reference.pitchHz) return;
      const offset = estimatedCwFrequency(reference,peak.hz) - target;
      const receivedTone = reference.pitchHz + (reference.mode === 'CW-U' ? offset : -offset);
      picked = { key, hz: receivedTone };
      // Discard the FFT window that may still contain pre-tune audio.
      measuredHz = null; lastMark = 0;
      sampleAfter = performance.now() + 1000 * 8192 / (getAnalyser()?.context.sampleRate ?? 48000) + 100;
      ontrack?.(receivedTone);
      noticeKey = key;
      notice = 'Wybrany ślad ' + Math.round(peak.hz) + ' Hz · VFO po dostrojeniu ' + target.toLocaleString('de-DE') + ' Hz';
    } catch (error) { notice = error instanceof Error ? error.message : 'Dostrojenie niepotwierdzone.'; }
    finally {
      busy = false;
      if (live && picked && picked.key !== key) { picked = null; ontrack?.(null); }
    }
  }

  let keyboardHz = $state(700);
  function click(event: MouseEvent) {
    if (!canvas) return;
    if (event.detail === 0) { void tune(keyboardHz); return; }
    const box = canvas.getBoundingClientRect();
    const row = history[Math.floor((event.clientY - box.top) * canvas.height / box.height / 3)];
    if (!row) { notice = 'Poczekaj na ślad CW.'; return; }
    void tune(TRACE_MIN_HZ + range * (event.clientX - box.left) / box.width, row, Math.max(35,Math.min(95,14*range/box.width)));
  }
  const enabled = $derived(Boolean(key && ref && rxRunning && onTune && !radio.settingBusy && !busy));
</script>

<section class="cw-trace">
  <header><strong>Wodospad CW</strong>
    {#if onRange}<select aria-label={t("Zakres wodospadu CW")} value={maxHz} disabled={busy}
      onchange={(event)=>onRange?.(event.currentTarget.value===String(TRACE_MAX_HZ) ? TRACE_MAX_HZ : TRACE_DEFAULT_MAX_HZ)}>
      <option value={TRACE_DEFAULT_MAX_HZ}>0,3-2,5 kHz</option><option value={TRACE_MAX_HZ}>0,3-4 kHz</option>
    </select>{/if}<small>{pitch === null ? 'PITCH ?' : 'PITCH ' + pitch + ' Hz'}</small></header>
  <div class="plot">
    <button type="button" class="screen" aria-label={t("Dostrój VFO do śladu CW")} disabled={!enabled} onclick={click}>
      <canvas bind:this={canvas}></canvas>
      {#if pitch !== null}<span class="pitch" style:left={percent(pitch)+'%'}></span>{/if}
    </button>
    {#if highlight && highlight.pitch>=TRACE_MIN_HZ && highlight.pitch<=maxHz}
      <span class="activity-mark" style:left={percent(highlight.pitch)+'%'}>
        {#if highlight.callsign}<button class="profile-mark" type="button" aria-haspopup="dialog" aria-label={'Profile stacji '+highlight.callsign} onclick={()=>highlight && profiles?.open(highlight.callsign)}>{highlight.callsign}</button>
        {:else}<b>{Math.round(highlight.pitch)} Hz</b>{/if}
      </span>
    {/if}
    {#if label && measuredHz !== null}<button type="button" class="station profile-mark" style:left={percent(measuredHz)+'%'}
      aria-haspopup="dialog" aria-label={'Profile stacji '+label} onclick={()=>profiles?.open(label)}>{label}</button>{/if}
  </div>
  <div class="axis"><span>{TRACE_MIN_HZ} Hz</span><span>{(TRACE_MIN_HZ + maxHz) / 2} Hz</span><span>{maxHz} Hz</span></div>
  {#if selected !== null && ref && rxRunning}
    <small data-testid="cw-residual">{residual === null ? t("Po dostrojeniu: oczekiwanie na sygnał") :
      'Odebrany ton ' + measuredHz + ' Hz · odchyłka od PITCH ' + (residual > 0 ? '+' : '') + residual + ' Hz'}</small>
  {/if}
  <div class="actions"><label>{t("Ton śladu")} <input type="number" min={TRACE_MIN_HZ} max={maxHz} step="1" bind:value={keyboardHz}/> Hz</label>
    <button type="button" disabled={!enabled} onclick={()=>tune(keyboardHz)}>{t("Dostrój")}</button></div>
  <small role="status">{!rxRunning ? t("Uruchom audio USB RX, aby zobaczyć sygnał.") : !ref ? t("Dostrajanie wymaga świeżego odczytu CW, PITCH i odbioru na VFO A bez splitu, VOX i clarifiera.") : notice || t("Kliknij ślad rozmówcy, aby dostroić VFO.")}</small>
</section>
<StationProfileDialog bind:this={profiles}/>
<style>
  .cw-trace { display:grid; gap:5px; padding:10px; min-width:0; color:var(--text); background:var(--bg-panel); border:1px solid var(--border); border-radius:5px }
  header,.axis,.actions { display:flex; align-items:center; justify-content:space-between; gap:8px }
  header select {margin-left:auto;max-width:9em;padding:1px 3px;font-size:11px}
  .axis,small { font:11px var(--font-mono); color:var(--text-2) }
  .cw-trace .screen { display:block; width:100%; min-width:0; height:100px; position:relative; border:0; padding:0; background:var(--bg-input); border-radius:2px; overflow:hidden; cursor:crosshair }
  .cw-trace .screen:disabled { opacity:1; cursor:default }
  canvas { position:absolute; inset:0; width:100%; height:100% }
  .plot{position:relative;min-width:0;overflow:hidden}
  .activity-mark{position:absolute;pointer-events:none;top:0;bottom:0;border-left:2px solid #ffc96a;color:#fff4d1}.activity-mark b,.activity-mark .profile-mark{font:10px var(--font-mono);background:#473718;padding:2px}
  .pitch,.station {position:absolute}
  .pitch {pointer-events:none}
  .cw-trace .profile-mark{pointer-events:auto;min-height:0;line-height:1.2;border:0;text-decoration:underline;text-decoration-style:dotted;cursor:pointer}
  .pitch { top:0; bottom:0; border-left:1px dashed #fff8 }
  .station { top:3px; transform:translateX(-50%); background:var(--bg-panel-2); color:var(--data-color); font:600 12px var(--font-mono); padding:2px 3px }
  .actions { justify-content:flex-start; flex-wrap:wrap; font-size:12px }
  input { width:5.5em }
</style>
