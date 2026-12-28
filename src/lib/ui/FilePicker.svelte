<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLInputAttributes } from 'svelte/elements';

	/** The whole label opens the file chooser and hands over one file. */
	let {
		label,
		children,
		onpick,
		...rest
	}: Omit<HTMLInputAttributes, 'type' | 'onchange'> & {
		label: string;
		readonly children?: Snippet;
		onpick: (file: File) => void;
	} = $props();
</script>

<label class="file" class:illustrated={!!children}>
	<input
		type="file"
		aria-label={children ? label : undefined}
		onchange={(event) => {
			const file = event.currentTarget.files?.[0];
			event.currentTarget.value = '';
			if (file) onpick(file);
		}}
		{...rest}
	/>
	{#if children}{@render children()}{:else}<span>{label}</span>{/if}
</label>

<style>
	.file {
		position: relative;
		display: flex;
		align-items: center;
		justify-content: center;
		min-height: calc(var(--tap-min) * 1.5);
		border: var(--border-thin) dashed var(--color-rule);
		font-weight: var(--weight-medium);
		cursor: pointer;
	}

	.file:focus-within {
		outline: var(--focus-width) solid var(--color-focus);
		outline-offset: var(--focus-offset);
	}

	.illustrated {
		border-style: solid;
	}

	@media (hover: hover) {
		.illustrated:hover:not(:has(input:disabled)) {
			background: var(--color-paper-sunken);
		}
	}

	.file:has(input:disabled) {
		opacity: var(--opacity-disabled);
		cursor: default;
	}

	input {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: inherit;
	}
</style>
