<script lang="ts">
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';
	import { api } from '#lib/client/api.js';
	import {
		clearOfflineData,
		offlineAvailable,
		storageUse,
		type StorageUse
	} from '#lib/client/offline.js';
	import {
		AHEAD_MAX,
		AHEAD_MIN,
		DEFAULT_BUFFER,
		readBuffer,
		writeBuffer,
		type BufferSettings
	} from '#lib/reader/buffer.js';
	import { acceptsDirections, LANGUAGES, MODES, type VoiceSettings } from '#lib/settings.js';
	import { PASSAGE_MAX_CHARS, PASSAGE_MIN_CHARS, speechSeconds } from '#lib/text/passages.js';
	import type { ServerStatus } from '#lib/status.js';
	import { session } from '#lib/reader/session.svelte.js';
	import TextField from '#lib/ui/TextField.svelte';
	import Badge from '#lib/ui/Badge.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Confirm from '#lib/ui/Confirm.svelte';
	import Radio from '#lib/ui/Radio.svelte';
	import Select from '#lib/ui/Select.svelte';
	import Slider from '#lib/ui/Slider.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { toasts } from '#lib/ui/toasts.svelte.js';
	import VoiceOptions from '#lib/reader/VoiceOptions.svelte';
	import ReadingPreferences from './ReadingPreferences.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// A working copy of the saved settings; saved explicitly.
	// svelte-ignore state_referenced_locally
	const voice = $state<VoiceSettings>({ ...data.voice });
	let status = $state<ServerStatus | null>(null);
	let statusError = $state(false);
	let saving = $state(false);
	let lastSave = $state<VoiceSettings | null>(null);
	const changed = $derived.by(() => {
		const baseline = lastSave ?? data.voice;
		return (Object.keys(baseline) as (keyof VoiceSettings)[]).some(
			(key) => voice[key] !== baseline[key]
		);
	});
	let problem = $state<string | null>(null);
	let buffer = $state<BufferSettings>(DEFAULT_BUFFER);
	let canSave = $state(false);
	let storage = $state<StorageUse | null>(null);
	let clearOpen = $state(false);

	function megabytes(bytes: number | null): string {
		return bytes === null ? '?' : `${Math.round(bytes / 1024 / 1024).toLocaleString()} MB`;
	}

	async function refreshStorage() {
		storage = await storageUse();
	}

	const voices = $derived(status?.qwen.voices ?? []);
	const profile = $derived(voices.find(({ id }) => id === voice.voice));
	const MODE_NAMES: Record<VoiceSettings['mode'], string> = {
		single: 'One voice',
		dialogue: 'Narrator and dialogue',
		cast: 'Full cast'
	};
	const isVoice = (id: string | null): id is VoiceSettings['voice'] =>
		voices.some((entry) => entry.id === id);
	const dialogueMissing = $derived(
		!!status && !!voice.dialogueVoice && !isVoice(voice.dialogueVoice)
	);
	let previewing = $state<string | null>(null);
	let stopPreview = () => {};

	function chooseVoice(id: string) {
		stopPreview();
		voice.voice = id;
		if (!acceptsDirections(id)) voice.instructions = '';
	}

	async function preview(id: VoiceSettings['voice']) {
		stopPreview();
		const controller = new AbortController();
		// Start within the tap so iOS also permits the generated audio to play.
		const audio = new Audio('/silence.wav');
		let url: string | undefined;
		stopPreview = () => {
			controller.abort();
			audio.pause();
			if (url) URL.revokeObjectURL(url);
			previewing = null;
		};
		previewing = id;
		session.player?.pause();
		audio.play().catch(() => undefined);
		try {
			const blob = await api.previewVoice(
				// Directions are written for the narrator.
				{ ...voice, voice: id, instructions: id === voice.voice ? voice.instructions : '' },
				controller.signal
			);
			if (controller.signal.aborted) return;
			url = URL.createObjectURL(blob);
			audio.src = url;
			audio.addEventListener('ended', stopPreview, { once: true });
			audio.addEventListener('error', stopPreview, { once: true });
			await audio.play();
		} catch (error) {
			if (controller.signal.aborted) return;
			stopPreview();
			const reason = error instanceof Error ? ' ' + error.message : '';
			toasts.show('The voice couldn\u2019t be previewed.' + reason, { problem: true });
		} finally {
			if (!controller.signal.aborted) previewing = null;
		}
	}

	onMount(() => {
		buffer = readBuffer();
		canSave = offlineAvailable();
		if (canSave) void refreshStorage();
		const controller = new AbortController();
		void checkStatus(controller.signal);
		return () => {
			controller.abort();
			stopPreview();
		};
	});

	async function checkStatus(signal?: AbortSignal) {
		status = null;
		statusError = false;
		try {
			status = await api.status(signal);
		} catch {
			statusError = true;
		}
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		saving = true;
		problem = null;
		try {
			lastSave = await api.saveVoice(voice);
		} catch (error) {
			problem = error instanceof Error ? error.message : 'Could not save.';
		} finally {
			saving = false;
		}
	}

	const LANGUAGE_NAMES: Record<string, string> = {
		auto: 'Detect automatically',
		en: 'English',
		de: 'German',
		es: 'Spanish',
		fr: 'French',
		it: 'Italian',
		ja: 'Japanese',
		ko: 'Korean',
		pt: 'Portuguese',
		ru: 'Russian',
		'zh-cn': 'Chinese'
	};
</script>

<svelte:head>
	<title>Settings &middot; Readhouse</title>
</svelte:head>

<main class="settings">
	<header>
		<h1>Settings</h1>
		<Button href={resolve('/')} icon="back">Library</Button>
	</header>

	<nav aria-label="Settings sections">
		<a href="#reading">Reading</a><span class="leader"></span>
		<a href="#voice-settings">Voice</a><span class="leader"></span>
		<a href="#playback">Playback</a><span class="leader"></span>
		<a href="#qwen">Qwen3-TTS</a>
	</nav>

	<section id="reading" aria-labelledby="appearance-heading">
		{@render heading('appearance-heading', 'Reading', 'This device')}
		<ReadingPreferences />
	</section>

	<form id="voice-settings" onsubmit={save} aria-labelledby="voice-heading">
		{@render heading('voice-heading', 'Voice & language', 'All devices')}

		{#if statusError || status?.qwen.error}
			<p class="problem">Voice previews are unavailable. <a href="#qwen">Check Qwen3-TTS</a></p>
		{:else if status && !profile}
			<p class="problem">This voice is missing. Choose another voice or restore its recording.</p>
		{/if}
		<div class="voice-picker">
			<Select
				id="voice"
				label="Voice"
				bind:value={() => voice.voice, chooseVoice}
				disabled={!voices.length}
			>
				<VoiceOptions {voices} chosen={voice.voice} />
			</Select>
			{#if profile}{@render hear(profile.id, 'Hear this voice')}{/if}
		</div>
		{#if profile}
			<p class="note" aria-live="polite">
				Model <strong>{profile.model}</strong> &middot;
				{#if profile.id.startsWith('trained:')}
					This voice uses its own trained checkpoint.
				{:else if profile.id.startsWith('clone:')}
					Cloned voices share this model. Each uses its own recording and transcript.
				{:else}
					Selected automatically for built-in voices.
				{/if}
			</p>
		{/if}
		{#if acceptsDirections(voice.voice)}
			<TextField
				id="instructions"
				label="Reading style"
				multiline
				rows={2}
				maxlength={500}
				placeholder="Read warmly, with a gentle pace and small pauses between sentences."
				hint="Optional directions for the built-in CustomVoice narrators."
				bind:value={voice.instructions}
			/>
		{/if}

		<fieldset>
			<legend>Who reads</legend>
			{#each MODES as mode (mode)}
				<Radio
					name="mode"
					value={mode}
					label={MODE_NAMES[mode]}
					checked={voice.mode === mode}
					onchange={() => (voice.mode = mode)}
				>
					{#snippet badge()}{#if mode !== 'single'}<Badge>Experimental</Badge>{/if}{/snippet}
				</Radio>
			{/each}
		</fieldset>
		{#if voice.mode !== 'single'}
			<p class="note">
				{#if voice.mode === 'cast'}
					Readhouse works out who says each line, then you give the main characters a voice under
					<strong>Choose the cast</strong> in each book&rsquo;s Contents. It makes mistakes: expect some
					lines in another character&rsquo;s voice. The dialogue voice reads everyone else, and every
					line it isn&rsquo;t sure about.
				{:else}
					Every character shares the dialogue voice.
				{/if}
				Dialogue is found by its double quotation marks, so a book without them stays in one voice, and
				a quotation can sometimes be read by the wrong one. Changing voice makes shorter clips, which
				take longer to prepare.
			</p>
			<div class="voice-picker">
				<Select
					id="dialogue-voice"
					label="Dialogue voice"
					bind:value={
						() => voice.dialogueVoice ?? '', (id) => (voice.dialogueVoice = isVoice(id) ? id : null)
					}
					disabled={!voices.length}
				>
					<option value="">Same as the narrator</option>
					<VoiceOptions {voices} chosen={voice.dialogueVoice} />
				</Select>
				{#if isVoice(voice.dialogueVoice)}
					{@render hear(voice.dialogueVoice, 'Hear the dialogue voice')}
				{/if}
			</div>
			{#if dialogueMissing}
				<p class="problem">
					The dialogue voice is missing. Choose another voice or restore its recording.
				</p>
			{/if}
		{/if}

		<Select id="language" label="Language" bind:value={voice.language}>
			{#each LANGUAGES as code (code)}
				<option value={code}>{LANGUAGE_NAMES[code] ?? code}</option>
			{/each}
		</Select>

		<Slider
			id="passage-length"
			label="Passage length"
			min={PASSAGE_MIN_CHARS}
			max={PASSAGE_MAX_CHARS}
			step="5"
			bind:value={voice.passageChars}
		>
			{#snippet after()}{`Up to ${voice.passageChars} characters, about ${speechSeconds(voice.passageChars)} s of speech`}{/snippet}
		</Slider>
		<p class="note">
			Shorter passages start sooner. Longer ones sound smoother. Readhouse groups short lines of
			dialogue and splits long paragraphs.
		</p>

		<details class="advanced">
			<summary>Advanced</summary>
			<Slider
				id="temperature"
				label="Expressiveness (temperature)"
				min="0.1"
				max="1"
				step="0.05"
				bind:value={() => voice.temperature ?? 0.9, (next) => (voice.temperature = next)}
			>
				{#snippet after()}
					{voice.temperature?.toFixed(2) ?? 'Model default'}
					<Button variant="text" onclick={() => (voice.temperature = null)}>Reset</Button>
				{/snippet}
			</Slider>
			<Slider
				id="repetition-penalty"
				label="Repetition penalty"
				min="1"
				max="2"
				step="0.05"
				bind:value={
					() => voice.repetitionPenalty ?? 1.05, (next) => (voice.repetitionPenalty = next)
				}
			>
				{#snippet after()}
					{voice.repetitionPenalty?.toFixed(2) ?? 'Model default'}
					<Button variant="text" onclick={() => (voice.repetitionPenalty = null)}>Reset</Button>
				{/snippet}
			</Slider>
		</details>

		<p class="note">
			New passages use the saved voice. You can switch back to audio you’ve already prepared.
		</p>
		<div class="actions">
			<Button type="submit" variant="primary" disabled={saving}>Save voice</Button>
			{#if problem}
				<span class="problem" role="alert">{problem}</span>
			{:else}
				<span role="status"
					>{saving ? 'Saving…' : changed ? 'Unsaved changes' : lastSave ? 'Saved.' : ''}</span
				>
			{/if}
		</div>
	</form>

	<section id="playback" aria-labelledby="playback-heading">
		{@render heading('playback-heading', 'Playback', 'This device')}
		<div class="buffer">
			<h3>Preparing audio</h3>
			<p class="note">
				Prepare more passages if the voice pauses often. Choose fewer if you tend to skip around.
			</p>
			<Slider
				id="buffer-ahead"
				label="Prepare ahead"
				min={AHEAD_MIN}
				max={AHEAD_MAX}
				step="1"
				bind:value={() => buffer.ahead, (ahead) => (buffer = writeBuffer({ ...buffer, ahead }))}
			>
				{#snippet after()}{`${buffer.ahead} ${buffer.ahead === 1 ? 'passage' : 'passages'}, about ${speechSeconds(buffer.ahead * voice.passageChars)} s`}{/snippet}
			</Slider>
			<Slider
				id="buffer-before"
				label="Before playing, have ready"
				min="0"
				max={buffer.ahead}
				step="1"
				bind:value={() => buffer.before, (before) => (buffer = writeBuffer({ ...buffer, before }))}
			>
				{#snippet after()}
					{buffer.before === 0
						? 'Start at once'
						: `${buffer.before} more ${buffer.before === 1 ? 'passage' : 'passages'}`}
				{/snippet}
			</Slider>
			<p class="note">Waiting a little longer at the start can reduce pauses as you listen.</p>
		</div>
		<div class="storage">
			<h3>Offline listening</h3>
			{#if canSave}
				<p class="note">
					Save chapters from a book&rsquo;s Contents to listen without a connection. Readhouse uses
					{megabytes(storage?.usedBytes ?? null)} on this device{#if storage?.persisted}, kept safe
						from automatic clean-up{/if}.
				</p>
				<Button variant="danger" onclick={() => (clearOpen = true)}>Remove offline copies</Button>
				<Confirm
					bind:open={clearOpen}
					title="Remove offline copies?"
					confirmLabel="Remove copies"
					cancelLabel="Keep copies"
					onconfirm={async () => {
						try {
							await clearOfflineData();
							await refreshStorage();
							toasts.show('Offline copies removed from this device.');
						} catch {
							toasts.show('Couldn’t remove all offline copies. Please try again.', {
								problem: true
							});
						}
					}}
				>
					This removes saved chapters and audio from <strong>this device only</strong>. Your books
					and your place in each one stay in the library.
				</Confirm>
			{:else}
				<p class="note">
					Offline listening needs a secure connection. Open Readhouse over HTTPS, for example with
					<code>tailscale serve</code>, to save chapters on this device.
				</p>
			{/if}
		</div>
		{#if data.locked}
			<Button
				variant="outline"
				onclick={async () => {
					session.player?.pause();
					await session.player?.saved();
					await clearOfflineData();
					await api.lock();
					// Leave the document so the player, media controls and notices end here.
					window.location.replace(resolve('/unlock'));
				}}>Lock this device</Button
			>
		{/if}
	</section>

	<section id="qwen" aria-labelledby="server-heading">
		{@render heading('server-heading', 'Qwen3-TTS', 'All devices')}
		{#if status && !status.qwen.error}
			<p class="state">
				Connected &middot; 1.7B{#if profile}
					&middot; {profile.model}{/if}
			</p>
			<p class="note">
				For a cloned voice, place a clear recording and its matching transcript in the service’s
				voices folder, for example <code>River.wav</code> and <code>River.txt</code>. Restart
				Qwen3-TTS, then refresh the list.
			</p>
			<Button variant="outline" onclick={() => checkStatus()}>Refresh voices</Button>
		{:else if status || statusError}
			<p class="state problem">
				{status?.qwen.error ?? 'Readhouse couldn’t check Qwen3-TTS.'} Check <code>QWEN_URL</code> and
				retry.
			</p>
			<Button variant="outline" onclick={() => checkStatus()}>Retry connection</Button>
		{:else}
			<p class="state"><Spinner /> Checking Qwen3-TTS</p>
		{/if}
		<p class="note">Cancel unfinished audio for passages you no longer need.</p>
		<Button
			variant="outline"
			onclick={async () => {
				try {
					stopPreview();
					await api.stopSpeech();
					toasts.show('Qwen3-TTS stopped preparing audio.');
				} catch (error) {
					const reason = error instanceof Error ? ` ${error.message}` : '';
					toasts.show(`Qwen3-TTS couldn\u2019t be stopped.${reason}`, { problem: true });
				}
			}}>Stop preparing audio</Button
		>
	</section>
</main>

{#snippet hear(id: VoiceSettings['voice'], label: string)}
	{@const action = previewing === id ? 'Preparing…' : label}
	<Button
		variant="outline"
		icon={previewing === id ? undefined : 'play'}
		aria-label={action}
		title={action}
		disabled={previewing !== null}
		onclick={() => preview(id)}
	>
		{#if previewing === id}<Spinner />{/if}
		<span>{action}</span>
	</Button>
{/snippet}

{#snippet heading(id: string, title: string, scope: string)}
	<div class="heading">
		<h2 {id}>{title}</h2>
		<span class="leader"></span>
		<span>{scope}</span>
	</div>
{/snippet}

<style>
	.settings {
		container-type: inline-size;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
		max-width: calc(var(--measure) + 2 * var(--page-inset));
		margin: auto;
		padding: var(--safe-top) var(--page-inset) calc(var(--space-7) + var(--safe-bottom));
		overflow-wrap: anywhere;
	}

	.settings:has(+ :global([data-mini-player])) {
		padding-bottom: calc(var(--player-height) + var(--safe-bottom));
	}

	.settings:has(+ :global([data-mini-player])) :global(:focus) {
		scroll-margin-bottom: calc(var(--player-height) + var(--safe-bottom));
	}

	header,
	.heading,
	nav {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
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

	header :global(.button) {
		font-size: var(--text-control-small);
		padding: 0;
	}

	nav,
	.heading span,
	.actions {
		font-family: var(--font-controls);
		font-size: var(--text-control-small);
		font-weight: var(--weight-medium);
	}

	nav {
		border-bottom: var(--border-thin) solid var(--color-rule-soft);
		gap: var(--space-2);
	}

	nav a {
		display: grid;
		place-items: center;
		min-width: var(--tap-min);
		min-height: var(--tap-min);
		text-decoration: none;
	}

	nav a:is(:hover, :focus-visible) {
		text-decoration: underline;
	}

	.leader {
		flex: 1;
		height: var(--space-1);
		background-image: var(--section-leader);
		background-position: left center;
		background-size: var(--space-2) var(--space-1);
	}

	section,
	form,
	.buffer,
	.storage {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-3);
	}

	section,
	form {
		padding-block: var(--space-4) var(--space-5);
		font-family: var(--font-controls);
	}

	section:not(#reading),
	form {
		border-top: var(--border-double) double var(--color-rule);
	}

	section :global(.button),
	form :global(.button) {
		justify-self: start;
	}

	.heading {
		color: var(--color-ink-muted);
	}

	.heading span {
		white-space: nowrap;
	}

	h2,
	h3 {
		font-family: var(--font-reading);
		color: var(--color-ink);
		font-weight: var(--weight-medium);
	}

	h2 {
		font-style: italic;
		font-size: var(--text-xl);
	}

	h3 {
		font-size: var(--text-l);
	}

	.settings :global(.field > label),
	.settings :global(.check .label) {
		font-size: var(--text-m);
		letter-spacing: normal;
		font-weight: var(--weight-bold);
		text-transform: none;
	}

	.settings :global(.field) {
		grid-template-columns: minmax(0, 1fr);
	}

	.settings :global(.field select) {
		text-overflow: ellipsis;
	}

	fieldset {
		min-width: 0;
		margin: 0;
		padding: 0;
		border: none;
	}

	legend {
		padding: 0;
		font-weight: var(--weight-bold);
	}

	.voice-picker {
		display: flex;
		align-items: end;
		gap: var(--space-2);
		container-type: inline-size;
	}

	.voice-picker :global(.field) {
		min-width: 0;
	}

	.voice-picker :global(.button) {
		flex: none;
		min-width: var(--tap-min);
		padding-inline: var(--space-2);
	}

	@container (max-width: 24rem) {
		.voice-picker span {
			display: none;
		}
	}

	.settings :global(.after),
	.state {
		font-size: var(--text-control-small);
		font-variant-numeric: tabular-nums;
	}

	.note,
	.settings :global(.hint) {
		font-family: var(--font-reading);
		color: var(--color-ink-muted);
		font-size: var(--text-m);
	}

	.problem {
		color: var(--color-danger);
	}

	.advanced,
	.storage {
		border-top: var(--border-thin) solid var(--color-rule-soft);
	}

	.advanced[open] {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-3);
	}

	summary {
		min-height: var(--tap-min);
		padding: var(--space-3) 0;
		font-weight: var(--weight-medium);
		cursor: pointer;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
	}

	.storage {
		padding-top: var(--space-4);
	}

	code {
		font-size: var(--text-control-small);
	}

	@media (max-height: 46rem) and (max-width: 63.99rem) {
		header {
			padding-block: var(--space-1);
		}
	}

	@container (max-width: 20rem) {
		nav .leader {
			display: none;
		}
	}
	@container (max-width: 16rem) {
		nav {
			display: grid;
			grid-template-columns: 1fr 1fr;
			gap: 0;
			text-align: center;
		}
	}

	@media (min-width: 64rem) {
		header {
			grid-column: 1 / -1;
			padding-block: var(--space-5);
		}
		nav {
			display: none;
		}
		.settings {
			max-width: var(--content-max);
			grid-template-columns: repeat(2, minmax(0, 1fr));
			column-gap: var(--space-8);
		}

		section,
		form {
			padding-block: var(--space-5) var(--space-6);
			gap: var(--space-4);
		}

		form {
			border-top: none;
		}
	}
</style>
