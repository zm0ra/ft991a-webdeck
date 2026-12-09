<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import TxFilePreview from './TxFilePreview.svelte';
  import {listTxFiles,readTxFile,saveTxFile} from '../features/recording/tx-file-library';
  import {onDestroy} from 'svelte';
  import {listRecordings,readRecordingTrack} from '../features/recording/archive';
  import {loadLogbook} from '../features/logbook/repository';
  let {showTransmit,onstart,onstop,enabled,active,transmitting=false,progress='',blockedReason='',onconnect}:{showTransmit:boolean;onstart?:(buffer:AudioBuffer,loop:boolean)=>Promise<void>;onstop?:()=>Promise<void>;enabled:boolean;active:boolean;transmitting?:boolean;progress?:string;blockedReason?:string;onconnect?:()=>void|Promise<void>}=$props();
  type Clip = {key:string; label:string; read:()=>Promise<Blob|null>};
  let previewBlob=$state.raw<Blob|null>(null);
  let buffer=$state.raw<AudioBuffer|null>(null),loop=$state(false);
  let uploads=$state.raw<Clip[]>([]),journal=$state.raw<Clip[]>([]);
  let selected=$state(''),archive=$state(false),initialized=false;
  let loading=$state(false),starting=$state(false),stopping=$state(false),error=$state('');
  let connecting=$state(false);
  let revision=0,dead=false,picker:HTMLInputElement;
  const locked=$derived(active||starting||stopping);
  const duration=(seconds:number)=>seconds.toLocaleString('pl-PL',{maximumFractionDigits:2})+' s';
  const preference='webdeck.filetx.selection';
  function remember(key:string){try{localStorage.setItem(preference,key);}catch{/* Session-only storage. */}}
  function localClip(row:{id:string;name:string;duration:number}):Clip {
    return {key:'file:'+row.id,label:row.name+' · '+duration(row.duration),read:()=>readTxFile(row.id)};
  }
  onDestroy(()=>{dead=true;revision++;if((active||starting)&&!stopping)void onstop?.().catch(()=>{});});
  async function decode(data:Blob|null){
    if(!data?.size)throw new Error('Brak próbek.');
    const decoded=await new OfflineAudioContext(1,1,48000).decodeAudioData(await data.arrayBuffer());
    if(!decoded.length)throw new Error('Brak próbek.');
    return decoded;
  }
  async function selectClip(clip:Clip){
    const run=++revision;
    selected=clip.key;buffer=null;previewBlob=null;loading=true;error='';
    try{
      const blob=await clip.read();
      const data=await decode(blob);
      if(run!==revision)return;
      buffer=data;previewBlob=blob;remember(clip.key);
    }catch{if(run===revision){selected='';remember('');error='Nie można odczytać wybranego nagrania.';}}
    finally{if(run===revision)loading=false;}
  }
  async function addFile(file:File){
    const run=++revision;
    selected='';buffer=null;previewBlob=null;loading=true;error='';remember('');
    try{
      const decoded=await decode(file);
      if(run!==revision)return;
      let clip:Clip;
      try{clip=localClip(await saveTxFile(file,decoded.duration));}
      catch{
        clip={key:'session:'+crypto.randomUUID(),label:file.name+' · '+duration(decoded.duration),read:async()=>file};
        if(run===revision)error='Pamięć przeglądarki jest niedostępna. Plik jest dostępny do zamknięcia pulpitu.';
      }
      if(run!==revision)return;
      uploads=[...uploads.filter(c=>c.key!==clip.key),clip];selected=clip.key;buffer=decoded;previewBlob=file;remember(clip.key);
    }catch{if(run===revision)error='Nie można odczytać tego nagrania. Wybierz WAV lub format obsługiwany przez przeglądarkę.';}
    finally{if(run===revision)loading=false;}
  }
  async function openArchive(){
    if(locked||loading)return;
    const run=++revision;loading=true;error='';archive=true;
    try{
      const [records,qsos]=await Promise.all([listRecordings(),loadLogbook().catch(()=>[])]);
      if(run!==revision)return;
      const names=new Map(qsos.map(q=>[q.id,q.call]));
      journal=records.filter(r=>r.status!=='active').flatMap(r=>(['rx','tx'] as const).flatMap(track=>{
        const info=r.tracks[track];if(!info?.samples)return [];
        const date=new Date(r.createdAt).toLocaleString('pl-PL');
        return [{key:'qso:'+r.id+':'+track,read:()=>readRecordingTrack(r.id,track),label:[r.qsoId?names.get(r.qsoId):'',date,track.toUpperCase(),duration(info.samples/info.rate),r.status==='incomplete'?'fragment':''].filter(Boolean).join(' · ')}];
      }));
      if(selected.startsWith('qso:')&&!journal.some(c=>c.key===selected)){selected='';buffer=null;previewBlob=null;remember('');}
    }catch{if(run===revision)error='Nie udało się odczytać archiwum nagrań.';}
    finally{if(run===revision)loading=false;}
  }
  async function initialize(){
    if(initialized)return;
    initialized=true;loading=true;
    let key='';
    try{uploads=(await listTxFiles()).map(localClip);key=localStorage.getItem(preference)??'';}
    catch{/* New files can still be selected when storage is unavailable. */}
    if(dead)return;
    loading=false;
    if(key.startsWith('qso:'))await openArchive();
    const clip=[...uploads,...journal].find(c=>c.key===key);
    if(clip&&!dead)await selectClip(clip);
  }
  async function start(){
    if(!buffer||!enabled||locked||loading||!onstart)return;
    starting=true;error='';
    try{await onstart(buffer,loop);}catch(e){if(!dead)error=e instanceof Error?e.message:'Nie udało się rozpocząć nadawania.';}
    finally{starting=false;}
  }
  async function connect(){
    if(!onconnect||connecting||locked)return;
    connecting=true;error='';
    try{await onconnect();}catch(e){if(!dead)error=e instanceof Error?e.message:'Nie udało się połączyć z radiem.';}
    finally{connecting=false;}
  }
  async function stop(){
    if(stopping||!onstop)return;
    stopping=true;error='';
    try{await onstop();}catch(e){if(!dead)error=e instanceof Error?e.message:'Nie potwierdzono zatrzymania.';}
    finally{stopping=false;}
  }
</script>
<details class="tx-file" data-local-keyboard ontoggle={e=>{if(e.currentTarget.open)void initialize();}}><summary>{t('Nadawanie pliku audio')}</summary>
  <div class="body">
    <input hidden bind:this={picker} aria-label={t("Plik audio")} type="file" accept="audio/*,.wav" disabled={locked||loading} onchange={e=>{
      const file=e.currentTarget.files?.[0];if(file)void addFile(file);e.currentTarget.value='';
    }}/>
    <div class="actions"><button type="button" disabled={locked||loading} onclick={()=>picker.click()}>{t("Dodaj plik audio")}</button>
    <button type="button" disabled={locked||loading} onclick={openArchive}>{archive?t("Odśwież listę nagrań"):t("Wybierz z nagrań dziennika")}</button></div>
    <label>Nagranie do nadania<select value={selected} disabled={locked||loading||(!uploads.length&&!journal.length)} onchange={e=>{
      const clip=[...uploads,...journal].find(c=>c.key===e.currentTarget.value);if(clip)void selectClip(clip);
    }}><option value="" disabled>{t("Wybierz nagranie")}</option>
      {#if uploads.length}<optgroup label={t("Własne pliki")}>{#each uploads as c (c.key)}<option value={c.key}>{c.label}</option>{/each}</optgroup>{/if}
      {#if journal.length}<optgroup label={t("Dziennik QSO")}>{#each journal as c (c.key)}<option value={c.key}>{c.label}</option>{/each}</optgroup>{/if}
    </select></label>
    {#if archive&&!journal.length&&!loading&&!error}<small>{t("Brak zapisanych ścieżek w archiwum.")}</small>{/if}
    {#if loading}<small role="status">Wczytywanie…</small>{/if}
    <TxFilePreview blob={previewBlob} disabled={locked||loading}/>
    <label>Odtwarzanie<select disabled={locked} bind:value={loop}><option value={false}>Jednokrotnie</option><option value={true}>{t("W pętli")}</option></select></label>
    <small>{loop?t("Plik będzie powtarzany podczas jednej sesji PTT do zatrzymania nadawania."):t("Po zakończeniu pliku radio wróci do odbioru.")}</small>
    {#if showTransmit}<div class="actions"><button type="button" disabled={!enabled||!onstart||!buffer||locked||loading} onclick={start}>{t("Nadaj plik")}</button>
    <button type="button" disabled={!onstop||(!active&&!starting)||stopping} onclick={stop}>{t("Zatrzymaj nadawanie pliku")}</button></div>{/if}
    {#if !enabled && !locked}<small role="status">{blockedReason||t("Nadawanie pliku jest niedostępne.")}</small>
      {#if onconnect}<button type="button" disabled={connecting} onclick={connect}>{t('Połącz radio')}</button>{/if}
    {:else if !buffer && !locked && !loading}<small>{t("Wybierz nagranie do nadania.")}</small>{/if}
    {#if stopping}<strong role="status">{t("Zatrzymywanie pliku i sprawdzanie powrotu do odbioru.")}</strong>{:else if transmitting}<strong role="status">{t("Trwa nadawanie pliku")}</strong>{:else if active||starting}<strong role="status">{progress||t("Przygotowywanie nadawania pliku")}</strong>{/if}
    {#if error}<small role="alert">{t(error)}</small>{/if}
  </div>
</details>
<style>
  .tx-file {min-width:0;margin-top:8px;font-size:12px}.tx-file summary {cursor:pointer}.body {display:grid;gap:6px;padding-top:6px}.body label {display:grid;gap:3px}.body input,.body select,.body button {min-width:0;max-width:100%;font-size:12px}.body small {overflow-wrap:anywhere}.actions {display:flex;flex-wrap:wrap;gap:4px}
</style>
