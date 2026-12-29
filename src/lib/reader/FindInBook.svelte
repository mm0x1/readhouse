<script lang="ts">
	import { onDestroy, type Snippet } from 'svelte';
	import { api } from '#lib/client/api.js';
	import type { ChapterSummary, SearchHit, SearchResults } from '#lib/library.js';
	import Button from '#lib/ui/Button.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import SnippetRow from '#lib/ui/SnippetRow.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import TextField from '#lib/ui/TextField.svelte';

	/**
	 * Contents with a way to find a passage: a field at the top, and while it has words, the
	 * places they appear instead of the chapters (`children`). Going to a place clears it, so
	 * Contents shows the chapters again next time.
	 */
	let {
		id,
		bookId,
		chapters,
		onpick,
		children
	}: {
		id: string;
		bookId: string;
		chapters: ChapterSummary[];
		onpick: (hit: SearchHit) => void;
		children: Snippet;
	} = $props();

	/** Waits this long after the last key, so typing a word asks once, not per letter. */
	const PAUSE_MS = 200;

	let query = $state('');
	let results = $state<(SearchResults & { words: string }) | null>(null);
	let failed = $state(false);
	const finding = $derived(query.trim() !== '');

	let timer: ReturnType<typeof setTimeout> | undefined;
	let controller: AbortController | null = null;

	/** Asks again a moment after typing stops; an answer to older words is dropped. */
	function find(value: string) {
		clearTimeout(timer);
		controller?.abort();
		const words = value.trim();
		results = null;
		failed = false;
		if (!words) return;
		const current = (controller = new AbortController());
		timer = setTimeout(async () => {
			try {
				const matches = await api.search(bookId, words, current.signal);
				if (!current.signal.aborted) results = { ...matches, words };
			} catch {
				if (!current.signal.aborted) failed = true;
			}
		}, PAUSE_MS);
	}

	function pick(hit: SearchHit) {
		query = '';
		find('');
		onpick(hit);
	}

	onDestroy(() => {
		clearTimeout(timer);
		controller?.abort();
	});

	const places = (n: number) => (n === 1 ? '1 place' : `${n.toLocaleString()} places`);
</script>

<div class="find">
	<div class="search">
		<Icon name="search" />
		<TextField
			{id}
			label="Find in the book"
			hideLabel
			type="search"
			placeholder="Find in the book"
			autocomplete="off"
			enterkeyhint="search"
			maxlength={200}
			bind:value={query}
			oninput={(event) => find(event.currentTarget.value)}
		/>
		{#if query}
			<Button
				icon="close"
				aria-label="Clear search"
				onclick={() => {
					query = '';
					find('');
					document.getElementById(id)?.focus();
				}}
			/>
		{/if}
	</div>

	<!-- Keep the index in place behind results so neither the field nor the reader's place moves. -->
	<div class="stack">
		<div class="chapters" class:hidden={finding}>
			{@render children()}
		</div>
		<div class="results" class:hidden={!finding} class:empty={results?.total === 0}>
			{#if results?.total === 0}<img src="/frontispiece.png" alt="" />{/if}
			<!-- Always there, so screen readers hear the count as it changes; empty until there are words. -->
			<p class="summary" role="status">
				{#if finding}
					{#if failed}
						Search needs the computer Readhouse runs on. Check the connection and try again.
					{:else if !results}
						<Spinner /> Looking
					{:else if results.total === 0}
						Nothing found for &ldquo;{results.words}&rdquo;.
					{:else}
						{places(results.total)} in {results.chapters === 1
							? '1 chapter'
							: `${results.chapters} chapters`}
					{/if}
				{/if}
			</p>

			{#if failed}
				<Button variant="outline" onclick={() => find(query)}>Try again</Button>
			{:else if results?.total === 0}
				<p>Try a shorter phrase or check the spelling.</p>
			{:else if results?.hits.length}
				<ol>
					{#each results.hits as hit (`${hit.chapter}:${hit.block}`)}
						<li>
							<SnippetRow
								label={chapters[hit.chapter]?.title ?? `Chapter ${hit.chapter + 1}`}
								parts={hit.parts}
								onclick={() => pick(hit)}
							/>
						</li>
					{/each}
				</ol>
				{#if results.total > results.hits.length}
					<p class="more">
						Showing the first {results.hits.length} places. Add a word to narrow the search.
					</p>
				{/if}
			{/if}
		</div>
	</div>
</div>

<style>
	.find,
	.stack,
	.chapters {
		display: flex;
		flex-direction: column;
		min-height: 0;
		min-width: 0;
	}

	.find {
		height: 100%;
	}

	.search,
	.stack {
		position: relative;
	}

	.search {
		font-family: var(--font-controls);
	}

	.stack {
		flex: 1 1 auto;
		container-type: inline-size;
	}

	.search :global(:focus-visible),
	.results :global(:focus-visible) {
		outline-offset: calc(-1 * var(--focus-width));
	}

	.search :global(input) {
		padding-inline: var(--tap-min);
	}

	.search :global(input::-webkit-search-cancel-button) {
		appearance: none;
	}

	.search > :global(.icon),
	.search :global(.button) {
		position: absolute;
		top: 50%;
		translate: 0 -50%;
	}

	.search > :global(.icon) {
		left: var(--space-3);
		pointer-events: none;
	}

	.search :global(.button) {
		right: 0;
	}

	.chapters {
		overflow-y: auto;
	}

	.hidden {
		visibility: hidden;
	}

	.results {
		position: absolute;
		inset: 0;
		background: var(--color-paper);
		overflow-y: auto;
		overscroll-behavior: contain;
		overflow-wrap: anywhere;
	}

	.summary {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		color: var(--color-ink-muted);
		font: var(--weight-medium) var(--text-control-small) / var(--leading-ui) var(--font-controls);
	}

	.summary:not(:empty) {
		padding-block: var(--space-3);
	}

	.empty {
		display: grid;
		justify-items: center;
		align-content: safe center;
		text-align: center;
		text-wrap: balance;
		color: var(--color-ink-muted);
		padding-block: var(--space-3);
	}

	.empty img {
		width: var(--space-8);
		mix-blend-mode: var(--engraving-blend);
		filter: var(--engraving-filter);
	}

	.empty .summary {
		display: block;
		font-size: var(--text-m);
		color: var(--color-ink);
	}

	.more {
		padding-top: var(--space-3);
		color: var(--color-ink-muted);
		font-size: var(--text-s);
		font-style: italic;
	}
</style>
