<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import { onDestroy } from 'svelte';
  import { createBrowserModem, type ModemClient } from '../modem/client';
  import { parseAprsWav } from '../features/aprs/wav';

  let {onframes}:{onframes?:(frames:string[])=>void}=$props();
  let file = $state<File | null>(null);
  let busy = $state(false);
  let status = $state('Wybierz lokalny plik WAV PCM16 mono 48 kHz, maksymalnie 150 sekund.');
  let frames = $state<string[]>([]);
  let client: ModemClient | null = null;
  let revision = 0;

  onDestroy(() => { revision++; client?.dispose(); client = null; });

  function chooseFile(event: Event) {
    revision++;
    client?.dispose(); client = null;
    file = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
    frames = [];
    status = file ? `${file.name} wybrany. Plik pozostaje w tej karcie.` : 'Nie wybrano pliku.';
  }

  async function decode() {
    if (!file || busy) return;
    const current = ++revision;
    let activeClient: ModemClient | null = null;
    busy = true;
    frames = [];
    status = 'Sprawdzanie WAV i lokalne dekodowanie APRS...';
    try {
      if (file.size > 16 * 1024 * 1024) throw new Error('WAV przekracza limit 16 MiB.');
      const pcm = parseAprsWav(await file.arrayBuffer());
      if (current !== revision) return;
      activeClient = createBrowserModem('aprs');
      client = activeClient;
      const decoded = await activeClient.decodeAprs(pcm);
      if (current !== revision) return;
      frames = decoded;
      onframes?.(decoded);
      status = decoded.length ? `Zdekodowano ${decoded.length} ramek TNC2 z ${pcm.length} próbek. Offline, bez odtwarzania i RF.` : `Nie znaleziono poprawnych ramek APRS w ${pcm.length} próbkach.`;
    } catch (error) {
      if (current === revision) status = error instanceof Error ? error.message : 'Nie udało się zdekodować WAV.';
    } finally {
      activeClient?.dispose();
      if (client === activeClient) client = null;
      if (current === revision) busy = false;
    }
  }

  function cancel() {
    revision++;
    client?.dispose(); client = null;
    busy = false;
    frames = [];
    status = 'Dekodowanie anulowane. Brak odtwarzania i RF.';
  }
</script>

<section class="decode" aria-label={t("Lokalny dekoder APRS WAV")}>
  <strong>{t("Dekoduj lokalny WAV")}</strong>
  <label>{t("Plik WAV PCM16 mono 48 kHz")}
    <input type="file" aria-label={t("Plik WAV APRS")} accept=".wav,audio/wav,audio/x-wav" onchange={chooseFile} disabled={busy} />
  </label>
  <div class="actions">
    <button class="primary" type="button" onclick={() => void decode()} disabled={!file || busy}>Dekoduj APRS lokalnie</button>
    <button type="button" onclick={cancel} disabled={!busy}>{t('Anuluj')}</button>
  </div>
  <p role="status" aria-live="polite">{t(status)}</p>
  {#if frames.length}
    <ol aria-label="Zdekodowane ramki TNC2">{#each frames as frame, index (`${index}-${frame}`)}<li><code>{frame}</code></li>{/each}</ol>
  {/if}
  <small>{t("Plik jest analizowany lokalnie przez Go/WASM. Nie jest odtwarzany, wysyłany ani przekazywany do radia.")}</small>
</section>

<style>
  .decode {display:flex;flex-direction:column;gap:8px;padding-top:10px;border-top:1px solid var(--border-subtle);}
  label {display:flex;flex-direction:column;gap:4px;color:var(--text-2);font:var(--fs-1) var(--font-ui);}
  input[type=file] {max-width:100%;color:var(--text-2);font:var(--fs-1) var(--font-ui);}
  .actions {display:flex;gap:8px;flex-wrap:wrap;}
  button {min-height:32px;padding:0 10px;border:1px solid var(--border-strong);border-radius:var(--radius-xs);background:var(--surface-field);color:var(--text-1);cursor:pointer;}
  button:disabled {opacity:.45;cursor:not-allowed;}
  button.primary {border-color:var(--accent);color:var(--accent);}
  p,small {margin:0;color:var(--text-3);font:var(--fs-1) var(--font-ui);line-height:1.4;}
  ol {display:flex;flex-direction:column;gap:4px;max-height:220px;overflow:auto;margin:0;padding-left:24px;}
  code {white-space:pre-wrap;overflow-wrap:anywhere;color:var(--text-1);}
</style>
