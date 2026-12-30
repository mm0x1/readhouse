<script lang="ts">
	import tokensCss from '#lib/design/tokens.css?raw';
	import Badge from '#lib/ui/Badge.svelte';
	import Button from '#lib/ui/Button.svelte';
	import Checkbox from '#lib/ui/Checkbox.svelte';
	import EmptyState from '#lib/ui/EmptyState.svelte';
	import FilePicker from '#lib/ui/FilePicker.svelte';
	import Icon, { type IconName } from '#lib/ui/Icon.svelte';
	import ListRow from '#lib/ui/ListRow.svelte';
	import SnippetRow from '#lib/ui/SnippetRow.svelte';
	import Progress from '#lib/ui/Progress.svelte';
	import Radio from '#lib/ui/Radio.svelte';
	import RecordSleeve from '#lib/ui/RecordSleeve.svelte';
	import Select from '#lib/ui/Select.svelte';
	import Slider from '#lib/ui/Slider.svelte';
	import Spinner from '#lib/ui/Spinner.svelte';
	import TextField from '#lib/ui/TextField.svelte';
	import ToastSlug from '#lib/ui/ToastSlug.svelte';

	/*
	 * Every token and component on one sheet, in the theme the device shows (Settings switches
	 * it; the visual tests photograph all three). Token names come from tokens.css itself, so the
	 * sheet can't fall behind it. Sheets and dialogs are photographed where they are used.
	 */
	const names = [...new Set([...tokensCss.matchAll(/^\s*(--[a-z0-9-]+):/gm)].map((m) => m[1]))];
	const group = (prefix: string) => names.filter((name) => name.startsWith(prefix));

	const colors = group('--color-');
	const sizes = group('--text-');
	const spaces = group('--space-');
	const radii = group('--radius-');
	const shadows = group('--shadow-');
	const sections = [
		['colors', 'Colour'],
		['type', 'Type'],
		['space', 'Spacing'],
		['buttons', 'Buttons'],
		['fields', 'Fields'],
		['lists', 'Lists'],
		['feedback', 'Feedback'],
		['ornament', 'Ornament']
	] as const;

	const ICONS: IconName[] = [
		'play',
		'pause',
		'previous',
		'next',
		'contents',
		'settings',
		'add',
		'close',
		'back',
		'trash',
		'book',
		'follow',
		'save',
		'saved',
		'sleep'
	];

	let text = $state('');
	let checked = $state(true);
	let slider = $state(0.7);
	let playing = $state(false);
	const noop = () => {};
</script>

<svelte:head>
	<title>Reference &middot; Readhouse</title>
</svelte:head>

<main class="reference">
	<header>
		<img src="/frontispiece.png" alt="" />
		<h1>Readhouse <em>reference</em></h1>
		<nav aria-label="Reference sections">
			{#each sections as [id, label], index (id)}
				<a href={`#${id}`}
					><span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>{label}</a
				>
			{/each}
		</nav>
	</header>

	<section aria-labelledby="colors">
		<h2 id="colors">Colour</h2>
		<ul class="swatches">
			{#each colors as name (name)}
				<li>
					<span class="swatch" style:background={`var(${name})`}></span>
					<code>{name.slice(8)}</code>
				</li>
			{/each}
		</ul>
	</section>

	<section aria-labelledby="type">
		<h2 id="type">Type</h2>
		<ul class="type">
			{#each sizes as name (name)}
				<li>
					<code>{name.slice(7)}</code>
					<span style:font-size={`var(${name})`}>Readhouse reads aloud</span>
				</li>
			{/each}
		</ul>
		<p class="specimen">
			Regular, <em>italic</em>, <strong>bold</strong>, <span class="caps">Small capitals</span>,
			<span class="label">Spaced label</span>, figures 1234567890.
		</p>
	</section>

	<section aria-labelledby="space">
		<h2 id="space">Space, radius, depth</h2>
		<ul class="spaces">
			{#each spaces as name (name)}
				<li><code>{name.slice(8)}</code><span class="bar" style:width={`var(${name})`}></span></li>
			{/each}
		</ul>
		<ul class="tiles">
			{#each radii as name (name)}
				<li>
					<span class="tile" style:border-radius={`var(${name})`}></span><code>{name.slice(2)}</code
					>
				</li>
			{/each}
			{#each shadows as name (name)}
				<li>
					<span class="tile" style:box-shadow={`var(${name})`}></span><code>{name.slice(2)}</code>
				</li>
			{/each}
			<li><span class="tile double"></span><code>border-double</code></li>
		</ul>
	</section>

	<section aria-labelledby="buttons">
		<h2 id="buttons">Buttons and icons</h2>
		<div class="row">
			<Button variant="primary">Primary</Button>
			<Button variant="quiet">Quiet</Button>
			<Button variant="outline">Outline</Button>
			<Button variant="danger">Danger</Button>
			<Button variant="danger-solid">Danger, filled</Button>
			<Button variant="outline" disabled>Disabled</Button>
			<Button variant="outline" icon="add">With icon</Button>
			<Button icon="settings" aria-label="Icon only" />
			<Button href="#buttons" variant="outline">A link</Button>
			<span>In a sentence, <Button variant="text">Reset</Button>.</span>
		</div>
		<ul class="icons">
			{#each ICONS as name (name)}
				<li><Icon {name} /><code>{name}</code></li>
			{/each}
		</ul>
	</section>

	<section aria-labelledby="fields">
		<h2 id="fields">Fields</h2>
		<div class="stack">
			<TextField id="ref-text" label="Title" placeholder="Title (optional)" bind:value={text} />
			<TextField id="ref-hint" label="With a hint" hint="A hint under the field." value="" />
			<TextField id="ref-area" label="Text" multiline rows={3} placeholder="Paste here" />
			<Select id="ref-select" label="Voice" value="b">
				<option value="a">Ryan</option>
				<option value="b">Serena</option>
			</Select>
			<Checkbox
				id="ref-check"
				label="Show reading progress"
				hint="Shows how far you are into the book."
				bind:checked
			>
				{#snippet badge()}<Badge>Experimental</Badge>{/snippet}
			</Checkbox>
			<Checkbox id="ref-check-off" label="Unchecked" />
			<fieldset class="radios">
				<legend>Theme</legend>
				<Radio name="ref-theme" value="light" label="Light" checked />
				<Radio name="ref-theme" value="dark" label="Dark" />
				<Radio name="ref-theme" value="sepia" label="Sepia" />
				<Radio name="ref-theme" value="mode" label="With a badge">
					{#snippet badge()}<Badge>Experimental</Badge>{/snippet}
				</Radio>
			</fieldset>
			<Slider id="ref-slider" label="Temperature" min="0.1" max="1" step="0.05" bind:value={slider}>
				{#snippet after()}{slider.toFixed(2)}{/snippet}
			</Slider>
			<FilePicker label="Choose a file" onpick={noop} />
		</div>
	</section>

	<section aria-labelledby="lists">
		<h2 id="lists">Lists and progress</h2>
		<ol class="list">
			<li><ListRow title="Chapter 1" meta="2,336 words" current /></li>
			<li><ListRow title="The Assembly at Meryton" meta="1,168 words" /></li>
			<li>
				<ListRow
					title="A chapter title long enough to wrap onto a second line on a phone"
					meta="3 of 23"
				/>
			</li>
		</ol>
		<ol class="list">
			<li>
				<SnippetRow
					label="Chapter 1"
					parts={[
						{ text: '\u2026have you heard that ', match: false },
						{ text: 'Netherfield', match: true },
						{ text: ' Park is let at last?', match: false }
					]}
				/>
			</li>
		</ol>
		<div class="stack">
			<Progress value={0} max={0} label="Waiting to start" />
			<Progress value={7} max={23} label="Saving, part way" />
			<Progress value={23} max={23} label="Saved" />
		</div>
	</section>

	<section aria-labelledby="feedback">
		<h2 id="feedback">Waiting, notices, empty</h2>
		<p class="waiting"><Spinner /> Preparing the next passage</p>
		<div class="stack">
			<ToastSlug
				toast={{
					id: -1,
					message: 'Chapter III is saved for listening offline.',
					problem: false,
					action: null
				}}
			/>
			<ToastSlug
				toast={{
					id: -2,
					message: 'Chapter IV wasn’t saved. Qwen3-TTS isn’t answering.',
					problem: true,
					action: { label: 'Try again', run: noop }
				}}
			/>
		</div>
		<EmptyState title="Nothing on the shelf yet.">
			Add an EPUB or a text file, or paste a chapter from AO3.
			{#snippet action()}<Button variant="outline" icon="add">Add a book</Button>{/snippet}
		</EmptyState>
	</section>

	<section aria-labelledby="ornament">
		<h2 id="ornament">Ornament</h2>
		<div class="sleeve">
			<RecordSleeve active={playing} />
			<Button variant="outline" aria-pressed={playing} onclick={() => (playing = !playing)}>
				Playing state
			</Button>
		</div>
		<div class="band" aria-hidden="true"></div>
	</section>
</main>

<style>
	.reference {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-items: start;
		gap: var(--space-6);
		max-width: var(--content-max);
		margin: 0 auto;
		padding: calc(var(--space-5) + var(--safe-top)) var(--page-inset)
			calc(var(--space-8) + var(--safe-bottom));
		overflow-wrap: anywhere;
	}

	header {
		display: grid;
		align-items: center;
		grid-template-columns: auto 1fr;
		gap: var(--space-4);
		background: var(--color-paper);
	}

	header img {
		width: var(--space-8);
		mix-blend-mode: var(--engraving-blend);
		filter: var(--engraving-filter);
	}

	h1 {
		font-size: var(--text-display);
		font-weight: var(--weight-display);
		line-height: var(--leading-tight);
		letter-spacing: var(--tracking-title);
	}

	h1 em {
		font-weight: var(--weight-regular);
	}

	nav {
		grid-column: 1 / -1;
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr));
		column-gap: var(--space-3);
		border-top: var(--border-double) double var(--color-rule);
	}

	nav a {
		display: flex;
		gap: var(--space-2);
		align-items: center;
		min-height: var(--tap-min);
		border-bottom: var(--border-thin) solid var(--color-rule-soft);
		text-decoration: none;
		font: var(--weight-bold) var(--text-control-small) / var(--leading-ui) var(--font-controls);
	}

	nav a:hover {
		text-decoration: underline;
	}

	nav span {
		color: var(--color-mark);
		font-weight: var(--weight-medium);
		font-variant-numeric: tabular-nums;
	}

	@media (max-width: 23rem) {
		nav {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		nav span {
			display: none;
		}
	}

	@media (min-width: 64rem) {
		.reference {
			grid-template-columns: 1fr 3fr;
			column-gap: var(--space-7);
		}

		header {
			grid-template-columns: minmax(0, 1fr);
			grid-row: 1 / span 8;
		}

		nav {
			grid-template-columns: minmax(0, 1fr);
		}

		@media (min-height: 48rem) {
			header {
				position: sticky;
				top: calc(var(--space-5) + var(--safe-top));
			}
		}
	}

	section {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-4);
		padding-top: var(--space-4);
		border-top: var(--border-double) double var(--color-rule);
	}

	h2 {
		scroll-margin-top: calc(var(--space-5) + var(--safe-top));
		font-size: var(--text-xl);
		font-weight: var(--weight-regular);
		font-style: italic;
	}

	code {
		color: var(--color-ink-muted);
		font: var(--weight-medium) var(--text-control-small) / var(--leading-ui) var(--font-controls);
	}

	.swatches,
	.tiles,
	.icons {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
		gap: var(--space-4);
	}

	.swatches li,
	.tiles li,
	.icons li {
		display: grid;
		gap: var(--space-2);
		justify-items: start;
	}

	.swatches li {
		grid-template-columns: auto 1fr;
		align-items: center;
	}

	.swatch {
		width: var(--space-6);
		aspect-ratio: 1;
		border: var(--border-thin) solid var(--color-rule-soft);
	}

	.type li,
	.spaces li {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 4fr);
		align-items: baseline;
		gap: var(--space-3);
		padding-block: var(--space-1);
	}

	@media (max-width: 36rem) {
		.type li {
			grid-template-columns: minmax(0, 1fr);
			gap: var(--space-1);
			padding-block: var(--space-2);
		}
	}

	.specimen {
		font-size: var(--text-reading);
		line-height: var(--leading-reading);
	}

	.caps {
		font-variant-caps: all-small-caps;
		letter-spacing: var(--tracking-display);
	}

	.label {
		font-size: var(--text-xs);
		letter-spacing: var(--tracking-label);
		text-transform: uppercase;
	}

	.spaces li {
		align-items: center;
	}

	.bar {
		height: var(--space-3);
		background: var(--color-ink);
	}

	.tile {
		width: var(--space-8);
		height: var(--space-7);
		border: var(--border-thin) solid var(--color-rule);
		background: var(--color-paper-raised);
	}

	.tile.double {
		border: var(--border-double) double var(--color-rule);
	}

	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-3);
	}

	.icons li {
		grid-auto-flow: column;
		align-items: center;
		justify-content: start;
		font-size: var(--text-l);
	}

	.stack {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: var(--space-4);
		max-width: var(--measure);
	}

	.radios {
		display: grid;
		gap: var(--space-1);
		margin: 0;
		padding: 0;
		border: none;
	}

	.radios legend {
		margin-bottom: var(--space-1);
		font-size: var(--text-xs);
		letter-spacing: var(--tracking-label);
		text-transform: uppercase;
	}

	.list {
		max-width: var(--measure);
		container-type: inline-size;
	}

	.list li:has(:global([aria-current])) {
		background: var(--color-highlight-soft);
	}

	.sleeve {
		display: grid;
		gap: var(--space-4);
		justify-items: start;
	}

	.waiting {
		color: var(--color-ink-muted);
		font-style: italic;
	}

	.band {
		max-width: var(--measure);
		height: var(--band-height);
		background-image: var(--dither-band);
		background-size: auto 100%;
		image-rendering: pixelated;
		transform: scaleY(-1);
	}
</style>
