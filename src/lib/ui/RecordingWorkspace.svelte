<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import { onDestroy, onMount, type Snippet } from 'svelte';
  import { rxHistory, packHistory, preRollSeconds } from '../features/recording/pre-roll';
  import { loadLogbook } from '../features/logbook/repository';
  import { qsoWavDownload } from '../features/recording/qso-wav';
  import type { RxPcmBlock, RxPcmSubscribe } from '../audio/rx-pcm';
  import {
    associateRecording, deleteRecording, listRecordings, readRecordingTrack, recoverRecordings,
    startRecording, type RecordingSession, type RecordingSummary, type RecordingTrackName
  } from '../features/recording/archive';

  type QsoChoice = { id: string; label: string };
  type RecordingContext = { frequencyHz?: number; mode?: string };
  let { leadingActions, contactDetails, rxSubscribe, txSubscribe, preRollAnchor = 0, qsoOptions = [], qsoId = $bindable(''), active = $bindable(false), paused = $bindable(false), actionRequestId = 0, actionRequest = 'start', onRecordingChange, onContext, onComplete }: {
    leadingActions: Snippet; contactDetails: Snippet;
    rxSubscribe?: RxPcmSubscribe; txSubscribe?: RxPcmSubscribe; qsoOptions?: QsoChoice[];
    qsoId?: string; preRollAnchor?: number;
    active?: boolean; paused?: boolean; actionRequestId?: number; actionRequest?: 'start' | 'pause' | 'stop';
    onRecordingChange?: (active: boolean) => void;
    onContext?: () => RecordingContext;
    onComplete?: (record: RecordingSummary, context: RecordingContext) => Promise<string | undefined>;
  } = $props();
  let recordings = $state<RecordingSummary[]>([]);
  let status = $state('');
  let error = $state('');
  let working = $state(false);
  let handledActionRequestId = 0;
  let samples = $state<Record<RecordingTrackName, number>>({ rx: 0, tx: 0 });
  let elapsed = $state(0);
  let nextFrame: Record<RecordingTrackName, number> = { rx: 0, tx: 0 };
  let recordingContext: RecordingContext = {};
  let pendingRecordingId = $state('');
  let openingHistory: symbol | undefined;
  let rxWrites = Promise.resolve();
  let queuedLive = 0;
  let preRollLength = $state(0);
  let preRollEnabled = $state(false);
  let anchorLost = $state(false);
  let txCaptured = $state(false);
  $effect(() => {
    openingHistory = preRollAnchor ? rxHistory.pin() : undefined;
    return () => rxHistory.release(openingHistory);
  });
  let associatingPending = false;
  let activeSession: RecordingSession | null = null;
  let playbackUrls = $state<Record<string, string>>({});
  let unsubscribers: Array<() => void> = [];
  let ending = false;
  let destroyed = false;
  let refreshRevision = 0;

  $effect(() => {
    if (actionRequestId <= handledActionRequestId) return;
    handledActionRequestId = actionRequestId;
    if (actionRequest === 'start' && !active) void start();
    else if (actionRequest === 'pause' && active) void togglePause();
    else if (actionRequest === 'stop' && active) void stop();
  });
  $effect(() => {
    const savedQsoId = qsoId;
    const recordingId = pendingRecordingId;
    if (!savedQsoId || !recordingId || active || working || associatingPending) return;
    associatingPending = true;
    void associateRecording(recordingId, savedQsoId).then(async () => {
      pendingRecordingId = '';
      status = 'Nagranie i QSO zapisano lokalnie.';
      await refresh(false);
    }).catch(reason => {
      error = describe(reason, 'Nie udało się powiązać nagrania z QSO. Możesz zrobić to w archiwum.');
      status = 'Nagranie zapisano. Sprawdź powiązanie QSO w archiwum.';
    }).finally(() => { associatingPending = false; });
  });

  onMount(() => { void refresh(); });
  onDestroy(() => {
    destroyed = true;
    Object.values(playbackUrls).forEach(url => URL.revokeObjectURL(url));
    if (activeSession) void interrupt('Karta została zamknięta przed zakończeniem nagrania.');
  });

  async function refresh(clearError = true) {
    const revision = ++refreshRevision;
    try {
      const result = await recoverRecordings();
      if (!destroyed && revision === refreshRevision) { recordings = result; if (clearError) error = ''; }
    } catch (reason) { if (!destroyed && revision === refreshRevision) error = describe(reason, 'Nie można odczytać lokalnego archiwum nagrań.'); }
  }
  function describe(reason: unknown, fallback: string): string { return reason instanceof Error ? reason.message : fallback; }
  function isCurrent(session: RecordingSession): boolean { return activeSession === session && !ending; }
  function append(session: RecordingSession, track: RecordingTrackName, block: Parameters<RecordingSession['appendRxBlock']>[0]) {
    const rebased = { ...block, frame: nextFrame[track] };
    nextFrame[track] += block.pcm.length;
    const write = track === 'rx' ? session.appendRxBlock(rebased) : session.appendTxBlock(rebased);
    return write.then(() => {
      if (activeSession !== session || destroyed) return;
      samples[track] += block.pcm.length;
      status = `REC · IndexedDB · RX ${samples.rx} próbek · TX ${samples.tx} próbek`;
    }).catch(reason => { if (isCurrent(session)) void interrupt(describe(reason, 'Zapis bloku nagrania nie powiódł się.')); });
  }
  async function start() {
    if (!rxSubscribe || working || activeSession) return;
    preRollLength = 0; preRollEnabled = $preRollSeconds > 0; txCaptured = false; anchorLost = false;
    working = true; error = ''; status = 'Przygotowywanie lokalnego nagrania...'; samples = { rx: 0, tx: 0 }; nextFrame = { rx: 0, tx: 0 };
    let session: RecordingSession | null = null;
    try {
      recordingContext = onContext?.() ?? {};
      session = await startRecording({ qsoId: qsoId || undefined });
      if (destroyed) { await session.stop(); return; }
      elapsed = 0;
      activeSession = session; active = true; ending = false; onRecordingChange?.(true);
      await attachStreams(session, true);
      pendingRecordingId = '';
    } catch (reason) {
      await unsubscribeAll();
      if (session) { activeSession = session; await endSession('incomplete', describe(reason, 'Nie można uruchomić ścieżek nagrania.')); }
      error = describe(reason, 'Nie można rozpocząć nagrania.'); status = 'Nagranie nie zostało uruchomione.';
    } finally { working = false; await refresh(false); }
  }
  async function attachStreams(session: RecordingSession, prepend = false) {
    let first = prepend;
    const stopRx = await rxSubscribe!(block => {
      if (!isCurrent(session)) return;
      if (first) {
        first = false;
        const history = rxHistory.before(block, openingHistory);
        anchorLost = rxHistory.anchorLost(openingHistory, history[0]?.frame ?? block.frame);
        rxHistory.release(openingHistory);
        openingHistory = undefined;
        preRollLength = history.reduce((total, entry) => total + entry.pcm.length, 0) / block.rate;
        rxWrites = rxWrites.then(async () => {
          for (const entry of packHistory(history)) {
            if (session.status !== 'active') break;
            await append(session, 'rx', entry);
          }
        });
      }
      if (queuedLive * block.pcm.length > block.rate * 5) {
        void interrupt('Zapis RX nie nadąża za odbiorem. Zachowano odebrany fragment.');
        return;
      }
      queuedLive++;
      const copy: RxPcmBlock = { ...block, pcm: block.pcm.slice() };
      rxWrites = rxWrites.then(async () => {
        if (session.status === 'active') await append(session, 'rx', copy);
      }).finally(() => { queuedLive--; });
    }, reason => { if (isCurrent(session)) void interrupt(`Przerwano strumień RX: ${reason}`); });
    if (activeSession !== session || ending) { stopRx(); return; }
    unsubscribers.push(stopRx);
    if (txSubscribe) {
      try {
        const stopTx = await txSubscribe(block => append(session, 'tx', block), reason => { if (isCurrent(session)) void interrupt(`Przerwano strumień TX: ${reason}`); });
        if (activeSession !== session || ending) { stopTx(); return; }
        unsubscribers.push(stopTx); txCaptured = true;
      } catch { txCaptured = false; status = 'REC · IndexedDB · TX niegotowe; nagrywana jest ścieżka RX.'; }
    }
    if (!status.includes('TX niegotowe')) status = unsubscribers.length > 1 ? 'REC · RX/TX · zapis lokalny' : 'REC · RX · zapis lokalny';
  }
  async function togglePause() {
    if (!activeSession || working) return;
    working = true; error = '';
    try {
      if (!paused) {
        await unsubscribeAll(); paused = true; status = 'PAUZA · nagranie lokalne wstrzymane.';
      } else {
        paused = false; await attachStreams(activeSession);
        if (!paused && activeSession) status = txCaptured ? 'REC · RX/TX · zapis lokalny' : 'REC · RX · zapis lokalny';
      }
    } catch (reason) {
      await interrupt(describe(reason, 'Nie można wznowić nagrywania.'));
    } finally { working = false; }
  }
  async function stop() {
    if (!activeSession || working) return;
    working = true; ending = true; error = ''; status = 'Finalizowanie ścieżek WAV...';
    try {
      await unsubscribeAll();
      const result = await activeSession.stop();
      activeSession = null; active = false; onRecordingChange?.(false);
      paused = false;
      if (result?.status === 'incomplete') {
        error = result.error || 'Zachowano częściowe nagranie.';
        status = 'Nagranie niepełne. Sprawdź zapisane ścieżki.';
        return;
      }
      status = result ? 'Nagranie zapisano lokalnie.' : 'Puste nagranie odrzucono.';
      if (result && !result.qsoId && qsoId) {
        try {
          await associateRecording(result.id, qsoId);
          status = 'Nagranie i QSO zapisano lokalnie.';
        } catch (reason) {
          error = describe(reason, 'Nagranie zapisano, ale nie udało się powiązać go z QSO.');
          status = 'Nagranie zapisano. Sprawdź powiązanie QSO w archiwum.';
        }
      } else if (result && !result.qsoId && onComplete) {
        pendingRecordingId = result.id;
        try {
          const createdQsoId = await onComplete(result, recordingContext);
          if (createdQsoId) { await associateRecording(result.id, createdQsoId); pendingRecordingId = ''; status = 'Nagranie i QSO zapisano lokalnie.'; }
          else status = 'Nagranie zapisano. Wpisz znak, aby dodać QSO.';
        } catch (reason) { error = describe(reason, 'Nagranie zapisano, ale nie udało się dodać QSO.'); status = 'Nagranie zapisano. Uzupełnij QSO w dzienniku.'; }
      }
    } catch (reason) {
      activeSession = null; active = false; onRecordingChange?.(false);
      error = describe(reason, 'Finalizacja nie powiodła się. Zachowano oznaczony fragment.'); status = 'Nagranie niepełne. Sprawdź zapisane ścieżki.';
    } finally { ending = false; working = false; await refresh(false); }
  }
  $effect(() => {
    if (!active || paused) return;
    const timer = setInterval(() => { elapsed += 1; }, 1000);
    return () => clearInterval(timer);
  });
  async function interrupt(reason: string) {
    if (!activeSession || ending) return;
    ending = true; working = true; status = 'Strumień przerwany. Zachowywanie częściowego nagrania...';
    await unsubscribeAll();
    await endSession('incomplete', reason);
    working = false; ending = false; await refresh(false);
  }
  async function endSession(kind: 'incomplete', reason: string) {
    const session = activeSession;
    activeSession = null;
    active = false; onRecordingChange?.(false);
    paused = false;
    if (session) {
      try { await session.fail(reason); status = 'Nagranie niepełne. Zapisano dostępne próbki.'; }
      catch (failure) { error = `${reason} ${describe(failure, 'Nie można zapisać stanu częściowego.')}`; status = 'Nie potwierdzono zapisu archiwum nagrań.'; }
    }
  }
  async function unsubscribeAll() {
    const stops = unsubscribers.splice(0);
    for (const unsubscribe of stops) { try { unsubscribe(); } catch { /* A tap may already be detached. */ } }
    await rxWrites;
  }
  async function downloadTrack(record: RecordingSummary, track: RecordingTrackName) {
    try {
      const blob = await readRecordingTrack(record.id, track);
      if (!blob) throw new Error('W tej ścieżce nie ma kompletnego bloku PCM.');
      const qso = record.qsoId ? (await loadLogbook()).find(item => item.id === record.qsoId) : undefined;
      const download = await qsoWavDownload(blob, qso, record.id, track);
      const url = URL.createObjectURL(download.blob); const link = document.createElement('a');
      link.href = url; link.download = download.filename; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { error = describe(reason, 'Nie można pobrać ścieżki WAV.'); }
  }
  async function togglePlayback(record: RecordingSummary, track: RecordingTrackName) {
    const key = `${record.id}:${track}`;
    if (playbackUrls[key]) { URL.revokeObjectURL(playbackUrls[key]!); const next = { ...playbackUrls }; delete next[key]; playbackUrls = next; return; }
    try {
      const blob = await readRecordingTrack(record.id, track);
      if (!blob) throw new Error('W tej ścieżce nie ma kompletnego bloku PCM.');
      playbackUrls[key] = URL.createObjectURL(blob);
    } catch (reason) { error = describe(reason, 'Nie można odtworzyć ścieżki WAV.'); }
  }
  async function remove(record: RecordingSummary) {
    if (record.status === 'active') return;
    if (!window.confirm('Usunąć to nagranie i zapisane ścieżki WAV? Tego działania nie można cofnąć.')) return;
    try { await deleteRecording(record.id); await refresh(); }
    catch (reason) { error = describe(reason, 'Nie można usunąć nagrania.'); }
  }
  async function changeQso(record: RecordingSummary, event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    try {
      await associateRecording(record.id, select.value || undefined);
      await refresh();
    } catch (reason) {
      error = describe(reason, 'Nie można powiązać nagrania z QSO.');
      await refresh(false);
    }
  }
  function bytes(value: number): string { return value < 1024 ? `${value} B` : `${(value / 1048576).toFixed(1)} MiB`; }
  function stateLabel(record: RecordingSummary): string { return record.status === 'active' ? 'W trakcie · inna karta lub do odzyskania' : record.status === 'complete' ? 'Zapisane' : record.error?.includes('odzyskane') ? 'Odzyskane częściowo' : 'Niepełne'; }
</script>

<section class="recording" aria-label="Nagrania QSO">
  <div class="recording-controls qso-actions">
    <div class="qso-action-row">
    {@render leadingActions()}
    {#if active}
      <button type="button" class="pause" onclick={togglePause} disabled={working}>{paused ? t("Wznów") : 'Pauza'}</button>
      <button type="button" class="stop" onclick={stop} disabled={working}>Stop</button>
    {:else}
      <button type="button" class="start" aria-label="Nagrywaj QSO" onclick={start} disabled={!rxSubscribe || working} title={t("Po Stopie zapisze QSO, jeśli podasz znak i radio ma bieżący odczyt.")}>● Nagrywaj</button>
    {/if}
    </div>
    {#if active}<span class="recording-time" aria-label={t("Czas nagrania")}>{String(Math.floor(elapsed / 60)).padStart(2, '0')}:{String(elapsed % 60).padStart(2, '0')}</span>{/if}
    {#if active}<span class:rec={!paused} class="recording-status" aria-live="off">{paused ? 'Pauza' : 'REC'} · RX {samples.rx} · TX {samples.tx}</span><span class="sr-only" role="status" aria-live="polite">{paused ? 'Nagrywanie wstrzymane.' : 'Nagrywanie trwa.'}</span>{/if}
  </div>
  {#if active}<p class="recording-hint">Bufor RX w nagraniu: {preRollLength ? (preRollLength < 0.1 ? '<0,1 s' : preRollLength.toFixed(1) + ' s') : preRollEnabled ? t("brak wcześniejszych próbek") : t("wyłączony w ustawieniach")}. {anchorLost ? t("Od otwarcia okna upłynęło więcej czasu niż mieści bufor. Zapis zaczyna się od najstarszej dostępnej próbki.") : ''} {txCaptured ? t("Osobna ścieżka TX z toru głosowego komputera.") : t("Nagrywana jest tylko ścieżka RX.")}</p>
  {/if}
  {#if !active && status}<p class="recording-status" role="status" aria-live="polite">{t(status)}</p>{/if}
  {#if error}<p class="recording-error" role="alert">{t(error)}</p>{/if}
  {@render contactDetails()}
  <details class="recording-archive">
    <summary>{t("Archiwum nagrań (")}{recordings.length})</summary>
    <div class="archive-toolbar">
      <label class="qso-link">{t("Powiąż nagranie z istniejącym QSO")}
        <select bind:value={qsoId} disabled={active || working}>
          <option value="">{t("Utwórz QSO po zatrzymaniu nagrania")}</option>
          {#each qsoOptions as qso (qso.id)}<option value={qso.id}>{qso.label}</option>{/each}
        </select>
      </label>
      <button type="button" class="refresh" onclick={() => void refresh()} disabled={working}>{t("Odśwież archiwum")}</button>
    </div>
    {#if recordings.length}
      <ul class="recording-list">
        {#each recordings as record (record.id)}
          <li>
            <div class="recording-meta"><strong>{stateLabel(record)}</strong><span>{new Date(record.createdAt).toLocaleString()}</span><span>{bytes(record.bytes)}</span>
              {#if record.qsoId}<span>QSO {qsoOptions.find(item => item.id === record.qsoId)?.label ?? record.qsoId}</span>{/if}
              {#if record.error}<small>{record.error}</small>{/if}
              {#if record.status !== 'active'}
                <label class="qso-link">{t("Powiązane QSO")}
                  <select aria-label={`Powiąż nagranie ${record.id} z QSO`} value={record.qsoId ?? ''} onchange={event => void changeQso(record, event)}>
                    <option value="">{t("Bez powiązania")}</option>
                    {#each qsoOptions as qso (qso.id)}<option value={qso.id}>{qso.label}</option>{/each}
                  </select>
                </label>
              {/if}
            </div>
            <div class="recording-actions">
              {#each ['rx','tx'] as track}
                {#if record.tracks[track as RecordingTrackName]}<button type="button" onclick={() => void togglePlayback(record, track as RecordingTrackName)}>{playbackUrls[`${record.id}:${track}`] ? 'Ukryj' : t("Odtwórz")} {track.toUpperCase()}</button><button type="button" onclick={() => void downloadTrack(record, track as RecordingTrackName)}>WAV {track.toUpperCase()}</button>{/if}
              {/each}
              {#if record.status !== 'active'}<button type="button" class="delete" onclick={() => void remove(record)}>{t('Usuń')}</button>{/if}
            </div>
            {#each ['rx','tx'] as track}
              {#if playbackUrls[`${record.id}:${track}`]}<audio controls preload="none" src={playbackUrls[`${record.id}:${track}`]} aria-label={`Odtwarzanie QSO ${track.toUpperCase()}`}></audio>{/if}
            {/each}
          </li>
        {/each}
      </ul>
    {:else}<p class="empty">{t("Brak nagrań lokalnych.")}</p>{/if}
  </details>
</section>

<style>
  .recording { display:flex; flex-direction:column; gap:5px; min-width:0; font:var(--fs-2) var(--font-ui); color:var(--text-2); }
  .recording-controls { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
  .qso-link { display:flex; flex-direction:column; gap:3px; color:var(--text-3); font-size:var(--fs-1); }
  .qso-link select,.recording-actions button,.recording-controls button { min-height:30px; border:1px solid var(--border-strong); border-radius:var(--radius-xs); background:var(--bg-panel-2); color:var(--text-1); padding:4px 8px; }
  .recording-controls .start { border-color:var(--rx); color:var(--rx); font-weight:650; }
  .recording-controls .stop { border-color:var(--danger); color:var(--danger); }
  .recording-controls .pause { border-color:var(--warn); color:var(--warn); }
  button:disabled { opacity:.45; cursor:not-allowed; }
  .recording-status { min-width:0; margin:0; overflow-wrap:anywhere; color:var(--text-3); font-size:var(--fs-1); }
  .recording-status.rec { color:var(--danger); font-weight:700; }
  .recording-hint,.recording-error,.empty { margin:0; font-size:var(--fs-1); }
  .recording-error { color:var(--danger); }
  .recording-archive { border-top:1px solid var(--border-subtle); padding-top:5px; }
  .recording-archive summary { cursor:pointer; font-size:var(--fs-1); color:var(--text-3); }
  .archive-toolbar { display:flex; flex-wrap:wrap; align-items:end; gap:8px; padding:8px 0; }
  .recording-list { list-style:none; display:flex; flex-direction:column; gap:6px; padding:0; margin:0; max-height:210px; overflow:auto; }
  .recording-list li { display:flex; justify-content:space-between; align-items:center; gap:8px; padding:7px; border:1px solid var(--border); border-radius:var(--radius-xs); background:var(--bg-panel-2); }
  .recording-meta { display:flex; flex-direction:column; min-width:0; gap:2px; font-size:var(--fs-1); overflow-wrap:anywhere; }
  .recording-meta strong { color:var(--text-1); }
  .recording-meta small { color:var(--danger); }
  .recording-actions { display:flex; flex-wrap:wrap; gap:4px; }
  .recording-actions button { font-size:var(--fs-1); }
  .recording-actions .delete { color:var(--danger); }
  .sr-only { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0; }
  @media(max-width:760px) {
    .recording-controls button,.recording-actions button,.qso-link select,.archive-toolbar .refresh { min-height:44px; }
    .recording-archive summary { display:flex; align-items:center; min-height:44px; padding:4px 0; }
  }
</style>
