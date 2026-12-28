<script lang="ts">
	import type { Snippet } from 'svelte';
	import Button from './Button.svelte';
	import Sheet from './Sheet.svelte';

	/**
	 * Asks before something that can't be undone.
	 * Focus starts on the safe answer; Escape and the scrim also mean no.
	 */
	let {
		open = $bindable(false),
		title,
		confirmLabel,
		cancelLabel = 'Keep it',
		onconfirm,
		children
	}: {
		open?: boolean;
		title: string;
		confirmLabel: string;
		cancelLabel?: string;
		onconfirm: () => void;
		children: Snippet;
	} = $props();
</script>

<Sheet bind:open {title} alert prominent>
	<div class="message">{@render children()}</div>
	{#snippet actions()}
		<Button variant="outline" autofocus onclick={() => (open = false)}>{cancelLabel}</Button>
		<Button
			variant="danger-solid"
			onclick={() => {
				open = false;
				onconfirm();
			}}>{confirmLabel}</Button
		>
	{/snippet}
</Sheet>

<style>
	.message {
		font: var(--weight-regular) var(--text-reading) / var(--leading-ui) var(--font-reading);
		overflow-wrap: anywhere;
	}
</style>
