<script lang="ts">
	import type { Snippet } from 'svelte';

	/**
	 * A page with nothing to show yet, or nothing at all: what happened, in a line, and what to
	 * do next. `level` sets the heading level (1 when it is the whole page).
	 */
	let {
		title,
		level = 2,
		children,
		action
	}: { title: string; level?: 1 | 2; children?: Snippet; action?: Snippet } = $props();
</script>

<div class="empty" class:page={level === 1}>
	<svelte:element this={`h${level}`} class="title">{title}</svelte:element>
	{#if children}<p>{@render children()}</p>{/if}
	{#if action}<div class="action">{@render action()}</div>{/if}
</div>

<style>
	.empty {
		display: grid;
		gap: var(--space-2);
		justify-items: center;
		max-width: var(--measure);
		margin: var(--space-7) auto;
		color: var(--color-ink-muted);
		text-align: center;
		text-wrap: balance;
	}

	.title {
		color: var(--color-ink);
		font-size: var(--text-l);
		font-weight: var(--weight-regular);
		font-style: italic;
	}

	.action {
		margin-top: var(--space-3);
	}

	.page {
		margin-block: 0;
		gap: var(--space-3);
	}

	.page .title {
		font: var(--weight-display) var(--text-display) / var(--leading-tight) var(--font-reading);
		letter-spacing: var(--tracking-title);
	}

	.page p {
		max-width: var(--shelf-column-min);
		font-size: var(--text-reading);
	}

	.page .action {
		display: flex;
		gap: var(--space-3);
		flex-wrap: wrap;
		justify-content: center;
	}
</style>
