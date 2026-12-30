<script lang="ts">
	import { onDestroy } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { api } from '#lib/client/api.js';
	import { voiceName, type VoiceSettings } from '#lib/settings.js';
	import type { QwenVoice } from '#lib/status.js';
	import { MAX_SAMPLE_CHARS, SAMPLES } from '#lib/voice-samples.js';
	import Button from '#lib/ui/Button.svelte';
	import ListRow from '#lib/ui/ListRow.svelte';
	import Select from '#lib/ui/Select.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import TextField from '#lib/ui/TextField.svelte';
	import { VoicePreview } from './voice-preview.svelte.js';

	let {
		voices,
		settings,
		favorites = $bindable(),
		onopen
	}: {
		readonly voices: readonly QwenVoice[];
		readonly settings: VoiceSettings;
		favorites: readonly string[];
		readonly onopen?: () => void;
	} = $props();

	let open = $state(false);
	let sentence = $derived(SAMPLES[settings.language]);
	let group = $state('added');
	let saving = $state(false);
	let problem = $state('');
	const added = $derived(voices.filter(({ model }) => model !== 'CustomVoice'));
	const starred = $derived(voices.filter(({ id }) => favorites.includes(id)));
	const list = $derived(group === 'added' ? added : group === 'favorites' ? starred : voices);
	const player = new VoicePreview((message) => (problem = message));
	const current = $derived(player.current);
	// Replays use the exact same take until the sentence changes or the sheet closes.
	const clips = new SvelteMap<string, Blob>();

	function reset() {
		player.stop();
		clips.clear();
		problem = '';
	}

	onDestroy(reset);

	function setOpen(value: boolean) {
		open = value;
		if (!open) return reset();
		onopen?.();
		group = added.length ? 'added' : 'all';
	}

	function play(ids: readonly string[]) {
		problem = '';
		player.play(ids, settings, sentence.trim(), clips);
	}

	async function favorite(id: string) {
		saving = true;
		problem = '';
		try {
			favorites = await api.setFavorite(id, !favorites.includes(id));
			if (group === 'favorites') player.stop();
		} catch (error) {
			problem = error instanceof Error ? error.message : 'Couldn’t save favorites.';
		} finally {
			saving = false;
		}
	}
</script>

<div class="compare">
	<Button variant="outline" aria-haspopup="dialog" onclick={() => setOpen(true)}
		>Compare voices</Button
	>
	{#if starred.length}<span
			>★ {starred.length} {starred.length === 1 ? 'favorite' : 'favorites'}</span
		>{/if}
</div>

<Sheet title="Compare voices" prominent contained bind:open={() => open, setOpen}>
	{#if open}
		<TextField
			id="voice-sample"
			label="Test sentence"
			multiline
			rows={3}
			maxlength={MAX_SAMPLE_CHARS}
			bind:value={sentence}
			oninput={reset}
		/>
		<div class="controls">
			<Select
				id="voice-group"
				label="Voices to compare"
				hideLabel
				bind:value={
					() => group,
					(value) => {
						player.stop();
						group = value;
						problem = '';
					}
				}
			>
				{#if added.length}<option value="added">Added voices ({added.length})</option>{/if}
				<option value="favorites">Favorites ({starred.length})</option>
				<option value="all">All voices ({voices.length})</option>
			</Select>
			{#if current}
				<Button variant="primary" icon="stop" onclick={() => player.stop()}>Stop</Button>
				{#if current.position < current.total}
					<Button icon="next" aria-label="Next voice" onclick={() => player.next()} />
				{/if}
			{:else}
				<Button
					variant="primary"
					icon="play"
					disabled={!sentence.trim() || !list.length}
					onclick={() => play(list.map(({ id }) => id))}>Play all</Button
				>
			{/if}
		</div>
		<p role="status" class:problem>
			{#if problem}
				{problem}
			{:else if current}
				{#if player.loading}<Spinner /> Preparing{:else}Playing{/if}
				{voiceName(current.id)}
				{#if current.total > 1}
					· {current.position} of {current.total}{/if}
			{:else if !list.length}
				Star a voice in All voices to add it here.
			{:else if !sentence.trim()}
				Enter a sentence to hear it read aloud.
			{:else}
				Play a voice or star it to save a favorite.
			{/if}
		</p>
		{#key group}
			<ul aria-label="Voice samples">
				{#each list as voice (voice.id)}
					{@const name = voiceName(voice.id)}
					{@const kind =
						voice.model === 'Base'
							? 'Cloned'
							: voice.model === 'CustomVoice'
								? 'Built-in'
								: 'Trained'}
					{@const active = current?.id === voice.id}
					<li
						{@attach (row) => {
							if (active) row.scrollIntoView({ block: 'nearest' });
						}}
					>
						<ListRow
							title={name}
							icon="play"
							current={active}
							meta={kind}
							aria-label={`${active ? 'Stop' : 'Play'} ${name} ${kind}`}
							disabled={!sentence.trim()}
							onclick={() => (active ? player.stop() : play([voice.id]))}
						/>
						<Button
							icon="star"
							aria-label={`Favorite ${name} ${kind}`}
							aria-pressed={favorites.includes(voice.id)}
							disabled={saving}
							onclick={() => favorite(voice.id)}
						/>
					</li>
				{/each}
			</ul>
		{/key}
	{/if}
</Sheet>

<style>
	.compare,
	.controls,
	li {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.compare {
		flex-wrap: wrap;
		gap: var(--space-3);
	}

	.compare,
	p {
		font: var(--text-control-small) / var(--leading-ui) var(--font-controls);
		color: var(--color-ink-muted);
	}

	.controls {
		margin-block: var(--space-3) var(--space-2);
	}

	.controls :global(.field) {
		min-width: 0;
		grid-template-columns: minmax(0, 1fr);
	}

	.controls :global(.button) {
		flex: none;
		padding-inline: var(--space-2);
	}

	@media (max-width: 23rem) {
		.controls {
			gap: var(--space-1);
		}

		.controls :global(.primary .icon) {
			display: none;
		}
	}

	@media (max-height: 28rem) {
		.controls {
			margin-block: var(--space-1);
		}

		:global(#voice-sample) {
			height: calc(1lh + var(--space-5));
		}
	}

	p {
		overflow-wrap: anywhere;
		padding-bottom: var(--space-2);
	}

	.problem {
		color: var(--color-danger);
	}

	ul {
		overflow-y: auto;
		overscroll-behavior: contain;
		min-height: var(--tap-min);
		border-top: var(--border-thin) solid var(--color-rule);
		font-family: var(--font-reading);
	}

	li {
		border-bottom: var(--border-thin) solid var(--color-rule-soft);
	}

	li :global([aria-pressed='true'] svg) {
		color: var(--color-accent);
		fill: currentColor;
	}
</style>
