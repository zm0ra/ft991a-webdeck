<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import { stationDirectories, stationProfileCall } from '../features/logbook/stations';

  let dialog = $state<HTMLDialogElement>();
  let callsign = $state('');

  export function open(rawCall:string) {
    const call=stationProfileCall(rawCall);
    if (!call || !dialog) return;
    callsign=call;
    dialog.showModal();
  }
</script>

<dialog bind:this={dialog} aria-label={'Profile stacji '+callsign}>
  <header><strong>{callsign}</strong><button type="button" onclick={()=>dialog?.close()}>{t('Zamknij')}</button></header>
  <nav aria-label={t("Katalogi znaków")}>
    {#each stationDirectories as directory}
      <a href={directory.url+encodeURIComponent(callsign)} target="_blank" rel="noopener noreferrer"
        aria-label={directory.name+' · '+callsign+' (nowa karta)'}>{directory.name} ↗</a>
    {/each}
  </nav>
</dialog>

<style>
  dialog{position:fixed;inset:0;margin:auto;max-width:90vw;padding:12px;border:1px solid #3c574f;border-radius:6px;color:#e0ede6;background:#101b1a}
  dialog::backdrop{background:#0007}
  header,nav{display:flex;align-items:center;gap:8px}header{justify-content:space-between;margin-bottom:10px}
  strong{font:600 16px var(--font-mono)}a{padding:5px 8px;border:1px solid #426357;border-radius:4px;color:#b8f3d9}
</style>
