<script lang="ts">
	import type { Snippet } from 'svelte';
	import Button from './Button.svelte';

	let {
		open = $bindable(false),
		title,
		prominent = false,
		contained = false,
		alert = false,
		children,
		actions
	}: {
		open?: boolean;
		title: string;
		/** A title-page heading and double rule for a standalone task. */
		readonly prominent?: boolean;
		/** Allow a list inside the sheet to scroll independently of its controls. */
		readonly contained?: boolean;
		/** A question that needs an answer (see Confirm): no close button, buttons at the end. */
		alert?: boolean;
		children: Snippet;
		/** Buttons under the body, within thumb reach. */
		actions?: Snippet;
	} = $props();

	const titleId = $props.id();

	/** Keeps the native dialog in step with `open`; re-runs whenever `open` changes. */
	function sync(dialog: HTMLDialogElement) {
		if (open && !dialog.open) {
			dialog.showModal();
			// A long book title can scroll the warning out of view before dismissal.
			if (alert) dialog.querySelector('.body')?.scrollTo(0, 0);
		} else if (!open && dialog.open) dialog.close();
	}
</script>

<!-- A native modal dialog: focus trap, Escape and an inert page come from the browser. -->
<dialog
	{@attach sync}
	class:prominent
	role={alert ? 'alertdialog' : undefined}
	aria-labelledby={titleId}
	aria-describedby={alert ? `${titleId}-description` : undefined}
	oncancel={() => (open = false)}
	onclose={(event) => {
		// A shortcut can reopen the sheet before the previous close event arrives.
		if (open && !event.currentTarget.open) open = false;
	}}
	onclick={(event) => {
		if (event.target === event.currentTarget) open = false;
	}}
>
	<div class={['sheet', alert && 'alert']}>
		<header>
			<h2 id={titleId}>{title}</h2>
			{#if !alert}<Button icon="close" aria-label="Close" onclick={() => (open = false)} />{/if}
		</header>
		<div class="body" class:contained id={alert ? `${titleId}-description` : undefined}>
			{@render children()}
		</div>
		{#if actions}
			<div class="actions">{@render actions()}</div>
		{/if}
	</div>
</dialog>

<style>
	dialog {
		width: 100%;
		max-width: 100%;
		max-height: 85dvh;
		margin: auto auto 0;
		padding: 0;
		border: none;
		border-top: var(--border-double) double var(--color-rule);
		border-radius: 0;
		background: var(--color-paper-raised);
		color: var(--color-ink);
		box-shadow: var(--shadow-overlay);
	}

	dialog::backdrop {
		background: var(--color-scrim);
	}

	.sheet {
		display: flex;
		flex-direction: column;
		max-height: 85dvh;
		padding-bottom: var(--safe-bottom);
	}

	header {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		padding: var(--space-2) var(--space-2) var(--space-2) var(--space-5);
		border-bottom: var(--border-thin) solid var(--color-rule-soft);
	}

	h2 {
		font-size: var(--text-l);
		font-weight: var(--weight-medium);
		font-style: italic;
	}

	.prominent {
		background: var(--color-paper);
	}

	.prominent header {
		margin-inline: var(--space-4);
		padding: var(--space-3) 0;
		border-bottom: var(--border-double) double var(--color-rule);
	}

	.prominent h2 {
		font-family: var(--font-reading);
		font-size: var(--text-2xl);
		font-weight: var(--weight-display);
		font-style: normal;
		letter-spacing: var(--tracking-title);
		line-height: var(--leading-tight);
	}

	.prominent .body {
		padding: var(--space-4) var(--space-4) var(--space-1);
	}

	.prominent .actions {
		padding: var(--space-3) var(--space-4) var(--space-4);
	}

	.prominent .contained {
		display: flex;
		flex-direction: column;
		padding-bottom: var(--space-3);
	}

	@media (max-height: 36rem) {
		.prominent:has(.contained) header {
			padding-block: var(--space-1);
		}

		.prominent .contained {
			padding-block: var(--space-2);
		}
	}

	@media (prefers-reduced-motion: no-preference) {
		.prominent[open] {
			transition: transform var(--duration-medium) var(--ease-out);
		}

		@starting-style {
			.prominent[open] {
				transform: translateY(var(--space-5));
			}
		}
	}

	.actions {
		display: grid;
		gap: var(--space-2);
		padding: 0 var(--space-5) var(--space-5);
	}

	.actions :global(.button) {
		width: 100%;
	}

	.alert .actions {
		display: flex;
		flex-wrap: wrap;
	}

	.alert .actions :global(.button) {
		flex: 1 0 auto;
		width: auto;
	}

	@media (max-height: 36rem), (max-width: 23rem) {
		.alert h2 {
			font-size: var(--text-xl);
		}

		.alert header,
		.alert .body,
		.alert .actions {
			padding-block: var(--space-2);
		}

		.alert .actions :global(.button) {
			padding-inline: var(--space-2);
		}
	}

	.body {
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: var(--space-4) var(--space-5) var(--space-5);
	}

	@media (min-width: 48rem) {
		dialog {
			width: min(var(--sheet-width), 100% - var(--space-6));
			margin: auto;
			border: var(--border-thin) solid var(--color-rule);
			outline: var(--border-double) double var(--color-rule);
			outline-offset: var(--space-1);
		}
	}
</style>
