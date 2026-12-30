<script lang="ts">
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import Icon, { type IconName } from './Icon.svelte';

	/**
	 * A row in a list you pick from, set like a book's table of contents: the name, a dotted
	 * leader, and a figure on the right. A ribbon marks the current row.
	 */
	let {
		title,
		meta,
		icon,
		current = false,
		...rest
	}: HTMLButtonAttributes & {
		title: string;
		meta?: string;
		readonly icon?: IconName;
		current?: boolean;
	} = $props();
</script>

<button type="button" class="row" aria-current={current ? 'true' : undefined} {...rest}>
	{#if icon && !current}<span class="icon"><Icon name={icon} /></span>{/if}
	<span class="title">{title}</span>
	{#if meta}
		<span class="leader" aria-hidden="true"></span>
		<span class="meta">{meta}</span>
	{/if}
</button>

<style>
	.row {
		display: flex;
		/* A title that wraps keeps its figure and leaders on its last line, as in print. */
		align-items: baseline;
		align-items: last baseline;
		gap: var(--space-2);
		width: 100%;
		min-width: 0;
		min-height: var(--tap-min);
		position: relative;
		flex-wrap: wrap;
		row-gap: 0;
		padding: var(--space-3) 0 var(--space-3) var(--space-5);
		font-size: var(--text-reading);
		border: none;
		border-radius: 0;
		background: none;
		text-align: start;
		cursor: pointer;
	}

	.title {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.icon {
		position: absolute;
		inset-inline-start: 0;
		align-self: center;
		display: flex;
		font-size: var(--text-s);
		color: var(--color-accent);
	}

	.leader {
		flex: 1;
		min-width: var(--space-3);
		align-self: stretch;
		/* Spaced dots on the baseline, like a printed table of contents. */
		background-image: radial-gradient(
			circle,
			var(--color-ink-faint) calc(var(--border-leader) / 2),
			transparent calc(var(--border-leader) / 2 + 0.5px)
		);
		background-position: left bottom 0.45em;
		background-size: var(--space-2) var(--space-2);
		background-repeat: space no-repeat;
	}

	.row[aria-current] {
		color: var(--color-ink);
		background: none;
		font-weight: var(--weight-bold);
	}

	.row[aria-current]::before {
		content: '';
		position: absolute;
		inset: 0 auto auto var(--space-1);
		width: var(--space-3);
		height: var(--space-6);
		background: var(--bookmark-ribbon);
		clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 80%, 0 100%);
	}

	.meta {
		flex: none;
		margin-inline-start: auto;
		font: var(--weight-medium) var(--text-control-small) / var(--leading-ui) var(--font-controls);
		font-variant-numeric: tabular-nums;
		color: var(--color-ink-muted);
	}

	@container (max-width: 16rem) {
		.row {
			display: grid;
			grid-template-columns: minmax(0, 1fr);
			padding-block: var(--space-1);
		}

		.row .leader {
			display: none;
		}

		.row .meta {
			margin-inline-start: 0;
		}
	}

	@media (hover: hover) {
		.row:not([aria-current='true']):hover {
			background: var(--color-paper-sunken);
		}
	}
</style>
