<script lang="ts">
  // Glyph data matches the original panel; aliases preserve current controller UI callers.
  import { iconNodes } from './icon-nodes';
  let { name, size = 16, color = 'currentColor', strokeWidth = 1.75, style = '' }: { name: string; size?: number; color?: string; strokeWidth?: number; style?: string } = $props();
  const node = $derived(iconNodes[name]);
</script>
{#if node}
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} stroke-width={strokeWidth} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" {style}>
    {#each node as [tag, attrs]}<svelte:element this={tag} {...attrs} />{/each}
  </svg>
{/if}
<style>svg{display:inline-flex;flex-shrink:0;vertical-align:middle}</style>
