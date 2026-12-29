<script lang="ts">
	import '@fontsource-variable/eb-garamond/wght.css';
	import '@fontsource-variable/eb-garamond/wght-italic.css';
	import '@fontsource-variable/red-hat-display/wght.css';
	import '#lib/design/tokens.css';
	import '#lib/design/base.css';
	import garamondLatin from '@fontsource-variable/eb-garamond/files/eb-garamond-latin-wght-normal.woff2?url';
	import { page } from '$app/state';
	import MiniPlayer from '#lib/reader/MiniPlayer.svelte';
	import { session } from '#lib/reader/session.svelte.js';
	import Toaster from '#lib/ui/Toaster.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	const onReader = $derived(page.route.id === '/book/[id=uuid]');
	const onShelf = $derived(page.route.id === '/');
	const onUnlock = $derived(page.route.id === '/unlock');
</script>

<svelte:head>
	<link rel="preload" href={garamondLatin} as="font" type="font/woff2" crossorigin="anonymous" />
	<link rel="icon" href="/icons/icon.svg" type="image/svg+xml" />
	<link rel="manifest" href="/manifest.webmanifest" />
	<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />
	<meta name="apple-mobile-web-app-capable" content="yes" />
	<meta name="apple-mobile-web-app-title" content="Readhouse" />
	<meta name="apple-mobile-web-app-status-bar-style" content="default" />
	<!-- Keep in step with --color-paper in tokens.css (meta tags can't read CSS variables). -->
	<meta name="theme-color" content="#fbf7ec" media="(prefers-color-scheme: light)" />
	<meta name="theme-color" content="#1b2232" media="(prefers-color-scheme: dark)" />
</svelte:head>

{@render children()}

{#if !onUnlock}
	{#if session.player && (page.error || (!onReader && !onShelf))}
		<MiniPlayer player={session.player} />
	{/if}
	<Toaster />
{/if}
