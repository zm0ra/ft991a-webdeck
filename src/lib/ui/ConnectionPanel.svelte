<script lang="ts">
  import { language, t } from '../i18n/language.svelte';
  import { readingIsFresh, type ConnectionOptions, type RadioSnapshot } from '../radio/session-types';
  let { radio, serialAvailable, secure, linuxCat = false, windowsCat = false, firefoxCat = false, now, onconnect, ondisconnect, onrefresh }: {
    radio: RadioSnapshot; serialAvailable: boolean; secure: boolean; linuxCat?: boolean; windowsCat?: boolean; firefoxCat?: boolean; now: number;
    onconnect: (options: ConnectionOptions) => Promise<void>; ondisconnect: () => Promise<void>; onrefresh: () => Promise<void>;
  } = $props();
  let autodetect = $state(true);
  let baudRate = $state(38400);
  let flowControl = $state<'none' | 'hardware'>('none');
  let actionError = $state('');
  let refreshing = $state(false);
  const busy = $derived(['choosing', 'connecting', 'identifying'].includes(radio.status));
  const stateLabels: Record<RadioSnapshot['status'], string> = { disconnected: 'Rozłączono', choosing: 'Wybieranie portu', connecting: 'Otwieranie portu', identifying: 'Identyfikowanie radia', ready: 'Port otwarty', error: 'Błąd połączenia' };
  const freshResponse = $derived(radio.status === 'ready' && radio.lastResponseAt !== null && radio.lastResponseAt <= now && now - radio.lastResponseAt < 6000);
  function connect() {
    actionError = '';
    // Keep the chooser in the submit gesture. No asynchronous work may precede this call.
    void onconnect({ baudRate: Number(baudRate), flowControl, autodetect, reuseConfirmedPort: autodetect }).catch(error => { actionError = error instanceof Error ? error.message : 'Nie udało się połączyć.'; });
  }
  async function disconnect() {
    actionError = '';
    try { await ondisconnect(); } catch (error) { actionError = error instanceof Error ? error.message : 'Nie udało się zamknąć portu.'; }
  }
  async function refresh() {
    refreshing = true;
    actionError = '';
    try { await onrefresh(); } catch (error) { actionError = error instanceof Error ? error.message : 'Nie udało się odświeżyć odczytów.'; }
    finally { refreshing = false; }
  }
  const timeOf = (at: number | null) => at === null ? t('Brak odpowiedzi') : new Date(at).toLocaleTimeString(language.code, { hour12: false });
</script>

<section class="connection-panel" aria-label={t("Połączenie USB CAT")}>
  <fieldset>
    <legend>{t("Model radia")}</legend>
    <label class="field">Radio<select disabled><option>Yaesu FT-991A · native CAT</option></select></label>
    <p>{t("FT-991A korzysta z protokołu Yaesu CAT. Wybierz")} <strong>Enhanced Com Port</strong> {t("i ustaw tę samą prędkość w radiu i w konsoli.")}</p>
    <div class="field"><span>{t("Port radia")}</span><output>Enhanced Com Port</output></div>
  </fieldset>
  <form onsubmit={(event) => { event.preventDefault(); connect(); }}>
    <fieldset><legend>{t("Połączenie z radiem")}</legend>
      <div class="field"><span>{t("Interfejs CAT")}</span><output>USB · port szeregowy</output></div>
      <label class="autodetect-choice"><input type="checkbox" bind:checked={autodetect} disabled={busy || radio.status === 'ready'} aria-label={t("Automatycznie wykryj profil CAT")} /><span>{t("Automatycznie wykryj profil CAT na wybranym porcie")}</span></label>
      <p class="helper">{t("Autodetekcja próbuje prędkości i kontroli przepływu wyłącznie na porcie wskazanym przez Ciebie. Nie przeszukuje pozostałych portów. Wyłącz ją, aby użyć ręcznego wyboru poniżej.")}</p>
      <div class="port-fields">
        <label class="field">{t("Prędkość CAT (EX031)")}<select aria-label={t("Prędkość CAT")} bind:value={baudRate} disabled={(!(linuxCat || windowsCat) && autodetect) || busy || radio.status === 'ready'}>{#each [4800,9600,19200,38400] as baud}<option value={baud}>{baud} bit/s</option>{/each}</select></label>
        <label class="field">{t("Kontrola przepływu (EX033)")}<select aria-label={t("Kontrola przepływu CAT")} bind:value={flowControl} disabled={(!(linuxCat || windowsCat) && autodetect) || busy || radio.status === 'ready'}><option value="hardware">{t("RTS sprzętowy (ENABLE)")}</option><option value="none">{t("Brak (DISABLE)")}</option></select></label>
      </div>
      <p class="helper">{t("Ustawienia muszą odpowiadać radiu: EX031 CAT RATE oraz EX033 CAT RTS. Ręczny wybór dla tego stanowiska: 38400 bit/s i brak kontroli RTS. Nie jest to odczyt nastaw radia. Znalezienie działającego profilu przez odpowiedź ID nie ustala automatycznie wartości menu EX033. Ten formularz nie zmienia menu.")}</p>
      {#if linuxCat}
        <p class="helper">{t("Jeśli selektor pokazuje nazwę Enhanced, wybierz ten port. Sam numer ttyUSB nie rozstrzyga roli portu. Gdy przeglądarka jej nie przekaże, WebDeck poprosi o potwierdzenie przed otwarciem i użyje poniższych ustawień CAT.")}</p>
      {:else if windowsCat}
        <p class="helper">{t("W Menedżerze urządzeń rozwiń Porty (COM i LPT). Znajdź Enhanced COM Port w grupie Silicon Labs CP210x i wybierz ten sam COM w selektorze. Jeżeli selektor ukrywa numer COM i oba wpisy mają tę samą nazwę, anuluj wybór.")}</p>
      {:else}
      <details class="usb-interfaces"><summary>{t("Dlaczego widzę dwa lub cztery porty USB?")}</summary><p>{t("CP2105 w FT-991A udostępnia dwa interfejsy: Enhanced do CAT i Standard do PTT/CW. W macOS sterownik Apple (nazwy typu usbserial) i Silicon Labs (nazwy typu SLAB) mogą wystawić zdublowane wpisy, łącznie cztery pozycje.")}</p><p>{t("Okno wyboru należy do przeglądarki. Web Serial udostępnia aplikacji VID/PID, bez ścieżki systemowej i numeru interfejsu. Nie możemy wiarygodnie odfiltrować duplikatów ani zmienić nazw w tym oknie. Sufiks nazwy nie jest uniwersalnym oznaczeniem Enhanced lub Standard.")}</p><p><strong>{t("Wybierz wyłącznie Enhanced CAT.")}</strong> {t("Nie próbuj kolejno nieznanych portów Standard. Ustal właściwy interfejs w informacjach sterownika lub systemu, a następnie wybierz go w oknie przeglądarki.")}</p></details>
      <p class="helper">{t("Jeśli selektor pokazuje dwa porty bez oznaczenia Enhanced, anuluj wybór. Aplikacja nie widzi roli portu przed otwarciem, a otwarcie Standard może uruchomić TX.")}</p>
      {/if}
      {#if firefoxCat && serialAvailable && secure}
        <p class="helper">{t("Firefox może poprosić o dodanie uprawnienia do portów szeregowych dla tej witryny. Zaakceptuj zgodę Firefoksa, a potem wybierz port Enhanced.")}</p>
      {/if}
      {#if !serialAvailable || !secure}<p class="notice">{!secure ? 'Web Serial wymaga bezpiecznej strony HTTPS.' : t("Ta przeglądarka nie udostępnia Web Serial. Użyj desktopowego Firefoksa 151+, Chrome lub Edge z dostępnym Web Serial.")}</p>{/if}
      <div class="form-actions"><button class="primary" type="submit" disabled={!serialAvailable || !secure || busy || radio.status === 'ready'}>{t("Wybierz port CAT i połącz")}</button><button type="button" onclick={() => void disconnect()} disabled={radio.status === 'disconnected'}>{t("Rozłącz port")}</button><button type="button" onclick={() => void refresh()} disabled={radio.status !== 'ready' || refreshing}>{refreshing ? t("Odświeżanie...") : t("Odśwież odczyty")}</button></div>
    </fieldset></form>
    <fieldset class="connection-state">
      <legend>{t("Stan połączenia")}</legend>
      {#if radio.connectionProgress}<p class="connection-progress" aria-live="polite">{t(radio.connectionProgress)}</p>{/if}
      {#if radio.status === 'ready' && radio.connectionProfile}<p class="working-profile"><strong>{t("Działający profil portu:")}</strong> {radio.connectionProfile.baudRate} bit/s, {radio.connectionProfile.flowControl === 'hardware' ? t("RTS sprzętowy") : 'bez kontroli RTS'} · {radio.connectionProfile.source === 'detected' ? 'autodetekcja' : t("wybór ręczny")}{t(". To potwierdzenie komunikacji, nie odczyt menu EX033.")}</p>{/if}
      <dl><dt>Port</dt><dd>{t(stateLabels[radio.status])}</dd><dt>{t("Odpowiedź CAT")}</dt><dd>{freshResponse ? t("Bieżąca odpowiedź radia") : radio.lastResponseAt !== null ? 'Odczyty nieaktualne' : t("Nie otrzymano")}</dd><dt>{t("Identyfikacja radia")}</dt><dd>{readingIsFresh(radio, radio.identity, now) ? radio.identity.value : t("Brak bieżącego odczytu")}</dd><dt>{t("Ostatnia odpowiedź")}</dt><dd>{timeOf(radio.lastResponseAt)}</dd><dt>Komendy / odpowiedzi</dt><dd>{radio.sent} / {radio.received}</dd><dt>{t("Nadawanie w aplikacji")}</dt><dd>{t("Ręczne PTT CAT według bieżących nastaw radia")}</dd><dt>Operacja PTT</dt><dd>{radio.manualTx.phase}</dd><dt>{t("Stan TX radia")}</dt><dd>{readingIsFresh(radio, radio.tx, now) ? radio.tx.value ? t("TX: radio nadaje") : t("RX: radio nie nadaje") : 'Nieustalony'}</dd><dt>{t("VOX radia")}</dt><dd>{readingIsFresh(radio, radio.vox, now) ? radio.vox.value ? t("Włączony") : t("Wyłączony") : 'Nieustalony'}</dd></dl>
      {#if readingIsFresh(radio, radio.tx, now) && radio.tx.value}<p class="notice">{t("Radio zgłasza nadawanie. Puszczenie ręcznego PTT kończy naszą intencję; jawny przycisk STOP TX wysyła żądanie zakończenia także obcego TX. Potwierdzenie RX musi przyjść z radia.")}</p>{/if}
      {#if readingIsFresh(radio, radio.vox, now) && radio.vox.value}<p class="notice">{t("VOX radia jest włączony. Sygnał na wejściu radia może uruchomić nadawanie.")}</p>{/if}
      <p class="helper">{t("Port jest otwierany wyłącznie po Twoim kliknięciu. Identyfikatory USB nie są zapisywane ani wysyłane na serwer. CAT i menu EX działają lokalnie w tej karcie.")}</p>
    </fieldset>
  {#if radio.error || actionError}<p class="notice" role="status">{t(actionError || radio.error || '')}</p>{/if}
</section>

<style>
  .connection-panel { display:grid; gap:12px; color:var(--text-2); }
  fieldset { margin:0; min-width:0; padding:14px 13px 10px; border:1px solid var(--border); border-radius:5px; background:linear-gradient(180deg,var(--bg-panel),var(--bg-app)); }
  legend { color:var(--text-3); padding:0 6px; font:700 10px var(--font-ui); letter-spacing:.11em; text-transform:uppercase; }
  .field { display:grid; grid-template-columns: minmax(120px,150px) minmax(0,290px); align-items:center; gap:8px; margin:4px 0; color:var(--text-2); font:500 12px var(--font-ui); }
  select,output { box-sizing:border-box; display:inline-flex; align-items:center; min-height:32px; width:fit-content; max-width:100%; min-width:100px; padding:5px 12px; background:linear-gradient(var(--bg-panel-2),var(--bg-input)); border:1px solid var(--border-strong); border-radius:5px; color:var(--text-1); font:500 13px var(--font-ui); }
  select:disabled { opacity:.78; }
  p,.helper { color:var(--text-3); margin:7px 0; font:500 12px/1.5 var(--font-ui); }
  .autodetect-choice { display:flex; align-items:center; gap:8px; margin:12px 0 0; font-size:12px; color:var(--text-1); }
  .autodetect-choice input { width:14px; min-width:14px; height:14px; min-height:14px; margin:0; accent-color:var(--rx); }
  .usb-interfaces { margin:10px 0; }
  .usb-interfaces summary { cursor:pointer; font-size:12px; }
  .connection-progress,.working-profile { color:var(--rx); }
  dl { display:grid; grid-template-columns:minmax(120px,150px) minmax(0,1fr); align-items:baseline; gap:7px 8px; margin:4px 0 10px; font-size:12px; }
  dt { color:var(--text-3); } dd { margin:0; overflow-wrap:anywhere; }
  .form-actions { display:flex; flex-wrap:wrap; gap:6px; }
  .form-actions button { min-height:30px; border-radius:5px; }
  .notice { color:var(--warn); }
  @media(max-width:680px) { select,output,.form-actions button {min-height:44px;font-size:16px;} .usb-interfaces summary,.autodetect-choice {min-height:44px;display:flex;align-items:center;} .autodetect-choice input{width:24px;min-width:24px;height:24px;min-height:24px;} }
  @media(max-width:520px) { .field { grid-template-columns:minmax(0,1fr); } }
</style>
