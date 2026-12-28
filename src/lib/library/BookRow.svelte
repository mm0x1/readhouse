<script lang="ts">
	import { resolve } from '$app/paths';
	import type { BookSummary } from '#lib/library.js';
	import Button from '#lib/ui/Button.svelte';
	import { placeInBook } from './place.js';

	type Props = {
		readonly book: BookSummary;
		readonly number: number;
		readonly onremove: () => void;
	};
	let { book, number, onremove }: Props = $props();
</script>

<article class="row">
	<a href={resolve('/book/[id=uuid]', { id: book.id })}>
		{#if book.hasCover}
			<img src={`/api/books/${book.id}/cover`} alt="" loading="lazy" decoding="async" />
		{:else}
			<span class="number" aria-hidden="true">{String(number).padStart(2, '0')}</span>
		{/if}
		<span class="text">
			<span class="title">{book.title}</span>
			<span class="detail">
				{#if book.author}
					<i>{book.author}</i>
					<span class="leader"></span>
				{/if}
				<span>{placeInBook(book, { compact: true })}</span>
			</span>
		</span>
	</a>
	<Button class="remove" icon="trash" aria-label={`Remove ${book.title}`} onclick={onremove} />
</article>

<style>
	.row,
	a {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.row {
		border-top: var(--border-thin) solid var(--color-rule-soft);
	}

	a {
		flex: 1;
		min-width: 0;
		padding: var(--space-3) 0;
		text-decoration: none;
		gap: var(--space-3);
	}

	.number {
		font-family: var(--font-controls);
		color: var(--color-ink-faint);
		font-size: var(--text-control-small);
		font-variant-numeric: tabular-nums;
	}

	img {
		width: var(--tap-min);
		aspect-ratio: 2 / 3;
		object-fit: cover;
	}

	.text {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.title {
		font-size: var(--library-entry);
		font-weight: var(--weight-display);
		line-height: var(--leading-tight);
	}

	.detail {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		column-gap: var(--space-2);
		color: var(--color-ink-muted);
		font-family: var(--font-controls);
		font-size: var(--text-control-small);
	}

	i {
		font-family: var(--font-reading);
		font-size: var(--text-m);
	}

	.leader {
		flex: 1;
		height: var(--space-1);
		background-image: radial-gradient(circle, var(--color-ink-faint) 1px, transparent 1px);
		background-position: left center;
		background-size: var(--space-2) var(--space-1);
	}

	@media (min-width: 64rem) {
		a {
			padding-block: var(--space-4);
		}
		i {
			font-size: var(--text-reading);
		}
	}

	@media (max-height: 46rem) and (max-width: 63.99rem) {
		a {
			padding-block: var(--space-1);
		}
	}

	@media (hover: hover) {
		a:hover .title {
			text-decoration: underline;
		}
	}
</style>
