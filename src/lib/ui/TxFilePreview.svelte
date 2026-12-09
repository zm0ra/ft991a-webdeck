<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { onMount, untrack } from 'svelte';
  import { operatorOutputs } from '../audio/eq-reference';
  import { readDevicePreference } from '../platform/device-preferences';

  let {blob,disabled}: {blob:Blob|null; disabled:boolean} = $props();
  let outputs = $state<MediaDeviceInfo[]>([]);
  let selected = $state('');
  let offerPicker = $state(false);
  let panel:HTMLDivElement;
  let playing = $state(false);
  let error = $state('');
  let generation = 0;
  let player:HTMLAudioElement|null = null;
  let objectUrl = '';

  function stop() {
    generation++;
    const audio = player;
    player = null;
    playing = false;
    if (audio) {
      audio.onended = audio.onerror = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    objectUrl = '';
  }

  $effect.pre(() => {
    // Invalidate pending routing before a replacement file or a TX lock renders.
    void blob; void disabled;
    untrack(() => {stop(); error = '';});
  });

  async function play() {
    if (playing) {stop();return;}
    const sound = blob;
    if (!sound || disabled) return;
    const run = ++generation;
    playing = true; error = '';
    try {
      const available = operatorOutputs(await navigator.mediaDevices.enumerateDevices());
      if (run !== generation) return;
      outputs = available;
      const sink = [selected,readDevicePreference('rx.output')].find(id => available.some(d => d.deviceId === id)) ||
        (available.length === 1 ? available[0].deviceId : '');
      selected = sink;
      offerPicker = !available.length && typeof mediaWithPicker()?.selectAudioOutput === 'function';
      if (!sink) throw new Error(available.length ? 'Wybierz wyjście odsłuchu pliku.' : 'Brak nazwanych wyjść. Wybierz głośniki lub udostępnij wyjście w Ustawienia > Audio.');
      const audio = new Audio();
      player = audio;
      if (typeof audio.setSinkId !== 'function') throw new Error('Przeglądarka nie obsługuje wyboru głośników dla odtwarzacza.');
      await audio.setSinkId(sink);
      if (run !== generation || disabled || blob !== sound) return;
      if (audio.sinkId !== sink) throw new Error('Odtwarzacz nie przełączył się na wybrane głośniki. Wybierz wyjście ponownie.');
      objectUrl = URL.createObjectURL(sound);
      audio.onended = () => {if (run === generation) stop();};
      audio.onerror = () => {
        if (run !== generation) return;
        const message = audio.error?.message;
        stop();
        error = message || 'Przeglądarka nie mogła odtworzyć tego pliku.';
      };
      audio.src = objectUrl;
      await audio.play();
    } catch (reason) {
      if (run!==generation) return;
      stop();
      error=reason instanceof Error ? reason.message : 'Odsłuch jest niedostępny.';
    }
  }

  function mediaWithPicker() {
    return navigator.mediaDevices as MediaDevices & {selectAudioOutput?:()=>Promise<MediaDeviceInfo>};
  }
  async function pick() {
    stop();
    const run=generation;
    try {
      const picked=await mediaWithPicker().selectAudioOutput?.();
      const available=operatorOutputs(await navigator.mediaDevices.enumerateDevices());
      if (run!==generation) return;
      outputs=available;
      if (!picked || !available.some(d=>d.deviceId===picked.deviceId)) throw new Error('Wybierz słuchawki lub głośniki operatora.');
      selected=picked.deviceId;offerPicker=false;error='';
    } catch (reason) {if(run===generation)error=reason instanceof Error?reason.message:'Nie wybrano wyjścia.';}
  }
  onMount(()=>{
    const changed = ()=>{stop();outputs=[];selected='';error='';};
    navigator.mediaDevices?.addEventListener?.('devicechange',changed);
    const visibility=new MutationObserver(()=>{
      if(panel.closest('[hidden],[inert],details:not([open])')) stop();
    });
    for(let element:HTMLElement|null=panel;element;element=element.parentElement) visibility.observe(element,{attributes:true,attributeFilter:['hidden','inert','open']});
    return ()=>{stop();visibility.disconnect();navigator.mediaDevices?.removeEventListener?.('devicechange',changed);};
  });
</script>
<div class="preview" bind:this={panel}>
  {#if offerPicker}<button type="button" disabled={disabled||playing} onclick={pick}>{t("Wybierz głośniki")}</button>{/if}
  {#if outputs.length>1}
    <select aria-label={t("Wyjście odsłuchu pliku")} bind:value={selected} disabled={disabled||playing} onchange={()=>error=''}>
      <option value="">{t("Wybierz słuchawki lub głośniki")}</option>
      {#each outputs as output}<option value={output.deviceId}>{output.label}</option>{/each}
    </select>
  {/if}
  <button type="button" disabled={disabled||!blob} aria-pressed={playing} onclick={play}>{playing?t("Zatrzymaj odsłuch"):t("Odsłuchaj plik")}</button>
  {#if error}<small role="status">{t(error)}</small>{/if}
</div>
<style>
  .preview{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.preview select,.preview button{min-width:0;max-width:100%;font-size:12px}.preview small{width:100%}
</style>
