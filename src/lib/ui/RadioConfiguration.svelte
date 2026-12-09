<script lang="ts">
  import {t} from "../i18n/language.svelte";
  // The original SettingsView sidebar and Radio Menu default, without legacy hardware IO.
  import { untrack, type Snippet } from 'svelte';
  import { page } from '$app/state';
  import MeterCalibration from './MeterCalibration.svelte';
  import ThemePicker from './ThemePicker.svelte';
  import SettingsEXEditor from './SettingsEXEditor.svelte';
  import SettingsSections from './SettingsSections.svelte';
  import RadioAtlasHelp from './RadioAtlasHelp.svelte';
  import { emptyAudioSnapshot, type BrowserAudioController, type BrowserAudioSnapshot } from '../audio/browser-audio';
  import type { RadioSnapshot, ExReading } from '../radio/session-types';
  import type { RadioSession } from "../radio/session";
  let { session = null, query = $bindable(''), selectedId = $bindable('EX001'), radio, now, connection, initialSection = 'Connection', showAtlas = false, onopen, audioController = null, audioState = emptyAudioSnapshot(), txAudio, txSource = 'usb', voiceReady = false, audioSetup = false, onsource, onreadex, onwriteex }: {
    session?: RadioSession|null; query?: string; selectedId?: string; radio: RadioSnapshot; now: number; connection?: Snippet; initialSection?: string; showAtlas?: boolean; audioController?:BrowserAudioController|null; audioState?:BrowserAudioSnapshot; txAudio?: Snippet; txSource?: 'mic'|'usb'; voiceReady?: boolean; audioSetup?: boolean; onsource?: (source:'mic'|'usb')=>void; onopen?: (view:string)=>void;
    onreadex:(number:number)=>Promise<ExReading>; onwriteex:(number:number,raw:string,expectedRaw:string)=>Promise<ExReading>;
  } = $props();
  const sections = ['Connection','Radio Menu','Date/Time','Audio','TX EQ','Encoder','Semi-REV','Backup','Calibration','Theme'] as const;
  const sectionLabels: Record<(typeof sections)[number], string> = {
    'Radio Menu': 'Menu radia', Connection: 'Połączenie', Audio: 'Audio', 'TX EQ': 'Korektor TX', Encoder: 'Koder tonów',
    'Semi-REV': 'Odbiór bezpośredni (Semi-REV)', 'Date/Time': 'Stanowisko i czas', Backup: 'Kopia zapasowa', Calibration: 'Kalibracja', Theme: 'Motyw'
  };
  let section = $state<string>(untrack(() => initialSection));
  $effect(() => {
    const requested = page.url.searchParams.get('section');
    if (requested && sections.includes(requested as (typeof sections)[number])) section = requested;
    const ex = page.url.searchParams.get('ex');
    if (ex && /^EX\d{3}$/.test(ex)) { selectedId = ex; query = ex; }
  });
  function selectSection(item: string) {
    if (item === 'Atlas') onopen?.('atlas');
    else { section = item; if (showAtlas) onopen?.('settings?section=' + encodeURIComponent(item)); }
  }
  const atlasVisible = $derived(showAtlas || section === 'Atlas');
  const menuVisible = $derived(!atlasVisible && section === 'Radio Menu');
</script>

<div class="settings">

  <div class="grid" class:setup={audioSetup}>
    {#if !audioSetup}<nav class="nav" aria-label={t("Sekcje ustawień")}>
      <select class="section-select" aria-label={t("Sekcja ustawień")} value={atlasVisible ? 'Atlas' : section}
        onchange={event => selectSection(event.currentTarget.value)}>
        {#each sections as item}<option value={item}>{t(sectionLabels[item])}</option>{/each}
        <option value="Atlas">{t('Atlas radia')}</option>
      </select>
      {#each sections as item}
        <button type="button" class="nav-item" class:active={!atlasVisible && section === item}
          aria-current={!atlasVisible && section === item ? 'page' : undefined}
          onclick={() => selectSection(item)}>{t(sectionLabels[item])}</button>
      {/each}
      <a href="/atlas" class="nav-item" class:active={atlasVisible}>{t('Atlas radia')}</a>
    </nav>{/if}
    <div class="content">
      <div class="menu-pane" hidden={!menuVisible}><SettingsEXEditor {radio} {now} active={menuVisible} bind:query bind:selectedId {onreadex} {onwriteex} /></div>
      {#if audioSetup}<SettingsSections {session} section="Audio" {radio} {now} {audioController} {audioState} {txAudio} {txSource} {voiceReady} {onsource} {audioSetup} />
      {:else if atlasVisible}<RadioAtlasHelp {radio} bind:query bind:selectedId />
      {:else if section === 'Connection' && connection}{@render connection()}
      {:else if section === 'Calibration'}<MeterCalibration {radio} {now} />
      {:else if section === 'Theme'}
        <fieldset class="theme-settings"><legend>{t('Wygląd konsoli')}</legend>
          <ThemePicker inline/>
        </fieldset>

      {:else if !menuVisible}<SettingsSections {session} {section} {radio} {now} {onopen} {audioController} {audioState} {txAudio} {txSource} {voiceReady} {onsource} />{/if}
    </div>
  </div>
</div>

<style>
  .settings { container-type:inline-size; min-height:0; display:flex; flex-direction:column; color:var(--text-2); box-sizing:border-box; }

  .grid { flex:1; display:grid; min-height:0; grid-template-rows:auto minmax(0,1fr); grid-template-columns:minmax(0,1fr); }
  .grid.setup { grid-template-rows:minmax(0,1fr); }
  .nav { min-height:0; display:flex; gap:0; background:var(--bg-panel); border-bottom:1px solid var(--border); padding:8px 6px; }
  .section-select { display:none; }
  .nav-item { flex:none; position:relative; min-height:30px; text-decoration:none; text-transform:none; letter-spacing:normal; display:flex; align-items:center; justify-content:flex-start; padding:5px 2px; white-space:nowrap; text-align:left; background:transparent; border:1px solid transparent; border-radius:5px; color:var(--text-2); font:500 12px var(--font-ui); cursor:pointer; }
  .nav-item:hover { background:var(--bg-panel-2); color:var(--text-1); }
  .nav-item.active { color:var(--text-1); background:var(--rx-wash); border-color:var(--rx-dim); box-shadow:inset 0 -2px var(--rx); }
  .content {min-width:0; min-height:0; overflow:auto; padding:14px; overscroll-behavior:contain;}
  .menu-pane {display:flex; height:min(62dvh,580px); min-width:0;}
  .menu-pane[hidden] {display:none;}
  fieldset { border:1px solid var(--border); border-radius:5px; padding:14px; margin:0; }
  legend { color:var(--text-3); font:700 10px var(--font-ui); letter-spacing:.1em; text-transform:uppercase; padding:0 5px; }
  @container (max-width:970px) {
    .nav {padding:8px; border:none; overflow:visible;}
    .nav-item {display:none;}
    .section-select {display:block; width:100%; min-height:44px;font-size:16px;}
  }
  @media(max-width:680px) {
    
    .grid {grid-template-columns:minmax(0,1fr); grid-template-rows:auto minmax(0,1fr);gap:6px;}
    .content {padding:8px;}
    .content :global(button), .content :global(select), .content :global(input:not([type=checkbox]):not([type=range]):not([type=file])) {min-height:44px;font-size:16px;}
    .content :global(summary) {min-height:44px;display:flex;align-items:center;}
  }
</style>
