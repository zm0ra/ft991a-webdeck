<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { onMount } from 'svelte';
  import { operatorOutputs, previewFilters, type PreviewBand } from '../audio/eq-reference';
  import { readDevicePreference } from '../platform/device-preferences';
  import type { SinkAudioContext } from '../audio/browser-audio';

  let { bands }: { bands:PreviewBand[] } = $props();
  const labels = ['Bez EQ','Niskie','Średnie','Wysokie','Razem'];
  let outputs = $state<MediaDeviceInfo[]>([]);
  let output = $state('');
  let message = $state('');
  let playing = $state(-1);
  let selected = $state(4);
  let graph = $state('');
  let span = $state('');
  let lastBands = '';
  let renderingRate = $state(48000);
  $effect(() => {
    const currentBands = bands.map(b => ({...b}));
    const snapshot = JSON.stringify(currentBands);
    if (lastBands && lastBands !== snapshot && context) {
      stop();
      message = 'Nastawy zmienione. Naciśnij ▶, aby ponownie odsłuchać próbkę.';
    }
    lastBands = snapshot;
    const plot = new OfflineAudioContext(1,1,renderingRate);
    const chosen = selected === 4 ? currentBands : selected === 0 ? [] : [currentBands[selected-1]];
    const count = 80;
    const freqs = Float32Array.from({length:count},(_,i)=>100 * 35 ** (i / (count-1)));
    const curve = new Float32Array(count);
    for (const filter of previewFilters(plot,chosen)) {
      const magnitude = new Float32Array(count);
      filter.getFrequencyResponse(freqs,magnitude,new Float32Array(count));
      for (let i=0;i<count;i++) curve[i] += 20 * Math.log10(magnitude[i]);
    }
    const limit = Math.max(12, Math.ceil(Math.max(...curve.map(Math.abs))/6)*6);
    graph = Array.from(curve,(db,i)=> (i*200/(count-1)).toFixed(1)+','+(16-db/limit*15).toFixed(1)).join(' ');
    span = '±' + limit + ' dB';
  });
  let generation = 0;
  let context:SinkAudioContext | undefined;
  let sample: ArrayBuffer | undefined;
  function stop() {
    generation++;
    const old = context;
    context = undefined;
    playing = -1;
    if (old && old.state !== 'closed') void old.close().catch(() => {});
  }
  async function refresh() {
    outputs = operatorOutputs(await navigator.mediaDevices.enumerateDevices());
    const preferred = output || readDevicePreference('rx.output');
    output = outputs.some(d => d.deviceId === preferred) ? preferred : '';
  }
  async function choose() {
    stop();
    try {
      const media = navigator.mediaDevices as MediaDevices & {selectAudioOutput?:()=>Promise<MediaDeviceInfo>};
      if (media.selectAudioOutput) {
        const picked = await media.selectAudioOutput();
        await refresh();
        if (!outputs.some(d => d.deviceId === picked.deviceId)) throw new Error('Wybierz słuchawki lub głośniki operatora.');
        output = picked.deviceId;
      } else {
        await refresh();
        if (!outputs.length) throw new Error('Udostępnij nazwane wyjście słuchawkowe w ustawieniach audio przeglądarki.');
      }
      message = '';
    } catch (e) { message = e instanceof Error ? e.message : 'Brak dostępnego wyjścia.'; }
  }
  async function play(mode:number) {
    stop();
    selected = mode;
    const id = generation, sink = output;
    try {
      if (!sink) throw new Error('Najpierw wybierz wyjście operatora.');
      const ctx:SinkAudioContext = new AudioContext({sinkId:{type:'none'}} as AudioContextOptions);
      context = ctx;
      const resumed = ctx.resume();
      void resumed.catch(() => {});
      const devices = operatorOutputs(await navigator.mediaDevices.enumerateDevices());
      if (id !== generation) return;
      if (!devices.some(d => d.deviceId === sink) || !ctx.setSinkId) throw new Error('Wyjście operatora jest niedostępne.');
      await ctx.setSinkId(sink);
      await resumed;
      if (!sample) {
        const response = await fetch('/audio/eq-reference.wav');
        if (!response.ok) throw new Error('Nie pobrano próbki mowy.');
        sample = await response.arrayBuffer();
      }
      const buffer = await ctx.decodeAudioData(sample.slice(0));
      if (id !== generation) return;
      if (ctx.sinkId !== sink) throw new Error('Nie potwierdzono wyjścia operatora.');
      renderingRate = ctx.sampleRate;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      const selected = mode === 4 ? bands : mode === 0 ? [] : [bands[mode-1]];
      const last = previewFilters(ctx,selected).reduce<AudioNode>((node, filter) => { node.connect(filter); return filter; },source);
      const volume = ctx.createGain();
      volume.gain.value = 0.3;
      last.connect(volume).connect(ctx.destination);
      source.onended = () => { if (id === generation) stop(); };
      playing = mode;
      message = '';
      source.start();
    } catch (error) {
      if (id !== generation) return;
      stop();
      message = error instanceof Error ? error.message : 'Odsłuch jest niedostępny.';
    }
  }
  onMount(() => {
    void refresh().catch(() => {});
    const changed = () => { stop(); void refresh().catch(() => {}); };
    navigator.mediaDevices?.addEventListener('devicechange', changed);
    return () => { stop(); navigator.mediaDevices?.removeEventListener('devicechange',changed); };
  });
</script>
<div class="sample">
  <div class="top"><strong>{t("Odsłuch próbki mowy")}</strong><a href="/licenses/eq-reference.txt">{t("Źródło nagrania")}</a></div>
  <div class="plot">
    <span>{labels[selected]}<br/>{span}</span>
    <svg viewBox="0 0 200 32" preserveAspectRatio="none" role="img" aria-label={'Charakterystyka ' + labels[selected] + ', od 100 do 3500 Hz, ' + span}>
      <path d="M0 16H200 M0 1V31 M65 1V31 M130 1V31 M200 1V31" fill="none" stroke="var(--border)" vector-effect="non-scaling-stroke"/>
      <polyline points={graph} fill="none" stroke="var(--rx)" stroke-width="2" vector-effect="non-scaling-stroke"/>
    </svg><div class="axis"><span>100 Hz</span><span>3,5 kHz</span></div>
  </div>
  <div class="outputs"><select aria-label={t("Wyjście próbki mowy")} bind:value={output} onchange={stop}>
    <option value="">{t("Wybierz wyjście operatora")}</option>{#each outputs as d}<option value={d.deviceId}>{d.label}</option>{/each}
  </select><button onclick={choose}>{t("Wybierz wyjście")}</button></div>
  <div class="buttons">{#each labels as label,i}<button class:playing={playing === i} aria-pressed={playing === i} onclick={() => playing === i ? stop() : play(i)}>{playing === i ? '■' : '▶'} {label}</button>{/each}</div>
  {#if message}<small role="status">{t(message)}</small>{/if}
</div>
<style>
  .plot{display:grid;grid-template-columns:4em 1fr;align-items:center;gap:4px;font-size:10px;font-variant-numeric:tabular-nums;color:var(--text-2)}.plot svg{display:block;width:100%;height:28px}.axis{grid-column:2;display:flex;justify-content:space-between;margin-top:-3px;font-size:9px}
  .sample{display:grid;gap:5px;min-width:0}.top,.outputs,.buttons{display:flex;align-items:center;gap:4px;flex-wrap:wrap}.top{justify-content:space-between;font-size:12px}.top a{font-size:10px;color:var(--text-2)}.outputs select{flex:1;min-width:6em;max-width:100%}button,select{min-height:28px;padding:2px 6px;font-size:12px}.buttons button{flex:1;white-space:nowrap}.playing{color:var(--accent);border-color:currentColor}small{color:var(--amber)}
</style>
