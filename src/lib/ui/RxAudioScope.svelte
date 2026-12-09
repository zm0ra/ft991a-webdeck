<script lang="ts">
  import {t} from '../i18n/language.svelte';
  import { onMount } from 'svelte';
  import { rxSpectrumBin, rxSpectrumX, type RxBand } from '../audio/rx-workbench';
  let {active=false,getAnalyser,display='BOTH',band={lowHz:300,highHz:2800},maximumHz=4000,limitLabel=t('Maksymalnie 4000 Hz.'),onband=()=>{}}:{active?:boolean;getAnalyser:()=>AnalyserNode|null;display?:string;band?:RxBand;maximumHz?:number;limitLabel?:string;onband?:(band:RxBand)=>void}=$props();
  let spectrum=$state<HTMLCanvasElement>();
  let waterfall=$state<HTMLCanvasElement>();
  let mounted=$state(false);
  let peak=$state('');
  let dragSide=$state<'low'|'high'|null>(null);
  let dragOffsetHz=0;
  let lowDraft=$state('300');
  let highDraft=$state('2800');
  let lowEditing=$state(false);
  let highEditing=$state(false);
  function frequencyAt(clientX:number):number {
    const rect=spectrum?.getBoundingClientRect();
    if(!rect||rect.width<=0)return band.lowHz;
    return (clientX-rect.left)/rect.width*4000;
  }
  function beginHandle(event:PointerEvent,side:'low'|'high'){
    const pointerHz=frequencyAt(event.clientX);
    dragSide=Math.abs(pointerHz-band.lowHz)<=Math.abs(pointerHz-band.highHz)?'low':'high';
    dragOffsetHz=(dragSide==='low'?band.lowHz:band.highHz)-pointerHz;
    event.currentTarget instanceof HTMLElement&&event.currentTarget.setPointerCapture(event.pointerId);
  }
  function moveHandle(event:PointerEvent){
    if(!dragSide)return;
    const hz=Math.max(20,Math.min(maximumHz,frequencyAt(event.clientX)+dragOffsetHz));
    onband(dragSide==='low'?{lowHz:Math.min(hz,band.highHz-80),highHz:band.highHz}:{lowHz:band.lowHz,highHz:Math.max(hz,band.lowHz+80)});
  }
  function endHandle(){dragSide=null;}
  function nudgeHandle(side:'low'|'high',delta:number){onband(side==='low'?{lowHz:Math.max(20,Math.min(band.highHz-80,band.lowHz+delta)),highHz:band.highHz}:{lowHz:band.lowHz,highHz:Math.min(maximumHz,Math.max(band.lowHz+80,band.highHz+delta))});}
  function commitLow(){lowEditing=false;const value=Number(lowDraft);if(lowDraft.trim()&&Number.isFinite(value)){const lowHz=Math.min(value,band.highHz-80);if(lowHz!==band.lowHz)onband({lowHz,highHz:band.highHz});}}
  function commitHigh(){highEditing=false;const value=Number(highDraft);if(highDraft.trim()&&Number.isFinite(value)){const highHz=Math.max(value,band.lowHz+80);if(highHz!==band.highHz)onband({lowHz:band.lowHz,highHz});}}
  $effect(()=>{if(!lowEditing)lowDraft=String(Math.round(band.lowHz));if(!highEditing)highDraft=String(Math.round(band.highHz));});
  onMount(()=>{mounted=true;return()=>{mounted=false;};});
  $effect(()=>{
    if(!mounted||!active)return;
    let frame=0,last=0;
    let data=new Float32Array(0);
    let current:AnalyserNode|null=null;
    function draw(time:number){
      frame=requestAnimationFrame(draw);
      if(time-last<50)return;last=time;
      const analyser=getAnalyser();if(!analyser)return;
      if(analyser!==current){current=analyser;data=new Float32Array(analyser.frequencyBinCount);waterfall?.getContext('2d')?.clearRect(0,0,waterfall.width,waterfall.height);}
      analyser.getFloatFrequencyData(data);
      const sampleRate=analyser.context.sampleRate;
      const bins=Math.min(data.length,Math.floor(4000*analyser.fftSize/sampleRate)+1);
      let largest=-Infinity,largestIndex=0;
      for(let i=1;i<bins;i++)if(data[i]>largest){largest=data[i];largestIndex=i;}
      peak=Number.isFinite(largest)?`${Math.round(largestIndex*sampleRate/analyser.fftSize)} Hz`:'';
      if(spectrum){
        const w=Math.max(1,Math.round(spectrum.clientWidth*devicePixelRatio));const h=Math.max(1,Math.round(spectrum.clientHeight*devicePixelRatio));
        if(spectrum.width!==w||spectrum.height!==h){spectrum.width=w;spectrum.height=h;}
        const ctx=spectrum.getContext('2d');
        if(ctx){ctx.clearRect(0,0,w,h);ctx.fillStyle='rgba(45,212,191,.13)';ctx.fillRect(band.lowHz/4000*w,0,(band.highHz-band.lowHz)/4000*w,h);ctx.strokeStyle='#15242c';ctx.lineWidth=1;
          for(let db=0;db<=100;db+=20){const y=db/100*h;ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();}
          for(let hz=0;hz<=4000;hz+=500){const x=hz/4000*w;ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();}
          ctx.strokeStyle='#2dd4bf';ctx.lineWidth=devicePixelRatio;ctx.beginPath();
          for(let i=0;i<bins;i++){const x=rxSpectrumX(i,sampleRate,analyser.fftSize)*w;const y=(1-Math.max(0,Math.min(1,(data[i]+100)/100)))*h;if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);}ctx.stroke();
        }
      }
      if(waterfall){const w=Math.max(1,Math.round(waterfall.clientWidth));const h=Math.max(1,Math.round(waterfall.clientHeight));
        if(waterfall.width!==w||waterfall.height!==h){waterfall.width=w;waterfall.height=h;}
        const ctx=waterfall.getContext('2d');if(ctx){ctx.drawImage(waterfall,0,0,w,h-1,0,1,w,h-1);const row=ctx.createImageData(w,1);
          for(let x=0;x<w;x++){const targetHz=x/w*4000;const bin=rxSpectrumBin(x/w,sampleRate,analyser.fftSize);const db=targetHz<=sampleRate/2&&bin<bins?data[bin]:-100;const value=Math.max(0,Math.min(1,(db+100)/100));
            row.data[x*4]=Math.round(Math.max(0,Math.min(1,(value-.65)/.35))*255);row.data[x*4+1]=Math.round(Math.max(0,1-Math.abs(value-.6)/.4)*220);row.data[x*4+2]=Math.round((1-value)*100+25);row.data[x*4+3]=255;
          }ctx.putImageData(row,0,0);
        }
      }
    }
    frame=requestAnimationFrame(draw);return()=>cancelAnimationFrame(frame);
  });
</script>
<div class="rx-scope">
  {#if display!=='WATERFALL'}<div class="spectrum" aria-label={active?t('Widmo audio RX z regulowanymi granicami pasma'):t('Puste widmo: brak wejścia audio')}><canvas bind:this={spectrum}></canvas><button type="button" class="band-handle low-handle" class:dragging={dragSide==='low'} style:left="{band.lowHz/4000*100}%" role="slider" aria-label={t('Lewa granica pasma RX')} aria-valuetext={`${Math.round(band.lowHz)} Hz`} aria-valuemin="20" aria-valuemax={Math.round(band.highHz-80)} aria-valuenow={Math.round(band.lowHz)} onpointerdown={event=>beginHandle(event,'low')} onpointermove={moveHandle} onpointerup={endHandle} onpointercancel={endHandle} onlostpointercapture={endHandle} onkeydown={event=>{if(event.key==='ArrowLeft'){event.preventDefault();nudgeHandle('low',-10);}else if(event.key==='ArrowRight'){event.preventDefault();nudgeHandle('low',10);}}}><span></span></button><button type="button" class="band-handle high-handle" class:dragging={dragSide==='high'} style:left="{band.highHz/4000*100}%" role="slider" aria-label={t('Prawa granica pasma RX')} aria-valuetext={`${Math.round(band.highHz)} Hz`} aria-valuemin={Math.round(band.lowHz+80)} aria-valuemax={maximumHz} aria-valuenow={Math.round(band.highHz)} onpointerdown={event=>beginHandle(event,'high')} onpointermove={moveHandle} onpointerup={endHandle} onpointercancel={endHandle} onlostpointercapture={endHandle} onkeydown={event=>{if(event.key==='ArrowLeft'){event.preventDefault();nudgeHandle('high',-10);}else if(event.key==='ArrowRight'){event.preventDefault();nudgeHandle('high',10);}}}><span></span></button>{#if !active}<span class="idle">{t('Brak sygnału wejściowego')}</span>{/if}<div class="db" aria-hidden="true"><span>0</span><span>-20</span><span>-40</span><span>-60</span><span>-80</span><span>-100</span></div><div class="hz" aria-hidden="true">{#each [0,.5,1,1.5,2,2.5,3,3.5,4] as hz,index}<span class:axis-start={index===0} class:axis-end={index===8} style:left="{index/8*100}%">{index===8?'4 kHz':hz}</span>{/each}</div></div>{/if}
  <div class="band-controls"><span class="band-title">{t('PASMO ODSŁUCHU')}</span><label><span>OD</span><input aria-label={t('Dolna granica pasma RX')} aria-describedby="rx-band-hint" type="number" min="20" max={Math.round(band.highHz-80)} step="10" value={lowDraft} onfocus={event=>{lowEditing=true;lowDraft=event.currentTarget.value;}} oninput={event=>{lowEditing=true;lowDraft=event.currentTarget.value;}} onchange={commitLow} onblur={commitLow} onkeydown={event=>{if(event.key==='Enter'){event.preventDefault();commitLow();}}}/><span>Hz</span></label><span class="band-separator">-</span><label><span>DO</span><input aria-label={t('Górna granica pasma RX')} aria-describedby="rx-band-hint" type="number" min={Math.round(band.lowHz+80)} max={maximumHz} step="10" value={highDraft} onfocus={event=>{highEditing=true;highDraft=event.currentTarget.value;}} oninput={event=>{highEditing=true;highDraft=event.currentTarget.value;}} onchange={commitHigh} onblur={commitHigh} onkeydown={event=>{if(event.key==='Enter'){event.preventDefault();commitHigh();}}}/><span>Hz</span></label><span class="selection-hint" id="rx-band-hint">{limitLabel} {#if display==='WATERFALL'}{t('Ustaw zakres w polach.')}{:else}{t('Przeciągnij linie na widmie.')}{/if}</span></div>
  {#if display!=='SPECTRUM'}<div class="waterfall" role="img" aria-label={active?t('Wodospad rzeczywistego audio RX'):t('Pusty wodospad: RX audio nieuruchomione')}><canvas bind:this={waterfall}></canvas>{#if !active}<span class="idle">RX audio nieuruchomione</span>{/if}</div>{/if}
  <div class="peak">{active?'Audio RX · Peak '+(peak||'brak sygnału'):t('Audio RX wyłączone')}</div>
</div>
<style>
  .rx-scope{min-width:0;padding:0 16px 0 24px;container-type:inline-size;}
  .spectrum{position:relative;height:120px;background:#091116;border-bottom:1px solid #23756f;margin-bottom:24px;overflow:visible;}
  canvas{display:block;width:100%;height:100%;pointer-events:none;}
  .db{position:absolute;left:-24px;top:0;bottom:0;display:flex;flex-direction:column;justify-content:space-between;font:9px var(--font-mono);color:var(--text-2);}
  .hz{position:absolute;bottom:-19px;left:0;right:0;height:14px;font:10px var(--font-mono);color:var(--text-2);}
  .hz>span{position:absolute;left:0;transform:translateX(-50%);}
  .hz>.axis-start{transform:none;}
  .hz>.axis-end{transform:translateX(-100%);}
  .waterfall{position:relative;height:82px;background:#0c1840;}
  .band-handle{position:absolute;z-index:2;top:0;bottom:0;width:44px;padding:0;transform:translateX(-50%);border:0;background:transparent;cursor:ew-resize;touch-action:none;user-select:none;}
  .band-handle::before{content:"";position:absolute;top:0;bottom:0;left:50%;transform:translateX(-50%);border-left:3px solid #f4a340;pointer-events:none;}
  .band-handle span{position:absolute;top:50%;left:50%;width:20px;height:42px;transform:translate(-50%,-50%);border:2px solid #f4a340;border-radius:5px;background:#17242d;box-shadow:0 1px 5px #0008;pointer-events:none;}
  .high-handle,.high-handle span{border-color:#2dd4bf;}.high-handle::before{border-left-color:#2dd4bf;}.band-handle:focus-visible{outline:2px solid #fff;outline-offset:2px;}.band-handle.dragging span{background:#f4a340;}.high-handle.dragging span{background:#2dd4bf;}.band-handle:disabled{opacity:.55;cursor:not-allowed;}
  .band-controls{display:flex;align-items:center;gap:12px;min-height:54px;margin:4px 0 10px;padding:8px 12px;border:1px solid var(--border-strong);border-radius:5px;background:#0d141b;color:var(--text-2);font:12px var(--font-mono);}.band-controls label{display:flex;align-items:center;gap:7px;flex-shrink:0;}.band-controls label>span:first-child,.band-title{color:var(--text-1);font:700 12px var(--font-ui);letter-spacing:.04em;}.band-title{flex:0 0 auto;white-space:nowrap;padding-right:8px;border-right:1px solid var(--border-strong);}.band-controls input{width:90px;height:38px;padding:6px 8px;color:var(--text-1);background:#091116;border:1px solid var(--border-strong);border-radius:4px;font:14px var(--font-mono);}.band-separator{color:var(--text-2);font-size:14px;flex:0 0 auto;}.selection-hint{margin-left:auto;color:var(--text-2);font:12px/1.4 var(--font-ui);}
  @container (max-width: 520px){.band-controls{flex-wrap:wrap;gap:9px;padding:10px;}.band-title{flex-basis:100%;padding:0 0 7px;border:0;border-bottom:1px solid var(--border-strong);}.selection-hint{flex-basis:100%;margin-left:0;}}
  @container (max-width: 360px){.band-controls{column-gap:6px;}.band-controls label{gap:4px;}.band-controls input{width:68px;}}
  @media(max-width:700px){.spectrum{height:104px;}.band-controls input{width:82px;height:44px;font-size:16px;}}
  .idle{position:absolute;left:50%;top:45%;transform:translate(-50%,-50%);white-space:nowrap;background:var(--bg-panel);padding:5px 9px;color:var(--text-2);font-size:12px;}
  .peak{font:11px var(--font-mono);color:var(--text-2);margin-top:7px;}
</style>
