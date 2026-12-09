<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { onMount } from 'svelte';
  let retroFace = $state(false);
  const preference = 'webdeck.sMeter.face';
  onMount(() => {
    try { retroFace = localStorage.getItem(preference) === 'light'; } catch { /* Optional storage. */ }
  });
  function toggleFace() {
    retroFace = !retroFace;
    try { localStorage.setItem(preference, retroFace ? 'light' : 'dark'); } catch { /* Session only. */ }
  }
  import RxMeterHistory from './RxMeterHistory.svelte';
  import {readingIsFresh, type RadioSnapshot} from '../radio/session-types';
  const scaleId = $props.id();
  const kinds=['S','PO','SWR','ALC'] as const;
  let { radio,now,units, over, peak, power, swr, swrNote, alc, openSwr }:{ radio:RadioSnapshot; now:number; units?:number; over?:number; peak?:number; power?:number; swr?:number; swrNote?:string; alc?:number; openSwr?:()=>void }=$props();
  const labels=['1','3','5','7','9','+20','+40','+60'];
  const scales=[
    ['1','3','5','7','9','+20','+40','+60'],
    ['0','5','10','25','50','100','150 W'],
    ['1','1.5','2','3','∞'],
    ['0','50','100'],
    ['0','10','20','30 dB']
  ];
  const position=$derived(units===undefined?0:Math.min(1,units/9*.55+(over??0)/60*.45));
  const rows=$derived([
    {label:'S',value:units===undefined?'--':over?'S9+'+Math.round(over):'S'+units,fill:position},
    {label:'PO',value:power===undefined?'--':Math.round(power)+' W',fill:(power??0)/150},
    {label:'SWR',value:swr===undefined?'--':swr.toFixed(2),fill:((swr??1)-1)/4},
    {label:'ALC',value:alc===undefined?'--':alc+' %',fill:(alc??0)/100},
    {label:'COMP',value:'--',fill:0}
  ]);
  function y(x:number){return 48+Math.pow((x-210)/190,2)*34;}
</script>
<div class="meter-bank" aria-label={t("Mierniki radia")}>
  <div class="analog" class:retro={retroFace}>
    <button class="face-choice" type="button" role="switch" aria-label={t("Podświetlenie S-metra")} aria-checked={retroFace} title={t("Podświetlenie S-metra")} onclick={toggleFace}><span aria-hidden="true"></span></button>
    <svg viewBox="0 0 420 150" preserveAspectRatio="none" role="img" aria-label={'S-meter '+rows[0].value}>
      <defs><linearGradient id={scaleId}>
        <stop offset="0%" stop-color={retroFace ? '#efd495' : '#f2f4f6'}/><stop offset="55%" stop-color={retroFace ? '#efd495' : '#f2f4f6'}/>
        <stop offset="55%" stop-color={retroFace ? '#ff9a76' : '#ffd257'}/><stop offset="80%" stop-color={retroFace ? '#ff9a76' : '#ffd257'}/>
        <stop offset="80%" stop-color={retroFace ? '#ff9a76' : '#ff565d'}/><stop offset="100%" stop-color={retroFace ? '#ff9a76' : '#ff565d'}/>
      </linearGradient></defs>
      <path d="M25 80 Q210 15 395 80" fill="none" stroke={'url(#'+scaleId+')'} stroke-width="2.5"/>
      <path d="M25 90 Q210 25 395 90" fill="none" stroke="var(--text-1)" stroke-width="1.5"/>

      {#each Array(33) as _,i}
        {@const x=26+i*11.5}
        <path d={'M'+x+' '+y(x)+'v-'+(i%4===0?7:3)} stroke="var(--text-2)"/>
      {/each}
      {#each labels as label,i}
        {@const x=26+367*(i<5 ? (i*2+1)/9*.55 : .55+(i-4)*.15)}
        <text class="dial-number" x={x} y={y(x)-12} text-anchor="middle" style:fill={i>=5 && retroFace?'#ff9a76':i>=6?'#ff565d':i>=5?'#ffd257':undefined}>{label}</text>
      {/each}
      {#each ['0','5','10','25','50','100','150W'] as label,i}
        {@const x=38+i*57}
        <text x={x} y={y(x)+29} text-anchor="middle">{label}</text>
      {/each}
      <text x="8" y="82">S</text><text x="4" y="100">PO</text>
      {#if units !== undefined}<path d={'M175 238 L'+(26+position*367)+' '+y(26+position*367)} stroke={retroFace ? '#fff0bb' : position >= .8 ? '#ff565d' : position >= .55 ? '#ffd257' : '#f2f4f6'} stroke-width="4" stroke-linecap="round" class="needle"/>{/if}
    </svg>
    <small>PEAK {peak===undefined?'--':'S'+peak}</small><strong>{rows[0].value}</strong>
  </div>
  <div class="meter-bars">
    {#each rows as row,i}
      {@const waiting = i >= 1 && i <= 3 && readingIsFresh(radio, radio.tx, now) && radio.tx.value === true && row.value === '--'}
      <div class="row">{#if i === 2 && openSwr}<button class="swr-link" aria-label={t("Otwórz mapę SWR")} onclick={openSwr}>{row.label}</button>{:else}<b>{row.label}</b>{/if}<div class="gauge"><div class="scale">{#each scales[i] as tick}<span>{tick}</span>{/each}</div><div class="segments"><i style:clip-path={'inset(0 '+(1-Math.max(0,Math.min(1,row.fill)))*100+'% 0 0)'}></i></div></div><output title={waiting ? t("Brak bieżącego pomiaru TX") : i===2?swrNote:undefined}>{row.value}{#if i===2&&swrNote}<small>{t("Ostatni pomiar")}</small>{:else if waiting}<small>{t("Brak próbki")}</small>{/if}</output>{#if i<kinds.length}<RxMeterHistory {radio} {now} kind={kinds[i]}/>{/if}</div>
    {/each}
  </div>
</div>
<style>
  .swr-link{font:inherit;font-weight:bold;color:inherit;background:none;border:0;padding:0;text-align:left;text-decoration:underline;text-underline-offset:2px;cursor:pointer}
  .meter-bank{display:grid;grid-template-columns:40% minmax(0,1fr);height:100%;gap:1.5%;padding:7px;box-sizing:border-box}.analog{--text-1:#eff2f5;--text-2:#bfc7cf;--text-3:#aeb8bf;background:radial-gradient(ellipse at 48% 124%,#343a40 0%,#1a1d21 39%,#141619 73%);position:relative;border:1px solid var(--bg-elevated);border-radius:4px;overflow:hidden}.analog svg{width:100%;height:100%;min-height:80px}.analog text{font:12px 'Arial Narrow',sans-serif;fill:var(--text-1)}.analog small,.analog strong{position:absolute;right:9px;color:var(--text-3);font:700 10px var(--font-mono)}.analog small{top:8px}.analog strong{bottom:8px}.needle{filter:drop-shadow(0 0 2px #333)}.meter-bars{display:grid;grid-template-rows:repeat(5,1fr);padding:4px 5px 6px 0}.row{position:relative;display:grid;grid-template-columns:38px minmax(0,1fr) 66px;align-items:end;gap:6px;color:var(--text-2)}.row b,.row output{font:700 12px var(--font-mono)}.row output small{display:block;font:8px var(--font-ui);color:var(--text-3)}.row output{text-align:right;color:var(--text-1)}.scale{display:flex;justify-content:space-between;font:9px var(--font-mono);color:var(--text-3)}.segments{background-color:#24282d!important;height:9px;margin-top:3px;background:repeating-linear-gradient(to right,var(--border) 0 3px,transparent 3px 5px)}.segments i{height:100%;display:block;background:linear-gradient(to right,#f2f4f6 0 55%,#ffd257 55% 80%,#ff565d 80%);mask:repeating-linear-gradient(to right,black 0 3px,transparent 3px 5px)}


  .analog.retro{--text-1:#ffe4ad;--text-2:#dcc18c;--text-3:#dac39f;background:radial-gradient(ellipse at 48% 95%,#58442a 0%,#382d21 55%,#211d19 100%);border-color:#64533f;box-shadow:inset 0 1px 5px #17130e}
  .analog text.dial-number{font:400 18px 'Arial Narrow',Arial,sans-serif}
  .analog .needle{filter:drop-shadow(1px 1px 1px #151310)}
  .analog strong{font-size:13px;color:var(--text-1)}
  .analog button.face-choice{position:absolute;top:1px;left:4px;z-index:1;display:grid;place-items:center;width:30px;height:24px;padding:0;border:0;background:transparent;cursor:pointer}
  .face-choice span{display:block;width:22px;height:10px;border:1px solid #6a7175;border-radius:4px;background:#1a1e20;box-shadow:inset 0 1px 2px #090a0b}
  .face-choice span::after{content:'';display:block;width:8px;height:8px;margin:1px;border-radius:2px;background:linear-gradient(#a6aaad,#656b6d)}
  .face-choice[aria-checked=true] span::after{transform:translateX(12px);background:#ffd287;box-shadow:0 0 4px #e6a14c}
  .face-choice:focus-visible{outline:2px solid currentColor;outline-offset:-2px}
  .meter-bank {min-height:0;overflow:hidden}
  .analog {min-height:0}
  .meter-bars {min-height:0;gap:4px}
  .row {min-height:24px}
  .scale {gap:3px;white-space:nowrap}
  @media(min-width:1051px) {
    .row {grid-template-columns:38px minmax(0,1fr) 66px 47px}
  }
  @media(max-width:760px) {
    .meter-bank {height:auto;grid-template-columns:minmax(0,1fr);grid-template-rows:110px auto;gap:10px;padding:8px;overflow:visible}
    .analog svg {height:110px;min-height:0}
    .meter-bars {gap:10px;padding:0;min-height:190px}
    .row {grid-template-columns:34px minmax(0,1fr) 70px;gap:5px;min-height:30px}
    .scale {font-size:10px}
  }
</style>
