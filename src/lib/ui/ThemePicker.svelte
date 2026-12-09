<script lang="ts">
  import { t } from '../i18n/language.svelte';
  import { theme, themes, themeHue, dataHue, selectTheme } from './theme.svelte';
  let {inline = false} = $props();
  const id = $props.id();
  const colors = Array.from({length:16}, (_, i) => Math.round(i * 360 / 16));
  let side = $state<'panel' | 'data' | null>(null);
  let popup = $state<HTMLDivElement>();
  const presets = $derived([...themes, {id:'custom', label:'Własny', hue:theme.hue, dataHue:theme.dataHue}]);
</script>

{#snippet dot(left:number, right?:number, reading = false)}
  <i class:reading class:pair={right !== undefined} aria-hidden="true" style:--left={left} style:--right={right}></i>
{/snippet}

{#snippet choices()}
  <div class="presets">
    {#each presets as preset}
      <button type="button" aria-label={t(preset.label)} aria-pressed={preset.id === theme.id}
        onclick={() => {selectTheme(preset.id); side = null; if (!inline) popup?.hidePopover();}}>
        {@render dot(preset.hue, preset.dataHue)}
      </button>
    {/each}
  </div>
  <div class="sides">
    {#each ['panel','data'] as role}
      <button type="button" aria-label={t(role === 'panel' ? 'Kolor paneli i kontrolek' : 'Kolor odczytów i wykresów')}
        aria-expanded={side === role} onclick={() => side = side === role ? null : role === 'panel' ? 'panel' : 'data'}>
        {@render dot(role === 'panel' ? themeHue() : dataHue(), undefined, role === 'data')}
      </button>
    {/each}
  </div>
  {#if side}
    <div class="colors">
      {#each colors as hue}
        <button type="button" aria-label={hue+'°'} aria-pressed={hue === (side === 'panel' ? themeHue() : dataHue())}
          onclick={() => selectTheme('custom', side === 'panel' ? hue : themeHue(), side === 'data' ? hue : dataHue())}>
          {@render dot(hue, undefined, side === 'data')}
        </button>
      {/each}
    </div>
  {/if}
{/snippet}

{#if inline}
  <div class="picker">{@render choices()}</div>
{:else}
  <button class="trigger" type="button" popovertarget={id} aria-label={t('Zmień motyw')} title={t('Zmień motyw')}>
    {@render dot(themeHue(), dataHue())}<span class="chevron" aria-hidden="true"></span>
  </button>
  <div class="picker popup" id={id} bind:this={popup} popover="auto" ontoggle={event => {if(event.newState === 'closed') side = null;}}>
    {@render choices()}
  </div>
{/if}

<style>
  i {display:block;width:16px;height:16px;border-radius:50%;background:hsl(var(--left) var(--control-tone));box-shadow:0 0 0 1px var(--border-strong)}
  i.reading {background:hsl(var(--left) var(--reading-tone))}
  i.pair {width:19px;height:19px;background:linear-gradient(90deg,hsl(var(--left) var(--control-tone)) 50%,hsl(var(--right) var(--reading-tone)) 50%)}
  button.trigger {align-self:center;gap:4px;padding:3px 6px}
  .trigger i.pair {width:14px;height:14px}
  .chevron {width:0;height:0;border:3px solid transparent;border-top-color:var(--text-2);transform:translateY(2px)}
  .picker {width:max-content;max-width:100%;color:var(--text-1)}
  .popup {margin:4px 0 0;inset:auto;position-area:bottom span-right;position-try-fallbacks:flip-inline,flip-block;padding:8px;background:var(--bg-panel);border:1px solid var(--border-strong);border-radius:6px;box-shadow:0 4px 14px #0005}
  .presets,.sides,.colors {display:flex;gap:4px}
  .sides,.colors {border-top:1px solid var(--border);padding-top:6px;margin-top:6px}
  .colors {display:grid;grid-template-columns:repeat(8,1fr);gap:2px}
  .colors i {width:13px;height:13px;border-radius:3px}
  .sides {justify-content:center}
  .presets {display:grid;grid-template-columns:repeat(4,1fr)}
  .picker .colors button {min-width:24px;min-height:26px;padding:2px}
  .sides button {flex:1}
  .sides button::after {content:"";width:0;height:0;border:3px solid transparent;border-top-color:var(--text-2);transform:translateY(2px)}

  .picker button {padding:3px;min-width:32px;min-height:32px;background:transparent;border:1px solid transparent}
  .picker button[aria-pressed=true] {box-shadow:inset 0 -2px var(--text-1)}
  .picker button[aria-expanded=true]{border-color:var(--text-1)}
  @media(pointer:coarse){.colors{grid-template-columns:repeat(4,1fr)}.picker button,.picker .colors button{min-width:44px;min-height:44px}}
</style>
