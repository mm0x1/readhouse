<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { api } from '#lib/client/api.js';
	import type { CastStatus, Character } from '#lib/library.js';
	import { voiceName } from '#lib/settings.js';
	import type { QwenVoice } from '#lib/status.js';
	import Badge from '#lib/ui/Badge.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Select from '#lib/ui/Select.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { toasts } from '#lib/ui/toasts.svelte.js';
	import VoiceOptions from '#lib/reader/VoiceOptions.svelte';
	import CompareVoices from '#lib/reader/CompareVoices.svelte';
	import type { PageProps } from './$types';

	/** A voice for each character of one book. */
	let { data }: PageProps = $props();

	// svelte-ignore state_referenced_locally
	let cast = $state.raw<CastStatus>(data.cast);
	let voices = $state.raw<readonly QwenVoice[]>([]);
	let favorites = $state.raw<readonly string[]>([]);
	let problem = $state<string | null>(null);
	const POLL_MS = 2000;

	const everyoneElse = $derived(
		data.voice.dialogueVoice ? voiceName(data.voice.dialogueVoice) : voiceName(data.voice.voice)
	);

	onMount(() => {
		api
			.status()
			.then(({ qwen, favorites: saved }) => {
				favorites = saved;
				voices = qwen.voices;
				problem = qwen.error;
			})
			.catch(() => (problem = 'Check the connection and try again.'));
		const timer = setInterval(async () => {
			if (cast.state !== 'scanning' || document.visibilityState !== 'visible') return;
			cast = await api.cast(data.book.id).catch(() => cast);
		}, POLL_MS);
		return () => clearInterval(timer);
	});

	async function find() {
		try {
			cast = await api.findCast(data.book.id);
		} catch (error) {
			cast = {
				state: 'none',
				problem: error instanceof Error ? error.message : 'Check the connection and try again.'
			};
		}
	}

	function put(id: number, voice: Character['voice']) {
		if (cast.state !== 'ready') return;
		cast = {
			...cast,
			characters: cast.characters.map((entry) => (entry.id === id ? { ...entry, voice } : entry))
		};
	}

	/** Saved at once, and put back if that fails. */
	async function choose({ id, voice: before }: Character, value: string) {
		const voice = voices.find((entry) => entry.id === value)?.id ?? null;
		put(id, voice);
		try {
			await api.castVoice(data.book.id, id, voice);
		} catch (error) {
			put(id, before);
			const reason = error instanceof Error ? ` ${error.message}` : '';
			toasts.show(`The voice couldn\u2019t be saved.${reason}`, { problem: true });
		}
	}

	const title = (name: string | null) =>
		name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Unnamed speaker';
	const lines = (count: number) => (count === 1 ? '1 line' : `${count.toLocaleString()} lines`);
</script>

<svelte:head>
	<title>Cast of {data.book.title} &middot; Readhouse</title>
</svelte:head>

<main class="cast">
	<header>
		<h1>Cast</h1>
		<Button href={resolve('/book/[id=uuid]', { id: data.book.id })} icon="back">Book</Button>
	</header>
	<p class="book">{data.book.title} <Badge>Experimental</Badge></p>

	{#if cast.state === 'ready'}
		<p class="note">
			Give the main characters a voice. Everyone else, and every line Readhouse isn&rsquo;t sure
			about, is read by <strong>{everyoneElse}</strong>. If somebody is listed under two names, give
			both the same voice.
		</p>
		{#if data.prepared}
			<p class="note">
				This book&rsquo;s audiobook keeps the voices it was made with. Make it again to use these.
			</p>
		{/if}
		{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
		{#if voices.length}
			<CompareVoices {voices} settings={data.voice} bind:favorites />
		{/if}
		{#each cast.characters as character (character.id)}
			<Select
				id={`character-${character.id}`}
				label={title(character.name)}
				hint={`${lines(character.lines)}. ${character.sample}`}
				disabled={!voices.length}
				bind:value={() => character.voice ?? '', (value) => void choose(character, value)}
			>
				<option value="">Dialogue voice</option>
				<VoiceOptions {voices} {favorites} chosen={character.voice} />
			</Select>
		{/each}
	{:else}
		<p class="note">
			Readhouse can work out who says each line, so every character can have a voice. It takes a
			minute or two for a novel and happens once. Expect some lines in the wrong voice.
		</p>
		{#if cast.state === 'scanning'}
			<p class="state" role="status"><Spinner /> Finding the characters</p>
		{:else}
			{#if cast.problem}<p class="problem" role="alert">{cast.problem}</p>{/if}
			<div><Button variant="primary" onclick={find}>Find the characters</Button></div>
		{/if}
	{/if}
</main>

<style>
	.cast {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-4);
		max-width: calc(var(--measure) + 2 * var(--page-inset));
		margin: auto;
		padding: var(--safe-top) var(--page-inset) calc(var(--space-7) + var(--safe-bottom));
		overflow-wrap: anywhere;
	}

	.cast:has(+ :global([data-mini-player])) {
		padding-bottom: calc(var(--player-height) + var(--safe-bottom));
	}

	.cast:has(+ :global([data-mini-player])) :global(:focus) {
		scroll-margin-bottom: calc(var(--player-height) + var(--safe-bottom));
	}

	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding-block: var(--space-4);
		border-bottom: var(--border-double) double var(--color-rule);
	}

	h1 {
		font-weight: var(--weight-display);
		line-height: var(--leading-tight);
		letter-spacing: var(--tracking-title);
	}

	.book {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
		font-size: var(--text-reading);
	}

	.note {
		color: var(--color-ink-muted);
	}

	.state {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.problem {
		color: var(--color-danger);
	}
</style>
