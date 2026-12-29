<script lang="ts">
	import { resolve } from '$app/paths';
	import Button from '#lib/ui/Button.svelte';
	import type { Player } from './player.svelte.js';

	let { player }: { player: Player } = $props();

	const chapterTitle = $derived(player.book.chapters[player.position.chapter]?.title ?? '');
</script>

<aside class="mini" aria-label="Now reading" data-mini-player>
	<a class="book" href={resolve('/book/[id=uuid]', { id: player.book.id })}>
		<span class="title">{player.book.title}</span>
		<span class="chapter">{chapterTitle}</span>
	</a>
	<Button
		variant="primary"
		icon={player.active ? 'pause' : 'play'}
		aria-label={player.active ? 'Pause' : 'Play'}
		onclick={() => player.toggle()}
	/>
</aside>

<style>
	/* Meet the bottom edge on phones so controls never appear below the player. */
	.mini {
		position: fixed;
		inset: auto 0 0;
		z-index: var(--layer-player);
		display: flex;
		align-items: center;
		gap: var(--space-3);
		max-width: var(--measure);
		margin: 0 auto;
		padding: var(--space-2) var(--space-4) calc(var(--space-2) + var(--safe-bottom)) var(--space-6);
		border-top: var(--border-double) double var(--color-rule);
		background: var(--color-paper);
	}

	.mini::before {
		content: '';
		position: absolute;
		inset: 0 auto auto var(--space-2);
		width: var(--space-3);
		height: var(--space-6);
		background: var(--bookmark-ribbon);
		clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 80%, 0 100%);
	}

	@media (min-width: 38rem) {
		.mini {
			bottom: calc(var(--space-4) + var(--safe-bottom));
			border: var(--border-double) double var(--color-rule);
			padding: var(--space-2) var(--space-2) var(--space-2) var(--space-6);
			box-shadow: var(--shadow-overlay);
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.mini {
			transition: transform var(--duration-medium) var(--ease-out);
		}

		@starting-style {
			.mini {
				transform: translateY(var(--space-4));
			}
		}
	}

	.book {
		display: flex;
		flex: 1;
		flex-direction: column;
		justify-content: center;
		min-height: var(--mini-line-height);
		min-width: 0;
		text-decoration: none;
	}

	.title,
	.chapter {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.title {
		font-size: var(--text-l);
		font-weight: var(--weight-display);
		letter-spacing: var(--tracking-title);
		line-height: var(--leading-tight);
	}

	.chapter {
		color: var(--color-ink-muted);
		font-size: var(--text-s);
		font-style: italic;
	}
</style>
