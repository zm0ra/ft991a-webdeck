<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { theme, dataHue } from './theme.svelte';
  import { ENVELOPE_BINS, ENVELOPE_FLOOR_DBFS, type CwEnvelopeFrame } from '../features/cw-decode/rx-envelope';

  let { frame, reference }: { frame:CwEnvelopeFrame|null; reference:string } = $props();
  let canvas = $state<HTMLCanvasElement>();
  const last = $derived(frame?.levels.at(-1));
  $effect(() => {
    const target = canvas, ctx = target?.getContext('2d');
    if (!target || !ctx) return;
    // Redraw a stationary trace after either appearance setting changes.
    dataHue();
    theme.light;
    const w=target.width, h=target.height;
    ctx.clearRect(0,0,w,h);
    ctx.strokeStyle=getComputedStyle(target).borderTopColor;
    ctx.lineWidth=1;
    ctx.beginPath();
    for(let i=1;i<5;i++){ctx.moveTo(i*w/5,0);ctx.lineTo(i*w/5,h);}
    ctx.moveTo(0,h/2);ctx.lineTo(w,h/2);ctx.stroke();
    if (!frame) return;
    const levels=frame.levels;
    const offset=ENVELOPE_BINS-levels.length;
    ctx.beginPath();
    for(let i=0;i<levels.length;i++){
      const x=(offset+i)*(w-1)/(ENVELOPE_BINS-1);
      const y=1+(h-2)*Math.min(1,Math.max(0,levels[i]/ENVELOPE_FLOOR_DBFS));
      if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
    }
    ctx.lineWidth=2;ctx.strokeStyle=getComputedStyle(target).color;ctx.stroke();
  });
</script>

<figure title={t("Poziom RMS tonu z wejścia USB RX. Oś pionowa od −80 do 0 dBFS. Ostatnie 2,5 s, podziałka 0,5 s.")}>
  <figcaption>Obwiednia RX<small>{frame ? reference+' '+frame.pitch+' Hz' : t("Brak pomiaru")}</small></figcaption>
  <canvas bind:this={canvas} width="500" height="48" aria-label="Obwiednia odbieranego tonu CW, ostatnie 2,5 sekundy"></canvas>
  <span>{last === undefined ? ' ' : last<=ENVELOPE_FLOOR_DBFS ? '≤−80' : Math.round(last)}{last===undefined?'':' dBFS'}</span>
</figure>

<style>
  figure{display:flex;align-items:center;gap:4px;position:relative;margin:0;min-width:0;height:26px;flex-shrink:0;color:var(--text-2);background:var(--bg-input);border-radius:3px}
  figcaption{padding-left:4px;font-size:10px;line-height:11px;white-space:nowrap}small{display:block;font:9px/10px var(--font-mono,monospace);color:var(--text-3)}
  canvas{color:var(--data-color);border-color:var(--border);flex:1;min-width:0;width:0;height:24px}span{position:absolute;top:0;right:2px;color:var(--text-2);font:9px var(--font-mono,monospace);background:var(--bg-input)}
</style>
