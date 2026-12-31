<script lang="ts">
	import { browser } from '$app/env';
	import { onMount, tick } from 'svelte';
	import { offlineAvailable, savedChapters } from '#lib/client/offline.js';
	import { resolve } from '$app/paths';
	import {
		passagesKey,
		type BookDetail,
		type ChapterContent,
		type SearchHit
	} from '#lib/library.js';
	import Button from '#lib/ui/Button.svelte';
	import ListRow from '#lib/ui/ListRow.svelte';
	import Progress from '#lib/ui/Progress.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import ToastSlug from '#lib/ui/ToastSlug.svelte';
	import { toasts } from '#lib/ui/toasts.svelte.js';
	import FindInBook from './FindInBook.svelte';
	import PlayerBar from './PlayerBar.svelte';
	import PrepareBook from './PrepareBook.svelte';
	import { afterNavigate, invalidateAll } from '$app/navigation';
	import { passageForBlock } from '#lib/text/passages.js';
	import { dropCapBlock } from './drop-cap.js';
	import { textRange } from './text-range.js';
	import type { Position } from './position.js';
	import { session } from './session.svelte.js';

	let {
		book,
		chapter: initialChapter,
		start,
		cast = false
	}: {
		book: BookDetail;
		chapter: ChapterContent;
		start: Position;
		/** Offers a voice for each character. */
		cast?: boolean;
	} = $props();

	// Created once per book (the page keys this component by book id).
	// svelte-ignore state_referenced_locally
	const player = browser ? session.open(book, start, initialChapter) : null;

	const chapter = $derived(player?.chapter ?? initialChapter);
	const position = $derived(player?.position ?? start);
	const showingCurrent = $derived(chapter.position === position.chapter);

	/**
	 * Where the passage being read lies, paragraph by paragraph: a passage can span several short
	 * paragraphs, or be part of a long one. Offsets keep a poem's line breaks on screen.
	 */
	const reading = $derived.by(() => {
		const ranges: Record<number, [number, number]> = {};
		const passage = showingCurrent ? chapter.passages[position.passage] : undefined;
		for (const piece of passage?.pieces ?? []) ranges[piece.block] = [piece.start, piece.end];
		return ranges;
	});

	/** The paragraph that opens the chapter with a drop cap (see drop-cap.ts). */
	const openingBlock = $derived(dropCapBlock(chapter.blocks));
	let contentsOpen = $state(false);
	let pastTitle = $state(false);
	let scroller: HTMLElement;
	let titles: HTMLElement;
	let fullscreen = $state(false);
	let reader: HTMLElement;

	// Keep the same scrolling element and audio session when the browser changes size.
	// iPhones without element fullscreen can still hide the reader's own navigation.
	function showFullscreen(value: boolean) {
		fullscreen = value;
		void tick().then(() => {
			const buttons = reader?.querySelectorAll<HTMLElement>('.fullscreen-toggle');
			Array.from(buttons ?? [])
				.find((b) => b.getClientRects().length)
				?.focus({ preventScroll: true });
		});
	}

	function toggleFullscreen() {
		if (fullscreen) {
			if (document.fullscreenElement) void document.exitFullscreen();
			else showFullscreen(false);
			return;
		}
		showFullscreen(true);
		if (document.fullscreenEnabled) {
			void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {
				// The in-app view is already available if the browser denies fullscreen.
			});
		}
	}

	/** Keep the chapter in view once the opening has moved behind the phone's header. */
	function watchTitle(node: HTMLElement) {
		const observer = new IntersectionObserver(
			([entry]) => {
				pastTitle =
					!entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0);
			},
			{ root: node.parentElement }
		);
		observer.observe(node);
		return () => observer.disconnect();
	}

	let follow = $state(true);
	let canSave = $state(false);
	let saved = $state<ReadonlySet<number>>(new Set());
	let saving = $state<{ index: number; done: number; total: number } | null>(null);
	let saveController: AbortController | null = null;
	let saveProblemId = $state<number>();
	/** The button or link last focused by a click, which doesn't get to keep Space. */
	let clicked: Element | null = null;

	onMount(() => {
		canSave = offlineAvailable();
		void savedChapters(book.id, passagesKey(chapter)).then((set) => (saved = set));
		const changed = () => {
			if (fullscreen && !document.fullscreenElement) showFullscreen(false);
		};
		document.addEventListener('fullscreenchange', changed);
		return () => {
			saveController?.abort();
			document.removeEventListener('fullscreenchange', changed);
			if (fullscreen && document.fullscreenElement) void document.exitFullscreen();
		};
	});

	async function saveChapter(index: number) {
		if (!player) return;
		if (saveProblemId !== undefined) {
			toasts.dismiss(saveProblemId);
			saveProblemId = undefined;
		}
		saveController?.abort();
		const controller = new AbortController();
		saveController = controller;
		saving = { index, done: 0, total: 0 };
		const title = book.chapters[index]?.title ?? 'This chapter';
		try {
			await player.saveChapter(
				index,
				(done, total) => (saving = { index, done, total }),
				controller.signal
			);
			saved = new Set([...saved, index]);
			toasts.show(`${title} is saved for listening offline.`);
		} catch (error) {
			if (!controller.signal.aborted) {
				const reason = error instanceof Error ? ` ${error.message}` : '';
				saveProblemId = toasts.show(`${title} wasn\u2019t saved.${reason}`, {
					problem: true,
					action: { label: 'Try again', run: () => void saveChapter(index) }
				});
			}
		} finally {
			if (saveController === controller) {
				saving = null;
				saveController = null;
			}
		}
	}

	/** The passage being read, on the page. */
	const speaking = () => document.querySelector('article.page .speaking');

	// Reopen a paused book at its saved passage after navigation resets the scroll position.
	// Back, forward and anchors have their own destinations.
	afterNavigate(({ type, to }) => {
		if (type === 'popstate' || to?.url.hash || !position.passage || player?.active) return;
		const passage = speaking();
		void document.fonts.ready.then(() => {
			if (passage?.isConnected && !player?.active) void centre(passage);
		});
	});

	// Keep the passage being read in view, unless the reader has scrolled away. Smoothly, unless
	// the device asks for reduced motion (an explicit `smooth` would override the CSS rule).
	$effect(() => {
		void reading;
		if (!follow || !player?.active || !showingCurrent) return;
		const passage = speaking();
		if (!passage) return;
		const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
		// Leave the opening intact when centring would cut the title in half and the
		// whole passage still fits below it. Further down, follow the voice as usual.
		const line = passage.getBoundingClientRect();
		const start = scroller.getBoundingClientRect().top - scroller.scrollTop;
		const centred = line.top + (line.height - scroller.clientHeight) / 2;
		if (
			centred > start &&
			centred < titles.getBoundingClientRect().bottom &&
			line.bottom <= start + scroller.clientHeight
		) {
			scroller.scrollTo({ top: 0, behavior });
		} else {
			passage.scrollIntoView({ block: 'center', behavior });
		}
	});

	const currentChapter = $derived(position.chapter);

	// Centre the index when it opens, changes chapter or gains space. Never scroll the page.
	function centreChapter(list: HTMLOListElement) {
		const index = currentChapter;
		function centreRow() {
			const row = list.children[index];
			if (!row || !list.clientHeight) return;
			const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
			list.scrollTop += offset - Math.max(0, (list.clientHeight - row.clientHeight) / 2);
		}
		const observer = new ResizeObserver(centreRow);
		observer.observe(list);
		if (list.children[index]) observer.observe(list.children[index]);
		void document.fonts.ready.then(centreRow);
		return () => observer.disconnect();
	}

	function stopFollowing() {
		if (player?.active) follow = false;
	}

	function resumeFollowing() {
		follow = true;
		speaking()?.scrollIntoView({ block: 'center' });
	}

	/** Tapping a paragraph reads from there (unless the tap was selecting text). */
	function readFrom(event: MouseEvent) {
		if (!player || window.getSelection()?.toString()) return;
		const target = (event.target as HTMLElement).closest<HTMLElement>('[data-block]');
		if (!target) return;
		const passage = passageForBlock(chapter.passages, Number(target.dataset.block));
		if (passage === null) return;
		follow = true;
		void player.seek({ chapter: chapter.position, passage }, true);
	}

	/**
	 * Space plays and pauses, arrows move by passage, `/` finds; never while typing or in a dialog. A button
	 * or link focused from the keyboard keeps Space for itself; one focused by a click doesn't,
	 * so Space after clicking Next still means play.
	 */
	function shortcut(event: KeyboardEvent) {
		if (!player || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
		const target = event.target as HTMLElement;
		if (target.closest('input, textarea, select, [contenteditable], dialog')) return;
		// `/` finds in the book (Shift is how some keyboards type it).
		if (event.key === '/') {
			event.preventDefault();
			void focusFind();
			return;
		}
		if (event.shiftKey) return;
		if (event.key === 'f' || (fullscreen && event.key === 'Escape')) {
			event.preventDefault();
			if (!event.repeat) toggleFullscreen();
		} else if (event.key === ' ') {
			const control = target.closest<HTMLElement>('button, a, summary');
			if (control && control !== clicked) return;
			event.preventDefault();
			if (event.repeat) return;
			// Blurred so the key's release doesn't also click the button.
			control?.blur();
			player.toggle();
		} else if (event.key === 'ArrowRight') {
			event.preventDefault();
			void player.next();
		} else if (event.key === 'ArrowLeft') {
			event.preventDefault();
			void player.previous();
		}
	}

	/** The find field at the top of Contents: the sidebar's on desktop, else the sheet's. */
	async function focusFind() {
		const side = document.getElementById('find-side');
		if (side?.getClientRects().length) return side.focus();
		contentsOpen = true;
		await tick();
		document.getElementById('find-sheet')?.focus();
	}

	/**
	 * A search result: the place moves to its paragraph, paused (Play reads from there), and the
	 * words found are marked until reading starts. The mark is a CSS highlight, so the page's text
	 * isn't touched; browsers without highlights just show the place.
	 */
	async function goTo(hit: SearchHit) {
		if (!player) return;
		contentsOpen = false;
		follow = true;
		try {
			await player.seekBlock(hit.chapter, hit.block);
		} catch {
			toasts.show('That chapter couldn\u2019t be opened. Check the connection and try again.', {
				problem: true
			});
			return;
		}
		await tick();
		const block = document.getElementById(`block-${hit.block}`);
		if (!block) return;
		await centre(block);
		const found = hit.parts.find((part) => part.match)?.text;
		const range = found ? textRange(block, found) : null;
		if (range && 'highlights' in CSS) CSS.highlights.set('found', new Highlight(range));
		toasts.show('Your place is now here. Play reads from it.');
	}

	/** For one frame before a jump, every paragraph laid out (see `centre`). */
	let layingOut = $state(false);

	/**
	 * Jumps to a paragraph anywhere in a long chapter. Paragraphs off screen are laid out at an
	 * estimated height (`content-visibility`) that changes as they render, so a plain jump lands
	 * short and keeps drifting. The whole chapter is laid out once; each paragraph then keeps its
	 * real height (`contain-intrinsic-block-size: auto`), and the jump lands where it should.
	 */
	async function centre(block: Element) {
		const frame = () => new Promise((done) => requestAnimationFrame(done));
		layingOut = true;
		await tick();
		await frame();
		// Scroll while the target is still laid out, including inline spans far off screen.
		block.scrollIntoView({ block: 'center' });
		await frame();
		layingOut = false;
	}

	// The words found stay marked until reading starts or the chapter changes.
	$effect(() => {
		void chapter.position;
		if (player?.active && 'highlights' in CSS) CSS.highlights.delete('found');
		return () => {
			if ('highlights' in CSS) CSS.highlights.delete('found');
		};
	});

	function openChapter(index: number) {
		contentsOpen = false;
		follow = true;
		scroller.scrollTo({ top: 0 });
		void player?.openChapter(index);
	}
</script>

<svelte:window
	onwheel={stopFollowing}
	ontouchmove={stopFollowing}
	onkeydown={shortcut}
	onpointerdown={(event) => (clicked = (event.target as Element).closest('button, a, summary'))}
	onfocusin={(event) => {
		if (event.target !== clicked) clicked = null;
	}}
/>
<svelte:document
	onvisibilitychange={() => {
		if (document.visibilityState === 'hidden') player?.saveNow();
	}}
/>

{#snippet screenButton()}
	{@const label = fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
	<Button
		class="fullscreen-toggle"
		icon={fullscreen ? 'collapse' : 'expand'}
		title={label}
		aria-label={label}
		aria-keyshortcuts="f"
		onclick={toggleFullscreen}
	/>
{/snippet}

<div class="reader" class:fullscreen bind:this={reader}>
	<aside class="side" aria-label="Book">
		<p class="wordmark">
			<img class="cardinal" src="/frontispiece.png" alt="" />
			Readhouse
			{@render screenButton()}
		</p>
		<div class="now">
			<span class="side-title" title={book.title}>{book.title}</span>
			{#if book.author}<span class="side-author">{book.author}</span>{/if}
		</div>
		<nav class="side-contents" aria-label="Contents">{@render contentsList('find-side')}</nav>
		<Button href={resolve('/')} icon="back">Library</Button>
	</aside>

	<header class="top">
		<Button href={resolve('/')} icon="back">Library</Button>
		{#if pastTitle}
			<span class="running-title" aria-hidden="true">{chapter.title}</span>
		{:else}
			<img class="cardinal" src="/frontispiece.png" alt="" />
		{/if}
		<div class="tools">
			<Button icon="contents" aria-label="Contents" onclick={() => (contentsOpen = true)}>
				<span>Contents</span>
			</Button>
			{@render screenButton()}
		</div>
	</header>
	<main class="main" bind:this={scroller}>
		<div class="titles" bind:this={titles} {@attach watchTitle}>
			{#if book.title !== chapter.title}
				<p class="book-title" title={book.title}>{book.title}</p>
			{/if}
			<h1 class="chapter-title">{chapter.title}</h1>
		</div>

		<!-- Keyboard and screen-reader users start reading with the player controls and Contents. -->
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
		<article
			class={['page', player?.active && 'playing', layingOut && 'laying-out']}
			lang={book.language ?? undefined}
			onclick={readFrom}
		>
			{#each chapter.blocks as block, index (index)}
				{#if block.type === 'break'}
					<hr />
				{:else if block.type === 'summary' || block.type === 'notes'}
					<section>
						<h2>{block.type === 'summary' ? 'Summary' : 'Author’s notes'}</h2>
						<p>{block.text}</p>
					</section>
				{:else if block.type === 'heading'}
					<h2
						id={`block-${index}`}
						data-block={index}
						aria-current={reading[index] ? 'true' : undefined}
					>
						{@render marked(block.text, reading[index])}
					</h2>
				{:else}
					<p
						id={`block-${index}`}
						class={{ opening: index === openingBlock }}
						data-block={index}
						aria-current={reading[index] ? 'true' : undefined}
					>
						{@render marked(block.text, reading[index])}
					</p>
				{/if}
			{/each}

			<nav class="chapter-nav" aria-label="Chapters">
				{#if chapter.position > 0}
					<Button variant="outline" onclick={() => openChapter(chapter.position - 1)}>
						Previous chapter
					</Button>
				{/if}
				{#if chapter.position < book.chapterCount - 1}
					<Button variant="outline" onclick={() => openChapter(chapter.position + 1)}>
						Next chapter
					</Button>
				{/if}
			</nav>
		</article>
	</main>

	{#if !follow && player?.active}
		<div class="follow">
			<Button variant="outline" icon="follow" onclick={resumeFollowing}>Back to the voice</Button>
		</div>
	{/if}

	{#if fullscreen && player}
		<div class="folio" role="region" aria-label="Playback">
			<Button
				icon={player.active ? 'pause' : 'play'}
				aria-label={player.active ? 'Pause' : 'Play'}
				onclick={() => player?.toggle()}
			/>
			<span class="running-title" role="status">{player.message ?? chapter.title}</span>
			{@render screenButton()}
		</div>
	{:else if player}
		<PlayerBar {player} />
	{/if}

	<Sheet bind:open={contentsOpen} title="Contents" prominent contained>
		{#if contentsOpen}{@render contentsList('find-sheet')}{/if}
	</Sheet>
</div>

<!-- A paragraph's text, with the part being read marked; kept on one line so no space creeps in. -->
{#snippet marked(text: string, range: [number, number] | undefined)}
	{#if range}{text.slice(0, range[0])}<span class="segment speaking"
			>{text.slice(range[0], range[1])}</span
		>{text.slice(range[1])}{:else}{text}{/if}
{/snippet}

{#snippet contentsList(findId: string)}
	<FindInBook id={findId} bookId={book.id} chapters={book.chapters} onpick={goTo}>
		{@render chapterList(findId === 'find-sheet')}
	</FindInBook>
{/snippet}

{#snippet chapterList(inSheet: boolean)}
	<div class="index-heading">
		<i>Chapter {currentChapter + 1} of {book.chapterCount}</i>
		{#if canSave}<span></span>Offline{/if}
	</div>
	<ol class="contents" {@attach centreChapter}>
		{#each book.chapters as entry, index (index)}
			<li class:current={index === currentChapter}>
				<ListRow
					title={entry.title}
					meta={saving?.index === index
						? `${saving.done} of ${saving.total || '\u2026'}`
						: entry.wordCount === 1
							? '1 word'
							: `${entry.wordCount.toLocaleString()} words`}
					current={index === currentChapter}
					onclick={() => openChapter(index)}
				/>
				{#if canSave}
					{#if saving?.index === index}
						<Button
							icon="close"
							aria-label={`Stop saving ${entry.title}`}
							onclick={() => saveController?.abort()}
						/>
					{:else if saved.has(index)}
						<span class="saved" title="Saved for offline listening">
							<Button
								icon="saved"
								disabled={saving !== null}
								aria-label={`${entry.title} is saved; save again`}
								onclick={() => saveChapter(index)}
							/>
						</span>
					{:else}
						<Button
							icon="save"
							aria-label={`Save ${entry.title} for offline listening`}
							title="Save for offline listening"
							disabled={saving !== null}
							onclick={() => saveChapter(index)}
						/>
					{/if}
				{/if}
				{#if saving?.index === index}
					<div class="saving">
						<Progress value={saving.done} max={saving.total} label={`Saving ${entry.title}`} />
					</div>
				{/if}
			</li>
		{/each}
	</ol>
	<!-- The page's notice and retry action are inert while the sheet is open. -->
	{#if inSheet}
		{#each toasts.items as toast (toast.id)}
			{#if toast.id === saveProblemId}
				<div class="save-problem" role="alert"><ToastSlug {toast} /></div>
			{/if}
		{/each}
	{/if}
	{#if cast}
		<div class="cast">
			<Button variant="outline" href={resolve('/book/[id=uuid]/cast', { id: book.id })}>
				Choose the cast
			</Button>
		</div>
	{/if}
	<PrepareBook bookId={book.id} onchange={() => invalidateAll()} />
{/snippet}

<style>
	/* Only the chapter scrolls. Nothing can paint behind the phone's status or address bar. */
	.reader {
		display: grid;
		height: 100dvh;
		grid-template-columns: minmax(0, 1fr);
		grid-template-rows: auto minmax(0, 1fr) auto;
		background: var(--color-paper);
		padding-inline: env(safe-area-inset-left, 0px) env(safe-area-inset-right, 0px);
	}

	.main {
		min-height: 0;
		overflow-y: auto;
		overscroll-behavior-y: contain;
		background: var(--color-paper);
		width: 100%;
		max-width: calc(var(--measure) + var(--reader-inset) * 2);
		margin: 0 auto;
		padding-inline: var(--reader-inset);
	}

	.top,
	.folio {
		width: calc(100% - 2 * var(--reader-inset));
		max-width: var(--measure);
		margin-inline: auto;
		display: grid;
		grid-template-columns: 1fr minmax(0, 1fr) 1fr;
		align-items: center;
	}

	.top {
		padding: calc(var(--space-2) + var(--safe-top)) 0 var(--space-2);
		border-bottom: var(--border-double) double var(--color-rule);
		background: var(--color-paper);
	}

	.top :global(.button) {
		justify-self: start;
		gap: var(--space-1);
		padding: 0;
		font-size: var(--text-control-small);
	}

	.tools {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		justify-self: end;
	}

	@media (max-width: 23rem) {
		.tools span {
			display: none;
		}

		.tools :global(.button) {
			min-width: var(--tap-min);
		}
	}

	.fullscreen {
		--player-height: var(--tap-min);
		grid-template-rows: minmax(0, 1fr) auto;
		padding-block: var(--safe-top) var(--safe-bottom);
	}

	.fullscreen .top,
	.fullscreen .side {
		display: none;
	}

	.fullscreen .page {
		padding-bottom: var(--space-4);
	}

	.folio {
		grid-template-columns: auto minmax(0, 1fr) auto;
		border-top: var(--border-thin) solid var(--color-rule-soft);
	}

	.cardinal {
		justify-self: center;
		width: var(--reader-mark);
		aspect-ratio: 1;
		mix-blend-mode: var(--engraving-blend);
		filter: var(--engraving-filter);
	}

	.running-title {
		overflow: hidden;
		text-overflow: ellipsis;
		text-align: center;
		white-space: nowrap;
		font-style: italic;
	}

	.titles {
		position: relative;
		padding: var(--space-4) var(--space-6);
		text-align: center;
		text-wrap: balance;
		overflow-wrap: anywhere;
	}

	.titles::before {
		content: '';
		position: absolute;
		inset: 0 auto auto 0;
		width: var(--control-mark);
		height: var(--space-7);
		background: var(--bookmark-ribbon);
		clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 78%, 0 100%);
	}

	.book-title {
		font-size: var(--text-l);
		font-style: italic;
	}

	.book-title,
	.side-title {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		overflow: hidden;
	}

	.chapter-title,
	.wordmark,
	.side-title {
		font-weight: var(--weight-display);
		line-height: var(--leading-tight);
		letter-spacing: var(--tracking-title);
	}

	.chapter-title {
		font-size: var(--reader-title);
	}

	.side {
		display: none;
	}

	@media (max-height: 46rem) {
		.top {
			padding-block: calc(var(--space-1) + var(--safe-top)) var(--space-1);
		}

		.titles {
			padding-block: var(--space-2);
		}
	}

	@media (min-width: 64rem) {
		.reader:not(.fullscreen) {
			--reader-side: var(--sidebar-width);
			grid-template-rows: minmax(0, 1fr) auto;
			grid-template-columns: var(--reader-side) minmax(0, 1fr);
		}

		.top {
			display: none;
		}

		.reader:not(.fullscreen) .titles {
			margin-top: calc(var(--space-5) + var(--safe-top));
			padding-block: var(--space-4);
			border-top: var(--border-double) double var(--color-rule);
		}

		.page {
			padding-top: var(--space-2);
		}

		.side {
			grid-row: 1 / -1;
			display: grid;
			grid-template-columns: minmax(0, 1fr);
			grid-template-rows: auto auto minmax(0, 1fr) auto;
			gap: var(--space-4);
			height: 100dvh;
			padding: calc(var(--space-5) + var(--safe-top)) var(--space-5)
				calc(var(--space-4) + var(--safe-bottom));
			border-right: var(--border-thin) solid var(--color-rule-soft);
			/* The engraving blends with the paper inside the sidebar. */
			background: var(--color-paper);
		}

		.side > :global(.button) {
			justify-self: start;
			padding: 0;
		}
	}

	.wordmark {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		font-size: var(--text-2xl);
		padding-bottom: var(--space-4);
		border-bottom: var(--border-double) double var(--color-rule);
	}

	.wordmark :global(.fullscreen-toggle) {
		margin-left: auto;
	}

	.now {
		display: grid;
		gap: var(--space-1);
		overflow-wrap: anywhere;
	}

	.side-title {
		font-size: var(--text-xl);
	}

	.side-author {
		color: var(--color-ink-muted);
		font-style: italic;
		white-space: nowrap;
		text-overflow: ellipsis;
		overflow: hidden;
	}

	.side-contents {
		overflow-y: auto;
		overscroll-behavior: contain;
		background: var(--color-paper);
	}

	.page {
		padding-bottom: var(--space-8);
		font-family: var(--font-reading);
		font-size: var(--text-reading);
		line-height: var(--leading-reading);
		overflow-wrap: anywhere;
		text-wrap: pretty;
	}

	@media (min-width: 40rem) {
		.page {
			hyphens: auto;
			text-align: justify;
		}
	}

	.page p,
	.page h2 {
		margin: 0 0 var(--space-3);
		content-visibility: auto;
		contain-intrinsic-block-size: auto 6lh;
	}

	.page [data-block] {
		cursor: pointer;
	}

	.page section {
		color: var(--color-ink-muted);
	}

	.page section:has(+ [data-block]) {
		border-bottom: var(--border-thin) solid var(--color-rule-soft);
		margin-bottom: var(--space-5);
	}

	.page [data-block] + section {
		border-top: var(--border-thin) solid var(--color-rule-soft);
	}

	.page p {
		white-space: pre-line;
	}

	.laying-out p,
	.laying-out h2 {
		content-visibility: visible;
	}

	.page h2 {
		margin-top: var(--space-5);
		font-size: var(--text-xl);
		font-weight: var(--weight-medium);
		font-style: italic;
		line-height: var(--leading-tight);
		text-align: center;
		hyphens: manual;
	}

	.page .opening::first-letter {
		float: left;
		padding: var(--space-1) var(--space-2) 0 0;
		font-size: var(--text-initial);
		font-weight: var(--weight-medium);
		line-height: var(--leading-initial);
		/* Floats out of the sentence being spoken, so it keeps its own ink. */
		background: none;
		color: var(--color-mark);
	}

	/* Being read: a heading or verse is tinted; prose marks the sentence being spoken in reverse. */
	.page [aria-current='true']:not(:has(.segment)) {
		background: var(--color-highlight-soft);
	}

	.segment {
		box-decoration-break: clone;
		-webkit-box-decoration-break: clone;
		transition:
			background-color var(--duration-medium) var(--ease-out),
			color var(--duration-medium) var(--ease-out);
	}

	.speaking {
		background: var(--color-highlight-soft);
	}

	/* Reverse ink only while the voice is reading; paused, a tint keeps the place. */
	.playing .speaking {
		background: var(--color-highlight);
		color: var(--color-highlight-ink);
	}

	/* The words a search found, on the page (see goTo). */
	:global(::highlight(found)) {
		background: var(--color-highlight);
		color: var(--color-highlight-ink);
	}

	.page hr {
		margin: var(--space-5) 0;
		border: none;
		text-align: center;
	}

	.page hr::after {
		content: '\2766';
		color: var(--color-ink-faint);
	}

	.chapter-nav {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: var(--space-3);
		margin-top: var(--space-7);
		font-family: var(--font-ui);
	}

	.follow {
		position: fixed;
		inset: auto 0 calc(var(--player-height) + var(--space-5) + var(--safe-bottom))
			var(--reader-side, 0);
		z-index: var(--layer-player);
		display: flex;
		justify-content: center;
		pointer-events: none;
	}

	.follow :global(.button) {
		pointer-events: auto;
		background: var(--color-paper-raised);
		box-shadow: var(--shadow-raised);
	}

	.index-heading {
		display: flex;
		gap: var(--space-2);
		align-items: center;
		padding-block: var(--space-3);
		border-bottom: var(--border-thin) solid var(--color-rule-soft);
		font: var(--weight-medium) var(--text-control-small) / var(--leading-ui) var(--font-controls);
		color: var(--color-ink-muted);
	}

	.index-heading i {
		font: italic var(--weight-medium) var(--text-l) / var(--leading-tight) var(--font-reading);
		color: var(--color-ink);
	}

	.index-heading span {
		flex: 1;
		height: var(--space-1);
		background-image: var(--section-leader);
		background-position: left center;
		background-size: var(--space-2) var(--space-1);
	}

	@container (max-width: 16rem) {
		.index-heading {
			padding-block: var(--space-2);
		}
	}

	.contents {
		overflow-y: auto;
		overscroll-behavior: contain;
		min-height: calc(var(--tap-min) * 2);
	}

	.contents li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		column-gap: var(--space-1);
	}

	.contents :global(button:focus-visible) {
		outline-offset: calc(-1 * var(--focus-width));
	}

	.current {
		background: var(--color-highlight-soft);
	}

	.save-problem {
		flex: none;
		max-height: 25dvh;
		overflow-y: auto;
	}

	.cast {
		padding-block: var(--space-3);
	}

	/* Under the row's title and figure, not under its button. */
	.saving {
		grid-column: 1;
		padding: var(--space-2) var(--space-2) var(--space-2);
	}

	.saved {
		color: var(--color-accent);
	}
</style>
