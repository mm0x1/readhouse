<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import Button from '#lib/ui/Button.svelte';
	import EmptyState from '#lib/ui/EmptyState.svelte';

	// A malformed link never reached the book loader. It tells us nothing about the library.
	const missing = $derived(page.status === 404);
	const book = $derived(page.route.id === '/book/[id=uuid]');
	const shelf = $derived(page.url.pathname === '/');
	const title = $derived.by(() => {
		if (missing) return book ? 'This book isn’t here.' : 'This page isn’t here.';
		if (shelf) return 'The shelf didn’t open.';
		return book ? 'This book didn’t open.' : 'This page didn’t open.';
	});

	let retry = $state<'idle' | 'waiting' | 'failed'>('idle');

	async function tryAgain() {
		if (retry === 'waiting') return;
		retry = 'waiting';
		// Keep the listening session alive. If the loader fails again, this page stays mounted.
		try {
			await refreshAll();
			retry = page.error ? 'failed' : 'idle';
		} catch {
			retry = 'failed';
		}
	}
</script>

<svelte:head>
	<title>{title} &middot; Readhouse</title>
</svelte:head>

<main class="error-page">
	<div class="shelf" aria-hidden="true">
		<img src="/frontispiece.png" alt="" />
		<svg
			viewBox="0 0 272 169"
			fill="none"
			stroke="currentColor"
			stroke-width="1.7"
			stroke-linejoin="round"
		>
			<path d="M0 150H272M5 154H267" />
			<path d="M123 131H27q-9 0-9 9t9 9h96v-3H28q-6 0-6-6t6-6h95Z" fill="currentColor" />
			<path d="M121 134q-2 6 0 12M33 138h85m-78 4h80" stroke-width="1" />
			<path d="M32 115h96q8 0 8 8t-8 8H32Z" fill="currentColor" />
			<path stroke="var(--color-paper)" d="M38 115v16m4-16v16m79-16v16m4-16v16m-63-8h40" />
			<path d="M110 115H19v-3h90q5 0 5-6t-5-6H19v-3h91q9 0 9 9t-9 9Z" fill="currentColor" />
			<path d="M21 100q2 6 0 12m3-8h73m-73 4h86" stroke-width="1" />
			<path d="M54 106h13v23l-6.5-5-6.5 5Z" fill="var(--color-mark)" stroke="none" />
			<path
				d="M206 46h22v103h-22zM211 46v103M206 54h22m-22 4h22m-22 77h22m-22 4h22M216 66v39m5-39v39"
			/>
			<path d="M229 62h22v87h-22Z" fill="currentColor" />
			<path
				stroke="var(--color-paper)"
				d="M229 70h22m-22 3h22m-22 64h22m-22 4h22m-16-61h10v27h-10zM238 124h4"
			/>
			<g class="lean">
				<path d="M163 65h21v85h-21z" fill="currentColor" />
				<path
					stroke="var(--color-paper)"
					d="M163 71h21m-21 5h21m-21 61h21m-21 5h21M171 85v20m5-20v20m-6 15 3.5-5 3.5 5-3.5 5Z"
				/>
			</g>
		</svg>
	</div>
	<EmptyState level={1} {title}>
		{#if missing}
			{book
				? 'The link may be out of date. Check the shelf for another copy.'
				: 'Check the spelling of the link or start again from the shelf.'}
		{:else}
			<span role="status">
				{retry === 'failed'
					? 'Still unavailable. Check that Readhouse is running and try again later.'
					: 'Check your connection to Readhouse and try again.'}
			</span>
		{/if}
		{#snippet action()}
			{#if !missing}
				<Button
					variant="primary"
					aria-disabled={retry === 'waiting'}
					aria-live="polite"
					onclick={tryAgain}
				>
					{retry === 'waiting' ? 'Trying…' : 'Try again'}
				</Button>
			{/if}
			{#if !shelf}
				<Button variant={missing ? 'primary' : 'outline'} icon="back" href={resolve('/')}
					>Back to the shelf</Button
				>
			{/if}
		{/snippet}
	</EmptyState>
</main>

<style>
	.error-page {
		display: grid;
		grid-template-columns: minmax(0, var(--measure));
		place-content: center;
		justify-items: center;
		gap: var(--space-5);
		min-height: 100dvh;
		padding: calc(var(--space-5) + var(--safe-top)) var(--page-inset)
			calc(var(--space-8) + var(--safe-bottom));
	}

	.error-page:has(+ :global([data-mini-player])) {
		padding-bottom: calc(var(--player-height) + var(--safe-bottom));
	}

	.error-page :global(.button) {
		flex: 1 0 auto;
		max-width: 100%;
		min-height: max(var(--tap-min), var(--space-7));
		padding-inline: var(--space-5);
		scroll-margin-bottom: var(--player-height);
	}

	.error-page :global(button[aria-disabled='true']) {
		cursor: progress;
	}

	.shelf {
		position: relative;
		width: min(90%, var(--error-shelf));
	}

	.shelf svg {
		display: block;
		width: 100%;
	}

	/* Keep the engraving on the paper so WebKit can blend it in all three themes. */
	.shelf img {
		position: absolute;
		inset: var(--error-perch);
		width: var(--error-cardinal);
		mix-blend-mode: var(--engraving-blend);
		filter: var(--engraving-filter);
	}

	.lean {
		transform-origin: 184px 150px;
		transform: rotate(15deg);
	}

	@media (prefers-reduced-motion: no-preference) {
		.lean {
			animation: settle var(--duration-record) var(--ease-out);
		}
	}

	@keyframes settle {
		from {
			transform: rotate(0);
		}
	}

	@media (max-height: 36rem) {
		.error-page {
			padding-block: calc(var(--space-4) + var(--safe-top))
				calc(var(--space-4) + var(--safe-bottom));
			gap: var(--space-2);
		}

		/* Leave the recovery actions above the player on short screens. */
		.error-page:has(+ :global([data-mini-player])) .shelf {
			display: none;
		}
	}
</style>
