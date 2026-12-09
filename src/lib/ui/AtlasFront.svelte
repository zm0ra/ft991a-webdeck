<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { atlasRecordText } from '../radio/catalog-i18n';
  import FrontPanelDrawing from './FrontPanelDrawing.svelte';
  import { frontParts, frontWidth, frontHeight } from './atlas-front';

  type Entry = { id: string; label: string; record: string };
  let { entries, selected, onselect }: {
    entries: readonly Entry[];
    selected?: string;
    onselect: (id: string) => void;
  } = $props();

  const extra: Entry[] = [
    { id: 'EX004', record: 'LCD', label: 'Ekran dotykowy TFT' },
    { id: 'EX007', record: 'LED', label: 'Wskaźniki LED' }
  ];
  const controls = $derived([...entries, ...extra].flatMap(entry => {
    const part = frontParts[entry.record as keyof typeof frontParts];
    return part ? [{ ...entry, part }] : [];
  }));
  let focused = $state<string>();
  let pointed = $state<string>();
  const highlighted = $derived(pointed ?? focused ?? selected);
</script>

<figure>
  <div class="drawing">
    <FrontPanelDrawing highlighted={controls.find(entry => entry.id === highlighted)?.record} />
    {#each controls as entry (entry.record)}
      {@const { x, y, w, h } = entry.part}
      <button type="button" class="hotspot" class:selected={selected === entry.id}
        aria-label={`${t('Pokaż opis')}: ${atlasRecordText(entry.label)}`} aria-pressed={selected === entry.id}
        style:left={`${(x-w/2)*100/frontWidth}%`} style:top={`${(y-h/2)*100/frontHeight}%`}
        style:width={`${w*100/frontWidth}%`} style:height={`${h*100/frontHeight}%`}
        onpointerenter={() => { pointed = entry.id; }} onpointerleave={() => { pointed = undefined; }}
        onfocus={() => { focused = entry.id; }} onblur={() => { focused = undefined; }}
        onclick={() => onselect(entry.id)}></button>
    {/each}
  </div>
  <ul aria-label={t("Elementy przedniego panelu")}>
    {#each controls as entry (entry.record)}
      <li><button type="button" class="legend" class:lit={highlighted === entry.id}
        aria-pressed={selected === entry.id}
        onpointerenter={() => { pointed = entry.id; }} onpointerleave={() => { pointed = undefined; }}
        onfocus={() => { focused = entry.id; }} onblur={() => { focused = undefined; }}
        onclick={() => onselect(entry.id)}><span>{entry.record.startsWith('FP') ? Number(entry.record.slice(2)) : entry.record}</span>{atlasRecordText(entry.label)}</button></li>
    {/each}
  </ul>
  <figcaption>{t('Przedni panel FT-991A · schemat orientacyjny')}</figcaption>
</figure>

<style>
  figure { margin: 0; min-width: 0; }
  .drawing { position: relative; }
  .hotspot { position: absolute; min-width: 0; min-height: 0; padding: 0; background: transparent; border: 0; border-radius: 4px; cursor: pointer; }
  .hotspot:focus-visible { outline: 2px solid #f0f5f6; outline-offset: 2px; }
  figcaption { margin-top: 4px; color: var(--text-3); font-size: 11px; }
  ul { list-style: none; padding: 0; margin: 8px 0 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(min(150px, 100%), 1fr)); gap: 5px; }
  .legend { width: 100%; text-align: left; min-height: 32px; border: 1px solid var(--border-strong); border-radius: 4px; color: var(--text-1); background: var(--bg-elevated); font: inherit; }
  .legend.lit { border-color: var(--rx); box-shadow: inset 0 0 0 1px var(--rx); }
  .legend span { display: inline-block; min-width: 2.4em; font-weight: 700; }
  @media (pointer: coarse) { .legend { min-height: 44px; } }
</style>
