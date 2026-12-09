<script lang="ts" module>
  import type { CwActivityTrack } from '../features/cw-decode/activity';
  import { cwDialFrequency, type CwTuneOrigin } from '../features/cw-decode/trace-tuning';
  export type ActivityRow = CwActivityTrack & {origin:CwTuneOrigin; frequencyHz:number};
</script>
<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import { reportEvidence } from '../features/logbook/cw-qso';
  import CwText from "./CwText.svelte";
  import StationProfileDialog from './StationProfileDialog.svelte';
  let profiles=$state<StationProfileDialog>();
  let {rows,selectedId,queued,done,waiting,select,queue,reply,canReply,ownCall,onHistory,nextExchange,prepare,busy} : {
    rows:ActivityRow[]; selectedId:string; queued:string[]; done:string[]; waiting:(row:ActivityRow)=>boolean;
    select:(row:ActivityRow)=>void; queue:(row:ActivityRow)=>void; reply:(row:ActivityRow)=>void;
    canReply:(row:ActivityRow)=>boolean; ownCall:string; onHistory:()=>void; nextExchange:(row:ActivityRow)=>string; prepare:(row:ActivityRow)=>void; busy:boolean;
  } = $props();
  let selectedSlot = $state(0);
  const visible = $derived.by(()=>{
    const ordered = [...rows].sort((a,b)=>b.at-a.at);
    const selected = ordered.find(r=>r.id===selectedId);
    if (!selected) return ordered.slice(0,4);
    const others = ordered.filter(r=>r!==selected).slice(0,3);
    others.splice(Math.min(selectedSlot,others.length),0,selected);
    return others;
  });
  const selected = $derived(rows.find(r=>r.id===selectedId));
  function pick(row:ActivityRow,slot:number){selectedSlot=slot;select(row);}
  const utc = (n:number)=>new Date(n).toISOString().slice(11,19);
</script>
{#snippet profile(call:string)}
  <button type="button" class="profile" aria-haspopup="dialog" aria-label={'Profile stacji '+call}
    onclick={event=>{event.stopPropagation();profiles?.open(call);}}>{call}</button>
{/snippet}
<section class="activity" aria-label={t("Aktywność CW")}>
  <header><h2>{t("Aktywność CW")}</h2>
    {#if selected}<span title={selected.message}>{#if selected.sender}{@render profile(selected.sender)}{:else}?{/if}{#if selected.addressee} do {@render profile(selected.addressee)}{/if} · {Math.round(selected.pitch)} Hz{selected.wpm ? ' · '+selected.wpm.toFixed(1)+' WPM' : ''}{Number.isFinite(selected.snr) ? ' · szczyt widma '+selected.snr.toFixed(1)+' dB nad tłem' : ''}</span><button onclick={onHistory}>{t('Historia')}</button>
    {#if selected.cq && canReply(selected)}<small class="proposal">TX · {selected.sender} DE {ownCall} K</small>{:else if nextExchange(selected)}<button disabled={busy} title="Wstaw do klucza CW" onclick={()=>prepare(selected)}>Wstaw: {nextExchange(selected)}</button>{/if}{/if}
  </header>
  {#if selected}
    {@const report = reportEvidence(selected.message)}
    {#if report}<div class="evidence">„{selected.message}” · {report.raw} = {report.value} · {selected.addressee ? 'adresat: '+selected.addressee : 'adresat nieustalony'}</div>{/if}
  {/if}
  <table><thead><tr><th>UTC</th><th title={t("Częstotliwość oszacowana z tonu odbieranego przez USB")}>RF ≈ MHz</th><th>Znak</th><th>Komunikat</th><th>{t("Stan / akcja")}</th></tr></thead>
  <tbody>
    {#each visible as row,i (row.id)}
      <tr class:chosen={selectedId===row.id} onclick={()=>pick(row,i)}>
        <td>{utc(row.at)}</td><td title={`Pomiar z tonu: ${row.frequencyHz.toLocaleString('pl-PL')} Hz`}><button type="button" class="frequency" aria-pressed={selectedId===row.id} aria-label={'Pokaż ślad '+(row.sender || Math.round(row.pitch)+' Hz')} onclick={event=>{event.stopPropagation();pick(row,i);}}>≈ {(cwDialFrequency(row.frequencyHz)/1e6).toFixed(5)}</button></td>
        <td>{#if row.sender}{@render profile(row.sender)}{:else}?{/if}</td>
        <td title={row.message}><span dir="rtl"><bdi>{#each (row.message || '…').split(' ') as word,j}{j ? ' ' : ''}{#if word && (word===row.sender || word===row.addressee)}{@render profile(word)}{:else}<CwText text={word}/>{/if}{/each}</bdi></span></td>
        <td class="actions">
          {#if done.includes(row.id)}<strong>Zrobiony</strong>
          {:else if waiting(row)}<strong>{ownCall && row.addressee===ownCall ? t("Odebrano odpowiedź") : t("Oczekuję na odpowiedź")}</strong>
          {:else}
            {#if row.cq && row.sender}<button disabled={!canReply(row)} onclick={e=>{e.stopPropagation();pick(row,i);reply(row);}}>Odpowiedz</button>{:else}<small>{t("Nasłuch")}</small>{/if}
            <button aria-pressed={queued.includes(row.id)} title={queued.includes(row.id)?t("Usuń z kolejki"):'Dodaj do kolejki'} onclick={e=>{e.stopPropagation();pick(row,i);queue(row)}}>{queued.includes(row.id)?'W kolejce':'+ Kolejka'}</button>
          {/if}
        </td>
      </tr>
    {:else}
      <tr><td class="empty" colspan="5">{t("Oczekiwanie na sygnały CW")}</td></tr>
    {/each}
  </tbody></table>
  {#if queued.length && rows.some(r=>queued.includes(r.id) && !visible.some(v=>v.id===r.id))}
    <select aria-label="Stacje w kolejce" value="" onchange={e=>{const row=rows.find(r=>r.id===e.currentTarget.value);if(row)pick(row,0);e.currentTarget.value='';}}><option value="">W kolejce ({queued.length})</option>{#each rows.filter(r=>queued.includes(r.id)) as r}<option value={r.id}>{r.sender || '?'} · {Math.round(r.pitch)} Hz</option>{/each}</select>
  {/if}
</section>
<StationProfileDialog bind:this={profiles}/>
<style>
  .evidence{font-size:12px;overflow-wrap:anywhere}
  .activity{min-width:0;background:var(--bg-panel);border:1px solid var(--border);border-radius:5px;padding:4px 7px}
  header{display:flex;align-items:baseline;gap:8px}h2{font-size:11px;letter-spacing:.1em;text-transform:uppercase;margin:0;color:var(--text-3)}
  header span,small{font-size:10px;color:var(--text-3)}table{width:100%;border-collapse:collapse;table-layout:fixed;font:11px var(--font-mono)}
  th,td{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left;padding:2px 3px;border-bottom:1px solid var(--border)}
  th{font:10px var(--font-sans);color:var(--text-2)}th:nth-child(1){width:8ch}th:nth-child(2){width:13ch}th:nth-child(3){width:9ch}th:last-child{width:17ch}
  td span{display:block;overflow:hidden;text-overflow:ellipsis}tr.chosen{background:var(--border)}tbody tr{cursor:pointer}
  .activity button{font:10px var(--font-sans);line-height:1.2;min-height:17px;padding:1px 3px;margin:0;white-space:nowrap}
  .actions button+button,.actions small+button{margin-left:3px}
  .activity .frequency,.activity .profile{font:inherit;min-height:0;padding:0;border:0;background:transparent;color:inherit}
  .activity .profile{color:var(--rx);text-decoration:underline;text-decoration-style:dotted;text-underline-offset:2px}
  .activity .profile:hover,.activity .profile:focus-visible{text-decoration-style:solid}

  .actions strong{font-size:10px}.empty{text-align:center;color:var(--text-3);padding:4px}.activity select{font-size:11px;height:20px;min-height:0}
</style>
