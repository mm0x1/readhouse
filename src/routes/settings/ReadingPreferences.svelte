<script lang="ts">
	import { onMount } from 'svelte';
	import {
		applyTextSize,
		readTextSize,
		TEXT_SIZES,
		textSizeLabel,
		type TextSize
	} from '#lib/design/text-size.js';
	import { applyTheme, readTheme, THEMES, type Theme } from '#lib/design/theme.js';
	import { readShowProgress, writeShowProgress } from '#lib/reader/progress.js';
	import Checkbox from '#lib/ui/Checkbox.svelte';
	import Radio from '#lib/ui/Radio.svelte';

	const names: Record<Theme, string> = {
		system: 'Device',
		light: 'Light',
		sepia: 'Sepia',
		dark: 'Dark'
	};

	let theme = $state<Theme>('system');
	let textSize = $state<TextSize>('medium');
	let showProgress = $state(true);

	onMount(() => {
		theme = readTheme();
		textSize = readTextSize();
		showProgress = readShowProgress();
	});
</script>

<figure>
	<img src="/frontispiece.png" alt="" />
	<blockquote>
		<p>“I declare after all there is no enjoyment like reading!”</p>
		<cite>Pride and Prejudice</cite>
	</blockquote>
</figure>

<fieldset>
	<legend>Theme</legend>
	<div class="papers">
		{#each THEMES as option (option)}
			<Radio
				name="theme"
				value={option}
				label={option === 'system' ? 'Match device' : names[option]}
				checked={theme === option}
				onchange={() => {
					theme = option;
					applyTheme(option);
				}}
			>
				<span class="sample" aria-hidden="true">
					<span class="cover {option}">
						{#if option === 'system'}<span class="automatic"></span>{:else}Aa{/if}
					</span>
					{names[option]}
				</span>
			</Radio>
		{/each}
	</div>
</fieldset>

<fieldset>
	<legend>Text size <span>{textSizeLabel(textSize)}</span></legend>
	<div class="sizes">
		{#each TEXT_SIZES as option (option)}
			<Radio
				name="text-size"
				value={option}
				label={textSizeLabel(option)}
				title={textSizeLabel(option)}
				checked={textSize === option}
				onchange={() => {
					textSize = option;
					applyTextSize(option);
				}}
			>
				<span class="size {option}" aria-hidden="true">Aa</span>
			</Radio>
		{/each}
	</div>
</fieldset>

<Checkbox
	id="show-progress"
	label="Show how far into the book I am"
	hint="Percentage and line above the player."
	bind:checked={() => showProgress, (show) => writeShowProgress((showProgress = show))}
/>

<style>
	figure {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		padding-bottom: var(--space-4);
		border-bottom: var(--border-thin) solid var(--color-rule-soft);
	}

	img {
		width: var(--sample-cardinal);
		aspect-ratio: 1;
		mix-blend-mode: var(--engraving-blend);
		filter: var(--engraving-filter);
	}

	blockquote {
		margin: 0;
		font: var(--weight-regular) var(--text-reading) / var(--leading-reading) var(--font-reading);
		text-wrap: balance;
	}

	cite {
		color: var(--color-ink-muted);
		font-size: var(--text-m);
	}

	fieldset {
		min-width: 0;
		margin: 0;
		padding: 0;
		border: none;
	}

	legend {
		display: flex;
		width: 100%;
		justify-content: space-between;
		align-items: baseline;
		padding: 0;
		margin-bottom: var(--space-2);
		font-weight: var(--weight-bold);
	}

	legend span,
	.sample {
		font-size: var(--text-control-small);
		font-weight: var(--weight-medium);
	}

	legend span {
		color: var(--color-ink-muted);
	}

	.papers,
	.sizes {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: minmax(0, 1fr);
	}

	.papers {
		padding-block: var(--space-1);
	}

	.sample {
		display: grid;
		justify-items: center;
		gap: var(--space-2);
		width: 100%;
		pointer-events: none;
	}

	.cover {
		display: grid;
		place-items: center;
		width: min(var(--sample-width), 78%);
		aspect-ratio: 4 / 5;
		border: var(--border-thin) solid var(--color-ink-faint);
		border-left: var(--border-double) double var(--color-ink-faint);
		font: var(--weight-medium) var(--text-xl) / var(--leading-tight) var(--font-reading);
		letter-spacing: var(--tracking-title);
		transition: transform var(--duration-fast) var(--ease-out);
	}

	.light {
		background: var(--paper-light);
		color: var(--ink-light);
	}

	.sepia {
		background: var(--paper-sepia);
		color: var(--ink-sepia);
	}

	.dark {
		background: var(--paper-dark);
		color: var(--ink-dark);
	}

	.automatic {
		width: var(--control-mark);
		aspect-ratio: 1;
		border: var(--border-thin) solid;
		border-radius: var(--radius-round);
		background: linear-gradient(90deg, currentColor 50%, transparent 50%);
	}

	:global(.choice:has(:checked)) .cover {
		outline: var(--focus-width) solid var(--color-mark);
		outline-offset: var(--focus-offset);
	}

	:global(.choice:has(:checked)) .sample {
		font-weight: var(--weight-bold);
	}

	@media (hover: hover) and (prefers-reduced-motion: no-preference) {
		:global(.choice:hover) .cover {
			transform: translateY(calc(-1 * var(--space-1)));
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		:global(.choice:active) .cover {
			transform: scale(0.97);
		}
	}

	.sizes {
		border: var(--border-thin) solid var(--color-ink-faint);
	}

	.size {
		display: grid;
		place-items: center;
		width: 100%;
		height: 100%;
		min-height: var(--space-7);
		font-family: var(--font-reading);
		letter-spacing: var(--tracking-title);
		border-left: var(--border-thin) solid var(--color-rule-soft);
	}

	.tiny {
		font-size: var(--text-s);
		border-left: none;
	}
	.small {
		font-size: var(--sample-small);
	}
	.medium {
		font-size: var(--text-l);
	}
	.large {
		font-size: var(--sample-large);
	}
	.extra-large {
		font-size: var(--text-xl);
	}

	:global(.choice:has(:checked)) .size {
		background: var(--color-ink);
		color: var(--color-paper);
	}
</style>
