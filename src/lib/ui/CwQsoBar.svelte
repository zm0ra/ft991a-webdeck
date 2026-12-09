<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { onMount } from 'svelte';
  import { readingIsFresh, type RadioSnapshot } from '../radio/session-types';
  import { contactFrequencies } from '../features/logbook/radio-frequency';
  import { saveQso } from '../features/logbook/repository';
  import type { Qso } from '../features/logbook/model';
  import { createCwQso, cwExchange, cwQsoRecord, directedToUs, editCwQso, restoreCwQso, type CwQsoDraft, type CwQsoField } from '../features/logbook/cw-qso';

  let { radio, kind='CW', pending=false, onsaved }: { radio:RadioSnapshot; kind?:'CW'|'RTTY'; pending?:boolean; onsaved?:(trackId:string, call:string)=>void } = $props();
  const storageKey = $derived(`ft991a-webdeck:${kind.toLowerCase()}-qso:v1`);
  let draft = $state<CwQsoDraft | null>(null);
  let saving = $state(false);
  let confirmDiscard = $state(false);
  let message = $state('');
  let storageError = $state('');
  let saved = $state<Qso | null>(null);

  onMount(() => {
    try { draft = restoreCwQso(localStorage.getItem(storageKey),kind); }
    catch { storageError = 'Brak dostępu do zapisanego szkicu.'; }
    function sync(event:StorageEvent) {
      if (event.key === storageKey && !saving) {
        draft = restoreCwQso(event.newValue,kind);
        confirmDiscard = false;
      }
    }
    window.addEventListener('storage',sync);
    return () => window.removeEventListener('storage',sync);
  });

  function store(next:CwQsoDraft | null) {
    draft = next;
    try {
      if (next) localStorage.setItem(storageKey,JSON.stringify(next));
      else localStorage.removeItem(storageKey);
      storageError = '';
    } catch { storageError = 'Pamięć przeglądarki niedostępna. Szkic jest otwarty w tej karcie.'; }
  }

  export function active() { return draft; }
  export function owns(trackId:string, call:string) {
    return Boolean(draft?.trackId && draft.trackId === trackId && draft.call === call.trim().toUpperCase());
  }
  export function begin(trackId:string, call:string, frequencyHz:number, at=Date.now()) {
    if (draft) return owns(trackId,call);
    if (!trackId || !call.trim() || !Number.isSafeInteger(frequencyHz) || frequencyHz <= 0) return false;
    store(createCwQso(trackId,call,frequencyHz,'CW',at));
    saved = null;
    message = '';
    return true;
  }
  export function sent(text:string, at=Date.now()) {
    if (draft?.trackId && !saving) store(cwExchange(draft,'sentReport',text,at));
  }
  export function received(trackId:string,sender:string,addressee:string,text:string,ourCall:string,at=Date.now(),frequencyHz?:number) {
    if (!draft || saving || !directedToUs(draft,trackId,sender,addressee,ourCall,frequencyHz)) return false;
    store(cwExchange(draft,'receivedReport',text,at));
    return true;
  }
  export function pickReceived(field:'call'|'receivedReport',value:string) {
    if (saving || pending) return;
    if (field === 'call' && draft?.call && draft.call !== value) {
      message = 'Edytuj znak w otwartym szkicu lub rozpocznij następne QSO.';
      return;
    }
    edit(field,value);
  }
  function edit(field:CwQsoField,value:string) {
    if (saving || pending) return;
    const at = Date.now();
    const position = readingIsFresh(radio,radio.position,at) ? radio.position : undefined;
    const observed = readingIsFresh(radio,radio.mode,at) ? radio.mode : undefined;
    const mode = observed && (!position || position.value.memoryMode === 0 && observed.at >= position.at) ? observed.value : position?.value.mode ?? '';
    const current = draft ?? createCwQso('', '', contactFrequencies(radio,at).txHz, kind === 'RTTY' ? 'RTTY' : ['CW-U','CW-L'].includes(mode) ? mode : 'CW', at);
    saved = null;
    message = '';
    store(editCwQso(current,field,value));
  }
  async function save() {
    if (!draft || saving || !draft.call.trim()) return;
    const contact = draft;
    saving = true;
    try {
      const result = await saveQso(cwQsoRecord(contact,Date.now()));
      saved = result.record;
      store(null);
      confirmDiscard = false;
      message = result.duplicate ? 'QSO jest już w dzienniku.' : 'Zapisano QSO.';
      window.dispatchEvent(new Event('webdeck:qso-saved'));
      onsaved?.(contact.trackId,result.record.call);
    } catch (error) { message = error instanceof Error ? error.message : 'Błąd zapisu QSO.'; }
    finally { saving = false; }
  }
  function discard() {
    if (!confirmDiscard) { confirmDiscard = true; return; }
    store(null);
    confirmDiscard = false;
    message = 'Porzucono szkic.';
  }
</script>

<section class="qso" aria-label={'Dziennik '+kind}>
  <form onsubmit={event=>{event.preventDefault(); void save();}}>
    <strong>QSO</strong>
    {#if draft}<span class="time" title={t("Początek QSO UTC")}>{new Date(draft.startedAt).toISOString().slice(11,16)}Z</span>{/if}
    {#if draft?.frequencyHz}<span class="freq">{(draft.frequencyHz/1e6).toFixed(6)} MHz</span>{/if}
    <label class="call">Znak<input aria-label="Znak korespondenta" maxlength="20" value={draft?.call ?? ''} disabled={saving || pending} oninput={event=>edit('call',event.currentTarget.value)} /></label>
    <label>RST TX<input aria-label="RST nadany" maxlength="10" value={draft?.sentReport ?? ''} disabled={saving || pending} oninput={event=>edit('sentReport',event.currentTarget.value)} /></label>
    <label>RST RX<input aria-label="RST odebrany" maxlength="10" value={draft?.receivedReport ?? ''} disabled={saving || pending} oninput={event=>edit('receivedReport',event.currentTarget.value)} /></label>
    <button type="submit" disabled={!draft?.call.trim() || saving || pending}>{t("Zapisz QSO")}</button>
    {#if draft}<button type="button" class="discard" disabled={saving || pending} aria-label={confirmDiscard ? t("Potwierdź porzucenie szkicu") : t("Porzuć szkic")} title={t("Porzuć szkic")} onclick={discard}>{confirmDiscard ? t("Porzuć?") : '×'}</button>{/if}
  </form>
  {#if saved}<table aria-label="Ostatnio zapisane QSO"><tbody><tr><td>{saved.timeOn}Z</td><td>{saved.call}</td><td>{saved.frequencyMHz ?? ''}</td><td>{saved.mode}</td></tr></tbody></table>{/if}
  {#if storageError || message}<span role="status">{storageError || message}</span>{/if}
</section>

<style>
  .qso { display:flex; flex-wrap:wrap; align-items:center; gap:3px 8px; padding:3px 6px; border:1px solid var(--border); border-radius:4px; min-width:0; font-size:11px; }
  form {display:flex;flex-wrap:wrap;align-items:center;gap:3px 6px;min-width:0}
  strong, label, .time, .freq {color:var(--text-2)}
  label {display:inline-flex;align-items:center;gap:3px;font-size:10px}
  input,button {border:1px solid var(--border);border-radius:3px;background:var(--bg-panel-2);color:var(--text-1);font:inherit;height:24px;padding:1px 5px}
  input {width:5ch;box-sizing:content-box;height:20px}
  .call input {width:9ch}
  button {cursor:pointer} button:disabled {opacity:.5;cursor:default}
  .time,.freq,input,td {font-family:var(--font-mono,monospace)}
  td {padding:0 3px}
</style>
