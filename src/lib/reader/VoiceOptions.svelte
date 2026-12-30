<script lang="ts">
	import { voiceName } from '#lib/settings.js';
	import type { QwenVoice } from '#lib/status.js';

	/** The options of a voice Select, grouped by kind. A chosen voice that is gone stays listed. */
	let { voices, chosen }: { voices: readonly QwenVoice[]; chosen: string | null } = $props();

	const groups = $derived([
		{ label: 'Built-in voices', choices: voices.filter((entry) => entry.model === 'CustomVoice') },
		{ label: 'Trained voices', choices: voices.filter((entry) => entry.id.startsWith('trained:')) },
		{ label: 'Cloned voices', choices: voices.filter((entry) => entry.model === 'Base') }
	]);
</script>

{#if chosen && !voices.some((entry) => entry.id === chosen)}
	<option value={chosen}>{voiceName(chosen)}</option>
{/if}
{#each groups as group (group.label)}
	{#if group.choices.length}
		<optgroup label={group.label}>
			{#each group.choices as option (option.id)}
				<option value={option.id}>{voiceName(option.id)}</option>
			{/each}
		</optgroup>
	{/if}
{/each}
