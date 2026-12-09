<script lang="ts">
  import {t} from '../i18n/language.svelte';
  import { onDestroy } from 'svelte';
  import { formatExValue, getExDescriptor } from '../cat/ex-profile';
  import type { RadioSession } from '../radio/session';
  import type { RadioSnapshot } from '../radio/session-types';
  import { exportExBackup, importExBackup, previewExBackup, restoreExBackup, type BackupPreview, type BackupEntry } from '../features/backup/ex-backup';
  let {session, radio}: {session: RadioSession|null; radio: RadioSnapshot} = $props();
  import { colorAddress, compareImages, hex, imageSize } from '../features/backup/image-comparison';
  import { parseCloneImage } from '../features/clone/image';
  import { createCloneRestorePlan } from '../features/clone/transaction';
  let binary = $state.raw<{epoch:string;live:Uint8Array;file:Uint8Array;name:string;verified:boolean;clonePlan:ReturnType<typeof createCloneRestorePlan>}|null>(null);
  let consent = $state(false);
  let page = $state(0);
  const pageSize = 32;
  const result = $derived(binary && binary.epoch === radio.epoch ? compareImages(binary.live,binary.file) : null);
  $effect(() => {
    if (binary && binary.epoch !== radio.epoch) { binary = null; consent = false; page = 0; }
  });
  let preview = $state<BackupPreview|null>(null);
  let progress = $state('');
  let message = $state('');
  let busy = $state(false);
  let cancel: AbortController | null = null;
  let alive = true;
  onDestroy(() => { alive = false; cancel?.abort(); });
  const ready = $derived(!!session && radio.status === 'ready' && radio.manualTx.phase === 'idle');
  function download(blob: Blob, extension: string) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'FT-991A-' + new Date().toISOString().replaceAll(':','-') + extension;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  async function run(kind: 'export'|'image'|'compare'|'restore'|'binaryCompare'|'binaryRestore', file?: File) {
    if (!session || !ready || busy) return;
    const port = session;
    const plan = preview;
    const imagePlan = binary;
    const epoch = radio.epoch;
    if (kind === 'binaryRestore' && (!imagePlan || imagePlan.epoch !== epoch || !result?.eligible || !consent)) return;
    binary = null; page = 0; consent = false;
    const controller = new AbortController();
    cancel = controller; busy = true; message = ''; progress = ''; preview = null;
    const update = (done: number,total: number) => {progress = done + ' / ' + total;};
    try {
      if (kind === 'binaryCompare' && file) {
        if (file.size !== imageSize) throw new Error('Wybierz obraz binarny o rozmiarze dokładnie 32 KiB.');
        const target = new Uint8Array(await file.arrayBuffer());
        const live = await port.readBackupImage(controller.signal,n=>update(n,imageSize));
        if (alive && !controller.signal.aborted && port.state.epoch === epoch) {
          compareImages(live,target);
          const clonePlan=createCloneRestorePlan(parseCloneImage(live),parseCloneImage(target));
          binary = {epoch,live,file:target,name:file.name,verified:false,clonePlan};
          message = 'Porównano cały obraz z radiem.';
        }
      } else if (kind === 'binaryRestore' && imagePlan) {
        message = 'Trwa zapis słowa koloru.';
        const word = (bytes:Uint8Array) => bytes.slice(colorAddress,colorAddress+2);
        await port.restoreDisplayColorWord(epoch,word(imagePlan.live),word(imagePlan.file),controller.signal);
        message = 'Trwa ponowny odczyt całych 32 KiB.';
        const live = await port.readBackupImage(controller.signal,n=>update(n,imageSize));
        if (alive && !controller.signal.aborted && port.state.epoch === epoch) {
          compareImages(live,imagePlan.file);
          binary = {...imagePlan,live,verified:true};
          message = 'Zakończono ponowny odczyt całej pamięci.';
        }
      } else if (kind === 'image') {
        const bytes = await port.readBackupImage(controller.signal, n => update(n,32768));
        if (alive && !controller.signal.aborted) { download(new Blob([bytes]), '.bin'); message = 'Pobrano obraz 32 KiB.'; }
      } else if (kind === 'export') {
        const text = await exportExBackup(port, controller.signal, update);
        if (alive && !controller.signal.aborted) {
          const entries: BackupEntry[] = JSON.parse(text).entries;
          const missing = entries.filter(entry => entry.raw === null).length;
          download(new Blob([text], {type:'application/json'}), '.ex.json');
          message = `Pobrano kopię menu EX. Odczytano ${entries.length - missing} z ${entries.length} pozycji.`;
        }
      } else if (kind === 'compare' && file) {
        if (file.size > 65536) throw new Error('Plik jest za duży.');
        const entries = await importExBackup(await file.text());
        preview = await previewExBackup(port,entries,controller.signal,update);
        message = 'Porównano plik z radiem.';
      } else if (kind === 'restore' && plan) {
        await restoreExBackup(port,plan,controller.signal,update);
        message = 'Radio potwierdziło zapis zmian.';
      }
    } catch (e) {
      const detail = e instanceof Error ? e.message : 'Operacja przerwana.';
      message = kind === 'binaryRestore' ? 'Brak pełnej weryfikacji po próbie zapisu. Porównaj plik ponownie. ' + detail : detail;
    }
    finally {busy = false; cancel = null;}
  }
</script>

<section class="backup">
  <h2>{t('Kopia ustawień radia')}</h2>
  <p>{t('Eksport sprawdza 153 pozycje menu i zapisuje odczyty w pliku JSON. Przed przywróceniem zobaczysz różnice.')}</p>
  <div class="actions">
    <button disabled={!ready || busy} onclick={() => run('export')}>{t('Pobierz kopię menu EX')}</button>
    <label>{t('Porównaj kopię z radiem')} <input type="file" accept=".json" disabled={!ready || busy} onchange={event => {
      const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void run('compare',file);
    }}/></label>
  </div>
  {#if preview && preview.epoch === radio.epoch && ready}
    <p>{t('Zmiany')}: {preview.changes.length}. {t('Zgodne')}: {preview.unchanged}. {t('Pominięte')}: {preview.skipped}.</p>
    <small>{t('Przywracanie pomija chronione pozycje, ustawienia kluczowania, połączenia i nierozpoznane wartości.')}</small>
    {#if preview.changes.length}
      <ul>{#each preview.changes as c}<li>{getExDescriptor(c.number)?.id} {getExDescriptor(c.number)?.label}: {formatExValue(c.number,c.before)} → {formatExValue(c.number,c.after)}</li>{/each}</ul>
      <button onclick={() => run('restore')}>{t('Przywróć zmiany w radiu')} ({preview.changes.length})</button>
    {/if}
  {/if}
  <details><summary>{t('Pełny obraz pamięci (32 KiB)')}</summary>
    <p>{t('Odczyt pamięci i konfiguracji przez USB trwa kilka minut. Porównanie sprawdza każdy bajt pliku. Z obrazu można przywrócić słowo koloru wyświetlacza pod adresem 0x01E2.')}</p>
    <button disabled={!ready || busy} onclick={() => run('image')}>{t('Pobierz obraz binarny')}</button>
    <label>{t('Porównaj obraz binarny z radiem')} <input type="file" accept=".bin" disabled={!ready || busy} onchange={event => {
      const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void run('binaryCompare',file);
    }}/></label>
    {#if binary && result}
      <h3>{binary.name}</h3>
      <p>{result.differences.length ? `${t('Bajty różniące się od pliku')}: ${result.differences.length} / 32768.` : t('Cały obraz jest zgodny z plikiem (32 KiB).')}</p>
      <p role="status">Podgląd clone: {binary.clonePlan.words.length} zmienionych słów w źródłowym zakresie konfiguracji 0x0125–0x6368; {binary.clonePlan.protectedDifferences} różnic poza tym zakresem. Zapis pełnego obrazu jest zablokowany do czasu potwierdzenia profilu sprzętu i odbioru.</p>
      {#if binary.verified}<p role="status">{result.wordMatches ? t('Ponowny odczyt potwierdził przywrócenie słowa koloru.') : t('Ponowny odczyt wykazał inne słowo koloru niż w pliku.')}</p>{/if}
      {#if result.differences.length}
        <table><thead><tr><th>{t('Adres')}</th><th>{t('Radio')}</th><th>{t('Plik')}</th><th>{t('Operacja')}</th></tr></thead><tbody>
          {#each result.differences.slice(page*pageSize,(page+1)*pageSize) as diff}
            <tr><td>0x{hex(diff.address,4)}</td><td>{hex(diff.live)}</td><td>{hex(diff.file)}</td><td>{result.eligible && diff.address === colorAddress ? t('Słowo koloru') : t('Bez zapisu')}</td></tr>
          {/each}
        </tbody></table>
        {#if result.differences.length > pageSize}
          <div class="actions"><button disabled={page === 0} onclick={()=>page--}>{t('Poprzednia')}</button>
            <span>{t('Strona')} {page+1} {t('z')} {Math.ceil(result.differences.length/pageSize)}</span>
            <button disabled={(page+1)*pageSize >= result.differences.length} onclick={()=>page++}>{t('Następna')}</button></div>
        {/if}
      {/if}
      {#if result.reverse}<p>{t('Przywracanie z obrazu obsługuje sprawdzony kierunek z szarego na niebieski. Kolor szary możesz wybrać w menu radia EX006.')}</p>{/if}
      {#if result.eligible && !binary.verified}
        <label class="consent"><input type="checkbox" bind:checked={consent} disabled={!ready || busy}/> {t('Zezwalam na zapis słowa 0x01E2:')} {hex(binary.live[colorAddress])} 32 → {hex(binary.file[colorAddress])} 32. {t('Pozostałe adresy pozostaną bez zapisu.')}</label>
        <button disabled={!ready || busy || !consent} onclick={()=>run('binaryRestore')}>{t('Przywróć słowo koloru i sprawdź cały obraz')}</button>
      {/if}
    {/if}
  </details>
  {#if busy}<button onclick={() => cancel?.abort()}>{t('Przerwij po bieżącej pozycji')}</button>{/if}
  <p role="status">{progress} {t(message || (!ready ? 'Połącz radio przez USB CAT.' : ''))}</p>
</section>
<style>
  .backup {max-width:48rem;padding:1rem;background:var(--bg-panel);border:1px solid var(--border);border-radius:5px}
  h2 {margin-top:0;font-size:1rem} p,small,li {line-height:1.45} .actions {display:flex;align-items:end;flex-wrap:wrap;gap:12px}
  label {display:grid;gap:4px} input {max-width:100%;width:18rem} details {margin:1rem 0} ul {max-height:28vh;overflow:auto;padding-left:1.5rem} summary {cursor:pointer}
  table {width:100%;border-collapse:collapse;font:12px var(--font-mono)} th,td {padding:.3rem;text-align:left;border-bottom:1px solid var(--border)} .consent {display:flex;align-items:center;margin:.7rem 0}.consent input {width:auto} h3 {overflow-wrap:anywhere}
</style>
