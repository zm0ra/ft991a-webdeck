<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { clampLevel, dragLevel, finishLevelDrag, parseLevelValue } from './level-knob';
  let { label, value, min, max, disabled, onchange }: {
    label: string;
    value: number | undefined;
    min: number;
    max: number;
    disabled: boolean;
    onchange: (value: number) => void;
  } = $props();
  let draft = $state('');
  let editing = $state(false);
  let dragging = $state(false);
  let dragStartY = 0;
  let dragStartValue = 0;
  let dragValue = $state(0);
  let dialElement: HTMLButtonElement;
  const shown = $derived(dragging ? dragValue : value);
  const angle = $derived(shown === undefined ? -135 : -135 + ((shown - min) / (max - min)) * 270);

  function commit(raw: string): void {
    const parsed = parseLevelValue(raw, min, max);
    if (parsed === undefined || value === undefined) {
      draft = value === undefined ? '' : String(value);
      return;
    }
    draft = String(parsed);
    if (parsed !== value) onchange(parsed);
  }
  function startDrag(event: PointerEvent): void {
    if (disabled || value === undefined || event.button !== 0) return;
    event.preventDefault();
    dragging = true;
    dragStartY = event.clientY;
    dragStartValue = value;
    dragValue = value;
    dialElement.setPointerCapture(event.pointerId);
  }
  function moveDrag(event: PointerEvent): void {
    if (!dragging) return;
    dragValue = dragLevel(dragStartValue, dragStartY, event.clientY, min, max);
  }
  function endDrag(canceled = false): void {
    if (!dragging) return;
    dragging = false;
    const next = finishLevelDrag(dragStartValue, dragValue, canceled);
    if (next !== undefined) onchange(next);
  }
  function keyAdjust(event: KeyboardEvent): void {
    if (disabled || value === undefined) return;
    const direction = event.key === 'ArrowUp' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowDown' || event.key === 'ArrowLeft' ? -1 : 0;
    if (direction) {
      event.preventDefault();
      onchange(clampLevel(value + direction, min, max));
    }
  }
</script>

<div class="level-knob" class:unavailable={value === undefined}>
  <button
    class="knob"
    type="button"
    class:dragging
    bind:this={dialElement}
    role={shown === undefined ? 'button' : 'slider'}
    aria-label={label}
    aria-valuemin={shown === undefined ? undefined : min}
    aria-valuemax={shown === undefined ? undefined : max}
    aria-valuenow={shown}
    aria-valuetext={shown === undefined ? undefined : String(shown)}
    aria-disabled={disabled || value === undefined}
    disabled={disabled || value === undefined}
    tabindex={disabled || value === undefined ? -1 : 0}
    title={t("Przeciągnij w górę lub w dół albo użyj strzałek")}
    style={`--knob-angle:${angle}deg`}
    onpointerdown={startDrag}
    onpointermove={moveDrag}
    onpointerup={() => endDrag(false)}
    onpointercancel={() => endDrag(true)}
    onlostpointercapture={() => endDrag(true)}
    onkeydown={keyAdjust}
  ><span class="knob-indicator"></span></button>
  <div class="knob-adjust">
    <button class="step" disabled={disabled || value === undefined || value <= min} aria-label={`${label}: zmniejsz`} onclick={() => value !== undefined && onchange(Math.max(min, value - 1))}>−</button>
    <input
      type="number"
      min={min}
      max={max}
      step="1"
      value={editing ? draft : (value === undefined ? '' : String(value))}
      disabled={disabled || value === undefined}
      aria-label={`${label}: wpisz wartość`}
      onfocus={() => { editing = true; draft = value === undefined ? '' : String(value); }}
      oninput={event => { draft = event.currentTarget.value; }}
      onblur={() => { commit(draft); editing = false; }}
      onkeydown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
    />
    <button class="step" disabled={disabled || value === undefined || value >= max} aria-label={`${label}: zwiększ`} onclick={() => value !== undefined && onchange(Math.min(max, value + 1))}>+</button>
  </div>
</div>

<style>
  .level-knob { display:flex; flex-direction:column; align-items:center; gap:7px; width:100%; }
  .knob { position:relative; display:block; min-height:56px; width:56px; height:56px; padding:0; border:1px solid #536674; border-radius:50%; background:radial-gradient(circle at 34% 28%,#3b5362 0,#202f3a 48%,#111922 76%); box-shadow:inset 0 1px 3px #71849355,0 2px 4px #0008; touch-action:none; cursor:ns-resize; outline:none; }
  .knob::before { content:''; position:absolute; inset:5px; border:1px dotted #73859155; border-radius:50%; }
  .knob:focus-visible { outline:2px solid var(--rx,#34d6c4); outline-offset:3px; }
  .knob.dragging { border-color:var(--rx,#34d6c4); }
  .knob-indicator { position:absolute; left:26px; top:8px; width:3px; height:18px; border-radius:2px; background:var(--rx,#34d6c4); transform-origin:1.5px 19px; transform:rotate(var(--knob-angle)); box-shadow:0 0 5px #34d6d477; }
  .knob-adjust { display:flex; align-items:center; justify-content:center; gap:3px; width:100%; }
  .knob-adjust input { box-sizing:border-box; width:48px; min-width:48px; height:44px; padding:2px 3px; text-align:center; font:16px var(--font-mono,monospace); }
  .knob-adjust .step { width:44px; min-width:44px; height:44px; min-height:44px; padding:0; font-size:20px; }
  .unavailable .knob { opacity:.42; }
</style>
