<script lang="ts">
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { api, ApiError } from '#lib/client/api.js';
	import Button from '#lib/ui/Button.svelte';
	import RecordSleeve from '#lib/ui/RecordSleeve.svelte';
	import TextField from '#lib/ui/TextField.svelte';

	let passcode = $state('');
	let busy = $state(false);
	let revealed = $state(false);
	let problem = $state<{ readonly message: string; readonly invalid: boolean } | null>(null);

	/** Only same-site paths, so the link can't send someone elsewhere after unlocking. */
	function destination(): string {
		const next = page.url.searchParams.get('next') ?? '/';
		return next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/';
	}

	async function unlock(event: SubmitEvent) {
		event.preventDefault();
		if (busy) return;
		revealed = false;
		if (!passcode) {
			problem = { message: 'Enter your passcode.', invalid: true };
			document.getElementById('passcode')?.focus();
			return;
		}
		busy = true;
		problem = null;
		try {
			await api.unlock(passcode);
			// `destination()` only returns same-site paths checked above.
			// eslint-disable-next-line svelte/no-navigation-without-resolve
			await goto(destination(), { replaceState: true, invalidateAll: true });
		} catch (error) {
			if (error instanceof ApiError && error.status < 500) {
				const invalid = error.status === 401;
				problem = { message: error.message, invalid };
				if (invalid) {
					passcode = '';
					document.getElementById('passcode')?.focus();
				}
			} else {
				problem = {
					message: 'Couldn’t reach Readhouse. Check your connection and try again.',
					invalid: false
				};
			}
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head>
	<title>Unlock &middot; Readhouse</title>
</svelte:head>

<main class="unlock">
	<header>
		<RecordSleeve active={busy} />
		<h1>Readhouse</h1>
	</header>
	<form onsubmit={unlock} novalidate>
		<div class="entry">
			<TextField
				id="passcode"
				label="Passcode"
				type={revealed ? 'text' : 'password'}
				autocomplete="current-password"
				autocapitalize="none"
				autocorrect="off"
				spellcheck={false}
				enterkeyhint="go"
				required
				readonly={busy}
				aria-invalid={problem?.invalid}
				aria-describedby={problem ? 'unlock-problem' : undefined}
				bind:value={passcode}
				oninput={() => (problem = null)}
			/>
			<Button
				variant="text"
				aria-controls="passcode"
				disabled={busy}
				onclick={() => (revealed = !revealed)}
			>
				{revealed ? 'Hide' : 'Show'}<span class="visually-hidden"> passcode</span>
			</Button>
		</div>
		<Button type="submit" variant="primary" disabled={busy} aria-live="polite">
			{busy ? 'Unlocking…' : 'Unlock'}
		</Button>
		<p id="unlock-problem" role="alert">{problem?.message ?? ''}</p>
	</form>
</main>

<style>
	.unlock {
		--library-record: var(--unlock-record);
		display: grid;
		grid-template-columns: minmax(0, var(--shelf-column-min));
		place-content: center;
		min-height: 100dvh;
		gap: var(--space-4);
		margin: 0 auto;
		padding: calc(var(--space-5) + var(--safe-top)) var(--page-inset)
			calc(var(--space-5) + var(--safe-bottom));
	}

	header {
		text-align: center;
	}

	h1 {
		margin-top: var(--space-5);
		font: var(--weight-display) var(--text-display) / var(--leading-tight) var(--font-reading);
		letter-spacing: var(--tracking-title);
	}

	form {
		display: grid;
		gap: var(--space-4);
		border-top: var(--border-double) double var(--color-rule);
		padding-top: var(--space-2);
		font-family: var(--font-controls);
	}

	.entry {
		display: grid;
		grid-template-columns: minmax(0, 1fr);
	}

	.entry > :global(*) {
		grid-area: 1 / 1;
	}

	.entry :global(.label) {
		align-content: center;
		min-height: var(--tap-min);
		font-weight: var(--weight-bold);
		font-size: var(--text-m);
		letter-spacing: normal;
		text-transform: none;
	}

	.entry :global(.button) {
		place-self: start end;
		min-width: var(--tap-min);
		padding: 0;
		font-size: var(--text-control-small);
		font-style: normal;
	}

	.entry :global(input),
	form > :global(.button) {
		min-height: max(var(--space-7), var(--tap-min));
	}

	/* Unlocking is also the progress message, especially with the record still. */
	form > :global(.primary:disabled) {
		opacity: 1;
		cursor: progress;
	}

	.entry :global([aria-invalid='true']) {
		border-color: var(--color-danger);
	}

	[role='alert'] {
		min-height: var(--tap-min);
		color: var(--color-danger);
		font-size: var(--text-control-small);
		text-wrap: pretty;
		overflow-wrap: anywhere;
	}

	@media (min-width: 48rem), (min-width: 36rem) and (max-height: 30rem) {
		.unlock {
			--library-record: var(--library-record-wide);
			grid-template-columns: repeat(2, minmax(0, var(--shelf-column-min)));
			align-items: center;
			column-gap: var(--page-inset);
		}

		form {
			border: none;
			padding-top: var(--space-7);
		}
	}

	@media (max-height: 36rem) {
		.unlock {
			--library-record: var(--unlock-record);
			padding-block: calc(var(--space-3) + var(--safe-top))
				calc(var(--space-3) + var(--safe-bottom));
		}

		h1 {
			margin-top: var(--space-2);
		}

		form {
			padding-top: 0;
			gap: var(--space-3);
		}
	}

	/* Leave the passcode, action and feedback together when the keyboard takes most of the page. */
	@media (max-height: 28rem) and (width < 36rem) {
		.unlock {
			gap: var(--space-2);
		}

		header :global(.album) {
			display: none;
		}

		h1 {
			margin: 0;
		}
	}
</style>
