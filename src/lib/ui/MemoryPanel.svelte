<script lang="ts">
  import {language, t} from "../i18n/language.svelte";
  /**
   * Toolbar, table and component styles adapted from FT-991A WebControl
   * MemoryView.svelte, Card, Button, Tabs and Badge (GPLv3). Browser-local memory callbacks.
   */
  import { onDestroy } from 'svelte';
  import { createMemoryWorkspace, type MemoryWorkspace, type MemoryDraft as Draft } from './memory-workspace';
  import { memoryTxFrequency } from '../cat/memory-details';
  import { decodeMemoryReply } from '../cat/memory-codec';
  import { parseChirpProposals } from '../cat/chirp-import';
  import { exportChirpSubset } from '../cat/chirp-export';
  import { diffMemoryPatch, encodeMemoryPatch, MEMORY_MODES, memoryRepliesEquivalent, parseMemoryBackup, parseMemoryMHz, serializeMemoryCsv, serializeMemoryJson, type MemoryPatch } from '../cat/memory-edit';
  import Card from './SettingsCard.svelte';
  import Button from './SettingsButton.svelte';
  import { readingIsFresh, type RadioSnapshot } from '../radio/session-types';
  import type { MemoryChannel } from '../cat/memory-codec';
  import Icon from './Icon.svelte';
  import MemoryScanPanel from './MemoryScanPanel.svelte';

  let fallbackWorkspace = $state(createMemoryWorkspace());
  let { radio, now, onread, oncancel, onwrite, onrecall, onscanmeter, onreadpms, onstartpms, onstoppms, workspace = fallbackWorkspace }: {
    radio: RadioSnapshot;
    workspace?: MemoryWorkspace;
    now: number;
    onread: () => Promise<void>;
    oncancel: () => void;
    onrecall: (number: number) => Promise<void>;
    onscanmeter: () => Promise<number>;
    onreadpms: () => Promise<MemoryChannel[]>;
    onstartpms: (pair:number,direction:1|2) => Promise<void>;
    onstoppms: () => Promise<void>;
    onwrite?: (number:number,patch:MemoryPatch,expectedRaw:string) => Promise<void>;
  } = $props();
  let starting = $state(false);
  let writing=$state(false);
  let actionError = $state('');
  let actionEpoch = $state('');
  let search = $state('');
  let bank = $state('ALL');

  const memories = $derived(radio.memories);
  const sameEpoch = $derived(Boolean(radio.epoch && memories.epoch === radio.epoch));
  const channels = $derived(sameEpoch ? memories.channels : []);
  const currentActionError = $derived(actionEpoch === radio.epoch ? actionError : '');
  const busy = $derived(writing || starting || sameEpoch && memories.status === 'reading');
  const freshRx = $derived(readingIsFresh(radio, radio.tx, now) && radio.tx.value === false);
  const freshVoxOff = $derived(readingIsFresh(radio, radio.vox, now) && radio.vox.value === false);
  const canRead = $derived(!busy && radio.status === 'ready' && freshRx && freshVoxOff && radio.manualTx.phase === 'idle');
  const reason = $derived(busy ? t('Trwa odczyt kanałów. Możesz go anulować.')
    : radio.status !== 'ready' ? t('Połącz radio, aby odczytać pamięci.')
    : radio.manualTx.phase !== 'idle' ? t('Zakończ PTT przed odczytem pamięci.')
    : !freshRx ? t('Odczyt wymaga świeżego potwierdzenia RX.')
    : !freshVoxOff ? t('Odczyt wymaga świeżego potwierdzenia VOX OFF.')
    : t('Odczyt kanałów 001-099 bez zmiany częstotliwości i wybranej pamięci.'));
  const listedChannels = $derived(channels.filter(channel => channel.status === 'read').length);
  const scanCounts = $derived(memories.scanCounts);
  const visible = $derived(channels.filter(channel => {
    const query = search.trim().toLocaleLowerCase('pl');
    return (!workspace.diffOnly || workspace.drafts[channel.number]!==undefined) && (bank === 'ALL' || bankFor(channel) === bank) && (!query || [numberLabel(channel.number), channel.name ?? '', channel.mode ?? '', channel.frequencyHz === undefined ? '' : String(channel.frequencyHz), frequency(channel)]
      .some(value => value.toLocaleLowerCase('pl').includes(query)));
  }));
  const jobLabels = { idle: 'Odczyt nie został rozpoczęty.', cached: 'Poprzedni odczyt.', reading: 'Odczytywanie pamięci...', complete: 'Odczyt zakończony.', cancelled: 'Odczyt anulowany.', error: 'Błąd odczytu.' } as const;
  function memoryText(source: string): string {
    if (language.code === 'pl') return source;
    let match = source.match(/^Radio potwierdziło kanał (\d+)\.$/);
    if (match) return `${t('Radio potwierdziło kanał')} ${match[1]}.`;
    match = source.match(/^CH(\d+): zapisano lokalny szkic, bez wysyłania do radia\.$/);
    if (match) return `CH${match[1]}: ${t('zapisano lokalny szkic, bez wysyłania do radia.')}`;
    match = source.match(/^Zapis: (\d+)\/(\d+)\. Weryfikacja CH(\d+)\.\.\.$/);
    if (match) return `${t('Zapis')}: ${match[1]}/${match[2]}. ${t('Weryfikacja kanału')} CH${match[3]}...`;
    match = source.match(/^Zapis: potwierdzono (\d+)\/(\d+)\.( Kolejne zapisy anulowane\.)?$/);
    if (match) return `${t('Zapis potwierdzony')}: ${match[1]}/${match[2]}.${match[3] ? ` ${t('Kolejne zapisy anulowane.')}` : ''}`;
    return t(source);
  }
  const tones: Readonly<Record<number, string>> = { 0: 'OFF', 1: 'CTCSS ENC/DEC', 2: 'CTCSS ENC', 3: 'DCS ENC/DEC', 4: 'DCS ENC' };
  function numberLabel(number: number): string { return String(number).padStart(3, '0'); }
  function frequency(channel: MemoryChannel): string {
    if (channel.status !== 'read' || !channel.frequencyHz) return '-';
    const hz = channel.frequencyHz;
    const rest = String(hz % 1_000_000).padStart(6, '0');
    return `${Math.floor(hz / 1_000_000)}.${rest.slice(0, 3)}.${rest.slice(3)}`;
  }
  function clarifier(channel: MemoryChannel): string {
    if (channel.status !== 'read' || channel.clarifierOffsetHz === undefined) return '-';
    const flags = [channel.rxClarifier ? 'RX' : '', channel.txClarifier ? 'TX' : ''].filter(Boolean);
    return flags.length ? `${channel.clarifierOffsetHz >= 0 ? '+' : ''}${channel.clarifierOffsetHz} Hz (${flags.join('/')})` : 'OFF';
  }
  async function read(): Promise<void> {
    if (!canRead) return;
    const epoch = radio.epoch;
    starting = true;
    actionError = '';
    actionEpoch = epoch;
    try { await onread(); }
    catch (error) {
      if (radio.epoch === epoch) actionError = error instanceof Error ? error.message : 'Nie udało się odczytać pamięci.';
    } finally { starting = false; }
  }

  const banks = ['ALL', '2M', '70CM', 'HF', 'SAT', 'DIG', 'PMR', 'RX', 'PMS'];
  const availableBanks = new Set(['ALL', '2M', '70CM', 'HF', 'RX']);
  const cols: [string, string, number][] = [['#','n',40],['Nazwa','name',150],['RX','rx',110],['TX','tx',110],['Offset','off',108],['Emisja','mode',70],['Szer.','w',70],['CTCSS TX','ctx',78],['CTCSS RX','crx',78],['DCS','dcs',56],['Pasmo RX','bank',70]];
  const files = [['Zapisz plik','save'],['Wczytaj plik','folder-open'],['Import','file-input'],['Baza przemienników','database'],['Eksport CSV','table'],['Eksport CHIRP CSV','table'],['Eksport ADIF','file-down']];
  const unsupported = 'Ta funkcja nie jest jeszcze dostępna. Dodawanie, usuwanie, tony i offsety pozostają wyłączone.';
  function bankFor(channel: MemoryChannel): string {
    if (channel.status !== 'read' || channel.frequencyHz === undefined) return '-';
    const mhz = channel.frequencyHz / 1e6;
    return mhz >= 144 && mhz <= 148 ? '2M' : mhz >= 430 && mhz <= 440 ? '70CM' : mhz < 30 ? 'HF' : 'RX';
  }
  function widthFor(mode?: string): string { return mode === 'FM' ? 'Szeroki' : mode === 'FM-N' ? 'Wąski' : '-'; }
  function txFrequency(channel: MemoryChannel): string {
    const frequencyHz = memoryTxFrequency(channel);
    return frequencyHz === undefined ? '?' : frequency({...channel, frequencyHz});
  }
  function tone(channel: MemoryChannel, part: 'tx' | 'rx' | 'dcs'): string {
    if (channel.toneMode === undefined) return '?';
    const active = part === 'tx' ? [1,2].includes(channel.toneMode) : part === 'rx' ? channel.toneMode === 1 : [3,4].includes(channel.toneMode);
    if (!active) return 'OFF';
    return part === 'dcs' ? channel.dcsCode ?? '?' : channel.ctcssHz?.toFixed(1) ?? '?';
  }
  function rowTitle(channel: MemoryChannel): string {
    return channel.error ?? `${tones[channel.toneMode ?? -1] ?? 'Ton nieustalony'}; CLAR: ${clarifier(channel)}. Offset z menu EX, ton z pamięci SPR.`;
  }
  function buttonStyle(variant: string): string {
    const colors: Record<string, string[]> = { success:['var(--ok)','var(--text-on-accent)','var(--ok)'], warning:['transparent','var(--warn)','var(--warn)'], secondary:['var(--bg-elevated)','var(--text-1)','var(--border-strong)'], ghost:['transparent','var(--text-2)','transparent'] };
    const [bg, fg, border] = colors[variant] ?? colors.secondary;
    return `height:var(--control-h);padding:0 12px;font-size:var(--fs-3);color:${fg};background:${bg};border:1px solid ${border};`;
  }


  let cancelWrite=false;
  let writeGeneration=0;
  let fileGeneration=0;
  let disposed=false;
  let operationStatus=$state('');
  let fileInput:HTMLInputElement;
  const downloadUrls=new Set<string>();
  const staged=$derived(Object.entries(workspace.drafts).map(([number,draft])=>({number:Number(number),...draft})).sort((a,b)=>a.number-b.number));
  async function recall(number: number) {
    starting = true;
    actionEpoch = radio.epoch;
    actionError = '';
    try {
      await onrecall(number);
      operationStatus = `Radio potwierdziło kanał ${numberLabel(number)}.`;
    } catch (error) {
      actionError = error instanceof Error ? error.message : 'Nie potwierdzono zmiany kanału.';
    } finally { starting = false; }
  }
  const selectedChannel=$derived(channels.find(channel=>channel.number===workspace.selected));
  const stageCheck=$derived.by(()=>{
    if(!selectedChannel || !workspace.editorRaw)return {patch:{} as MemoryPatch,error:'Wybierz odczytany kanał.'};
    try {
      const base=decodeMemoryReply(workspace.editorRaw,selectedChannel.number);
      const patch=diffMemoryPatch(base,{name:workspace.editorName,frequencyHz:parseMemoryMHz(workspace.editorMHz),mode:workspace.editorMode});
      if(Object.keys(patch).length)encodeMemoryPatch(base,patch);
      return {patch,error:''};
    }catch(error){return {patch:{} as MemoryPatch,error:error instanceof Error?error.message:'Niepoprawne dane kanału.'};}
  });
  function currentChannel(number:number):MemoryChannel|undefined {if(radio.status!=='ready')return;return channels.find(channel=>channel.number===number&&channel.status==='read'&&channel.raw);}
  function contextMatches(number:number,draft:Draft):boolean {
    const current=currentChannel(number);
    return !!current?.raw&&draft.epoch===radio.epoch&&memoryRepliesEquivalent(number,current.raw,draft.expectedRaw);
  }
  function validDraft(number:number,draft:Draft):boolean {
    if(!contextMatches(number,draft))return false;
    try{encodeMemoryPatch(currentChannel(number)!,draft.patch);return true;}catch{return false;}
  }
  const canWrite=$derived(Boolean(onwrite&&!busy&&radio.status==='ready'&&freshRx&&freshVoxOff&&radio.manualTx.phase==='idle'&&staged.length&&staged.every(draft=>validDraft(draft.number,draft))));
  const draftsNeedReview=$derived(staged.some(draft=>!contextMatches(draft.number,draft)));
  const editorContext=$derived(radio.status==='ready'&&!!selectedChannel?.raw&&workspace.editorEpoch===radio.epoch&&memoryRepliesEquivalent(selectedChannel.number,selectedChannel.raw,workspace.editorRaw));
  function openEditor(channel:MemoryChannel):void {
    if(busy||radio.status!=='ready'||channel.status!=='read'||!channel.raw)return;
    workspace.selected=channel.number;
    const draft=workspace.drafts[channel.number];
    const desired=draft?.patch??{};
    const sameOrigin=draft && contextMatches(channel.number,draft);
    workspace.editorRaw=sameOrigin?draft.expectedRaw:channel.raw;
    workspace.editorEpoch=radio.epoch;
    const base=decodeMemoryReply(workspace.editorRaw,channel.number);
    workspace.editorName=desired.name??base.name??'';
    workspace.editorMHz=String((desired.frequencyHz??base.frequencyHz!)/1e6);
    workspace.editorMode=desired.mode??base.mode!;
    workspace.editing=true;
    if(draft && !sameOrigin)operationStatus='Szkic otwarto na tle nowego odczytu. Sprawdź wartości i ponownie zachowaj szkic przed zapisem w radiu.';
  }
  function stageEditor():void {
    if(!selectedChannel||!editorContext||stageCheck.error||busy)return;
    if(!Object.keys(stageCheck.patch).length){delete workspace.drafts[selectedChannel.number];workspace.editing=false;return;}
    workspace.drafts[selectedChannel.number]={patch:{...stageCheck.patch},expectedRaw:workspace.editorRaw,epoch:workspace.editorEpoch,source:'edit'};
    operationStatus=`CH${numberLabel(selectedChannel.number)}: zapisano lokalny szkic, bez wysyłania do radia.`;
    workspace.editing=false;
  }
  function discardSelected():void {if(workspace.selected!==null)delete workspace.drafts[workspace.selected];workspace.editing=false;}
  function download(content:string,type:string,suffix:string):void {
    const url=URL.createObjectURL(new Blob([content],{type}));downloadUrls.add(url);
    const link=document.createElement('a');link.href=url;link.download=`ft991a-memory-${new Date().toISOString().slice(0,10)}.${suffix}`;link.click();
    setTimeout(()=>{URL.revokeObjectURL(url);downloadUrls.delete(url);},1000);
    operationStatus='Zapisano odczyt radia do pliku. Lokalne szkice nie są odczytami i nie zostały dołączone.';
  }
  function fileEnabled(label:string):boolean {return !busy&&(label==='Wczytaj plik'||label==='Import'||(['Zapisz plik','Eksport CSV','Eksport CHIRP CSV'].includes(label)&&channels.length>0));}
  function fileAction(label:string):void {
    if(!fileEnabled(label))return;
    if(label==='Wczytaj plik'||label==='Import'){
      fileInput.accept=label==='Import'?'.csv,text/csv':'.json,application/json';
      fileInput.click();
    }
    else if(label==='Zapisz plik')download(serializeMemoryJson(channels),'application/json','json');
    else if(label==='Eksport CSV')download(serializeMemoryCsv(channels),'text/csv;charset=utf-8','csv');
    else if(label==='Eksport CHIRP CSV'){
      const result=exportChirpSubset(channels);
      workspace.chirpExcluded=result.excluded;
      if(result.exported.length){download(result.csv,'text/csv;charset=utf-8','chirp.csv');workspace.chirpStatus=`CHIRP CSV zawiera ${result.exported.length} kanałów analogowych z potwierdzonym odczytem MT.`;}
      else workspace.chirpStatus='Nie utworzono pliku: żaden kanał nie ma kompletu danych obsługiwanego przez CHIRP.';
    }
  }
  async function loadFile(event:Event):Promise<void> {
    const input=event.currentTarget as HTMLInputElement;const file=input.files?.[0];input.value='';
    if(!file)return;
    const ticket=++fileGeneration;
    workspace.fileDrafts=[];workspace.fileName='';workspace.chirpFile=false;workspace.fileStatus='';
    try{
      if(file.size>262144)throw new Error('Plik kopii przekracza limit 256 KiB.');
      const text=await file.text();
      const csv=/\.csv$/i.test(file.name);
      const parsed=csv?parseChirpProposals(text):parseMemoryBackup(text);
      if(disposed||ticket!==fileGeneration)return;
      workspace.fileDrafts=parsed.drafts;workspace.fileName=file.name;workspace.chirpFile=csv;
      workspace.fileStatus=`Załadowano ${parsed.drafts.length} propozycji z pliku, pominięto ${parsed.skipped} pustych lub nieustalonych. Nic nie wysłano do radia.`;
    }catch(error){if(!disposed&&ticket===fileGeneration)workspace.fileStatus=error instanceof Error?error.message:'Nie udało się odczytać pliku pamięci.';}
  }
  function stageFile():void {
    if(busy)return;
    if(radio.status!=='ready'){workspace.fileStatus='Najpierw połącz radio i odczytaj istniejące kanały.';return;}
    let count=0,unchanged=0,unavailable=0;
    for(const proposal of workspace.fileDrafts){
      const current=currentChannel(proposal.number);
      if(!current?.raw||workspace.drafts[proposal.number]||(workspace.chirpFile&&(current.shift!=='simplex'||current.toneMode!==0||current.rxClarifier||current.txClarifier))){unavailable++;continue;}
      try{
        const patch=diffMemoryPatch(current,proposal.patch);
        if(!Object.keys(patch).length){unchanged++;continue;}
        encodeMemoryPatch(current,patch);
        workspace.drafts[proposal.number]={patch,expectedRaw:current.raw,epoch:radio.epoch,source:'file'};count++;
      }catch{unavailable++;}
    }
    workspace.fileStatus=`Lokalne szkice: ${count}; bez zmian: ${unchanged}; pominięte (brak zgodnego kanału lub istniejący szkic): ${unavailable}. Nic nie wysłano do radia.`;
  }
  function cancelOperation():void {
    if(writing){cancelWrite=true;operationStatus='Zatrzymano kolejne zapisy. Bieżąca próba musi zakończyć weryfikację i powrót do VFO.';}
    else oncancel();
  }
  async function writeAll():Promise<void> {
    if(!canWrite||!onwrite)return;
    const ticket=++writeGeneration,epoch=radio.epoch;
    const items=staged.map(draft=>({...draft,patch:{...draft.patch}}));
    writing=true;cancelWrite=false;
    let completed=0;
    try{
      for(const item of items){
        if(disposed||cancelWrite||ticket!==writeGeneration||epoch!==radio.epoch)break;
        if(radio.status!=='ready'||radio.manualTx.phase!=='idle'||!validDraft(item.number,item))throw new Error(`CH${numberLabel(item.number)}: odczyt lub połączenie zmieniły się. Odczytaj kanały ponownie.`);
        operationStatus=`Zapis: ${completed}/${items.length}. Weryfikacja CH${numberLabel(item.number)}...`;
        await onwrite(item.number,item.patch,item.expectedRaw);
        if(disposed||ticket!==writeGeneration)break;
        if(epoch!==radio.epoch)throw new Error('Połączenie zmieniło się podczas zapisu.');
        const observed=currentChannel(item.number);
        const wanted=encodeMemoryPatch(decodeMemoryReply(item.expectedRaw,item.number),item.patch);
        if(!observed?.raw||!memoryRepliesEquivalent(item.number,observed.raw,wanted))throw new Error(`CH${numberLabel(item.number)}: brak zgodnego odczytu po zapisie. Sprawdź radio; kolejne zapisy przerwano.`);
        delete workspace.drafts[item.number];completed++;
      }
      if(!disposed&&ticket===writeGeneration)operationStatus=`Zapis: potwierdzono ${completed}/${items.length}.${cancelWrite?' Kolejne zapisy anulowane.':''}`;
    }catch(error){if(!disposed&&ticket===writeGeneration)operationStatus=`${error instanceof Error?error.message:'Zapis niepotwierdzony.'} Sprawdź radio i odczytaj pamięci przed ponowieniem. Pozostałe szkice zachowano.`;}
    finally{if(!disposed&&ticket===writeGeneration)writing=false;}
  }
  function actionTitle(label:string,disabled:boolean):string {
    if(label==='Odczytaj z radia')return reason;
    if(label.startsWith('Zapisz w radiu'))return 'Wyślij tylko lokalne zmiany istniejących kanałów. Wymagane świeże RX, VOX OFF i niezmieniony odczyt. Zapis może czasowo wybrać pamięć; kontroler sprawdzi powrót do VFO. Po błędzie sprawdź radio.';
    if(label==='Tylko szkice')return 'Filtr lokalnych szkiców, bez poleceń CAT.';
    return disabled?unsupported:'Operacja lokalna. Nie wysyła danych do radia.';
  }
  onDestroy(()=>{if(starting || memories.status==='reading')oncancel();disposed=true;fileGeneration++;writeGeneration++;cancelWrite=true;for(const url of downloadUrls)URL.revokeObjectURL(url);downloadUrls.clear();});
</script>

{#snippet glyph(name: string, size: number = 14)}
  <Icon {name} {size} />
{/snippet}
{#snippet action(label: string, icon: string, variant: string = 'secondary', disabled: boolean = true, handler?: () => void)}
  <button type="button" class="ds-button" {disabled} onclick={handler} style={buttonStyle(variant)} title={actionTitle(label,disabled)}>
    {@render glyph(icon, icon === 'download' || icon === 'upload' ? 15 : 14)}<span>{label}</span>
  </button>
{/snippet}

<div class="mem" aria-label={t('Pamięci radia')} aria-busy={busy}>
  <p class="write-hint memory-model">{t('Edycja tworzy lokalny szkic. Dopiero „Zapisz w radiu” wysyła zmiany przez CAT. Szkice i wczytany plik pozostają w tej karcie po otwarciu pomocy lub ustawień.')}</p>
  {#if draftsNeedReview}<p class="write-hint" role="status">{t('Szkice zachowano, ale połączenie lub odczyt kanałów zmieniły się. Zapis jest zablokowany. Odczytaj pamięci i ponownie zatwierdź potrzebne szkice w edytorze.')}</p>{/if}
  <section class="ds-card toolbar-card" aria-label={t('Narzędzia pamięci')}>
    <div class="ds-card-body mem-toolbar">
      {@render action(t('Odczytaj z radia'), 'download', 'success', !canRead, () => { void read(); })}
      {@render action(staged.length ? `${t('Zapisz w radiu')} (${staged.length})` : t('Zapisz w radiu'), 'upload', 'warning', !canWrite, () => {void writeAll();})}
      {@render action(t('Przywołaj kanał'), 'radio', 'success', !canRead || selectedChannel?.status !== 'read', () => { if (selectedChannel) void recall(selectedChannel.number); })}
      {@render action(t('Tylko szkice'), 'git-compare', 'ghost', staged.length===0, () => {workspace.diffOnly=!workspace.diffOnly;})}
      <span class="vrule"></span>
      {@render action(t('Dodaj'), 'plus')}{@render action(t('Edytuj'), 'pencil', 'secondary', !selectedChannel || selectedChannel.status!=='read' || radio.status!=='ready' || busy, () => {if(selectedChannel)openEditor(selectedChannel);})}{@render action(t('Powiel'), 'copy')}
      <span class="del-gap"></span>{@render action(t('Usuń'), 'trash-2')}
      <span class="vrule"></span>{@render action(t('Sprawdź'), 'shield-check', 'ghost')}
      <span class="vrule files-inline"></span>
      <span class="files-inline">{#each files as [label, icon] (label)}{@render action(t(label), icon, 'ghost', !fileEnabled(label), () => fileAction(label))}{/each}</span>
      <details class="files-dropdown">
        <summary class="files-summary">{@render glyph('folder')} {t('PLIKI')} {@render glyph('chevron-down', 12)}</summary>
        <div class="files-menu">{#each files as [label, icon] (label)}<button type="button" class="files-item" disabled={!fileEnabled(label)} onclick={() => fileAction(label)} title={fileEnabled(label)?t('Operacja lokalna'):unsupported}>{@render glyph(icon)}{t(label)}</button>{/each}</div>
      </details>
      <span class="spacer"></span>
      {#if staged.length}<span class="ds-badge local">{staged.length} {t('SZKICE LOKALNE')}</span>{/if}
      {#if operationStatus}<span class="memory-status" role="status">{memoryText(operationStatus)}</span>{/if}
      {#if busy}<button type="button" class="ds-button" style={buttonStyle('ghost')} onclick={cancelOperation} title={t('Zatrzymaj kolejne kroki operacji pamięci')}>{@render glyph('square')}{writing?t('Przerwij zapis'):t('Przerwij odczyt')}</button>{/if}
      {#if sameEpoch && memories.status !== 'idle'}
        <span class="memory-status" role="status">
          {t(jobLabels[memories.status])}
          {#if scanCounts}
            Pozycje {memories.completed}/{memories.total}. Potwierdzone: {scanCounts.read}, puste: {scanCounts.empty},
            odrzucone (?;): {scanCounts.rejected}, nieprawidłowe odpowiedzi MT: {scanCounts.unknown}.
          {/if}
          {#if listedChannels && (!scanCounts || listedChannels > scanCounts.read)}
            {#if !scanCounts || scanCounts.read === 0}Poprzednia lista: {listedChannels} kanałów.
            {:else}Z poprzedniego odczytu: {listedChannels - scanCounts.read} kanałów.{/if}
          {/if}
          {#if memories.tones} {t('Tony')}: {memories.tones.completed}/{memories.tones.total}.{/if}
        </span>
      {/if}
      {#if currentActionError || sameEpoch && memories.error}<span class="memory-status error" role="alert">{t(currentActionError || memories.error)}</span>{/if}
      {#if busy && sameEpoch && memories.tones}<progress max={memories.tones.total} value={memories.tones.completed} aria-label={t('Postęp odczytu tonów')}></progress>
      {:else if busy && sameEpoch}<progress max={Math.max(1, memories.total)} value={memories.completed} aria-label={t('Postęp odczytu pamięci')}></progress>{/if}
    </div>
  </section>
  <input bind:this={fileInput} type="file" accept=".json,application/json" hidden aria-label={t('Plik pamięci')} onchange={(event)=>{void loadFile(event);}} />
  <section class="ds-card table-card" aria-label={t('Kanały pamięci')}>
    <MemoryScanPanel {radio} {now} {channels} onrecall={onrecall} onsignal={onscanmeter} onreadpms={onreadpms} onstartpms={onstartpms} onstoppms={onstoppms}/>
    <div class="ds-card-body table-body">
      <div class="tbl-head">
        <span class="search">{@render glyph('search', 15)}<input class="search-input" type="search" bind:value={search} placeholder={t('Szukaj kanałów...')} aria-label={t('Szukaj kanałów')} /></span>
        <span class="count">{visible.length} / 99 {t('KANAŁÓW')}</span>
        <span class="legend"><span class="legend-swatch"></span>{t('Pomijanie w skanowaniu: nieustalone')}</span><span class="spacer"></span>
      </div>
      <div class="bank-filters" aria-label={t('Filtry pasma pamięci')}>
        <div class="ds-tabs" role="group" aria-label={t('Filtr pasma pamięci')}>
          {#each banks as item (item)}<button type="button" class="ds-tab" class:selected={bank === item} aria-pressed={bank === item} disabled={!availableBanks.has(item)} onclick={() => { bank = item; }} title={availableBanks.has(item) ? t('Lokalny filtr według częstotliwości RX') : t('Brak danych tej kategorii w odczycie 001-099')}>{item === 'ALL' ? t('Wszystkie') : item}</button>{/each}
        </div>
      </div>
      <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard focus lets operators scroll the original wide table.) -->
      <div class="tbl-scroll" tabindex="0" role="region" aria-label={t('Odczytane kanały pamięci')}>
        {#if channels.length === 0}
          <div class="mem-empty">{@render glyph('inbox', 20)}<span>{t('Brak odczytanych kanałów')}</span><span class="mem-empty-sub">{canRead ? t('Użyj przycisku odczytu z radia.') : reason}</span></div>
        {:else}
          <table class="mem-table">
            <thead><tr><th class="th" scope="col" style="width:28px;"><span class="sr-only">{t('Ulubiony')}</span></th>
              {#each cols as [title, key, width] (key)}<th class="th" scope="col" style:width={`${width}px`} style:text-align={key === 'n' ? 'center' : key === 'off' ? 'right' : 'left'}>{t(title)}</th>{/each}
              <th class="th" scope="col" style="width:54px;text-align:center;">{t('Skan')}</th><th class="th" scope="col" style="width:40px;"><span class="sr-only">{t('Edycja')}</span></th></tr></thead>
            <tbody>
              {#each visible as channel, index (channel.number)}
                <tr class="row" style:background={workspace.selected===channel.number?'var(--rx-wash)':index % 2 ? 'var(--bg-panel-2)' : 'transparent'} title={channel.status === 'read' ? rowTitle(channel) : undefined}>
                  <td class="td icon-cell"><button type="button" class="star-btn" disabled title={t(unsupported)} aria-label={t('Oznacz jako ulubiony')}>{@render glyph('star', 13)}</button></td>
                  <th scope="row" class="td number-cell" aria-current={readingIsFresh(radio, radio.memoryChannel, now) && radio.memoryChannel.value === channel.number ? 'true' : undefined}>{String(channel.number).padStart(2, '0')}</th>
                  {#if channel.status === 'read'}
                  <td class="td name-cell"><button class="select-channel" type="button" onclick={() => {workspace.selected=channel.number;}} aria-label={`${t('Wybierz kanał')} ${numberLabel(channel.number)}`} aria-pressed={workspace.selected===channel.number}>{channel.name || `(${t('bez nazwy')})`}</button>{#if workspace.drafts[channel.number]}<span class="draft-label">{t('SZKIC')} {workspace.drafts[channel.number].source==='file'?t('Z PLIKU'):t('EDYCJI')}{contextMatches(channel.number,workspace.drafts[channel.number])?'':` · ${t('odczytaj ponownie')}`}</span>{/if}</td>
                  <td class="td rx-cell">{frequency(channel)}</td>
                  <td class="td">{channel.status === 'read' ? txFrequency(channel) : '-'}</td>
                  <td class="td offset-cell">{channel.status === 'read' ? channel.shift === 'simplex' ? 'simplex' : `${channel.shift ?? '?'} ${channel.repeaterOffsetHz === undefined ? '?' : (channel.repeaterOffsetHz / 1e6).toFixed(3) + ' MHz'}` : '-'}</td>
                  <td class="td"><span class="ds-badge" class:fm={channel.mode === 'FM'}>{channel.status === 'read' ? channel.mode ?? '?' : '-'}</span></td>
                  <td class="td width-cell">{channel.status === 'read' ? widthFor(channel.mode) : '-'}</td>
                  <td class="td tone-cell" class:tone-active={channel.status === 'read' && tone(channel, 'tx') === '?'}>{channel.status === 'read' ? tone(channel, 'tx') : '-'}</td>
                  <td class="td tone-cell">{channel.status === 'read' ? tone(channel, 'rx') : '-'}</td>
                  <td class="td tone-cell">{channel.status === 'read' ? tone(channel, 'dcs') : '-'}</td>
                  <td class="td bank-cell" title={t('Klasyfikacja na podstawie RX, nie odczyt banku z radia')}>{bankFor(channel)}</td>
                  <td class="td icon-cell" style="text-align:center;"><button type="button" class="scan-btn" disabled title={t('Stan scan-skip nie jest odczytywany przez MT')} aria-label={t('Stan scan-skip nieustalony')}>{@render glyph('scan-line')}</button></td>
                  <td class="td icon-cell"><button type="button" class="edit-hint" disabled={busy||radio.status!=='ready'||channel.status!=='read'} title={t('Edytuj lokalny szkic kanału')} aria-label={`${t('Edytuj kanał')} ${numberLabel(channel.number)}`} onclick={() => openEditor(channel)}>{@render glyph('pencil', 13)}</button></td>
                  {:else}
                    <td class="td" colspan="12"></td>
                  {/if}
                </tr>
              {:else}<tr><td class="td no-results" colspan="14">{t('Brak kanałów pasujących do filtra.')}</td></tr>{/each}
            </tbody>
          </table>
        {/if}
      </div>
    </div>
  </section>
  {#if selectedChannel && workspace.editing}
    <Card title={`${t('Edytuj kanał')} ${String(selectedChannel.number).padStart(2,'0')}`} bodyStyle="padding:12px 14px;">
      <div class="mem-edit-grid">
        <label class="edit-field" style="width:96px;"><span>{t('Numer kanału')}</span><input type="number" value={selectedChannel.number} disabled /></label>
        <label class="edit-field" style="width:180px;"><span>{t('Nazwa')}</span><input bind:value={workspace.editorName} maxlength="12" disabled={busy} /></label>
        <label class="edit-field" style="width:140px;"><span>RX (MHz)</span><input type="text" inputmode="decimal" bind:value={workspace.editorMHz} disabled={busy} /></label>
        <label class="edit-field" style="width:110px;"><span>{t('Emisja')}</span><select bind:value={workspace.editorMode} disabled={busy}>{#each MEMORY_MODES as value (value)}<option>{value}</option>{/each}</select></label>
        <label class="edit-field" style="width:110px;"><span>{t('Kierunek przesunięcia')}</span><select disabled><option>{selectedChannel.shift??t('Nieustalone')}</option></select></label>
        <label class="edit-field" style="width:120px;"><span>Offset (kHz)</span><input placeholder={t('Nieustalone')} disabled /></label>
        <label class="edit-field" style="width:170px;"><span>{t('Tryb tonu')}</span><select disabled><option>{tones[selectedChannel.toneMode??-1]??'Nieustalone'}</option></select></label>
        <label class="mem-edit-skip"><input type="checkbox" disabled />{t('Pomijanie w skanowaniu: nieustalone')}</label>
      </div>
      {#if stageCheck.error || !editorContext}<div class="mem-edit-errs" role="status">{t(stageCheck.error || 'Kontekst odczytu zmienił się. Zamknij edycję i otwórz kanał ponownie.')}</div>{/if}
      <p class="write-hint">{t('Edytujesz lokalny szkic. Tony, offset, CLAR i pozostałe pola pozostają zachowane. Zapis może czasowo wybrać kanał pamięci; kontroler sprawdzi powrót do VFO. Po niepotwierdzonym zapisie sprawdź radio.')}</p>
      <div class="edit-actions"><Button variant="primary" disabled={busy||!!stageCheck.error||!editorContext} onclick={stageEditor}>{t('Zachowaj szkic')}</Button><Button variant="ghost" disabled={busy} onclick={discardSelected}>{t('Porzuć szkic')}</Button><Button variant="ghost" disabled={busy} onclick={()=>{workspace.editing=false;}}>{t('Zamknij')}</Button></div>
    </Card>
  {/if}
  {#if workspace.fileName || workspace.fileStatus}
    <Card title={t('Wczytany plik: propozycje lokalne')} meta={workspace.fileName} bodyStyle="padding:12px 14px;">
      <p class="write-hint" role="status">{memoryText(workspace.fileStatus)}</p>
      <p class="write-hint">{t('Dane pliku nie są odczytami radia. Do zapisu kwalifikują się wyłącznie istniejące kanały z osobnym, bieżącym odczytem. Nazwa, RX i tryb z pliku nie zmieniają tonów ani offsetu.')}</p>
      <div class="file-proposals">{#each workspace.fileDrafts as proposal (proposal.number)}<span>CH{numberLabel(proposal.number)} · {proposal.patch.name||'(bez nazwy)'} · {proposal.patch.frequencyHz/1e6} MHz · {proposal.patch.mode}</span>{/each}</div>
      <div class="edit-actions"><Button variant="secondary" disabled={busy||radio.status!=='ready'||workspace.fileDrafts.length===0||channels.length===0} onclick={stageFile}>{t('Utwórz szkice zgodnych kanałów')}</Button><Button variant="ghost" disabled={busy} onclick={()=>{fileGeneration++;workspace.fileDrafts=[];workspace.fileName='';workspace.fileStatus='';}}>{t('Zamknij plik')}</Button></div>
    </Card>
  {/if}
  {#if workspace.chirpStatus}
    <Card title={t('Zakres eksportu CHIRP CSV')} bodyStyle="padding:12px 14px;">
      <p class="write-hint" role="status">{memoryText(workspace.chirpStatus)} {t('CHIRP Generic CSV przenosi tylko częstotliwość RX, nazwę i analogowy tryb, gdy MT potwierdza simplex, brak tonów i wyłączony clarifier. Nie użyto danych ze szkiców.')}</p>
      {#if workspace.chirpExcluded.length}<p class="write-hint">{t('Pominięte kanały i powody:')}</p><ul class="write-hint">{#each workspace.chirpExcluded as item (`${item.number}:${item.reason}`)}<li>CH{numberLabel(item.number)}: {t(item.reason)}</li>{/each}</ul>{/if}
    </Card>
  {/if}

</div>

<style>
	.mem {
		padding: 12px 16px;
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-height: 100%;
	}
	.vrule {
		width: 1px;
		height: 24px;
		background: var(--border);
	}
	/* Extra breathing room before Delete so it doesn't sit flush against
	   Duplicate (accidental double-click risk between a non-destructive and a
	   destructive action) - the toolbar's 10px flex gap plus this = >=24px. */
	.del-gap {
		width: 14px;
	}

	/* File-ops group: inline row of ghost buttons at >=1440px; collapses to a
	   single "Files" dropdown below that so the whole toolbar keeps to one row. */
	.files-inline {
		display: inline-flex;
		align-items: center;
		gap: 10px;
	}
	.files-dropdown {
		display: none;
		position: relative;
	}
	.files-summary {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		height: var(--control-h);
		padding: 0 12px;
		font-family: var(--font-ui);
		font-weight: var(--fw-semibold);
		font-size: var(--fs-3);
		letter-spacing: 0.03em;
		text-transform: uppercase;
		color: var(--text-2);
		background: transparent;
		border: 1px solid transparent;
		border-radius: var(--radius-sm);
		cursor: pointer;
		list-style: none;
	}
	.files-summary::-webkit-details-marker {
		display: none;
	}
	.files-summary:hover {
		background: var(--bg-elevated);
	}
	.files-dropdown[open] .files-summary {
		background: var(--bg-elevated);
		border-color: var(--border-strong);
	}
	.files-menu {
		position: absolute;
		top: calc(100% + 4px);
		left: 0;
		z-index: 20;
		display: flex;
		flex-direction: column;
		gap: 2px;
		min-width: 160px;
		padding: 6px;
		background: var(--bg-panel);
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-sm);
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
	}
	.files-item {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 7px 10px;
		font-family: var(--font-ui);
		font-size: var(--fs-2);
		color: var(--text-1);
		background: transparent;
		border: none;
		border-radius: var(--radius-xs);
		text-align: left;
		cursor: pointer;
	}
	.files-item:hover {
		background: var(--bg-elevated);
	}
	@media (max-width: 1439px) {
		.files-inline {
			display: none;
		}
		.files-dropdown {
			display: inline-block;
		}
	}

	.spacer {
		flex: 1;
	}

	/* table header bar */
	.tbl-head {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 8px 12px;
		border-bottom: 1px solid var(--border-subtle);
	}
	.bank-filters {
		min-width: 0;
		padding: 4px 12px 8px;
		border-bottom: 1px solid var(--border-subtle);
	}
	.memory-status {
		flex-basis: 100%;
		order: 99;
		color: var(--warn);
		font-size: var(--fs-1);
	}
	.search {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		flex: 0 0 220px;
	}
	.search-input {
		flex: 1;
		background: transparent;
		border: none;
		outline: none;
		color: var(--text-1);
		font-family: var(--font-ui);
		font-size: var(--fs-3);
		min-width: 0;
	}
	.search-input::placeholder {
		color: var(--text-3);
	}
	.legend {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		font-family: var(--font-ui);
		font-size: var(--fs-0);
		color: var(--warn);
	}
	.legend-swatch {
		width: 8px;
		height: 8px;
		border-radius: 2px;
		background: var(--warn);
	}
	.count {
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		font-size: var(--fs-1);
		color: var(--text-3);
		/* Fixed-width so the count text changing (e.g. "7 / 99" -> "99 / 99") on a
		   band switch never reflows the filter row (moved here next to search,
		   left of the bank tabs, so it reads with the filter it describes). */
		min-width: 120px;
		white-space: nowrap;
	}

	/* table */
	.tbl-scroll {
		flex: 1;
		min-height: 0;
		overflow: auto;
	}
	.mem-empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 6px;
		padding: 44px 24px;
		text-align: center;
		font-family: var(--font-ui);
		font-size: var(--fs-3);
		color: var(--text-3);
	}
	.mem-empty-sub {
		font-size: var(--fs-1);
		color: var(--text-3);
	}
	.mem-table {
		width: 100%;
		border-collapse: collapse;
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
	}
	.th {
		padding: 8px 10px;
		text-align: left;
		font-family: var(--font-ui);
		font-size: var(--fs-0);
		font-weight: 600;
		letter-spacing: var(--tracking-label);
		text-transform: uppercase;
		color: var(--text-3);
		position: sticky;
		top: 0;
		background: var(--bg-panel);
		border-bottom: 1px solid var(--border);
	}
	.row {
		cursor: default;
		transition: background var(--dur-fast, 150ms) var(--ease, ease);
	}
	
	/* multi-selected row (part of a drag group) */
	
	/* drop target while dragging */
	
	.td {
		padding: 8px 10px;
		font-size: var(--fs-3);
		color: var(--text-1);
		border-bottom: 1px solid var(--border-subtle);
		white-space: nowrap;
	}
	/* Row icon controls (star / scan-toggle / edit hint): the glyph stays small
	   (13-14px) but the clickable/touch area is padded up to >=28x28px. */
	.scan-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		border: none;
		background: transparent;
		cursor: pointer;
		padding: 0;
	}
	.star-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
		border: none;
		background: transparent;
		cursor: pointer;
		padding: 0;
	}
	.edit-hint {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 28px;
		height: 28px;
	}

	
  .ds-card { display:flex; flex-direction:column; background:var(--surface-card); border:1px solid var(--border); border-radius:var(--radius-md); box-shadow:var(--shadow-panel); overflow:hidden; }
  .ds-card-body { flex:1; min-height:0; padding:var(--panel-pad); }
  /* Keep the original Files dropdown visible outside its toolbar card. */
  .toolbar-card { overflow:visible; }
  .mem-toolbar { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
  .ds-button { display:inline-flex; align-items:center; justify-content:center; gap:6px; font-family:var(--font-ui); font-weight:var(--fw-semibold); letter-spacing:.03em; text-transform:uppercase; border-radius:var(--radius-sm); white-space:nowrap; transition:background var(--dur-fast) var(--ease),border-color var(--dur-fast) var(--ease),transform var(--dur-fast) var(--ease); }
  .ds-button:disabled { opacity:.4; }
  .ds-button:not(:disabled):active { transform:translateY(1px); }
  .table-card { flex:1 0 auto; }
  .table-body { display:flex; flex-direction:column; padding:0; }
  .table-body .tbl-scroll { flex:1 0 auto; min-height:10rem; max-height:55vh; }
  .ds-tabs { display:flex; flex-wrap:wrap; gap:2px; padding:2px; background:var(--bg-input); border:1px solid var(--border); border-radius:var(--radius-sm); }
  .ds-tab { display:inline-flex; flex:0 0 auto; align-items:center; gap:6px; height:26px; min-height:26px; padding:0 12px; border:0; border-radius:var(--radius-xs); background:transparent; color:var(--text-3); font-family:var(--font-ui); font-weight:var(--fw-semibold); font-size:var(--fs-2); letter-spacing:.04em; text-transform:uppercase; white-space:nowrap; }
  .ds-tab.selected { background:var(--bg-elevated); color:var(--text-1); }
  .ds-badge { display:inline-flex; align-items:center; gap:4px; height:18px; padding:0 6px; border-radius:var(--radius-xs); font-family:var(--font-ui); font-size:var(--fs-1); font-weight:var(--fw-semibold); letter-spacing:.04em; text-transform:uppercase; white-space:nowrap; background:var(--bg-panel-2); border:1px solid var(--border); color:var(--text-2); }
  .ds-badge.fm { color:var(--rx); }
  .number-cell { text-align:center; color:var(--text-3); background:transparent; font-weight:400; letter-spacing:normal; text-transform:none; }
  .name-cell { font-family:var(--font-ui); }
  .rx-cell { color:var(--rx); }
  .offset-cell { color:var(--text-3); text-align:right; }
  .width-cell { color:var(--text-2); }
  .tone-cell,.bank-cell { color:var(--text-3); }
  .tone-active { color:var(--warn); }
  .icon-cell { padding:4px 6px; }
  .star-btn,.scan-btn,.edit-hint { min-height:28px; color:var(--text-disabled); }
  .edit-hint { padding:0; border:0; background:transparent; color:var(--text-3); }
  .files-item { justify-content:flex-start; }
  .search { color:var(--text-3); }
  .search-input { min-height:0; padding:0; }
  .td { border-top:0; }
  .tbl-scroll:focus-visible { outline:2px solid var(--rx); outline-offset:-2px; }
  .memory-status.error { color:var(--danger); }
  progress { flex-basis:100%; order:100; width:100%; height:4px; accent-color:var(--ok); }
  .no-results { text-align:center; padding:44px 24px; color:var(--text-3); }
  @media (max-width:1180px) { .ds-tab { min-width:44px; min-height:44px; height:44px; } }
.mem-edit-grid {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 10px;
	}
.mem-edit-skip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-family: var(--font-ui);
		font-size: var(--fs-1);
		color: var(--text-2);
		cursor: pointer;
		padding-bottom: 6px;
	}
.mem-edit-errs {
		display: flex;
		align-items: center;
		gap: 6px;
		margin-top: 10px;
		font-family: var(--font-ui);
		font-size: var(--fs-1);
		color: var(--danger);
	}
  .select-channel {display:inline;padding:0;min-height:0;border:0;border-radius:0;background:transparent;color:inherit;font:inherit;text-align:left;font-weight:400;}
  .select-channel:hover {color:var(--rx);background:transparent;}
  .draft-label {display:block;color:var(--warn);font:var(--fs-0) var(--font-ui);}
  .ds-badge.local {color:var(--warn);border-color:var(--warn);background:transparent;}
  .edit-field {display:flex;flex-direction:column;gap:4px;min-width:0;}
  .edit-field>span {font:var(--fw-semibold) var(--fs-1) var(--font-ui);letter-spacing:var(--tracking-label);text-transform:uppercase;color:var(--text-3);}
  .edit-field input,.edit-field select {height:var(--control-h);padding:0 8px;font:var(--fs-3) var(--font-mono);background:var(--surface-field);box-shadow:var(--inset-well);border:1px solid var(--border-strong);border-radius:var(--radius-xs);}
  .edit-actions {display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;}
  .write-hint {font-size:var(--fs-1);color:var(--text-3);margin-top:8px;}
  .file-proposals {display:flex;flex-wrap:wrap;gap:6px 16px;max-height:130px;overflow:auto;margin-top:8px;font:var(--fs-1) var(--font-mono);color:var(--text-2);}

</style>
