<script lang="ts">
	import Reader from '#lib/reader/Reader.svelte';
	import { passagesKey } from '#lib/library.js';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{data.book.title} &middot; Readhouse</title>
</svelte:head>

<!-- A new player when the book or how it is cut changes (preparing it can change that). -->
{#key `${data.book.id}:${passagesKey(data.chapter)}`}
	<Reader book={data.book} chapter={data.chapter} start={data.start} cast={data.cast} />
{/key}
