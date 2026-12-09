<script lang="ts">
  import { catalogText, exLabel } from '../radio/catalog-i18n';
  import { onDestroy } from 'svelte';
  import type { ExDescriptor } from '../cat/ex-profile';

  let { descriptor, active, onselect }: { descriptor: ExDescriptor; active: boolean; onselect: () => void } = $props();
  let trigger: HTMLButtonElement;
  let tip: HTMLDivElement;
  let timer: ReturnType<typeof setTimeout>;
  const tipId = $derived(`ex-help-${descriptor.number}`);

  $effect(() => {
    if (!active && tip?.matches(':popover-open')) tip.hidePopover();
  });

  function show() {
    clearTimeout(timer);
    tip.showPopover();
    const anchor = trigger.getBoundingClientRect();
    const box = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(anchor.left, window.innerWidth - box.width - 8))}px`;
    const below = anchor.bottom + 3;
    tip.style.top = `${below + box.height <= window.innerHeight - 8 ? below : Math.max(8, anchor.top - box.height - 3)}px`;
  }

  function leave() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!tip.matches(':hover') && !trigger.matches(':hover, :focus-visible')) tip.hidePopover();
    }, 140);
  }

  function closeOnScroll(event: Event) {
    if (event.target !== tip) tip.hidePopover();
  }

  function trackPosition(event: ToggleEvent) {
    if (event.newState === 'open') {
      document.addEventListener('scroll', closeOnScroll, true);
      window.addEventListener('resize', show);
    } else stopTracking();
  }

  function stopTracking() {
    document.removeEventListener('scroll', closeOnScroll, true);
    window.removeEventListener('resize', show);
  }

  onDestroy(() => { clearTimeout(timer); if (typeof document !== 'undefined') stopTracking(); });
</script>

<button type="button" class="name-button" bind:this={trigger}
  aria-label={`${descriptor.id} ${exLabel(descriptor.label)}`} aria-describedby={tipId}
  onpointerenter={event => { if (event.pointerType !== 'touch') show(); }}
  onpointerleave={leave} onfocus={show} onblur={leave}
  onclick={() => { onselect(); show(); }}>{exLabel(descriptor.label)}</button>
<div class="function-help" popover="auto" role="tooltip" id={tipId} bind:this={tip}
  ontoggle={trackPosition} onpointerenter={() => clearTimeout(timer)} onpointerleave={leave}>
  <strong>{exLabel(descriptor.label)}</strong>
  <p>{catalogText(descriptor.description)}</p>
  {#if descriptor.tradeoffs}<p>{catalogText(descriptor.tradeoffs)}</p>{/if}
  {#if descriptor.reason}<p>{catalogText(descriptor.reason)}</p>{/if}
  {#if descriptor.factoryDefaultNote}<p>{catalogText(descriptor.factoryDefaultNote)}</p>{/if}
  <small>{descriptor.sources.map(source => source.id + (source.printedPage !== null ? ` s. ${source.printedPage}` : '')).join(' · ')}</small>
</div>

<style>
  .name-button { justify-content:flex-start; min-height:32px; width:100%; padding:2px 0; border:0; border-radius:2px; background:transparent; color:var(--text-1); text-align:left; font:600 12px/1.35 var(--font-ui); overflow-wrap:anywhere; cursor:help; }
  .name-button:hover,.name-button:focus-visible { background:transparent; color:var(--rx); text-decoration:underline dotted; text-underline-offset:3px; }
  .function-help { position:fixed; inset:auto; margin:0; padding:10px 12px; width:max-content; max-width:min(360px,calc(100vw - 16px)); max-height:60dvh; overflow:auto; background:var(--bg-elevated); color:var(--text-1); border:1px solid var(--border-strong); border-radius:var(--radius-sm); box-shadow:0 6px 20px #0008; font:12px/1.45 var(--font-ui); white-space:normal; overflow-wrap:anywhere; }
  .function-help p { margin:5px 0 0; line-height:1.45; color:var(--text-1); }
  .function-help small { display:block; margin-top:7px; color:var(--text-3); font-size:10px; }
</style>
