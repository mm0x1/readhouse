<script lang="ts">
	import { resolve } from '$app/paths';
	import type { BookSummary } from '#lib/library.js';
	import MiniPlayer from '#lib/reader/MiniPlayer.svelte';
	import type { Player } from '#lib/reader/player.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import RecordSleeve from '#lib/ui/RecordSleeve.svelte';
	import { placeInBook } from './place.js';

	type Props = {
		readonly book: BookSummary;
		readonly player: Player | null;
		readonly opening: boolean;
		readonly onlisten: () => void;
		readonly onremove: () => void;
	};
	let { book, player, opening, onlisten, onremove }: Props = $props();

	const href = $derived(resolve('/book/[id=uuid]', { id: book.id }));
	const active = $derived(opening || (player?.active ?? false));
	const place = $derived(placeInBook(book, { chapter: player?.position.chapter }));
	const label = $derived.by(() => {
		if (opening || player?.status === 'loading') return 'Preparing audio';
		if (active) return 'Now playing';
		return book.progress || player?.status === 'paused' ? 'Continue reading' : 'Begin reading';
	});

	let offscreen = $state(false);
	function watchControls(node: HTMLElement) {
		const observer = new IntersectionObserver(([entry]) => {
			offscreen = !entry.isIntersecting;
		});
		observer.observe(node);
		return () => observer.disconnect();
	}
</script>

<aside class="plate" aria-label={offscreen && player ? 'Featured book' : 'Now reading'}>
	<span class="ribbon" aria-hidden="true"></span>
	<a class="open" {href}>
		<RecordSleeve cover={book.hasCover ? `/api/books/${book.id}/cover` : undefined} {active} />
		<span class="caption">{label}</span>
		<h2 class:long={book.title.length > 40}>{book.title}</h2>
		<span class="detail">
			{#if book.author}<span>{book.author} · </span>{/if}
			{place}
		</span>
	</a>
	<div class="actions" {@attach watchControls}>
		<Button {href} variant="outline" icon="book">Read</Button>
		<Button variant="primary" icon={active ? 'pause' : 'play'} onclick={onlisten}>
			{active ? 'Pause' : 'Listen'}
		</Button>
	</div>
	<!-- Announce chapter changes, skipping the brief loading state between passages. -->
	<span class="visually-hidden" aria-live="polite">
		{player?.active ? `Reading ${place}` : player?.status === 'paused' ? 'Paused' : ''}
	</span>
	{#if player?.message}
		<p role="status">{player.message}</p>
	{/if}
	<Button class="remove" icon="trash" aria-label={`Remove ${book.title}`} onclick={onremove} />
</aside>

{#if offscreen && player}
	<MiniPlayer {player} />
{/if}

<style>
	.plate {
		position: relative;
		padding: var(--space-4) 0;
		text-align: center;
		overflow-wrap: anywhere;
	}

	.ribbon {
		position: absolute;
		inset: 0 auto auto 0;
		width: var(--control-mark);
		height: var(--space-7);
		background: var(--bookmark-ribbon);
		clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 78%, 0 100%);
	}

	.plate :global(.remove) {
		position: absolute;
		top: var(--space-1);
		right: 0;
	}

	.open {
		display: block;
		text-decoration: none;
	}

	.caption {
		margin-top: var(--space-3);
		display: block;
		color: var(--color-mark);
		font-family: var(--font-controls);
		font-weight: var(--weight-bold);
		font-size: var(--text-xs);
		text-transform: uppercase;
		letter-spacing: var(--tracking-status);
	}

	h2 {
		font-weight: var(--weight-display);
		font-size: var(--text-display);
		letter-spacing: var(--tracking-title);
		line-height: var(--leading-tight);
		margin: var(--space-2) 0 var(--space-1);
		text-wrap: balance;
	}

	h2.long {
		font-size: var(--text-xl);
	}

	.detail {
		display: block;
		font-size: var(--text-l);
		font-style: italic;
		text-wrap: balance;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: var(--space-3);
		margin-top: var(--space-4);
	}

	.actions :global(.button) {
		width: min(42%, var(--library-button));
		min-width: max-content;
		padding: var(--space-2) var(--space-1);
		min-height: var(--space-7);
	}

	p {
		margin-top: var(--space-3);
		color: var(--color-ink-muted);
	}

	@media (max-height: 46rem) and (max-width: 63.99rem) {
		.plate {
			padding-block: var(--space-3);
		}
		.actions {
			margin-top: var(--space-2);
		}
	}

	@media (min-width: 64rem) {
		.plate {
			--library-record: var(--library-record-wide);
			padding-block: var(--space-8);
		}

		.caption {
			margin-top: var(--space-5);
		}
	}
</style>
