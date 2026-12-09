<script lang="ts">
  import {t} from '../i18n/language.svelte';
  // SettingsView section structure and styling from legacy FT-991A WebControl (GPLv3).
  import type { Snippet } from 'svelte';
  import Card from './SettingsCard.svelte';
  import Button from './SettingsButton.svelte';
  import Icon from './Icon.svelte';
  import BrowserAudio from './BrowserAudio.svelte';
  import { emptyAudioSnapshot, type BrowserAudioController, type BrowserAudioSnapshot } from '../audio/browser-audio';
  import { type RadioSnapshot } from '../radio/session-types';
  import RadioBackup from "./RadioBackup.svelte";
  import SettingsRadioTools from "./SettingsRadioTools.svelte";
  import type { RadioSession } from "../radio/session";
  let { session = null, section, radio, now, onopen, audioController = null, audioState = emptyAudioSnapshot(), txAudio, txSource = 'usb', voiceReady = false, audioSetup = false, onsource }: { session?: RadioSession|null; section: string; radio: RadioSnapshot; now: number; onopen?: (view:string)=>void; audioController?: BrowserAudioController|null; audioState?: BrowserAudioSnapshot; txAudio?: Snippet; txSource?: 'mic'|'usb'; voiceReady?: boolean; audioSetup?: boolean; onsource?: (source:'mic'|'usb')=>void } = $props();
  const catLive = $derived(radio.status === 'ready' && radio.lastResponseAt !== null && radio.lastResponseAt <= now && now-radio.lastResponseAt < 6000);
</script>

{#if section === 'Connection'}
  <Card title={t('Połączenie')} meta="USB CAT" bodyStyle="display:flex;flex-direction:column;gap:16px;max-width:640px;">
    <div class="group"><div class="group-head"><span class="group-title">{t('Stan CAT')}</span><span class="badge" class:ok={catLive}>{catLive ? t('Połączono') : t('Brak połączenia')}</span></div><p class="hint">{catLive ? `${t('Aktywny profil')}: Enhanced CAT, ${radio.connectionProfile?.baudRate ?? '-'} bit/s.` : t('Wybór portu i profilu CAT odbywa się w oknie połączenia.')} {t('Po utracie USB wymagane jest ponowne połączenie.')} {t('PTT nie wznawia się automatycznie.')}</p><div class="row"><Button variant="primary" disabled={!onopen} onclick={() => onopen?.('system')}>{#snippet icon()}<Icon name="plug" size={14} />{/snippet}{t('Ustaw połączenie CAT')}</Button></div></div>
  </Card>
{:else if section === 'Audio'}
  <Card title={t('Tory audio')} meta={t('Odsłuch RX i mikrofon TX')} bodyStyle="display:flex;flex-direction:column;gap:10px;max-width:860px;">
    {#if !audioSetup}<p class="hint">{t('Ustawienia urządzeń zapisują się w tej przeglądarce.')} {t('Odbiór RX i mikrofon USB uruchamiasz osobnymi przyciskami; wybór źródła nie rozpoczyna nadawania.')}</p>{/if}
    <label class="ptt-source">{t('Źródło mikrofonu PTT')}
      <select aria-label={t("Źródło mikrofonu PTT")} value={txSource} disabled={voiceReady || radio.manualTx.phase !== 'idle'} onchange={event => onsource?.(event.currentTarget.value === 'mic' ? 'mic' : 'usb')}>
        <option value="usb">{t('Mikrofon przeglądarki przez USB')}</option><option value="mic">{t('Mikrofon radia')}</option>
      </select>
    </label>
    <BrowserAudio controller={audioController} state={audioState} {audioSetup} />
    {#if txSource === 'usb' && audioSetup}{@render txAudio?.()}{:else if txSource === 'usb'}<details><summary>{t('Mikrofon i wyjście USB do nadawania')}</summary>{@render txAudio?.()}</details>{/if}
  </Card>
{:else if section === 'Backup'}
  <RadioBackup {session} {radio}/>
{:else}
  {#key section}<SettingsRadioTools {section} {session} {radio}/>{/key}
{/if}

<style>
  .group {display:grid;gap:8px}.group-head {display:flex;justify-content:space-between}.hint {color:var(--text-2)}.ok {color:var(--ok)}
  .ptt-source {display:grid;gap:4px;font-size:12px;font-weight:600}.ptt-source select {width:100%;max-width:28rem}
  summary {cursor:pointer;padding:6px 0;font-weight:600}
</style>
