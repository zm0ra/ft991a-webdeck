<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { onDestroy } from 'svelte';
  import { createBrowserModem, pcmToWav, type ModemClient } from '../modem/client';
  import type { GeneratedTxPath } from '../features/transmit/generated-path';
  let { embedded = false, ontransmit, txAllowed = false, txActive = false, onstop }: {
    embedded?: boolean;
    ontransmit?: (pcm: Int16Array, rate: number, path: GeneratedTxPath) => Promise<void>;
    txAllowed?: boolean;
    txActive?: boolean;
    onstop?: () => Promise<void>;
  } = $props();
  let aprsText = $state('');
  let aprsBusy = $state(false);
  let aprsStatus = $state('Przygotuj ramkę TNC2. Sygnał nie jest odtwarzany ani nadawany.');
  let aprsResult = $state<{ pcm: Int16Array; rate: number } | null>(null);
  let aprsClient: ModemClient | null = null;
  let aprsRevision = 0;
  let txError = $state('');

  onDestroy(() => { aprsRevision++; aprsClient?.dispose(); });
  async function prepareAprs() {
    const revision = ++aprsRevision;
    aprsResult = null;
    aprsBusy = true;
    aprsStatus = 'Uruchamianie lokalnego modemu i przygotowanie sygnału...';
    try {
      aprsClient ??= createBrowserModem();
      const result = await aprsClient.encodeAprs(aprsText);
      if (revision !== aprsRevision) return;
      aprsResult = result;
      aprsStatus = `Sygnał przygotowany: ${result.pcm.length} próbek, ${result.rate} Hz. Nie odtworzono i nie nadano.`;
    } catch (error) {
      if (revision !== aprsRevision) return;
      aprsStatus = error instanceof Error ? error.message : 'Nie udało się przygotować sygnału.';
      aprsClient?.dispose();
      aprsClient = null;
    } finally {
      if (revision === aprsRevision) aprsBusy = false;
    }
  }

  function cancelAprs() {
    aprsRevision++;
    aprsClient?.dispose();
    aprsClient = null;
    aprsBusy = false;
    aprsResult = null;
    aprsStatus = 'Przygotowanie anulowane. Brak odtwarzania i transmisji.';
  }

  function invalidateAprsDraft() {
    if (aprsBusy) { cancelAprs(); return; }
    aprsRevision++;
    aprsResult = null;
    aprsStatus = 'Treść ramki zmieniona. Przygotuj sygnał ponownie.';
  }

  function downloadAprs() {
    if (!aprsResult) return;
    const url = URL.createObjectURL(new Blob([pcmToWav(aprsResult.pcm, aprsResult.rate)], { type: 'audio/wav' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ft991a-aprs-preview.wav';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function transmitAprs() {
    if (!aprsResult || !ontransmit || !txAllowed || txActive) return;
    txError = '';
    try { await ontransmit(aprsResult.pcm, aprsResult.rate, 'aprs'); }
    catch (error) { txError = error instanceof Error ? error.message : 'Nadawanie APRS zostało zablokowane.'; }
  }

</script>

<section class:surface={!embedded} class:embedded aria-label={t("Lokalny podgląd APRS do WAV")}>
  {#if !embedded}<div class="card-heading"><span>APRS / AFSK 1200</span><span>Przygotowanie lokalne</span></div>{/if}
  <form class="aprs-preview" onsubmit={(event) => { event.preventDefault(); void prepareAprs(); }}>
    <label>Ramka APRS w formacie TNC2
      <input aria-label="Ramka APRS w formacie TNC2" bind:value={aprsText} oninput={invalidateAprsDraft} maxlength="2048" placeholder={t("N0CALL>APRS:>Treść wiadomości")} disabled={aprsBusy} />
    </label>
    <div class="preview-actions">
      <button class="primary" type="submit" disabled={aprsBusy || !aprsText.trim()}>{t("Przygotuj sygnał lokalnie")}</button>
      <button type="button" onclick={cancelAprs} disabled={!aprsBusy && !aprsResult}>Anuluj przygotowanie</button>
      <button type="button" onclick={downloadAprs} disabled={!aprsResult}>{t("Zapisz WAV")}</button>
      {#if ontransmit}<button type="button" onclick={txActive ? onstop : transmitAprs} disabled={txActive ? !onstop : !aprsResult || !txAllowed}>{txActive ? 'STOP TX' : 'Nadaj APRS'}</button>{/if}
    </div>
    <p role="status" class="helper">{t(aprsStatus)}</p>
    {#if txError}<p role="alert">{t(txError)}</p>{:else if ontransmit}<p role="status">{txActive ? t("APRS korzysta ze wspólnej bramki TX.") : txAllowed ? t("TX APRS gotowy po sprawdzeniu warunków radia.") : t("Brak zaakceptowanego profilu TX APRS z dowodem cutoff i no-rekey. Nadawanie zablokowane.")}</p>{/if}
  </form>
  <div class="readback-notice">{t("Przygotowany sygnał można zapisać jako WAV. Nie jest odtwarzany ani nadawany. Odbiór RF i wysyłanie przez USB wymagają podłączonego toru audio i dopuszczenia TX.")}</div>
</section>

<style>
  .embedded {padding-top:10px;}
  .embedded :global(.aprs-preview) {padding:0;}
  .embedded :global(.readback-notice) {margin-bottom:0;}
</style>
