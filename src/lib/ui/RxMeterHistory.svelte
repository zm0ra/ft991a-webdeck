<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import {beforeNavigate} from '$app/navigation';
  import {onDestroy,onMount,untrack} from 'svelte';
  import {rawSMeterToUnits,rawSMeterToDbOverS9} from '../radio/meters';
  import {csvSamples} from './rx-monitor';
  import {meterSample,type MeterKind,type MeterSample} from './meter-history';
  import {readingIsFresh,type RadioSnapshot} from '../radio/session-types';
  let {radio,now,kind}:{radio:RadioSnapshot;now:number;kind:MeterKind}=$props();
  const labels={S:t('Historia S-metru RX'),PO:t('Historia mocy PO'),SWR:t('Historia SWR'),ALC:t('Historia ALC')};
  const units={S:'SM0',PO:'W',SWR:'',ALC:'%'};
  const ceiling={S:255,PO:150,SWR:5,ALC:100};
  const floor=$derived(kind==='SWR'?1:0);
  const title=$derived(labels[kind]);
  const limit=120;
  let rows=$state.raw<MeterSample[]>([]),epoch='',lastAt=-1;
  let phase:boolean|undefined,phaseStart=-1;
  let anchor:HTMLButtonElement, popup:HTMLDivElement;
  let open=$state(false),pinned=false,restore=false;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const sample=$derived(meterSample(kind,radio,now));
  $effect(()=>{
    const next=sample,key=radio.epoch,connected=radio.status==='ready';
    const direction=readingIsFresh(radio,radio.tx,now)?radio.tx:undefined;
    untrack(()=>{
      if(key!==epoch || !connected){rows=[];lastAt=-1;phase=undefined;phaseStart=-1;epoch=key;}
      if(!direction){phase=undefined;return;}
      if(direction.value!==phase){phaseStart=direction.at;phase=direction.value;}
      if(next && next.at>=phaseStart && next.at>lastAt){rows=[...rows.slice(1-limit),next];lastAt=next.at;}
    });
  });
  const first=$derived(rows[0]),last=$derived(rows.at(-1));
  const stats=$derived.by(()=>{
    if(!rows.length)return null;
    const values=rows.map(r=>r.value);
    return {min:Math.min(...values),max:Math.max(...values),mean:(values.reduce((a,b)=>a+b,0)/values.length).toLocaleString('pl-PL',{maximumFractionDigits:kind==='SWR'?2:1})};
  });
  const coordinates=$derived(rows.map(row=>({x:4+472*(row.at-first.at)/Math.max(1,last!.at-first.at),y:116-112*(row.value-floor)/(ceiling[kind]-floor)})));
  const segments=$derived.by(()=>{
    const result:string[][]=[];
    coordinates.forEach((point,i)=>{
      if(!i || rows[i].at-rows[i-1].at>=6000)result.push([]);
      result[result.length-1].push(point.x+','+point.y);
    });
    return result;
  });
  function signal(raw:number){
    const over=rawSMeterToDbOverS9(raw);
    return over>0?'S9+'+over.toLocaleString('pl-PL',{maximumFractionDigits:1})+' dB':'S'+rawSMeterToUnits(raw);
  }
  function display(value:number){
    return kind==='S'?signal(value):value.toLocaleString('pl-PL',{maximumFractionDigits:kind==='SWR'?2:1})+(units[kind]?' '+units[kind]:'');
  }
  function otherPopup(event:Event){
    if(open && (event as CustomEvent).detail!==anchor)close();
  }
  const time=(at:number)=>new Date(at).toISOString().slice(11,23);
  function stay(){clearTimeout(timer);}
  function move(){
    if(!open)return;
    const r=anchor.getBoundingClientRect(),width=popup.offsetWidth,height=popup.offsetHeight;
    const beside=r.right+width+8<=innerWidth;
    popup.style.left=(beside?r.right+4:Math.max(8,Math.min(innerWidth-width-8,r.left)))+'px';
    popup.style.top=(beside?Math.max(8,Math.min(innerHeight-height-8,r.top)):Math.max(8,r.bottom+height+6<=innerHeight?r.bottom+4:r.top-height-4))+'px';
  }
  function show(){
    stay();if(restore)return;
    if(!open){window.dispatchEvent(new CustomEvent('meter-history-open',{detail:anchor}));popup.showPopover();open=true;}
    move();
  }
  function close(focus=false){
    stay();pinned=false;
    if(open){popup.hidePopover();open=false;}
    if(focus){restore=true;anchor.focus({preventScroll:true});restore=false;}
  }
  function leave(){
    stay();timer=setTimeout(()=>{if(!pinned&&!popup.contains(document.activeElement)&&document.activeElement!==anchor)close();},170);
  }
  function activate(){
    if(pinned){close(true);return;}
    pinned=true;show();popup.focus({preventScroll:true});
  }
  function outside(e:PointerEvent){if(open && !e.composedPath().includes(popup) && !e.composedPath().includes(anchor))close();}
  function key(e:KeyboardEvent){if(open && e.key==='Escape'){e.preventDefault();close(popup.contains(document.activeElement)||document.activeElement===anchor);}}
  function download(){
    if(!rows.length)return;
    const content=kind==='S'?csvSamples(rows.map(r=>({...r,raw:r.value}))):
      ['utc,'+({PO:'power_w',SWR:'swr_ratio',ALC:'alc_percent'}[kind]),...rows.map(r=>new Date(r.at).toISOString()+','+r.value)].join('\r\n')+'\r\n';
    const url=URL.createObjectURL(new Blob([content],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download='FT991A-'+(kind==='S'?'SM0':kind)+'-'+new Date(last!.at).toISOString().replaceAll(':','-')+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  onMount(()=>{
    window.addEventListener('meter-history-open',otherPopup);
    return ()=>window.removeEventListener('meter-history-open',otherPopup);
  });
  beforeNavigate(()=>close());
  onDestroy(stay);
</script>
<svelte:window onkeydown={key} onpointerdown={outside} onresize={move} onscroll={move}/>
{#snippet trace()}
  {#each segments as segment}{#if segment.length>1}<polyline points={segment.join(' ')} fill="none" stroke="currentColor" vector-effect="non-scaling-stroke" stroke-width="1.7"/>{:else}
    <circle cx={segment[0].split(',')[0]} cy={segment[0].split(',')[1]} r="2" fill="currentColor"/>
  {/if}{/each}
{/snippet}
<button class="mini" data-local-keyboard bind:this={anchor} type="button" aria-label={title} aria-haspopup="dialog" aria-expanded={open}
  onpointerenter={e=>{if(e.pointerType==='mouse')show();}} onpointerleave={leave} onfocus={show} onblur={leave} onclick={activate}><span aria-hidden="true">{t('Historia')}</span>
</button>
<div bind:this={popup} popover="manual" class="history" role="dialog" tabindex="-1" aria-label={title}
  data-local-keyboard onpointerenter={stay} onpointerleave={leave} onfocusin={stay} onfocusout={e=>{if(!popup.contains(e.relatedTarget as Node)){pinned=false;leave();}}}>
  <header><strong>{title}</strong><button type="button" onclick={()=>close(true)} aria-label={kind==='S'?t('Zamknij historię S-metru'):t('Zamknij historię ')+kind}>×</button></header>
  {#if stats&&last}
    <div class="plot" role="img" aria-label={'Wykres: '+title}><small>{display(ceiling[kind])}</small><svg viewBox="0 0 480 120" preserveAspectRatio="none" aria-hidden="true">{@render trace()}</svg><small>{display(floor)}</small></div>
    <div class="range"><time>{time(first.at)}</time><span>UTC</span><time>{time(last.at)}</time></div>
    <dl><div><dt>{t('Minimum')}</dt><dd>{display(stats.min)}</dd></div><div><dt>{t('Maksimum')}</dt><dd>{display(stats.max)}</dd></div><div><dt>{t('Średnia')}</dt><dd>{stats.mean} {units[kind]}</dd></div><div><dt>{t('Próbki')}</dt><dd>{rows.length}/{limit}</dd></div></dl>
    {#if kind==='S'}<small>{t('Średnia z surowych odczytów SM0 (0 do 255).')}</small>{/if}
    <button type="button" onclick={download}>{t('Zapisz próbki do CSV')}</button>
  {:else}<p>{t('Brak próbek. Historia obejmuje ostatnie ')}{limit} {t("odczytów")} {kind==='S'?t("SM0 podczas odbioru"):kind+t(' podczas nadawania')} w tej sesji CAT.</p>{/if}
</div>
<style>
  button.mini[data-local-keyboard]{position:absolute;inset:0;width:100%;height:100%;min-height:0;padding:0;border:0;background:transparent;box-shadow:none;cursor:pointer;border-radius:2px}.mini span{position:absolute;right:2px;top:0;font:10px var(--font-ui);color:var(--rx,var(--rx));background:var(--bg-panel,var(--bg-panel-2));padding:0 2px}.mini:hover,.mini:focus-visible{outline:1px solid var(--rx,var(--rx));outline-offset:-1px}.history{position:fixed;inset:auto;margin:0;width:min(30rem,calc(100vw - 16px));max-height:calc(100dvh - 16px);overflow:auto;box-sizing:border-box;padding:12px;border:1px solid var(--border-strong);border-radius:5px;background:var(--bg-panel,var(--bg-panel-2));color:var(--text-1);box-shadow:0 6px 24px #0009;font:13px var(--font-ui)}header,.range,dl{display:flex;align-items:center;justify-content:space-between;gap:5px}.plot{display:grid;grid-template-columns:40px 1fr;grid-template-rows:1fr 1fr;margin-top:8px}.plot svg{grid-column:2;grid-row:1/3;width:100%;height:130px;color:var(--data-color);background:var(--bg-panel-2)}.plot small:last-child{align-self:end}.range{font:10px var(--font-mono);margin-left:40px}dt{font-size:11px;color:var(--text-2)}dd{margin:2px 0;font:14px var(--font-mono)}button:focus-visible{outline:2px solid var(--rx,var(--rx))}
  @media(min-width:1051px) {
    button.mini[data-local-keyboard] {
      position:static; width:100%; height:100%; align-self:stretch;
    }
    .mini span {position:static; background:transparent}
  }
</style>
