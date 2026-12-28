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
	import { LANGUAGES, NARRATOR_AVAILABLE, type VoiceSettings } from '#lib/settings.js';
	import { PASSAGE_MAX_CHARS, PASSAGE_MIN_CHARS, speechSeconds } from '#lib/text/passages.js';
	import type { EngineSummary, ServerStatus } from '#lib/status.js';
	import { session } from '#lib/reader/session.svelte.js';
	import Badge from '#lib/ui/Badge.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Checkbox from '#lib/ui/Checkbox.svelte';
	import Confirm from '#lib/ui/Confirm.svelte';
	import Select from '#lib/ui/Select.svelte';
	import Slider from '#lib/ui/Slider.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { toasts } from '#lib/ui/toasts.svelte.js';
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

	const engine = $derived(status?.alltalk.engine ?? null);
	/** The model AllTalk is loading, while it does. */
	let loadingModel = $state<string | null>(null);
	let previewing = $state<string | null>(null);

	/** Shows AllTalk's engine as it reports it after a change. */
	function showEngine(next: EngineSummary) {
		if (status) status = { ...status, alltalk: { ...status.alltalk, engine: next } };
	}

	async function chooseModel(model: string) {
		if (!engine || model === engine.model) return;
		loadingModel = model;
		try {
			showEngine(await api.loadModel(model));
			toasts.show(`AllTalk is using ${model}.`);
		} catch (error) {
			const reason = error instanceof Error ? ` ${error.message}` : '';
			toasts.show(`The model wasn\u2019t changed.${reason}`, { problem: true });
		} finally {
			loadingModel = null;
		}
	}

	async function setMode(modes: { lowVram?: boolean; deepSpeed?: boolean }) {
		try {
			showEngine(await api.setModes(modes));
		} catch (error) {
			const reason = error instanceof Error ? ` ${error.message}` : '';
			toasts.show(`AllTalk didn\u2019t change.${reason}`, { problem: true });
			// Show AllTalk's real state again.
			api
				.status()
				.then((result) => (status = result))
				.catch(() => undefined);
		}
	}

	/** Plays a short sample of a voice; the book pauses meanwhile. */
	async function preview(name: string, rvcVoice: string, rvcPitch: number) {
		previewing = name;
		// iOS only lets audio start inside the tap, and the sample takes seconds to make: start a
		// silent clip now, so the same element may play the sample when it arrives.
		const audio = new Audio('/silence.wav');
		audio.play().catch(() => undefined);
		try {
			session.player?.pause();
			const url = URL.createObjectURL(await api.previewVoice(name, rvcVoice, rvcPitch));
			audio.src = url;
			const done = () => URL.revokeObjectURL(url);
			audio.addEventListener('ended', done, { once: true });
			audio.addEventListener('error', done, { once: true });
			await audio.play();
		} catch (error) {
			const reason = error instanceof Error ? ` ${error.message}` : '';
			toasts.show(`The voice couldn\u2019t be previewed.${reason}`, { problem: true });
		} finally {
			previewing = null;
		}
	}
	const voices = $derived(status?.alltalk.voices ?? []);
	const rvcVoices = $derived(status?.alltalk.rvcVoices ?? []);

	onMount(() => {
		buffer = readBuffer();
		canSave = offlineAvailable();
		if (canSave) void refreshStorage();
		const controller = new AbortController();
		void checkStatus(controller.signal);
		return () => controller.abort();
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
		ar: 'Arabic',
		cs: 'Czech',
		de: 'German',
		es: 'Spanish',
		fr: 'French',
		hi: 'Hindi',
		hu: 'Hungarian',
		it: 'Italian',
		ja: 'Japanese',
		ko: 'Korean',
		nl: 'Dutch',
		pl: 'Polish',
		pt: 'Portuguese',
		ru: 'Russian',
		tr: 'Turkish',
		'zh-cn': 'Chinese'
	};

	function voiceLabel(file: string): string {
		return file.replace(/\.(wav|mp3|flac)$/i, '').replace(/[_-]+/g, ' ');
	}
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
		<a href="#alltalk">AllTalk</a>
	</nav>

	<section id="reading" aria-labelledby="appearance-heading">
		{@render heading('appearance-heading', 'Reading', 'This device')}
		<ReadingPreferences />
	</section>

	<form id="voice-settings" onsubmit={save} aria-labelledby="voice-heading">
		{@render heading('voice-heading', 'Voice & language', 'All devices')}

		{#if statusError || status?.alltalk.reachable === false}
			<p class="problem">Voice previews are unavailable. <a href="#alltalk">Check AllTalk</a></p>
		{/if}
		{@render voicePicker('voice', voice.rvcVoice, voice.rvcPitch)}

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
			Shorter passages start sooner. Longer ones sound smoother. AllTalk groups short lines of
			dialogue and splits long paragraphs.
		</p>

		{#if NARRATOR_AVAILABLE}
			<Checkbox
				id="narrator"
				label="Narrator"
				hint="A second voice reads everything outside of quotes, so dialogue stands out. It often doesn't work well yet: AllTalk can mix up the voices or skip text, so leave it off unless it sounds right with your voices."
				bind:checked={voice.narratorEnabled}
			>
				{#snippet badge()}<Badge>Experimental</Badge>{/snippet}
			</Checkbox>

			{#if voice.narratorEnabled}
				{@render voicePicker('narratorVoice', voice.rvcNarratorVoice, voice.rvcNarratorPitch)}
				<Select id="unquoted" label="Text outside quotes is read by" bind:value={voice.unquotedIs}>
					<option value="narrator">the narrator</option>
					<option value="character">the main voice</option>
					<option value="silent">nobody (skip it)</option>
				</Select>
			{/if}
		{/if}

		{#if engine?.capabilities.temperature || engine?.capabilities.repetitionPenalty || engine?.capabilities.pitch || rvcVoices.length > 1}
			<details class="advanced">
				<summary>Advanced</summary>
				{#if engine?.capabilities.temperature}
					<Slider
						id="temperature"
						label="Expressiveness (temperature)"
						min="0.1"
						max="1"
						step="0.05"
						bind:value={() => voice.temperature ?? 0.75, (next) => (voice.temperature = next)}
					>
						{#snippet after()}
							{voice.temperature === null ? 'AllTalk\u2019s default' : voice.temperature.toFixed(2)}
							<Button variant="text" onclick={() => (voice.temperature = null)}>Reset</Button>
						{/snippet}
					</Slider>
				{/if}
				{#if engine?.capabilities.pitch}
					<Slider id="pitch" label="Pitch" min="-10" max="10" step="1" bind:value={voice.pitch}>
						{#snippet after()}{voice.pitch === 0 ? 'AllTalk\u2019s default' : voice.pitch}{/snippet}
					</Slider>
				{/if}
				{#if engine?.capabilities.repetitionPenalty}
					<Slider
						id="repetition-penalty"
						label="Fewer repeated words (repetition penalty)"
						min="1"
						max="20"
						step="0.5"
						bind:value={
							() => voice.repetitionPenalty ?? 10, (next) => (voice.repetitionPenalty = next)
						}
					>
						{#snippet after()}
							{voice.repetitionPenalty === null
								? 'AllTalk\u2019s default'
								: voice.repetitionPenalty.toFixed(1)}
							<Button variant="text" onclick={() => (voice.repetitionPenalty = null)}>Reset</Button>
						{/snippet}
					</Slider>
				{/if}
				{#if rvcVoices.length > 1}
					<Select id="rvc-voice" label="Voice conversion (RVC)" bind:value={voice.rvcVoice}>
						{#each rvcVoices as name (name)}
							<option value={name}>{name === 'Disabled' ? 'Off' : name}</option>
						{/each}
					</Select>
					{#if voice.rvcVoice !== 'Disabled'}
						<Slider
							id="rvc-pitch"
							label={`Voice conversion pitch (${voice.rvcPitch})`}
							min="-24"
							max="24"
							step="1"
							bind:value={voice.rvcPitch}
						/>
					{/if}
					{#if NARRATOR_AVAILABLE && voice.narratorEnabled}
						<Select
							id="rvc-narrator"
							label="Narrator voice conversion (RVC)"
							bind:value={voice.rvcNarratorVoice}
						>
							{#each rvcVoices as name (name)}
								<option value={name}>{name === 'Disabled' ? 'Off' : name}</option>
							{/each}
						</Select>
						{#if voice.rvcNarratorVoice !== 'Disabled'}
							<Slider
								id="rvc-narrator-pitch"
								label={`Narrator voice conversion pitch (${voice.rvcNarratorPitch})`}
								min="-24"
								max="24"
								step="1"
								bind:value={voice.rvcNarratorPitch}
							/>
						{/if}
					{/if}
				{/if}
			</details>
		{/if}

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

	<section id="alltalk" aria-labelledby="server-heading">
		{@render heading('server-heading', 'AllTalk', 'All devices')}
		{#if status?.alltalk.reachable}
			<p class="state ok">
				{status.alltalk.ready
					? 'Connected'
					: 'Connected, still loading its voice engine'}{#if engine?.model}
					&nbsp;&middot; {engine.model}{/if}
			</p>
		{:else if status || statusError}
			<p class="state problem">
				Readhouse can&rsquo;t reach AllTalk. Check that it&rsquo;s running and that
				<code>ALLTALK_URL</code> points at it.
			</p>
			<Button variant="outline" onclick={() => checkStatus()}>Retry connection</Button>
		{:else}
			<p class="state"><Spinner /> Checking AllTalk</p>
		{/if}
		{#if engine && engine.models.length > 1}
			<Select
				id="model"
				label="Model"
				value={loadingModel ?? engine.model ?? ''}
				disabled={loadingModel !== null}
				onchange={(event) => chooseModel(event.currentTarget.value)}
			>
				{#each engine.models as model (model)}
					<option value={model}>{model}</option>
				{/each}
			</Select>
			{#if loadingModel}
				<p class="state" role="status"><Spinner /> AllTalk is loading {loadingModel}</p>
			{:else}
				<p class="note">
					Changing the model takes effect immediately on all devices. Previous audio is kept.
				</p>
			{/if}
		{/if}
		{#if engine && (engine.lowVram.capable || (engine.deepSpeed.capable && engine.deepSpeed.available))}
			<details class="advanced">
				<summary>Advanced</summary>
				{#if engine.lowVram.capable}
					<Checkbox
						id="low-vram"
						label="Low VRAM mode"
						hint="Use system memory when the graphics card has little room. Each passage starts a little later."
						checked={engine.lowVram.enabled}
						onchange={(event) => setMode({ lowVram: event.currentTarget.checked })}
					/>
				{/if}
				{#if engine.deepSpeed.capable && engine.deepSpeed.available}
					<Checkbox
						id="deepspeed"
						label="DeepSpeed"
						hint="Faster speech on NVIDIA cards with DeepSpeed installed."
						checked={engine.deepSpeed.enabled}
						onchange={(event) => setMode({ deepSpeed: event.currentTarget.checked })}
					/>
				{/if}
			</details>
		{/if}
		<p class="note">Cancel unfinished audio for passages you no longer need.</p>
		<Button
			variant="outline"
			onclick={async () => {
				try {
					await api.stopSpeech();
					toasts.show('AllTalk stopped preparing audio.');
				} catch (error) {
					const reason = error instanceof Error ? ` ${error.message}` : '';
					toasts.show(`AllTalk couldn\u2019t be stopped.${reason}`, { problem: true });
				}
			}}>Stop preparing audio</Button
		>
	</section>
</main>

{#snippet heading(id: string, title: string, scope: string)}
	<div class="heading">
		<h2 {id}>{title}</h2>
		<span class="leader"></span>
		<span>{scope}</span>
	</div>
{/snippet}

<!-- Keep preview beside its voice so changing the selection doesn't move Save. -->
{#snippet voicePicker(key: 'voice' | 'narratorVoice', rvcVoice: string, rvcPitch: number)}
	{@const name = voice[key]}
	<div class="voice-picker">
		<Select
			id={key === 'voice' ? 'voice' : 'narrator-voice'}
			label={key === 'voice' ? 'Voice' : 'Narrator voice'}
			bind:value={voice[key]}
			disabled={!status && !statusError}
		>
			<option value="">AllTalk&rsquo;s default</option>
			{#if name && !voices.includes(name)}
				<option value={name}>{voiceLabel(name)}</option>
			{/if}
			{#each voices as file (file)}
				<option value={file}>{voiceLabel(file)}</option>
			{/each}
		</Select>
		{#if name && voices.includes(name)}
			{@const action = previewing === name ? 'Preparing\u2026' : 'Hear this voice'}
			<Button
				variant="outline"
				icon={previewing === name ? undefined : 'play'}
				aria-label={action}
				title={action}
				disabled={previewing !== null}
				onclick={() => preview(name, rvcVoice, rvcPitch)}
			>
				{#if previewing === name}<Spinner />{/if}
				<span>{action}</span>
			</Button>
		{/if}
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
