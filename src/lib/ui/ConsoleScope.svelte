<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import { dataHue, theme } from './theme.svelte';
  const spectrumHz = 4000;
  const minTone = 600;
  const maxTone = 3000;
  const toneStep = 5;
  type TonePair = {tone:number | undefined; shift:number; enabled:boolean; change:(value:number)=>void};
  let { kind, active, getAnalyser, bars=false, gain=1, timeMs=20, tonePair }:{kind:'fft'|'waterfall'|'scope';active:boolean;getAnalyser:()=>AnalyserNode|null;bars?:boolean;gain?:number;timeMs?:number;tonePair?:TonePair}=$props();
  let canvas=$state<HTMLCanvasElement>();
  let width=$state(0);
  let hasFrame=$state(false);
  let tuningArea=$state<HTMLDivElement>();
  let previewTone=$state<number>();
  let drag: { pointerId:number; offsetHz:number } | undefined;
  const tuningEnabled=$derived(Boolean(tonePair?.enabled && active && hasFrame));

  function clampTone(value:number) {
    return Math.max(minTone,Math.min(maxTone,Math.round(value/toneStep)*toneStep));
  }
  function pointerHz(event:PointerEvent) {
    const bounds = tuningArea?.getBoundingClientRect();
    return bounds?.width ? (event.clientX - bounds.left) / bounds.width * spectrumHz : 0;
  }
  function beginTone(event:PointerEvent) {
    if (!tuningEnabled || !tonePair || !tuningArea || event.button !== 0 || drag) return;
    const hz = pointerHz(event);
    const anchor = tonePair.tone;
    const upper = (anchor ?? hz) + tonePair.shift;
    const hitRadiusHz = 8 * spectrumHz / tuningArea.getBoundingClientRect().width;
    const grabUpper = anchor !== undefined && Math.abs(hz - upper) < Math.abs(hz - anchor) && Math.abs(hz - upper) <= hitRadiusHz;
    drag = {pointerId:event.pointerId,offsetHz:grabUpper ? tonePair.shift : 0};
    tuningArea.setPointerCapture(event.pointerId);
    previewTone = clampTone(hz - drag.offsetHz);
  }
  function moveTone(event:PointerEvent) {
    if (tuningEnabled && drag?.pointerId === event.pointerId) previewTone = clampTone(pointerHz(event) - drag.offsetHz);
  }
  function cancelTone(event:PointerEvent) {
    if (event.pointerId !== drag?.pointerId) return;
    drag = undefined;
    previewTone = undefined;
  }
  function commitTone(event:PointerEvent) {
    if (event.pointerId !== drag?.pointerId) return;
    moveTone(event);
    const tone = previewTone;
    cancelTone(event);
    if (tuningEnabled && tone !== undefined) tonePair?.change(tone);
  }
  function tuneWithKey(event:KeyboardEvent) {
    if (!tuningEnabled || !tonePair) return;
    const key = event.key;
    if (!['ArrowLeft','ArrowRight','ArrowDown','ArrowUp','Home','End'].includes(key)) return;
    event.preventDefault();
    let value = tonePair.tone ?? minTone;
    if (key === 'Home') value = minTone;
    else if (key === 'End') value = maxTone;
    else value += key === 'ArrowLeft' || key === 'ArrowDown' ? -toneStep : toneStep;
    tonePair.change(clampTone(value));
  }
  $effect(() => {
    const area = tuningArea;
    if (!area) return;
    function wheel(event:WheelEvent) {
      if (!tuningEnabled || !tonePair || drag || event.ctrlKey || !event.deltaY) return;
      event.preventDefault();
      tonePair.change(clampTone((tonePair.tone ?? minTone) - Math.sign(event.deltaY)*toneStep));
    }
    area.addEventListener('wheel',wheel,{passive:false});
    return () => area.removeEventListener('wheel',wheel);
  });
  $effect(() => {
    if (!tuningEnabled) {
      drag = undefined;
      previewTone = undefined;
    }
  });
  // Sensitivity changes the displayed dBFS window, not the measured samples.
  const floor=$derived(-100 / Math.max(.25, gain));
  const ticks=$derived([0,.25,.5,.75,1].map(f => Math.round(floor*f)));
  const hzLabels=$derived(width<300 ? ['0','1k','2k','3k','4 kHz'] : ['0','500','1k','1.5k','2k','2.5k','3k','3.5k','4 kHz']);
  $effect(()=>{
    const hue = dataHue();
    const daylightWaterfall = kind === 'waterfall' && theme.light;
    const target=canvas, styleBars=bars, lower=floor, duration=timeMs;
    if(!target)return;
    const context=target.getContext('2d'); if(!context)return;
    context.clearRect(0,0,target.width,target.height);
    hasFrame=false;
    if(!active)return;
    let frame=0, last=0;
    let samples=new Float32Array(0), bins=new Float32Array(0);
    function draw(time:number){
      frame=requestAnimationFrame(draw);
      if(time-last<50||!target||!context)return;
      last=time;const analyser=getAnalyser();
      if(!analyser){context.clearRect(0,0,target.width,target.height);hasFrame=false;return;}
      const w=target.clientWidth,h=target.clientHeight;if(!w||!h)return;
      if(target.width!==w||target.height!==h){target.width=w;target.height=h;}
      if(samples.length!==analyser.fftSize){samples=new Float32Array(analyser.fftSize);bins=new Float32Array(analyser.frequencyBinCount);}
      hasFrame=true;
      const accent=getComputedStyle(target).color;
      if(kind==='scope'){
        analyser.getFloatTimeDomainData(samples);context.clearRect(0,0,w,h);context.beginPath();
        const count=Math.min(samples.length,Math.round(duration/1000*analyser.context.sampleRate));
        for(let x=0;x<w;x++){const y=h*(.5-samples[Math.floor(x/w*count)]*gain/2);if(x===0)context.moveTo(x,y);else context.lineTo(x,y);}
        context.strokeStyle=accent;context.stroke();return;
      }
      analyser.getFloatFrequencyData(bins);
      if(kind==='waterfall'){context.drawImage(target,0,0,w,h-1,0,1,w,h-1);}
      else{context.clearRect(0,0,w,h);context.beginPath();}
      const step=kind==='fft'&&styleBars?4:1;
      for(let x=0;x<w;x+=step){
        const bin=Math.floor(x/w*spectrumHz*analyser.fftSize/analyser.context.sampleRate);
        const level=Math.max(0,Math.min(1,((bins[bin]??lower)-lower)/-lower));
        if(kind==='waterfall'){context.fillStyle=daylightWaterfall
          ? `hsl(${hue} ${level*74}% ${8+level*52}%)`
          : `hsl(${hue} 74% ${4+level*56}%)`;context.fillRect(x,0,1,1);}
        else if(styleBars){context.fillStyle=accent;context.fillRect(x,h*(1-level),step-1,h*level);}
        else if(x===0)context.moveTo(x,h*(1-level));else context.lineTo(x,h*(1-level));
      }
      if(kind==='fft'&&!styleBars){context.strokeStyle=accent;context.stroke();}
    }
    frame=requestAnimationFrame(draw);return()=>cancelAnimationFrame(frame);
  });
</script>
<div class="plot" class:waterfall={kind==='waterfall'} bind:clientWidth={width} class:grid={kind==='scope'} role={tonePair ? 'group' : 'img'} aria-label={(kind==='fft'?'Widmo':kind==='scope'?'Oscyloskop':'Wodospad')+(active&&hasFrame?' audio RX':' bez sygnału wejściowego')}>
  <canvas bind:this={canvas}></canvas>
  {#if tonePair}
    {@const displayedTone = previewTone ?? tonePair.tone}
    <div class="tuning" role="slider" tabindex={tuningEnabled ? 0 : -1} aria-disabled={!tuningEnabled}
      aria-label={t('Strojenie tonów audio RTTY')} aria-valuemin={minTone} aria-valuemax={maxTone}
      aria-valuenow={displayedTone === undefined ? minTone : clampTone(displayedTone)}
      aria-valuetext={displayedTone === undefined ? t('Ton nieustawiony') : `${displayedTone}/${displayedTone + tonePair.shift} Hz`}
      bind:this={tuningArea} onpointerdown={beginTone} onpointermove={moveTone} onpointerup={commitTone}
      onpointercancel={cancelTone} onlostpointercapture={cancelTone} onkeydown={tuneWithKey}>
      {#if displayedTone !== undefined}<span class="marker lower" style:left={displayedTone/spectrumHz*100+'%'}></span>
      <span class="marker upper" style:left={(displayedTone + tonePair.shift)/spectrumHz*100+'%'}></span>{/if}
    </div>
  {/if}
  {#if !active || !hasFrame}<span class="empty">{active ? t('Brak próbek audio RX') : t('RX audio wyłączone')}</span>{/if}
  {#if kind==='fft'}<div class="db"><small>dBFS</small>{#each ticks as value}<span>{value}</span>{/each}</div>{/if}
  {#if kind!=='scope'}<div class="hz">{#each hzLabels as label,i}<span style:left={(i/(hzLabels.length-1)*100)+'%'}>{label}</span>{/each}</div>
  {:else}<small>{timeMs/10} ms/div</small>{/if}
</div>
<style>
  .plot{position:relative;min-height:100px;flex:1;background:var(--bg-app);margin:0 8px 8px;border-radius:3px;color:var(--text-2)}.plot.grid{margin:8px 14px 23px;background-color:var(--bg-app);background-image:linear-gradient(to right,var(--border) 1px,transparent 1px),linear-gradient(to bottom,var(--border) 1px,transparent 1px);background-size:10% 25%;border-right:1px solid var(--border);border-bottom:1px solid var(--border);border-radius:0}.plot canvas{width:calc(100% - 36px);height:calc(100% - 38px);position:absolute;inset:14px 0 24px 36px}.plot.grid canvas{width:100%;height:100%;inset:0}.db,.hz,.plot>small{position:absolute;font:11px var(--font-ui);pointer-events:none}.db{display:flex;flex-direction:column;justify-content:space-between;inset:14px auto 24px 3px}.db small{position:absolute;left:0;top:-14px;font:10px var(--font-ui)}.hz{height:14px;bottom:2px;left:36px;right:0}.hz span{position:absolute;transform:translateX(-50%);white-space:nowrap}.hz span:first-child{transform:none}.hz span:last-child{transform:translateX(-100%)}.plot>small{bottom:-17px;left:0}.empty{position:absolute;inset:0;display:grid;place-items:center;font:12px var(--font-ui);color:var(--text-2);background:color-mix(in srgb,var(--bg-app) 88%,transparent);padding:12px 30px;text-align:center}
  .tuning{position:absolute;inset:14px 0 24px 36px;touch-action:none}
  .tuning[aria-disabled=false]{cursor:crosshair}
  .marker{position:absolute;inset-block:0;border-left:2px solid var(--rx);pointer-events:none}
  .marker.upper{border-left-style:dashed}
  canvas {color:var(--data-color);}
  :global(:root[data-mode="light"]) .plot {--bg-app:#edf2eb;--border:#b8c5bd}
  :global(:root[data-mode="light"]) .empty {inset:auto;top:50%;left:50%;transform:translate(-50%,-50%);padding:3px 8px;white-space:nowrap;background:var(--bg-app)}
  :global(:root[data-mode="light"]) .plot.waterfall {--bg-app:hsl(0 0% 8%);--text-2:#bfcbd0}
</style>
