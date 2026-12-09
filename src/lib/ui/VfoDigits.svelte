<script lang="ts">
  import {t} from "../i18n/language.svelte";
  import { tick } from 'svelte';

  let { vfo, hz, enabled, editing, busy, onedit, oncancel, onsubmit, onchange }:
    { vfo: 'A' | 'B'; hz?: number; enabled: boolean; editing: boolean; busy: boolean;
      onedit: () => void; oncancel: () => void; onsubmit: (value: number) => void; onchange: (value: number) => void } = $props();

  let draft = $state('');
  let input = $state<HTMLInputElement>(null!);
  let trigger = $state<HTMLButtonElement>(null!);
  const observed = $derived(hz === undefined ? '---------' : String(hz).padStart(9, '0'));
  const formatted = (digits: string) => [digits.slice(0, 3), digits.slice(3, 6), digits.slice(6)].join('.');
  const dialHz = $derived(editing ? (/^\d{9}$/.test(draft) ? Number(draft) : undefined) : hz);
  const position = (index: number) => index + Math.min(2, Math.floor(index / 3));

  function select(index: number) {
    const start = position(Math.max(0, Math.min(9, index)));
    input?.setSelectionRange(start, start + 1);
  }
  function pointerDigit(element: HTMLElement, event: MouseEvent) {
    if (event.detail === 0) return 0;
    const rect = element.getBoundingClientRect();
    const cell = Math.max(0, Math.min(10, Math.floor((event.clientX - rect.left) / rect.width * 11)));
    return cell - Number(cell >= 3) - Number(cell >= 7);
  }
  async function begin(event: MouseEvent) {
    draft = observed;
    const index = pointerDigit(trigger, event);
    onedit();
    await tick();
    input?.focus();
    select(index);
  }
  function insert(text: string) {
    const value = input.value;
    const start = value.slice(0, input.selectionStart ?? 0).replaceAll('.', '').length;
    const digits = text.replaceAll('.', '');
    if (!/^\d+$/.test(digits) || digits.length > 9 - start) return;
    draft = draft.slice(0, start) + digits + draft.slice(start + digits.length);
    input.value = formatted(draft);
    select(start + digits.length);
  }
  function beforeInput(event: InputEvent) {
    if (event.inputType === 'insertText') {
      event.preventDefault();
      if (event.data) insert(event.data);
    } else if (event.inputType.startsWith('delete')) {
      event.preventDefault();
      const start = input.value.slice(0, input.selectionStart ?? 0).replaceAll('.', '').length;
      const index = event.inputType === 'deleteContentBackward' ? Math.max(0, start - 1) : Math.min(start, 8);
      draft = draft.slice(0, index) + '-' + draft.slice(index + 1);
      select(index);
    }
  }
  function syncInput() {
    // Autofill and other input methods can bypass beforeinput.
    const digits = input.value.replaceAll('.', '');
    if (/^\d{1,9}$/.test(digits)) draft = digits.padStart(9, '0');
    input.value = formatted(draft);
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === 'Enter' || event.key === 'Escape') {
      event.preventDefault();
      if (event.key === 'Enter') { if (dialHz !== undefined && enabled) onsubmit(dialHz); }
      else { oncancel(); void tick().then(() => trigger?.focus()); }
    } else if (!event.shiftKey && !event.ctrlKey && !event.metaKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const index = input.value.slice(0, input.selectionStart ?? 0).replaceAll('.', '').length;
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        const digit = Math.min(index, 8);
        if (dialHz === undefined || !enabled) return;
        const target = dialHz + (event.key === 'ArrowUp' ? 1 : -1) * 10 ** (8 - digit);
        if (target >= 0 && target <= 999999999) {
          draft = String(target).padStart(9, '0');
          input.value = formatted(draft);
          select(digit);
        }
        return;
      }
      select(event.key === 'Home' ? 0 : event.key === 'End' ? 8 : index + (event.key === 'ArrowLeft' ? -1 : 1));
    }
  }
</script>

{#if hz === undefined && !editing}
  <div class="vfo-empty" role="status">{t('Brak odczytu')}</div>
{:else}
<div class="vfo-dials frequency">
  {#each [1, -1] as direction}
    {#each Array(9) as _, index}
      {@const step = 10 ** (8 - index)}
      {@const target = (dialHz ?? 0) + direction * step}
      <button type="button" class="digit-arrow" style:grid-column={position(index) + 1} style:grid-row={direction === 1 ? 1 : 3}
        aria-label={`VFO ${vfo}: ${direction === 1 ? t('Zwiększ') : t('Zmniejsz')} o ${step} Hz`} disabled={!enabled || dialHz === undefined || target < 0 || target > 999999999}
        onclick={() => { if (editing) { draft = String(target).padStart(9, '0'); input.focus(); select(index); } else onchange(target); }}>{direction === 1 ? '▴' : '▾'}</button>
    {/each}
  {/each}
  {#if editing}
    <form class="dial-entry" id={`frequency-editor-${vfo}`} onsubmit={(event) => { event.preventDefault(); if (enabled && dialHz !== undefined) onsubmit(dialHz); }}>
    <input bind:this={input} class="frequency frequency-trigger frequency-input" aria-label={t('Częstotliwość VFO ') + vfo + ' (Hz)'}
      aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight Enter Escape"
      inputmode="numeric" enterkeyhint="done" autocomplete="off" spellcheck="false" disabled={busy}
      value={formatted(draft)} onbeforeinput={beforeInput} oninput={syncInput} onkeydown={keydown}
      onclick={(event) => select(pointerDigit(input, event))}
      onpaste={(event) => { event.preventDefault(); insert(event.clipboardData?.getData('text')?.trim() ?? ''); }} />
    </form>
  {:else}
    <button bind:this={trigger} type="button" class="frequency frequency-trigger" class:reading-live={hz !== undefined}
      aria-label={hz === undefined ? t('Częstotliwość VFO ')+vfo+t(' nieznana') : `VFO ${vfo}: ${hz} Hz, `+t('edytuj')}
      disabled={!enabled} onclick={begin}>{formatted(observed)}</button>
  {/if}
</div>
{/if}
<style>
.vfo-empty {min-height:44px;display:grid;place-items:center;font:500 15px var(--font-ui);color:var(--text-2)}
.frequency-trigger {white-space:nowrap;overflow-wrap:normal;word-break:normal;}
</style>
