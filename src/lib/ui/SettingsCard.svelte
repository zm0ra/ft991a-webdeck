<script lang="ts">
	// Adapted from legacy FT-991A WebControl panel/src/lib/ui/Card.svelte under GPLv3.
	/**
	 * Card / Widget - the standard dashboard module shell.
	 * Surface fill + 1px border + 8px radius + faint 1px shadow (no blur).
	 * Header is a tracked uppercase overline with optional right-aligned actions.
	 * Ported 1:1 from components/core/Card.jsx.
	 */
	import type { Snippet } from 'svelte';
	import Icon from './Icon.svelte';

	type Tone = 'default' | 'rx' | 'danger';

	interface Props {
		title?: string | null;
		actions?: Snippet;
		meta?: string | null;
		pad?: boolean;
		tone?: Tone;
		style?: string;
		bodyStyle?: string;
		/**
		 * When true, the header becomes a click target that toggles `open`, the body
		 * renders only while open, and a chevron echoes the state. When false/undefined
		 * the card renders EXACTLY as before (no visual change for any other usage).
		 */
		collapsible?: boolean;
		open?: boolean;
		children?: Snippet;
	}

	let {
		title = null,
		actions,
		meta = null,
		pad = true,
		tone = 'default',
		style = '',
		bodyStyle = '',
		collapsible = false,
		open = $bindable(true),
		children
	}: Props = $props();

	const toneBorder = $derived(
		({ default: 'var(--border)', rx: 'var(--rx-dim)', danger: 'var(--danger-dim)' }[tone] ??
			'var(--border)') as string
	);
</script>

<section class="ds-card" style="border:1px solid {toneBorder};{style}">
	{#if collapsible}
		<!-- Collapsible: the title row is a button that toggles the body; a chevron echoes
		     the open/closed state. The meta stays visible while collapsed so the operator
		     reads the current value (mode / repeater) without expanding. Right-aligned
		     actions live OUTSIDE the toggle button so their own clicks don't collapse. -->
		<header class="ds-card-header">
			<button
				type="button"
				class="ds-card-toggle"
				aria-expanded={open}
				onclick={() => (open = !open)}
			>
				<Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
				<span class="ds-card-titlewrap">
					{#if title}<span class="ds-card-title">{title}</span>{/if}
					{#if meta}<span class="ds-card-meta">{meta}</span>{/if}
				</span>
			</button>
			{#if actions}<div class="ds-card-actions">{@render actions()}</div>{/if}
		</header>
		{#if open}
			<div class="ds-card-body" style="padding:{pad ? 'var(--panel-pad)' : '0'};{bodyStyle}">
				{@render children?.()}
			</div>
		{/if}
	{:else}
		{#if title || actions}
			<header class="ds-card-header">
				<div class="ds-card-titlewrap">
					{#if title}<span class="ds-card-title">{title}</span>{/if}
					{#if meta}<span class="ds-card-meta">{meta}</span>{/if}
				</div>
				{#if actions}<div class="ds-card-actions">{@render actions()}</div>{/if}
			</header>
		{/if}
		<div class="ds-card-body" style="padding:{pad ? 'var(--panel-pad)' : '0'};{bodyStyle}">
			{@render children?.()}
		</div>
	{/if}
</section>

<style>
	.ds-card {
		display: flex;
		flex-direction: column;
		background: var(--surface-card);
		border-radius: var(--radius-md);
		box-shadow: var(--shadow-panel);
		overflow: hidden;
	}
	.ds-card-header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		padding: 8px 12px;
		border-bottom: 1px solid var(--border-subtle);
		min-height: 34px;
	}
	.ds-card-titlewrap {
		display: flex;
		align-items: baseline;
		gap: 8px;
		min-width: 0;
		flex: 1;
	}
	/* Collapsible header toggle - spans the title row as a flush, borderless button
	   so the header reads identically to a static card, but the whole bar is clickable.
	   The chevron sits before the title; the titlewrap inside keeps its baseline layout. */
	.ds-card-toggle {
		display: flex;
		align-items: center;
		gap: 8px;
		min-width: 0;
		flex: 1;
		margin: 0;
		padding: 0;
		border: none;
		background: transparent;
		color: inherit;
		text-align: left;
		cursor: pointer;
		font: inherit;
	}
	.ds-card-title {
		font-family: var(--font-ui);
		font-size: var(--fs-1);
		font-weight: var(--fw-semibold);
		letter-spacing: var(--tracking-label);
		text-transform: uppercase;
		color: var(--text-2);
		white-space: nowrap;
		flex-shrink: 0;
	}
	.ds-card-meta {
		font-family: var(--font-mono);
		font-size: var(--fs-1);
		color: var(--text-3);
		white-space: nowrap;
		flex-shrink: 0;
	}
	.ds-card-actions {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
	}
	.ds-card-body {
		flex: 1;
		min-height: 0;
	}
	@media (max-width:760px) { .ds-card-header { flex-wrap:wrap; } .ds-card-actions { flex-wrap:wrap; flex-shrink:1; } }
</style>
