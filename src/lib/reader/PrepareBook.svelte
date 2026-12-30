<script lang="ts">
	import { onMount } from 'svelte';
	import { api } from '#lib/client/api.js';
	import { voiceName } from '#lib/settings.js';
	import type { Preparation } from '#lib/library.js';
	import Button from '#lib/ui/Button.svelte';
	import Progress from '#lib/ui/Progress.svelte';
	import { toasts } from '#lib/ui/toasts.svelte.js';

	/**
	 * Preparing the whole book on the computer, so it plays even with Qwen3-TTS off: every passage
	 * made now with the library's voice settings and Qwen3-TTS's model, and kept.
	 */
	let { bookId, onchange }: { bookId: string; onchange: () => void } = $props();

	let status = $state<Preparation | null>(null);
	let loaded = $state(false);
	let busy = $state(false);
	let problem = $state('');
	/** Contents is on the page twice (phone sheet, desktop sidebar); only the visible one asks. */
	let root: HTMLElement | undefined = $state();
	const visible = () =>
		document.visibilityState === 'visible' && !!root && root.offsetParent !== null;

	const POLL_MS = 3000;
	/** After Start or Continue: picks progress up (the mount-time loop stops when idle). */
	let wakeAfterAction = () => {};

	onMount(() => {
		let timer: ReturnType<typeof setTimeout> | null = null;
		let stopped = false;
		// Asks once when shown, then every few seconds only while preparing and on screen. A
		// hidden copy asks nothing until it is shown (the sheet opening, a wider window).
		const poll = async () => {
			if (timer) clearTimeout(timer);
			timer = null;
			if (stopped || !visible()) return;
			const was = status?.state;
			status = await api.preparation(bookId).catch(() => status);
			loaded = true;
			if (was === 'preparing' && status?.state === 'ready') {
				toasts.show('The audiobook is made: it plays even with Qwen3-TTS off.');
			}
			if (status?.state === 'preparing') timer = setTimeout(poll, POLL_MS);
		};
		const wake = () => {
			if (!loaded || status?.state === 'preparing') void poll();
		};
		wakeAfterAction = () => void poll();
		const shown = new IntersectionObserver((entries) => {
			if (entries.some((entry) => entry.isIntersecting)) wake();
		});
		if (root) shown.observe(root);
		document.addEventListener('visibilitychange', wake);
		return () => {
			stopped = true;
			if (timer) clearTimeout(timer);
			shown.disconnect();
			document.removeEventListener('visibilitychange', wake);
		};
	});

	async function act(action: 'start' | 'continue' | 'stop' | 'forget') {
		problem = '';
		busy = true;
		try {
			const before = status?.passageChars;
			status = await api.prepare(bookId, action);
			// The book is now read with other settings (and maybe another passage length).
			if (action === 'start' || action === 'forget' || before !== status?.passageChars) onchange();
			if (status?.state === 'preparing') setTimeout(wakeAfterAction, POLL_MS);
		} catch (error) {
			problem = error instanceof Error ? error.message : 'Check the connection and try again.';
		} finally {
			busy = false;
		}
	}
</script>

<section class="whole" aria-label="Audiobook" bind:this={root}>
	{#if loaded}
		{#if !status}
			<Button class="make" disabled={busy} onclick={() => act('start')}>
				<span class="record" aria-hidden="true"></span>
				<span>Make the audiobook<small>Listen with Qwen3-TTS off.</small></span>
			</Button>
		{:else if status.state === 'preparing'}
			<p class="note" role="status">
				Making the audiobook: {status.done.toLocaleString()} of {status.total
					? status.total.toLocaleString()
					: '…'}
				passages
			</p>
			<Progress value={status.done} max={status.total} label="Making the audiobook" />
			<Button variant="text" disabled={busy} onclick={() => act('stop')}>Stop</Button>
		{:else}
			{#if status.state === 'paused'}
				<p class="note" role="status">
					Paused at {status.done.toLocaleString()} of {status.total.toLocaleString()} passages. {status.message ??
						''}
				</p>
			{:else}
				<p class="note">
					Audiobook made with {status.others.length > 1
						? `${voiceName(status.voice)} and ${status.others.length} other voices`
						: [status.voice, ...status.others].map(voiceName).join(' and ')}{status.model &&
					!status.others.length &&
					!status.voice.startsWith('trained:')
						? `, ${status.model}`
						: ''}, up to {status.passageChars}
					characters a passage. Plays even with Qwen3-TTS off.
				</p>
			{/if}
			<div class="actions">
				{#if status.state === 'paused' && !status.remake}
					<Button variant="outline" disabled={busy} onclick={() => act('continue')}>Continue</Button
					>
				{:else}
					<Button variant="text" disabled={busy} onclick={() => act('start')}>Make it again</Button>
				{/if}
				<Button variant="text" disabled={busy} onclick={() => act('forget')}>Forget</Button>
			</div>
		{/if}
		{#if problem}<p role="alert">{problem}</p>{/if}
	{:else}
		<p class="note">Checking audiobook…</p>
	{/if}
</section>

<style>
	.whole {
		flex: none;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-2);
		padding-block: var(--space-3) var(--space-1);
		border-top: var(--border-double) double var(--color-rule);
		overflow-wrap: anywhere;
	}

	.whole :global(.make) {
		justify-content: start;
		gap: var(--space-3);
		text-align: start;
		padding: var(--space-1);
	}

	.record {
		flex: none;
		display: grid;
		place-items: center;
		width: var(--tap-min);
		aspect-ratio: 1;
		border: var(--border-thin) solid var(--color-ink-faint);
		border-radius: var(--radius-round);
		background: var(--reader-vinyl);
	}

	.record::after {
		content: '';
		width: var(--space-1);
		aspect-ratio: 1;
		background: var(--color-record-ink);
		border-radius: var(--radius-round);
	}

	small {
		display: block;
		font: var(--weight-regular) var(--text-m) / var(--leading-ui) var(--font-reading);
		color: var(--color-ink-muted);
	}

	@container (max-width: 16rem) {
		.whole {
			padding-block: var(--space-1);
		}

		.whole :global(.make),
		small {
			font-size: var(--text-control-small);
		}
		.record {
			width: var(--space-6);
		}
	}

	[role='alert'] {
		color: var(--color-danger);
	}

	.whole :global(.progress) {
		justify-self: stretch;
	}

	.note {
		color: var(--color-ink-muted);
		font-size: var(--text-s);
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2);
	}
</style>
