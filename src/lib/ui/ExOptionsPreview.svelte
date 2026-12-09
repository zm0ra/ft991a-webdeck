<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import type { ExDescriptor } from '../cat/ex-profile';
  let { descriptor, labels }: { descriptor: ExDescriptor; labels: readonly string[] } = $props();
  let open = $state(false);
  const panelId = $derived(`ex-options-${descriptor.number}`);
</script>

<span class="readonly">{t("Tylko odczyt")}</span>
<button type="button" class="preview" popovertarget={panelId}
  aria-label={`Pokaż opcje ${descriptor.id} (tylko odczyt)`}>Opcje ({labels.length})</button>
<div class="option-panel" popover="auto" id={panelId} role="dialog" aria-labelledby={`${panelId}-name`}
  ontoggle={event => open = event.newState === 'open'}>
  <header>
    <div><small>{descriptor.id} {t("· tylko odczyt")}</small><h2 id={`${panelId}-name`}>{descriptor.label}</h2></div>
    <button type="button" popovertarget={panelId} popovertargetaction="hide" aria-label={t("Zamknij listę")}>{t('Zamknij')}</button>
  </header>
  {#if open}
    <ul>{#each labels as label}<li>{label}</li>{/each}</ul>
  {/if}
</div>

<style>
  .readonly { display:block; color:var(--text-3); font:11px var(--font-ui); }
  .preview { margin-top:3px; padding:2px 6px; min-height:26px; font:11px var(--font-ui); }
  .option-panel { inset:0; width:min(340px,calc(100vw - 28px)); height:fit-content; max-height:72dvh; margin:auto; padding:0; overflow:auto; background:var(--bg-panel); color:var(--text-1); border:1px solid var(--border-strong); border-radius:var(--radius-sm); box-shadow:0 12px 40px #000b; font:12px var(--font-ui); }
  .option-panel header { position:sticky; top:0; display:flex; align-items:center; justify-content:space-between; gap:12px; padding:10px 12px; background:var(--bg-elevated); border-bottom:1px solid var(--border); }
  .option-panel small { color:var(--text-2); }.option-panel h2 { margin:2px 0; font-size:13px; }
  .option-panel ul { margin:0; padding:0; list-style:none; }
  .option-panel li { padding:7px 12px; border-bottom:1px solid var(--border-subtle); font-family:var(--font-mono); }
</style>
