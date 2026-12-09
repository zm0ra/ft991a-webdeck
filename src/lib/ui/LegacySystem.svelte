<script lang="ts">
  import {t} from "../i18n/language.svelte";
  // SystemView markup and styles adapted from FT-991A WebControl (GPLv3).
  import { onMount, type Snippet } from 'svelte';
  import type { DiagnosticTimeline } from '../features/diagnostics/timeline';
  import { diagnosticSnapshot } from '../features/diagnostics/snapshot';
  import Card from './SettingsCard.svelte';
  import Button from './SettingsButton.svelte';
  import Icon from './Icon.svelte';
  import { emptyAudioSnapshot, type BrowserAudioSnapshot } from '../audio/browser-audio';
  import { readingIsFresh, type RadioSnapshot } from '../radio/session-types';
  let { timeline, radio, now, version, capabilities, audioState = emptyAudioSnapshot(), onrefresh, connection }: {
    timeline: DiagnosticTimeline; radio: RadioSnapshot; now: number; version: string; audioState?:BrowserAudioSnapshot;
    capabilities: {secure:boolean;serial:boolean;audio:boolean;worklet:boolean};
    onrefresh:()=>Promise<void>; connection:Snippet;
  } = $props();
  let buildStamp = $state('-');
  let sourceHash = $state('-');
  let refreshError = $state('');
  let refreshing = $state(false);
  let report = $state('');
  let marked = $state(false);

  function mark() {
    timeline.mark();
    marked = true;
    report = '';
  }

  function previewReport() {
    report = JSON.stringify({ ...diagnosticSnapshot({ radio, audio: audioState, capabilities, version, sourceHash, now }), timeline: timeline.report() }, null, 2) + '\n';
  }

  function downloadReport() {
    const url = URL.createObjectURL(new Blob([report], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'webdeck-diagnostics.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  let connectionElement:HTMLDivElement;
  const catLive = $derived(radio.status === 'ready' && readingIsFresh(radio,radio.identity,now));
  const txText = $derived(readingIsFresh(radio,radio.tx,now) ? radio.tx.value ? 'TX' : 'RX' : 'nieustalony');
  const health = $derived([
    {icon:'server',k:'Panel',v:capabilities.secure?'Bezpieczny kontekst':'Brak bezpiecznego kontekstu',tone:capabilities.secure?'ok':'warn'},
    {icon:'bot',k:'CAT',v:capabilities.serial?({disconnected:'Rozłączono',choosing:'Wybór portu',connecting:'Łączenie',identifying:'Identyfikacja',ready:'Połączono',error:'Błąd'}[radio.status] ?? radio.status):'Niedostępny',tone:catLive?'ok':'warn'},
    {icon:'radio',k:'Radio',v:catLive?'FT-991A / ID'+radio.identity?.value:'Nieustalone',tone:catLive?'ok':''},
    {icon:'plug',k:'Port CAT',v:radio.status==='ready'?'Otwarty w przeglądarce':'Zamknięty',tone:radio.status==='ready'?'ok':''},
    {icon:'volume-2',k:'Audio RX',v:audioState.status==='running'?'Odsłuch aktywny':audioState.status==='error'?'Błąd audio':'Nieaktywne',tone:audioState.status==='running'?'ok':audioState.status==='error'?'warn':''},
    {icon:'gauge',k:'Cykl CAT',v:readingIsFresh(radio,radio.controlCycleMs,now)?`${Math.round(radio.controlCycleMs.value)} ms`:'Brak bieżącej odpowiedzi',tone:''},
    {icon:'wifi',k:'Ramki CAT',v:`${radio.sent} / ${radio.received}`,tone:''},
    {icon:'timer',k:'Watchdog',v:'Niezweryfikowany sprzętowo',tone:'warn'}
  ]);
  onMount(() => {
    let alive=true;
    void fetch('/version.json',{cache:'no-store'}).then(response=>response.ok?response.json():null).then(data=>{
      if(alive && data?.version===version) {buildStamp=data.prepared_at??'-';sourceHash=data.source_sha256??'-';}
    }).catch(()=>{});
    return ()=>{alive=false;};
  });
  async function refresh() {
    if(refreshing)return;
    refreshing=true;refreshError='';
    try {await onrefresh();}catch(error){refreshError=error instanceof Error?error.message:'Błąd odczytu CAT.';}finally{refreshing=false;}
  }
</script>
<div class="sysview">
  <div class="col">
    <Card title={t("Stan systemu")} meta={t("na żywo")}>
      {#snippet actions()}<Button size="sm" variant="ghost" disabled={radio.status!=='ready'||refreshing} onclick={()=>void refresh()}><Icon name="refresh-cw" size={14}/>{refreshing?t("Odczyt..."):t("Odśwież")}</Button>{/snippet}
      <div class="health-grid">{#each health as h(h.k)}<div class="health-cell" title={t(h.v)}><Icon name={h.icon} size={16} color={h.tone?`var(--${h.tone})`:'var(--text-3)'}/><div class="health-text"><span class="health-k">{t(h.k)}</span><span class="health-v" style:color={h.tone?`var(--${h.tone})`:'var(--text-1)'}>{t(h.v)}</span></div></div>{/each}</div>
      {#if refreshError}<p role="alert">{t(refreshError)}</p>{/if}
    </Card>
    <Card pad={false} title="Liczniki CAT" meta={t("bieżące połączenie")} bodyStyle="overflow:auto;">
      <div class="sys-empty"><Icon name="list-restart" size={18}/><span>{t('Wysłane:')} {radio.sent}, {t('odpowiedzi:')} {radio.received}. {t('To liczniki ramek, nie historia poleceń.')}</span></div>
    </Card>
    <Card title={t("Narzędzia")} bodyStyle="display:flex;flex-wrap:wrap;gap:8px;">
      <Button variant="secondary" onclick={()=>connectionElement?.scrollIntoView({block:'start'})}>{t("Ustawienia połączenia")}</Button>
      <a class="tool-link" href="/settings?section=Backup">{t("Kopia i przywracanie ustawień")}</a>
    </Card>
    <div bind:this={connectionElement}>{@render connection()}</div>
  </div>
  <div class="col">
    <Card title={t("Wersja panelu")} meta="identyfikacja uruchomionej wersji">
      <div class="build-grid"><div class="build-row"><span class="build-k">{t("Wersja")}</span><span class="build-v">{version}</span></div><div class="build-row"><span class="build-k">{t("Suma źródeł")}</span><span class="build-v">{sourceHash}</span></div><div class="build-row"><span class="build-k">Zbudowano</span><span class="build-v">{buildStamp}</span></div></div>
      <p class="build-note">{t("Wersja robocza. Stan CAT:")} {txText}{t(". Odbiory sprzętowe H00/H04 niewykonane; RX audio:")} {audioState.status}{t(". Tor głosowy USB wymaga osobnej próby operatorskiej.")}</p>
      <div class="source-links"><a href="/LICENSE.txt">GPLv3</a><a href="/source/ft991a-webdeck-source.tar.gz">{t("Źródła")}</a><a href="/third-party-notices.txt">Licencje</a></div>
    </Card>
    <Card title="Diagnostyka" meta={t("ostatni błąd i bieżący stan")} style="flex:1;min-height:0;" bodyStyle="padding:10px 12px;display:flex;flex-direction:column;min-height:0;">
      {#snippet actions()}<Button size="sm" variant="ghost" onclick={mark}>{t("Oznacz początek próby")}</Button><Button size="sm" variant="ghost" onclick={previewReport}>{t("Podgląd raportu")}</Button>{/snippet}
      {#if report}
        <section class="report-preview" aria-label={t("Podgląd raportu diagnostycznego")}>
          <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard access to the scrollable JSON preview.) -->
          <pre tabindex="0" aria-label={t("Zawartość raportu JSON")}>{report}</pre>
          <div class="source-links">
            <Button size="sm" variant="secondary" onclick={downloadReport}>{t("Pobierz raport")}</Button>
            <Button size="sm" variant="ghost" onclick={() => { report = ''; }}>{t('Anuluj')}</Button>
          </div>
        </section>
      {/if}
      <div class="log-list">{#if radio.error}<div class="log-row"><span class="log-t">CAT</span><span class="log-c">{radio.error}</span></div>{:else}<span class="sys-empty sys-empty--inline">{t("Brak bieżącego błędu CAT.")}</span>{/if}</div>
      <p class="build-note">{t("Raport zawiera migawkę tej karty oraz do 128 zmian stanu CAT, PTT i audio RX od znacznika.")} {marked ? 'Znacznik ustawiony.' : t("Ustaw znacznik przed odtworzeniem usterki.")}</p>
    </Card>
  </div>
</div>
<style>
.report-preview pre {
  max-height: 280px;
  overflow: auto;
  padding: 10px;
  background: var(--bg-panel-2);
  border: 1px solid var(--border-subtle);
}

.sysview {
		padding: 12px 16px;
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1.05fr);
		gap: 12px;
		height: 100%;
		min-height: 0;
		align-items: start;
		overflow: auto;
		min-width: 0;
	}

.col {
		display: flex;
		flex-direction: column;
		gap: 12px;
		min-height: 0;
		min-width: 0;
		overflow: visible;
	}
.col {
			overflow: visible;
		}
.health-grid {
		display: grid;
		/* auto-fit: tiles reflow to 3/2 columns instead of clipping when the card
		   is narrow - the grid adapts to the tab, not the other way round. */
		grid-template-columns: repeat(auto-fit, minmax(min(100%, 148px), 1fr));
		gap: 8px;
	}
.health-cell {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 48px;
		padding: 6px 10px;
		background: var(--bg-panel-2);
		border: 1px solid var(--border-subtle);
		border-radius: var(--radius-sm);
	}
.health-text {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}
.health-k {
		font-family: var(--font-ui);
		font-size: var(--fs-0);
		font-weight: 600;
		letter-spacing: var(--tracking-label);
		text-transform: uppercase;
		color: var(--text-3);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
.health-v {
		font-family: var(--font-mono);
		font-size: 14px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
.sys-empty {
		display: flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		padding: 24px 12px;
		font-family: var(--font-ui);
		font-size: var(--fs-2);
		color: var(--text-3);
	}
.build-grid {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
.build-row {
		display: flex;
		align-items: baseline;
		gap: 10px;
		min-width: 0;
	}
.build-k {
		flex: 0 0 92px;
		font-family: var(--font-ui);
		font-size: var(--fs-0);
		font-weight: 600;
		letter-spacing: var(--tracking-label);
		text-transform: uppercase;
		color: var(--text-3);
	}
.build-v {
		min-width: 0;
		font-family: var(--font-mono);
		font-size: var(--fs-3);
		color: var(--text-1);
		word-break: break-all;
	}
.log-list {
		max-height: 420px;
		display: flex;
		flex-direction: column;
		gap: 8px;
		font-family: var(--font-mono);
		font-size: var(--fs-2);
		line-height: 1.5;
		flex: 1;
		min-height: 0;
		overflow-y: auto;
	}
.log-row {
		display: flex;
		gap: 10px;
		align-items: flex-start;
	}
.log-t {
		color: var(--text-3);
		flex-shrink: 0;
	}
.log-c {
		flex: 1;
		min-width: 0;
		word-break: break-word;
	}


  .sys-empty--inline {padding:8px 0;justify-content:flex-start;}
  .build-note {font-size:var(--fs-1);margin-top:12px;}
  .tool-link {display:inline-flex;align-items:center;min-height:32px;padding:4px 10px;border:1px solid var(--border-strong);border-radius:4px;color:var(--text-1);text-decoration:none;}
  .source-links {display:flex;flex-wrap:wrap;gap:12px;margin-top:8px;font-size:var(--fs-1);}
  .col :global(.connection-panel) {min-width:0;}
  .col :global(.connection-grid) {grid-template-columns:1fr;}
  @media(max-width:1180px){.sysview{grid-template-columns:1fr;height:auto;overflow:visible;}}
  @media(max-width:680px){.tool-link{min-height:44px;font-size:16px;}.health-v{white-space:normal;overflow-wrap:anywhere;}}
  @media(max-width:600px){.sysview{padding-inline:12px;}.build-k{flex-basis:68px;}.sysview :global(.ds-card-header){flex-wrap:wrap;}.sysview :global(.ds-card-actions){flex-wrap:wrap;min-width:0;}}
</style>
