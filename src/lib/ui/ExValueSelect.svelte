<script lang="ts">
  import { catalogText } from '../radio/catalog-i18n';
  import { t } from '../i18n/language.svelte';
  import { flushSync } from 'svelte';
  import type { ExDescriptor } from '../cat/ex-profile';
  let { descriptor, value, disabled, onchange, placeholder = 'Brak odczytu', describedby, ariaLabel, comparison = 'unknown', wire = false }: {
    descriptor: ExDescriptor; value: string; disabled: boolean; onchange: (raw: string) => void;
    placeholder?: string; describedby?: string; ariaLabel?: string; comparison?: 'same' | 'different' | 'unknown'; wire?: boolean;
  } = $props();
  let expanded = $state(false);
  const items = $derived(descriptor.choices ?? []);
  const visible = $derived(items.length > 512 && !expanded ? items.filter(choice => choice.value === value) : items);
  function expand() {
    if (!disabled && !expanded && items.length > 512) flushSync(() => expanded = true);
  }
  function change(event: Event) {
    const raw = (event.currentTarget as HTMLSelectElement).value;
    if (items.some(choice => choice.value === raw && !choice.readOnly)) onchange(raw);
  }
</script>

<select aria-label={ariaLabel ?? `${t('Nowa wartość')} ${descriptor.id}`} aria-describedby={describedby}
  class:factory-same={comparison === 'same'} class:factory-different={comparison === 'different'}
  {disabled} {value} onpointerdown={expand} onfocus={expand} onkeydown={expand} onblur={() => expanded = false} onchange={change}>
  {#if !value}<option value="" disabled>{placeholder}</option>{/if}
  {#each visible as choice}<option value={choice.value} disabled={choice.readOnly}>{catalogText(choice.label)}{wire ? ` (P2: ${choice.value})` : ''}{choice.readOnly ? t(" · tylko odczyt") : ''}</option>{/each}
</select>

<style>
  select { width:100%; min-width:0; padding:4px; font:12px var(--font-mono); }
  select.factory-same { color:#83c1fa; }select.factory-different { color:var(--warn); font-weight:600; }
  option { color:var(--text-1); background:var(--bg-input); }
  @media(max-width:760px) { select { min-height:36px; } }
</style>
