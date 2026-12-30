<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLInputAttributes } from 'svelte/elements';

	/** An optional visual sample can stand in for the ballot mark and label. */
	let {
		label,
		badge,
		children,
		...rest
	}: Omit<HTMLInputAttributes, 'type'> & {
		readonly label: string;
		/** Shown after the label, e.g. a Badge. */
		readonly badge?: Snippet;
		readonly children?: Snippet;
	} = $props();
</script>

<label class="choice" class:sample={!!children}>
	<input type="radio" aria-label={children ? label : undefined} {...rest} />
	{#if children}{@render children()}{:else}<span>{label}</span>{@render badge?.()}{/if}
</label>

<style>
	.choice {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-height: var(--tap-min);
		cursor: pointer;
	}

	input {
		display: grid;
		flex: none;
		place-items: center;
		width: var(--control-mark);
		height: var(--control-mark);
		margin: 0;
		border: var(--border-thin) solid var(--color-rule);
		border-radius: var(--radius-round);
		background: var(--color-paper);
		appearance: none;
		cursor: pointer;
	}

	input::after {
		content: '';
		width: calc(var(--control-mark) / 2);
		height: calc(var(--control-mark) / 2);
		border-radius: var(--radius-round);
		background: var(--color-ink);
		transform: scale(0);
		transition: transform var(--duration-fast) var(--ease-out);
	}

	input:checked::after {
		transform: scale(1);
	}

	.sample {
		position: relative;
		justify-content: center;
	}

	.sample input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
	}

	.sample:has(:focus-visible) {
		outline: var(--focus-width) solid var(--color-focus);
		outline-offset: var(--focus-offset);
	}

	@media (prefers-reduced-motion: reduce) {
		input::after {
			transition: none;
		}
	}
</style>
