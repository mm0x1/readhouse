<script lang="ts">
	import { invalidateAll, preloadData, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { onDestroy, onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { api } from '#lib/client/api.js';
	import type { BookSummary } from '#lib/library.js';
	import { forgetBook } from '#lib/client/offline.js';
	import { takeShared } from '#lib/client/share.js';
	import AddBook from '#lib/library/AddBook.svelte';
	import BookRow from '#lib/library/BookRow.svelte';
	import ContinuePlate from '#lib/library/ContinuePlate.svelte';
	import { Player } from '#lib/reader/player.svelte.js';
	import { session } from '#lib/reader/session.svelte.js';
	import Button from '#lib/ui/Button.svelte';
	import Confirm from '#lib/ui/Confirm.svelte';
	import EmptyState from '#lib/ui/EmptyState.svelte';
	import { toasts } from '#lib/ui/toasts.svelte.js';
	import type { PageProps } from './$types';
	import type { PageData as ReaderData } from './book/[id=uuid]/$types';

	let { data }: PageProps = $props();

	// Keep the current listening session in reach even if another device opened a book.
	const continueWith = $derived(
		data.books.find((book) => book.id === session.player?.book.id) ??
			data.books.find((book) => book.openedAt !== null)
	);
	const shelf = $derived(data.books.filter((book) => book !== continueWith));
	let pending = $state.raw<HTMLAudioElement | null>(null);

	function cancelStart() {
		pending?.pause();
		pending = null;
	}
	onDestroy(cancelStart);

	async function listen(id: string) {
		if (pending) return cancelStart();
		if (session.player?.book.id === id) return session.player.toggle();

		// Use the reader's exact saved passage and prepared voice without downloading
		// chapter text on every visit to the library.
		const audio = Player.primeAudio();
		pending = audio;
		try {
			const result = await preloadData(resolve('/book/[id=uuid]', { id }));
			if (pending !== audio) return;
			if (result.type !== 'loaded') throw new Error('Reader unavailable');
			const { book, start, chapter } = result.data as ReaderData;
			if (book.id !== id) throw new Error('Book unavailable');
			session.open(book, start, chapter).play(audio);
			pending = null;
		} catch {
			if (pending !== audio) return;
			cancelStart();
			toasts.show('Couldn’t open this book. Check your connection and try again.', {
				problem: true
			});
		}
	}

	let adding = $state(false);
	let dragging = $state(false);
	let addBook = $state<ReturnType<typeof AddBook>>();

	// Coming back from a book whose place is still being saved: show the shelf once it lands.
	onMount(() => {
		void session.player?.saved()?.then(() => invalidateAll());
	});

	// Something shared to Readhouse from another app arrives here (see the service worker).
	onMount(() => {
		if (!page.url.searchParams.has('shared')) return;
		replaceState(resolve('/'), {});
		void takeShared().then((shared) => {
			if (!shared) return;
			adding = true;
			if (shared.kind === 'file') addBook?.offerFile(shared.file);
			else if (shared.kind === 'text') addBook?.offerText(shared.text, shared.title);
			else addBook?.explainLink();
		});
	});

	/** The book waiting for "Remove this book?" to be answered. */
	let removing = $state.raw<BookSummary | null>(null);
	let confirmOpen = $state(false);

	function askRemove(book: BookSummary) {
		removing = book;
		confirmOpen = true;
	}

	async function remove(id: string) {
		if (continueWith?.id === id) cancelStart();
		try {
			await api.remove(id);
		} catch {
			toasts.show('Couldn’t remove this book. Please try again.', { problem: true });
			return;
		}
		session.forget(id);
		await forgetBook(id);
		await invalidateAll();
	}
</script>

<svelte:head>
	<title>Readhouse</title>
</svelte:head>

<svelte:window
	ondragover={(event) => {
		if (!event.dataTransfer?.types.includes('Files')) return;
		event.preventDefault();
		dragging = true;
	}}
	ondragleave={(event) => {
		if (!event.relatedTarget) dragging = false;
	}}
	ondrop={(event) => {
		event.preventDefault();
		dragging = false;
		const file = event.dataTransfer?.files[0];
		if (file) {
			adding = true;
			addBook?.addFile(file);
		}
	}}
/>

<div class="library-home">
	<header>
		<h1>Readhouse</h1>
		<Button href={resolve('/settings')} icon="settings">Settings</Button>
	</header>

	<main class:spread={continueWith && shelf.length > 0}>
		{#if continueWith}
			{@const book = continueWith}
			<ContinuePlate
				{book}
				player={session.player?.book.id === book.id ? session.player : null}
				opening={!!pending}
				onlisten={() => listen(book.id)}
				onremove={() => askRemove(book)}
			/>
		{:else if !shelf.length}
			<img class="frontispiece" src="/frontispiece.png" alt="" />
			<EmptyState title="Nothing on the shelf yet.">
				Add an EPUB or a text file, or paste a chapter from AO3, and Readhouse will read it to you.
			</EmptyState>
		{/if}

		<section>
			<div class="heading">
				{#if shelf.length}<h2>The shelf</h2>{/if}
				<Button
					variant={shelf.length ? 'quiet' : 'outline'}
					icon="add"
					onclick={() => (adding = true)}>Add a book</Button
				>
			</div>
			{#if shelf.length}
				<ol>
					{#each shelf as book, index (book.id)}
						<li>
							<BookRow {book} number={index + 1} onremove={() => askRemove(book)} />
						</li>
					{/each}
				</ol>
			{/if}
		</section>
	</main>
	{#if dragging}
		<div class="drop" aria-hidden="true"><p>Drop to add to your library</p></div>
	{/if}

	<AddBook bind:this={addBook} bind:open={adding} />

	<Confirm
		bind:open={confirmOpen}
		title="Remove this book?"
		confirmLabel="Remove the book"
		onconfirm={() => removing && remove(removing.id)}
	>
		This removes the book and your place in it on <strong>every&nbsp;device</strong>.
		{#if removing}
			<p class="selected-book">
				<span class="marker" aria-hidden="true"></span>
				<strong>{removing.title}</strong>
				{#if removing.author}<em>{removing.author}</em>{/if}
			</p>
		{/if}
	</Confirm>
</div>

<style>
	.selected-book {
		position: relative;
		margin-top: var(--space-4);
		padding: var(--space-3) var(--space-4) var(--space-3) var(--space-6);
		background: var(--color-highlight-soft);
		color: var(--color-ink-muted);
	}

	.marker {
		position: absolute;
		inset: 0 auto auto var(--space-2);
		width: var(--space-3);
		height: var(--space-6);
		background: var(--bookmark-ribbon);
		clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 80%, 0 100%);
	}

	.selected-book strong {
		display: block;
		color: var(--color-ink);
		font-size: var(--text-xl);
		font-weight: var(--weight-display);
		line-height: var(--leading-tight);
		letter-spacing: var(--tracking-title);
	}

	@media (max-height: 36rem), (max-width: 23rem) {
		.selected-book {
			margin-top: var(--space-2);
			padding-block: var(--space-2);
		}

		.selected-book strong {
			font-size: var(--text-l);
		}
	}

	.library-home {
		max-width: var(--content-max);
		margin: auto;
		padding: var(--safe-top) var(--page-inset) calc(var(--space-5) + var(--safe-bottom));
	}

	.library-home:has(:global([data-mini-player])) {
		padding-bottom: calc(var(--player-height) + var(--safe-bottom));
	}

	.library-home :global(.remove) {
		color: var(--color-ink-faint);
		margin-right: calc(-1 * var(--space-3));
	}

	header,
	.heading {
		display: flex;
		justify-content: space-between;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-2);
	}

	header {
		padding-block: var(--space-4);
		border-bottom: var(--border-double) double var(--color-rule);
	}

	h1 {
		font-weight: var(--weight-display);
		line-height: var(--leading-tight);
		letter-spacing: var(--tracking-title);
		font-size: min(var(--text-display), 11vw);
	}

	header :global(.button),
	h2 + :global(.button) {
		font-size: var(--text-control-small);
		padding: 0;
	}

	main {
		max-width: var(--measure);
		margin: auto;
	}

	.frontispiece {
		width: var(--library-record-wide);
		aspect-ratio: 1;
		margin: var(--space-7) auto 0;
		mix-blend-mode: var(--engraving-blend);
		filter: var(--engraving-filter);
	}

	.heading {
		padding-block: var(--space-2);
	}

	.heading :global(.button:only-child) {
		margin: auto;
	}

	.spread .heading {
		border-top: var(--border-double) double var(--color-rule);
	}

	h2 {
		font-size: var(--text-xl);
		font-weight: var(--weight-medium);
		font-style: italic;
	}

	ol {
		border-bottom: var(--border-thin) solid var(--color-rule-soft);
	}

	@media (max-height: 46rem) and (max-width: 63.99rem) {
		header {
			padding-block: var(--space-1);
		}
		.heading {
			padding-block: var(--space-1);
		}
	}

	@media (min-width: 64rem) {
		header {
			padding-block: var(--space-5);
		}
		.spread {
			display: grid;
			grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr);
			column-gap: var(--space-8);
			max-width: none;
		}
		.spread .heading {
			margin-top: var(--space-7);
			border: none;
		}
	}

	.drop {
		position: fixed;
		inset: 0;
		z-index: var(--layer-overlay);
		display: grid;
		place-items: center;
		background: var(--color-scrim);
		color: var(--color-paper);
		font-size: var(--text-xl);
		font-style: italic;
		pointer-events: none;
	}
</style>
