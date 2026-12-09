<script lang="ts">
	// Adapted from legacy FT-991A WebControl panel/src/lib/ui/Button.svelte under GPLv3.
	/**
	 * Button - the console's text action control.
	 * Variants map to intent; color is paired with a label so meaning never relies
	 * on hue alone. Press deepens + nudges down 1px (no scale bounce).
	 * Ported 1:1 from components/core/Button.jsx.
	 */
	import type { Snippet } from 'svelte';

	type Variant = 'primary' | 'success' | 'danger' | 'warning' | 'secondary' | 'ghost';
	type Size = 'sm' | 'md' | 'lg';

	interface Props {
		variant?: Variant;
		size?: Size;
		icon?: Snippet;
		iconRight?: Snippet;
		disabled?: boolean;
		active?: boolean;
		full?: boolean;
		/**
		 * outline - renders any variant as a transparent-fill outline button
		 * instead of a solid fill. Reserves solid fills for TX/alarm states
		 * (D4): use outline for destructive-but-not-active actions like
		 * DISCONNECT so solid red stays uniquely tied to TX ACTIVE / errors.
		 */
		outline?: boolean;
		style?: string;
		type?: 'button' | 'submit' | 'reset';
		title?: string;
		ariaLabel?: string;
		onclick?: (e: MouseEvent) => void;
		children?: Snippet;
	}

	let {
		variant = 'secondary',
		size = 'md',
		icon,
		iconRight,
		disabled = false,
		active = false,
		full = false,
		outline = false,
		style = '',
		type = 'button',
		title,
		ariaLabel,
		onclick,
		children
	}: Props = $props();

	const heights: Record<Size, string> = {
		sm: 'var(--control-h-sm)',
		md: 'var(--control-h)',
		lg: 'var(--control-h-lg)'
	};
	const pads: Record<Size, string> = { sm: '0 8px', md: '0 12px', lg: '0 16px' };
	const fonts: Record<Size, string> = { sm: 'var(--fs-1)', md: 'var(--fs-3)', lg: 'var(--fs-4)' };
	const variants: Record<Variant, { bg: string; fg: string; bd: string }> = {
		primary: { bg: 'var(--rx)', fg: 'var(--text-on-accent)', bd: 'var(--rx)' },
		success: { bg: 'var(--ok)', fg: 'var(--text-on-accent)', bd: 'var(--ok)' },
		danger: { bg: 'var(--danger)', fg: '#1a0606', bd: 'var(--danger)' },
		warning: { bg: 'transparent', fg: 'var(--warn)', bd: 'var(--warn)' },
		secondary: { bg: 'var(--bg-elevated)', fg: 'var(--text-1)', bd: 'var(--border-strong)' },
		ghost: { bg: 'transparent', fg: 'var(--text-2)', bd: 'transparent' }
	};
	const v = $derived(variants[variant] ?? variants.secondary);
	const washes: Record<Variant, string> = {
		primary: 'var(--rx-wash)',
		success: 'var(--ok-wash)',
		danger: 'var(--danger-wash)',
		warning: 'var(--warn-wash)',
		secondary: 'var(--bg-elevated)',
		ghost: 'transparent'
	};
</script>

<button
	{type}
	{title}
	aria-label={ariaLabel}
	{disabled}
	aria-pressed={active || undefined}
	{onclick}
	class="ds-button"
	class:ds-button-warning={variant === 'warning' && !active}
	class:ds-button-outline={outline && !active}
	style="height:{heights[size]};padding:{pads[size]};width:{full
		? '100%'
		: 'auto'};font-size:{fonts[size]};color:{active
		? v.fg
		: outline
			? v.bd
			: v.fg};background:{active
		? 'var(--rx-wash)'
		: outline
			? 'transparent'
			: v.bg};border:1px solid {active ? 'var(--rx)' : v.bd};opacity:{disabled
		? 0.4
		: 1};pointer-events:{disabled ? 'none' : 'auto'};{style}"
	style:--btn-wash={washes[variant] ?? washes.secondary}
>
	{@render icon?.()}
	{#if children}<span>{@render children()}</span>{/if}
	{@render iconRight?.()}
</button>

<style>
	.ds-button {
		min-height: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 6px;
		font-family: var(--font-ui);
		font-weight: var(--fw-semibold);
		letter-spacing: 0.03em;
		text-transform: uppercase;
		border-radius: var(--radius-sm);
		white-space: nowrap;
		transition:
			background var(--dur-fast) var(--ease),
			border-color var(--dur-fast) var(--ease),
			transform var(--dur-fast) var(--ease);
	}
	.ds-button:not(:disabled):active {
		transform: translateY(1px);
	}
	.ds-button-warning:not(:disabled):hover {
		background: var(--warn-wash);
	}
	.ds-button-outline:not(:disabled):hover {
		background: var(--btn-wash);
	}
</style>
