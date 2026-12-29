<script lang="ts">
	import Button from '#lib/ui/Button.svelte';
	import Sheet from '#lib/ui/Sheet.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import { RATES, type Player } from './player.svelte.js';
	import { bookProgress, readShowProgress } from './progress.js';

	let { player }: { player: Player } = $props();

	let sleepOpen = $state(false);
	let rateOpen = $state(false);
	let speeds = $state<HTMLUListElement>();
	let now = $state(Date.now());

	// Arrow keys explore the three columns without changing playback. Enter or Space chooses.
	function moveSpeedFocus(event: KeyboardEvent, index: number) {
		const steps: Readonly<Record<string, number>> = {
			ArrowLeft: index % 3 === 0 ? 0 : -1,
			ArrowRight: index % 3 === 2 ? 0 : 1,
			ArrowUp: -3,
			ArrowDown: 3
		};
		const step = steps[event.key];
		if (step === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
		event.preventDefault();
		speeds?.querySelectorAll('button')[index + step]?.focus();
	}

	// Tick only while a timed sleep is set, to show the minutes left.
	$effect(() => {
		// Expiry removes Turn off. Close its sheet so focus returns to the player.
		if (!player.sleep) sleepOpen = false;
		if (player.sleep?.kind !== 'minutes') return;
		now = Date.now();
		const tick = setInterval(() => (now = Date.now()), 15_000);
		return () => clearInterval(tick);
	});

	const sleepLabel = $derived.by(() => {
		const sleep = player.sleep;
		if (!sleep) return null;
		if (sleep.kind === 'chapter') return 'End of chapter';
		return `${Math.max(1, Math.ceil((sleep.endsAt - now) / 60_000))} min`;
	});

	function chooseSleep(choice: number | 'chapter' | null) {
		player.setSleepTimer(choice);
		sleepOpen = false;
	}

	/** Hidden on this device if the reader chose not to know (Settings). */
	const showProgress = readShowProgress();

	/** How far through the book, by words (see progress.ts). */
	const progress = $derived.by(() => {
		const { chapter, position, book } = player;
		const passages = chapter?.position === position.chapter ? chapter.passages.length : 0;
		return bookProgress(book.chapters, position.chapter, position.passage, passages);
	});

	/**
	 * Told to screen readers when it changes: starting, pausing (also from the lock screen or the
	 * sleep timer) and moving on to a new chapter; never each passage.
	 */
	const announcement = $derived.by(() => {
		const title = player.book.chapters[player.position.chapter]?.title ?? '';
		if (player.active) return `Reading ${title}`;
		return player.status === 'paused' ? 'Paused' : '';
	});
</script>

<div class="bar" role="region" aria-label="Playback" data-player>
	<p class="visually-hidden" aria-live="polite">{announcement}</p>
	{#if player.message}
		<p class={['message', player.status !== 'error' && 'quiet']} role="status">
			{player.message}
		</p>
	{:else if player.status === 'loading'}
		<p class="message quiet" role="status"><Spinner /> Preparing the next passage</p>
	{/if}
	{#if showProgress}
		<div class="progress">
			<span><span>{progress}%</span> of the book</span>
			<span class="rule" aria-hidden="true"
				><span class="filled" style:width={`${progress}%`}></span></span
			>
		</div>
	{/if}
	<div class="controls" class:active={player.active}>
		<Button
			class="rate"
			variant="quiet"
			title="Reading speed"
			aria-haspopup="dialog"
			onclick={() => (rateOpen = true)}
			aria-label={`Reading speed: ${player.rate}\u00d7`}
		>
			{player.rate}&times;
		</Button>
		<Button
			icon="previous"
			aria-label="Previous passage"
			aria-keyshortcuts="ArrowLeft"
			onclick={() => player.previous()}
		/>
		<Button
			variant="primary"
			class="play"
			icon={player.active ? 'pause' : 'play'}
			aria-label={player.active ? 'Pause' : 'Play'}
			aria-keyshortcuts="Space"
			onclick={() => player.toggle()}
		/>
		<Button
			icon="next"
			aria-label="Next passage"
			aria-keyshortcuts="ArrowRight"
			onclick={() => player.next()}
		/>
		<Button
			class="sleep"
			icon="sleep"
			aria-haspopup="dialog"
			aria-label={sleepLabel ? `Sleep timer: ${sleepLabel}` : 'Sleep timer'}
			title={sleepLabel ?? 'Sleep timer'}
			onclick={() => {
				now = Date.now();
				sleepOpen = true;
			}}
		>
			{#if sleepLabel}
				<span class="sleep-label">{player.sleep?.kind === 'chapter' ? 'End' : sleepLabel}</span>
			{/if}
		</Button>
	</div>
</div>

<Sheet bind:open={rateOpen} title="Reading speed" prominent contained>
	<!-- Mount a fresh set so only the current speed has autofocus when the dialog opens. -->
	{#if rateOpen}
		<p class="example">Listening time for an hour of audio</p>
		<ul class="choices rates" bind:this={speeds}>
			{#each RATES as rate, index (rate)}
				{@const minutes = Math.round(60 / rate)}
				<li>
					<Button
						autofocus={rate === player.rate}
						aria-pressed={rate === player.rate}
						onkeydown={(event) => moveSpeedFocus(event, index)}
						onclick={() => {
							player.setRate(rate);
							rateOpen = false;
						}}
					>
						{#if rate === player.rate}<span class="ribbon" aria-hidden="true"></span>{/if}
						{rate}&times;
						<small>{minutes} min<span class="visually-hidden"> per hour of audio</span></small>
					</Button>
				</li>
			{/each}
		</ul>
	{/if}
</Sheet>

<Sheet bind:open={sleepOpen} title="Sleep timer" prominent contained>
	{#if sleepOpen}
		{#if player.sleep}
			<div class="timer">
				<span class="ribbon" aria-hidden="true"></span>
				<p>
					{#if player.sleep.kind === 'minutes'}
						{sleepLabel} left
						<span class="deadline">
							Pauses at {new Date(player.sleep.endsAt).toLocaleTimeString(undefined, {
								hour: 'numeric',
								minute: '2-digit'
							})}
						</span>
					{:else}
						Pauses at chapter end
					{/if}
				</p>
				<Button variant="outline" onclick={() => chooseSleep(null)}>Turn off</Button>
			</div>
		{/if}
		<p class="instruction">{player.sleep ? 'Change timer to' : 'Pause playback after'}</p>
		<ul class="choices minutes">
			{#each [10, 20, 30, 45, 60] as minutes (minutes)}
				<li>
					<Button onclick={() => chooseSleep(minutes)}>
						{minutes} <small>min</small>
					</Button>
				</li>
			{/each}
		</ul>
		<Button icon="book" onclick={() => chooseSleep('chapter')}>End of chapter</Button>
	{/if}
</Sheet>

<style>
	.bar {
		position: fixed;
		/* Beside the reader's desktop sidebar, if there is one. */
		inset: auto 0 0 var(--reader-side, 0);
		z-index: var(--layer-player);
		display: grid;
		/* Never wider than the screen, whatever the text size (Extra large on a phone). */
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-2);
		padding: var(--space-4) var(--reader-inset) calc(var(--space-4) + var(--safe-bottom));
		background: var(--color-paper);
	}

	.progress,
	.controls {
		width: 100%;
		max-width: var(--measure);
		margin: 0 auto;
	}

	.progress {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		font-family: var(--font-controls);
		font-size: var(--text-control-small);
		font-weight: var(--weight-display);
		font-variant-numeric: tabular-nums;
	}

	.rule {
		position: relative;
		flex: 1;
		margin-right: var(--space-1);
		height: var(--border-leader);
		background: var(--color-rule-soft);
	}

	.filled {
		position: absolute;
		inset: 0 auto 0 0;
		background: var(--color-mark);
		transition: width var(--duration-medium) var(--ease-out);
	}

	.filled::after {
		content: '';
		position: absolute;
		top: 50%;
		right: 0;
		width: var(--space-2);
		aspect-ratio: 1;
		background: var(--color-mark);
		transform: translate(50%, -50%) rotate(45deg);
	}

	.controls {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr)) auto repeat(2, minmax(0, 1fr));
		align-items: center;
		justify-items: center;
	}

	.controls :global(.button) {
		width: 100%;
		min-width: 0;
		padding: 0;
	}

	.controls :global(.play) {
		position: relative;
		width: var(--reader-record);
		height: var(--reader-record);
		border-radius: var(--radius-round);
		border-color: var(--color-ink-faint);
		background: var(--color-record-label);
		color: var(--color-record-ink);
		font-size: var(--text-l);
	}

	/* Turn the vinyl once per state change. The glyph stays upright. */
	.controls :global(.play)::before {
		content: '';
		position: absolute;
		inset: 0;
		border-radius: var(--radius-round);
		background: var(--reader-vinyl);
	}

	.controls :global(.play .icon) {
		position: relative;
	}

	@media (prefers-reduced-motion: no-preference) {
		.controls :global(.play)::before {
			transition: transform var(--duration-record) var(--ease-out);
		}

		.controls.active :global(.play)::before {
			transform: rotate(120deg);
		}
	}

	.controls :global(.rate) {
		font-size: var(--text-control-small);
		font-variant-numeric: tabular-nums;
	}

	.controls :global(.sleep) {
		flex-direction: column;
		gap: 0;
	}

	@media (max-height: 28rem) and (min-width: 38rem) {
		.bar:has(.progress) {
			grid-template-columns: 1fr 2fr;
			padding-block: var(--space-1) calc(var(--space-1) + var(--safe-bottom));
		}

		.message {
			grid-column: 1 / -1;
		}
	}

	.message {
		max-width: var(--measure);
		margin: 0 auto;
		color: var(--color-danger);
		font-size: var(--text-s);
		text-align: center;
	}

	.message.quiet {
		color: var(--color-ink-muted);
		font-style: italic;
	}

	.sleep-label {
		font-size: var(--text-xs);
		line-height: var(--leading-tight);
		white-space: normal;
		overflow-wrap: anywhere;
	}

	.timer {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
		margin-bottom: var(--space-4);
		padding: var(--space-3) var(--space-2) var(--space-3) var(--space-5);
		background: var(--color-highlight-soft);
		font: var(--weight-bold) var(--text-m) / var(--leading-ui) var(--font-controls);
		font-variant-numeric: tabular-nums;
		text-wrap: balance;
	}

	.timer :global(.button) {
		flex: none;
		padding-inline: var(--space-2);
		font-size: var(--text-control-small);
	}

	.deadline {
		display: block;
		font: italic var(--weight-medium) var(--text-reading) / var(--leading-ui) var(--font-reading);
	}

	.example,
	.instruction {
		margin-bottom: var(--space-4);
		font-size: var(--text-l);
		font-style: italic;
		line-height: var(--leading-tight);
	}

	.choices {
		display: grid;
		border-block: var(--border-thin) solid var(--color-rule-soft);
		margin-bottom: var(--space-1);
	}

	.minutes {
		grid-template-columns: repeat(5, minmax(0, 1fr));
	}

	.minutes li + li {
		border-left: var(--border-thin) solid var(--color-rule-soft);
	}

	.rates {
		grid-template-columns: repeat(3, minmax(0, 1fr));
	}

	.rates li:nth-child(3n + 2) {
		border-inline: var(--border-thin) solid var(--color-rule-soft);
	}

	.rates li:nth-child(n + 4) {
		border-top: var(--border-thin) solid var(--color-rule-soft);
	}

	.choices :global(.button) {
		position: relative;
		width: 100%;
		flex-direction: column;
		gap: var(--space-1);
		padding: var(--space-3) 0;
		border: none;
		border-radius: 0;
		font-size: var(--text-l);
		font-variant-numeric: tabular-nums;
		line-height: var(--leading-tight);
		outline-offset: calc(-1 * var(--space-1));
	}

	.choices small {
		font-size: var(--text-control-small);
		font-weight: var(--weight-medium);
		color: var(--color-ink-muted);
	}

	.rates :global(.button[aria-pressed='true']) {
		background: var(--color-highlight-soft);
	}

	.ribbon {
		position: absolute;
		inset: 0 auto auto var(--space-1);
		width: min(10%, var(--space-3));
		aspect-ratio: 3 / 5;
		background: var(--bookmark-ribbon);
		clip-path: polygon(0 0, 100% 0, 100% 100%, 50% 80%, 0 100%);
	}

	@media (max-width: 23rem) {
		.timer {
			font-size: var(--text-control-small);
		}
	}

	@media (max-height: 36rem) {
		.timer,
		.instruction,
		.example {
			margin-bottom: var(--space-2);
		}

		.choices :global(.button) {
			padding-block: var(--space-2);
		}

		.ribbon {
			left: var(--border-leader);
			width: min(8%, var(--space-3));
		}
	}

	@media (max-height: 32rem) {
		.timer {
			padding-block: var(--space-1);
		}

		.choices :global(.button) {
			padding-block: 0;
			gap: 0;
			font-size: var(--text-m);
		}
	}

	@media (max-height: 26rem) {
		.timer + .instruction {
			display: none;
		}
	}

	@media (max-height: 22rem) {
		.timer,
		.minutes {
			margin-bottom: 0;
		}

		.deadline,
		.example,
		.rates small {
			display: none;
		}
	}
</style>
