<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import Card from './SettingsCard.svelte';
  import { readingIsFresh,type RadioSnapshot } from '../radio/session-types';
  let {radio,now,onread,onrecall}:{radio:RadioSnapshot;now:number;onread?:()=>Promise<void>;onrecall?:(number:number)=>Promise<void>}=$props();
  let selected=$state(0), last=$state(0),filter=$state(''), busy=$state(false), message=$state('');
  const channels=$derived(radio.memories.epoch===radio.epoch?radio.memories.channels.filter(c=>c.status==='read'&&c.frequencyHz&&[c.number.toString().padStart(3,'0'),c.name,c.mode,(c.frequencyHz/1e6).toFixed(6)].join(' ').toUpperCase().includes(filter.trim().toUpperCase())).slice().sort((a,b)=>a.number-b.number):[]);
  const ready=$derived(!busy && radio.memories.status!=='reading' && readingIsFresh(radio,radio.tx,now) && !radio.tx.value && readingIsFresh(radio,radio.vox,now) && !radio.vox.value && radio.manualTx.phase==='idle');
  const current=$derived(channels.find(c=>c.number===selected)??channels[0]);
  const index=$derived(channels.findIndex(c=>c.number===last));
  const activeMemory=$derived(readingIsFresh(radio,radio.memoryChannel,now)?radio.memoryChannel.value:undefined);
  const label=(n:number)=>'M-'+String(n).padStart(3,'0');
  const epoch=$derived(radio.epoch);
  $effect(()=>{void epoch;selected=0;last=0;message='';});
  async function operate(n?:number){
    if (!ready || (n===undefined ? !onread : !onrecall || !channels.some(c=>c.number===n))) return;
    busy=true;message='';const epoch=radio.epoch;
    try {
      if(n===undefined) await onread!();
      else {
        await onrecall!(n);
        if(epoch===radio.epoch){selected=n;last=n;message='Radio potwierdziło przywołanie '+label(n)+'.';}
      }
    } catch(e){if(epoch===radio.epoch)message=e instanceof Error?e.message:'Operacja przerwana.';}
    finally {busy=false;}
  }
</script>
<div class="scan">
  <div class="main">
    <Card title={t("Ręczne przełączanie kanałów pamięci")}>
      <p>{t("Wybierz zapisany kanał lub przełączaj radio kolejno między kanałami z planu.")}</p>
      <p>{t("Odczytany numer pamięci:")} <strong>{activeMemory?label(activeMemory):t("Brak odczytu")}</strong></p>
      <label>{t("Kanał do przywołania")}<select value={current?.number??0} disabled={!channels.length||busy} onchange={e=>selected=Number(e.currentTarget.value)}>
        {#if !channels.length}<option value={0}>{t("Brak kanałów")}</option>{/if}
        {#each channels as c}<option value={c.number}>{label(c.number)} {c.name??''} · {((c.frequencyHz??0)/1e6).toFixed(6)} MHz</option>{/each}
      </select></label>
      <div class="actions">
        <button disabled={!ready||!onrecall||!current} onclick={()=>current&&operate(current.number)}>{t("Przywołaj wybrany kanał")}</button>
        <button disabled={!ready||!onrecall||index<1} onclick={()=>operate(channels[index-1].number)}>{t("Poprzedni kanał")}</button>
        <button disabled={!ready||!onrecall||index+1>=channels.length} onclick={()=>operate(channels[index+1].number)}>{t("Następny kanał")}</button>
      </div>
      <p role="status">{t(message)}</p>
    </Card>
    <Card title={t("Plan przeglądu")} meta={channels.length+' kanałów'}>
      {#if channels.length}<ol>{#each channels as c}<li><strong>{label(c.number)}</strong> {c.name??''} · {((c.frequencyHz??0)/1e6).toFixed(6)} MHz · {c.mode??'--'}</li>{/each}</ol>
      {:else}<p>{t("Brak odczytanych kanałów pasujących do filtra.")}</p>{/if}
    </Card>
  </div>
  <Card title={t("Odczyt i filtrowanie pamięci")}>
    <label>{t("Filtr kanałów")}<input bind:value={filter} placeholder={t("Numer, nazwa, MHz lub tryb")} /></label>
    <button disabled={!ready||!onread} onclick={()=>operate()}>{t("Odczytaj pamięci z radia")}</button>
    {#if radio.memories.status==='reading'}<p>Odczytano {radio.memories.completed} / {radio.memories.total}</p>{/if}
    <p>{t("Kanały są uporządkowane według numeru. Przywołanie wymaga odbioru i wyłączonego VOX.")}</p>
  </Card>
</div>
<style>
  .scan {padding:12px 16px;display:grid;grid-template-columns:minmax(0,1fr) minmax(15rem,20rem);align-items:start;gap:12px}.main {display:grid;gap:12px;min-width:0}.actions {display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}label {display:grid;gap:4px;margin-bottom:8px}select,input {min-width:0;max-width:100%}ol {max-height:45vh;overflow:auto;padding-left:1.75rem}li,p {font-size:13px;overflow-wrap:anywhere}li {margin-bottom:5px}@media(max-width:850px){.scan {grid-template-columns:minmax(0,1fr);padding:10px}}
</style>
