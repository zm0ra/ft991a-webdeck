<script lang="ts">
  import {cwMeaning} from '../features/cw-decode/vocabulary';
  import {looksLikeCall} from '../features/cw-decode/selected-trace';

  let {text,onpick,ownCall='',kind='CW'}:{
    text:string;
    onpick?:(field:'call'|'receivedReport',value:string)=>void;
    ownCall?:string;
    kind?:'CW'|'RTTY';
  }=$props();

  function selection(token:string) {
    if (!onpick) return;
    const word = token.toUpperCase().replace(/^[(:,;!?]+|[),.;:!?]+$/g,'');
    if (/^[1-5][1-9N][1-9N]$/.test(word)) return {field:'receivedReport' as const,value:word.replaceAll('N','9')};
    if (word !== ownCall.toUpperCase() && looksLikeCall(word)) return {field:'call' as const,value:word};
  }
</script>

{#each text.split(/(\s+)/) as token}
  {@const pick=selection(token)}
  {@const group=kind === 'CW' ? cwMeaning(token) : undefined}
  {#if pick}<button type="button" class={pick.field === 'call' ? 'decoded-token call' : 'decoded-token report'}
    title={pick.field === 'call' ? 'Dwuklik: wpisz znak do szkicu QSO' : 'Dwuklik: wpisz RST RX do szkicu QSO'}
    onclick={event => { if (event.detail === 0) onpick?.(pick.field,pick.value); }}
    ondblclick={()=>onpick?.(pick.field,pick.value)}>{token}</button>{:else if group}<strong class={group.kind} title={group.label}>{token}</strong>{:else}{token}{/if}
{/each}
<style>
  .call{color:#77deff}.turn{color:#f6cb75}.report{color:#84e4ac}
  .station{color:#d7b4ff}.request{color:#ffb48e}.social{color:#f6b6d2}
  button{display:inline;cursor:pointer;min-height:0;padding:0;border:0;background:none;font:inherit;text-decoration:underline dotted;text-underline-offset:2px;touch-action:manipulation}
</style>
