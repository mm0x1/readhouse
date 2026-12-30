<script lang="ts">
	let { cover, active }: { readonly cover?: string; readonly active: boolean } = $props();
</script>

<span class={['album', active && 'playing']} aria-hidden="true">
	<span class="disc"><span class="label"></span></span>
	{#if cover}
		<span class="artwork">
			<img class="backdrop" src={cover} alt="" decoding="async" />
			<img class="cover" src={cover} alt="" decoding="async" />
		</span>
	{:else}
		<span class="sleeve">
			<img src="/frontispiece.png" alt="" />
		</span>
	{/if}
</span>

<style>
	.album {
		display: inline-block;
		position: relative;
		width: calc(var(--library-record) * var(--library-album-ratio));
		max-width: calc(100% - var(--tap-min) * 2);
		aspect-ratio: var(--library-album-ratio);
		vertical-align: top;
	}

	.sleeve,
	.artwork {
		position: absolute;
		inset: 0 auto 0 0;
		height: 100%;
		aspect-ratio: 1;
		box-shadow: var(--library-shadow);
		border: var(--border-thin) solid var(--color-ink);
		background: var(--color-paper);
	}

	.artwork {
		overflow: hidden;
	}

	.artwork img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.artwork .backdrop {
		object-fit: cover;
		filter: blur(var(--space-3));
		transform: scale(1.35);
	}

	.sleeve {
		padding: var(--space-2);
		outline: var(--border-double) double var(--color-ink);
		outline-offset: calc(-1 * var(--space-2));
	}

	.sleeve img {
		width: 100%;
		height: 100%;
		object-fit: contain;
		mix-blend-mode: var(--engraving-blend);
		filter: var(--engraving-filter);
	}

	.sleeve::before {
		content: 'R';
		position: absolute;
		top: var(--library-monogram-inset);
		left: var(--library-monogram-inset);
		font-size: calc(var(--library-record) * 0.15);
		font-style: italic;
		line-height: 1;
		color: var(--color-mark);
	}

	.disc {
		position: absolute;
		inset: 0 0 0 auto;
		display: grid;
		place-items: center;
		aspect-ratio: 1;
		border-radius: var(--radius-round);
		background: var(--record-surface);
		box-shadow: var(--library-shadow);
		border: var(--border-thin) solid var(--color-ink-faint);
	}

	.label {
		display: grid;
		place-items: center;
		width: var(--library-label-size);
		aspect-ratio: 1;
		border-radius: var(--radius-round);
		background: var(--library-label);
		color: var(--color-record-ink);
		outline: var(--border-thin) solid currentColor;
		outline-offset: calc(-1 * var(--space-1));
	}

	@media (prefers-reduced-motion: no-preference) {
		.disc,
		.label {
			transition: transform var(--duration-record) var(--ease-out);
		}

		.playing .disc {
			transform: translateX(11%);
		}

		.playing .label {
			transform: rotate(120deg);
		}
	}
</style>
