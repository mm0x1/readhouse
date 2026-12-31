<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { countWords } from '#lib/book.js';
	import { ApiError, api } from '#lib/client/api.js';
	import { extractAo3 } from '#lib/text/ao3.js';
	import Button from '#lib/ui/Button.svelte';
	import FilePicker from '#lib/ui/FilePicker.svelte';
	import Icon from '#lib/ui/Icon.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import TextField from '#lib/ui/TextField.svelte';

	let { open = $bindable(false) }: { open?: boolean } = $props();

	type Source = 'file' | 'text';
	let busy = $state<Source | null>(null);
	let problem = $state<{ readonly source: Source; readonly message: string } | null>(null);
	let pasted = $state('');
	let titleOverride = $state<string | null>(null);
	const ao3 = $derived(extractAo3(pasted));
	const words = $derived(
		ao3
			? ao3.chapters.reduce((total, chapter) => total + countWords(chapter.sections), 0)
			: countWords([{ type: 'text', text: pasted }])
	);

	/** A file shared from another app, waiting for the reader to confirm it. */
	let sharedFile = $state<File | null>(null);

	function setOpen(next: boolean) {
		open = next;
		// Keep a pasted draft, but leave the file picker ready for a fresh choice.
		if (!open) {
			problem = null;
			sharedFile = null;
		}
	}

	async function add(source: Source, work: () => Promise<{ id: string }>) {
		if (busy) return;
		busy = source;
		problem = null;
		try {
			const { id } = await work();
			open = false;
			pasted = '';
			titleOverride = null;
			await goto(resolve('/book/[id=uuid]', { id }));
		} catch (error) {
			problem = {
				source,
				message: error instanceof ApiError ? error.message : 'Check your connection and try again.'
			};
		} finally {
			busy = null;
		}
	}

	export function addFile(file: File) {
		void add('file', () => api.upload(file));
	}

	/*
	 * Shared from another app. Never added without a tap: any website can POST to the share
	 * target, so what arrives there is only offered, like a file the reader still has to confirm.
	 */
	export function offerFile(file: File) {
		problem = null;
		sharedFile = file;
	}

	export function offerText(text: string, title: string) {
		problem = null;
		pasted = text;
		titleOverride = title || null;
	}

	/** A link was shared: Readhouse never fetches web pages, so say what works instead. */
	export function explainLink() {
		problem = {
			source: 'file',
			message:
				'Readhouse can\u2019t open web links. On AO3, download the work as EPUB and share the file, or copy the whole page and paste it here.'
		};
	}
</script>

<Sheet bind:open={() => open, setOpen} title="Add a book" prominent>
	{#if sharedFile}
		{@const file = sharedFile}
		<div class="shared">
			<p>Shared with Readhouse</p>
			<em>{file.name}</em>
			<Button variant="primary" disabled={!!busy} onclick={() => addFile(file)}
				>Add this book</Button
			>
		</div>
	{:else}
		<FilePicker
			label="Choose a file"
			accept=".epub,.txt,application/epub+zip,text/plain"
			disabled={!!busy}
			onpick={addFile}
			aria-describedby="file-types"
		>
			<span class="shelf">
				<svg
					viewBox="0 0 56 52"
					aria-hidden="true"
					fill="none"
					stroke="currentColor"
					stroke-width="1.5"
					stroke-linejoin="round"
				>
					<path d="M6 5h31v41H6q-3 0-3-3V8q0-3 3-3Z" />
					<path d="M10 5v41M4 11h6M4 14h6M4 38h6M4 41h6M14 9h19v33H14zM19 17h9m-9 3h9M22 31h3" />
					<path d="M38 10l9-2 8 36-9 2z" fill="currentColor" />
					<path d="M39.3 15.5l9-2M40 18.5l9-2M44 37l9-2M44.7 40l9-2" stroke="var(--color-paper)" />
					<path d="M20 36h7v15l-3.5-3L20 51z" stroke="none" fill="var(--color-mark)" />
				</svg>
				<span>
					Choose a file
					<small id="file-types">EPUB or plain text (.txt)</small>
				</span>
				<Icon name="back" />
			</span>
		</FilePicker>
	{/if}
	{#if busy === 'file'}
		<p class="notice" role="status"><Spinner /> Adding the book</p>
	{:else if problem?.source === 'file'}
		<p class="notice" role="alert">{problem.message}</p>
	{/if}

	<form
		id="paste-book"
		oninput={() => (problem = null)}
		onsubmit={(event) => {
			event.preventDefault();
			if (words) void add('text', () => api.paste(pasted, titleOverride?.trim() || null));
		}}
	>
		<div class="heading">
			<h3>Paste text</h3>
			<span></span>
		</div>
		<p class="hint" id="paste-hint">For AO3, copy the whole chapter page.</p>
		<div class="manuscript">
			<TextField
				id="paste-title"
				label="Title (optional)"
				hideLabel
				placeholder="Title (optional)"
				bind:value={() => titleOverride ?? ao3?.title ?? '', (value) => (titleOverride = value)}
				readonly={!!busy}
			/>
			<TextField
				id="paste-text"
				label="Text"
				hideLabel
				multiline
				rows={4}
				placeholder="Paste here"
				aria-describedby="paste-hint"
				bind:value={pasted}
				readonly={!!busy}
			/>
			{#if !pasted}<span class="ruling" aria-hidden="true"></span>{/if}
		</div>
	</form>

	{#snippet actions()}
		{#if problem?.source === 'text'}
			<p role="alert">{problem.message}</p>
		{/if}
		<div class="submit">
			{#if busy === 'text'}
				<span role="status"><Spinner /> Adding the book</span>
			{:else}
				<span>{words.toLocaleString()} {words === 1 ? 'word' : 'words'}</span>
			{/if}
			<Button
				type="submit"
				form="paste-book"
				variant="primary"
				icon="add"
				disabled={!!busy || !words}>Add</Button
			>
		</div>
	{/snippet}
</Sheet>

<style>
	.shelf,
	.submit {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		font: var(--weight-bold) var(--text-m) / var(--leading-ui) var(--font-controls);
	}

	.shelf {
		width: 100%;
		padding: var(--space-3);
		pointer-events: none;
	}

	.shelf > svg {
		width: var(--file-books);
		flex: none;
	}

	.shelf > span {
		flex: 1;
	}

	.shelf :global(.icon) {
		transform: rotate(180deg);
	}

	small,
	.submit span {
		display: block;
		color: var(--color-ink-muted);
		font-size: var(--text-control-small);
		font-weight: var(--weight-medium);
		font-variant-numeric: tabular-nums;
	}

	.shared {
		display: grid;
		justify-items: start;
		gap: var(--space-2);
		overflow-wrap: anywhere;
	}

	.shared em {
		font-size: var(--text-l);
	}

	.notice {
		margin-top: var(--space-2);
	}

	[role='alert'] {
		color: var(--color-danger);
		overflow-wrap: anywhere;
	}

	.heading {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		margin-top: var(--space-4);
	}

	h3 {
		font-size: var(--text-xl);
		font-style: italic;
		font-weight: var(--weight-medium);
	}

	.heading span {
		flex: 1;
		height: var(--space-1);
		background-image: var(--section-leader);
		background-position: left center;
		background-size: var(--space-2) var(--space-1);
	}

	.hint {
		margin-bottom: var(--space-3);
		color: var(--color-ink-muted);
	}

	.manuscript {
		position: relative;
		overflow: clip;
		border: var(--border-thin) solid var(--color-ink-faint);
	}

	.manuscript :global(input),
	.manuscript :global(textarea) {
		border: none;
		outline-offset: calc(-1 * var(--focus-width));
		font-size: var(--text-reading);
	}

	.manuscript :global(input) {
		border-bottom: var(--border-thin) solid var(--color-rule-soft);
	}

	.manuscript :global(textarea) {
		line-height: var(--leading-reading);
	}

	/* Rule only the blank lines, leaving the placeholder and pasted words on plain paper. */
	.ruling {
		position: absolute;
		inset: calc(var(--tap-min) + var(--space-2) + 1lh) var(--space-3) auto;
		height: var(--border-thin);
		font-size: var(--text-reading);
		line-height: var(--leading-reading);
		background: var(--color-rule-soft);
		box-shadow: var(--writing-lines);
		pointer-events: none;
	}

	.submit :global(.button) {
		max-width: var(--add-width);
	}

	@media (max-width: 23rem), (max-height: 44rem) {
		.shelf {
			padding: var(--space-2);
			gap: var(--space-2);
		}

		.manuscript :global(textarea) {
			height: calc(3lh + var(--space-4));
		}
	}
</style>
