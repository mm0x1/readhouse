/**
 * The main reading flow, on phone and desktop viewports, against the production build and the
 * fake Qwen3-TTS (short silent passages, so playback advances quickly).
 */

import { gzipSync } from 'node:zlib';
import { expect, test, type Page } from '@playwright/test';
import { hasFfmpeg, lockedURL, settle } from './books.js';

const TEST_PASSCODE = 'correct horse';

const STORY = [
	'Chapter 1',
	'',
	'The lamp was lit before the rain began. Everyone in the house could hear it on the roof.',
	'',
	'A second paragraph follows, short and sweet.',
	'',
	'Chapter 2',
	'',
	'Morning came grey and quiet.',
	'',
	'Chapter 3',
	'',
	'The end of the test story.'
].join('\n');

async function addPastedBook(page: Page, title: string, library = '/') {
	await page.goto(library);
	await page.getByRole('button', { name: 'Add a book' }).click();
	const sheet = page.getByRole('dialog', { name: 'Add a book' });
	await expect(sheet).toBeVisible();
	await sheet.getByPlaceholder('Title (optional)').fill(title);
	await sheet.getByPlaceholder('Paste here').fill(STORY);
	await sheet.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page).toHaveURL(/\/book\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1, name: 'Chapter 1' })).toBeVisible();
}

/**
 * The book's contents: a sheet on phones, the sidebar on desktop (always open). `close` closes
 * the sheet and does nothing on desktop.
 */
async function openContents(page: Page) {
	const button = page.getByRole('button', { name: 'Contents' });
	if (await button.isVisible()) {
		await button.click();
		const sheet = page.getByRole('dialog', { name: 'Contents' });
		return {
			list: sheet,
			sheet: true,
			close: () => sheet.getByRole('button', { name: 'Close' }).click()
		};
	}
	return {
		list: page.getByRole('navigation', { name: 'Contents' }),
		sheet: false,
		close: async () => {}
	};
}

/**
 * Settings, once it is live. Its Qwen3-TTS check starts only after hydration; a control used
 * before then can be reset by hydration (a radio ticked on WebKit came back unticked).
 */
async function openSettings(page: Page) {
	await page.goto('/settings');
	await expect(page.getByText('Checking Qwen3-TTS')).toHaveCount(0);
}

/** The way back to the library: the header's back button, or the sidebar's on desktop. */
const libraryLink = (page: Page) => page.getByRole('link', { name: /^(Library|The shelf)$/ });

/**
 * Records every passage marked as being read from now on, as "<chapter heading>: <passage text>", however
 * fast playback runs: headless browsers without an audio device can finish a passage almost
 * instantly, too fast to catch by polling the page.
 */
async function recordPassages(page: Page): Promise<() => Promise<string[]>> {
	await page.evaluate(() => {
		const seen: string[] = [];
		(window as unknown as { seen: string[] }).seen = seen;
		const record = () => {
			const current = document.querySelector('article.page [aria-current="true"]');
			const text = `${document.querySelector('h1')?.textContent}: ${current?.textContent?.trim()}`;
			if (current && seen.at(-1) !== text) seen.push(text);
		};
		new MutationObserver(record).observe(document.body, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ['aria-current']
		});
	});
	return () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
}

test('reads a pasted book aloud and keeps going between passages and chapters', async ({
	page
}, testInfo) => {
	const title = `Rain ${testInfo.project.name}`;
	await addPastedBook(page, title);

	const article = page.locator('article.page');
	await expect(article.getByText('The lamp was lit')).toBeVisible();

	const seen = await recordPassages(page);

	await page.getByRole('button', { name: 'Play' }).click();
	// Screen readers hear that reading started, and each new chapter, but not every passage.
	const announced = page.locator('[data-player] [aria-live]');
	await expect(announced).toHaveText(/^Reading Chapter \d$/);
	// It reads the passages in order and carries on into the next chapter by itself.
	await expect
		.poll(seen, { timeout: 20_000 })
		.toEqual(
			expect.arrayContaining([
				expect.stringMatching(/^Chapter 1: The lamp was lit/),
				expect.stringMatching(/^Chapter 1: A second paragraph/),
				expect.stringMatching(/^Chapter 2: Morning came grey/)
			])
		);
	const order = await seen();
	expect(order.findIndex((s) => s.includes('The lamp'))).toBeLessThan(
		order.findIndex((s) => s.includes('A second paragraph'))
	);
	expect(order.findIndex((s) => s.includes('A second paragraph'))).toBeLessThan(
		order.findIndex((s) => s.includes('Morning came'))
	);

	// Pause (or, if it already reached the end of the book, it has stopped by itself).
	const pause = page.getByRole('button', { name: 'Pause' });
	if (await pause.isVisible()) {
		await pause.click();
		await expect(announced).toHaveText('Paused');
	}
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();

	// Contents jumps to a chapter.
	const contents = await openContents(page);
	await contents.list.getByRole('button', { name: /^Chapter 3/ }).click();
	if (contents.sheet) await expect(contents.list).toBeHidden();
	await expect(page.getByRole('heading', { level: 1, name: 'Chapter 3' })).toBeVisible();

	// Back in the library the book shows its place, and the listening session continues.
	await libraryLink(page).click();
	await expect(page.getByRole('link', { name: new RegExp(title) }).first()).toContainText(
		'Chapter 3 of 3'
	);
	await expect(page.getByRole('complementary', { name: 'Now reading' })).toContainText(title);
});

// The player's audio element is never attached to the page.
async function capturePlayerAudio(page: Page) {
	await page.addInitScript(() => {
		const Native = window.Audio;
		window.Audio = function (src?: string) {
			const audio = new Native(src);
			(window as unknown as { playerAudio: HTMLAudioElement }).playerAudio = audio;
			return audio;
		} as unknown as typeof Audio;
	});
}

test('Home Screen audio advances without page progress callbacks', async ({ page }, testInfo) => {
	// Real native HLS support varies by the codecs shipped with the test browser.
	test.skip(
		!hasFfmpeg() ||
			!(await page.evaluate(() => new Audio().canPlayType('application/vnd.apple.mpegurl'))),
		'Requires native HLS and FFmpeg'
	);
	await page.addInitScript(() => {
		Object.defineProperty(navigator, 'standalone', { value: true });
		Object.defineProperty(document, 'hidden', { value: true });
	});
	await addPastedBook(page, `Continuous ${testInfo.project.name}`);
	const requests: string[] = [];
	page.on('request', (request) => {
		if (request.url().includes('/api/speech')) requests.push(new URL(request.url()).pathname);
	});
	await page.getByRole('button', { name: 'Play' }).click();
	await expect(page.getByText('The end.', { exact: true })).toBeVisible({ timeout: 20_000 });
	await expect(page.getByRole('heading', { name: 'Chapter 3', level: 1 })).toBeVisible();
	expect(requests.filter((path) => path === '/api/speech/stream')).toHaveLength(1);
	expect(requests).not.toContain('/api/speech');
	expect(requests.filter((path) => path.endsWith('/index.m3u8')).length).toBeGreaterThan(1);
	for (let i = 0; i < 4; i++)
		expect(requests.some((path) => path.endsWith(`/${i}.aac`))).toBe(true);
});

test('a pause right as a passage ends stays paused', async ({ page }, testInfo) => {
	await capturePlayerAudio(page);
	await addPastedBook(page, `Pause ${testInfo.project.name}`);
	await page.getByRole('button', { name: 'Play' }).click();
	await expect(
		page.locator('article.page .speaking, article.page [aria-current="true"]').first()
	).toBeVisible();
	await expect(page.getByText('Preparing the next passage')).toBeHidden();

	await page.getByRole('button', { name: 'Pause' }).click();
	// The passage's own end arrives just after the tap, as it can on a phone.
	await page.evaluate(() =>
		(window as unknown as { playerAudio: HTMLAudioElement }).playerAudio.dispatchEvent(
			new Event('ended')
		)
	);
	// Long enough for a wrongly started passage to load and play, too short for it to finish.
	await page.waitForTimeout(400);
	expect(
		await page.evaluate(
			() => (window as unknown as { playerAudio: HTMLAudioElement }).playerAudio.paused
		)
	).toBe(true);
	await expect(page.locator('[data-player] [aria-live]')).toHaveText('Paused');
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});

test.describe(() => {
	// page.route can't see requests from a page a service worker controls.
	test.use({ serviceWorkers: 'block' });

	test('a failed page can be retried without losing the listening session', async ({
		page
	}, testInfo) => {
		const title = `Retry page ${testInfo.project.name}`;
		await addPastedBook(page, title);
		await libraryLink(page).click();
		const settingsData = '**/settings/__data.json*';
		await page.route(settingsData, (route) =>
			route.fulfill({ status: 503, json: { message: 'Internal error details' } })
		);
		await page.getByRole('link', { name: 'Settings' }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('This page didn\u2019t open.');
		await expect(page.getByText('Internal error details')).toHaveCount(0);
		const player = page.getByRole('complementary', { name: 'Now reading' });
		await expect(player).toContainText(title);
		const retry = page.getByRole('button', { name: 'Try again' });
		await retry.focus();
		await page.keyboard.press('Enter');
		await expect(page.getByRole('status')).toContainText('Still unavailable');
		await expect(retry).toBeFocused();
		await page.unroute(settingsData);
		await retry.click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
		await expect(player).toContainText(title);
	});

	test('Unlock distinguishes a rejected passcode from a lost connection', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		const settings = `${lockedURL()}/settings`;
		await page.goto(settings);
		await settle(page);
		const input = page.getByLabel('Passcode', { exact: true });
		const unlock = page.getByRole('button', { name: 'Unlock', exact: true });
		const problem = page.getByRole('alert');
		await input.fill('mistyped');
		await page.getByRole('button', { name: 'Show passcode' }).click();
		await expect(input).toHaveAttribute('type', 'text');
		await page.getByRole('button', { name: 'Hide passcode' }).click();
		await expect(input).toHaveAttribute('type', 'password');
		await unlock.click();
		await expect(page.getByRole('button', { name: /Unlocking/ })).toBeDisabled();
		await expect(page.locator('.disc')).toHaveCSS('transform', 'none');
		await expect(problem).toContainText('That passcode is not right');
		await expect(input).toHaveValue('');
		await expect(input).toBeFocused();
		await expect(input).toHaveAttribute('aria-invalid', 'true');

		await page.route('**/api/unlock', (route) => route.abort(), { times: 1 });
		await input.fill(TEST_PASSCODE);
		await expect(problem).toBeEmpty();
		await input.press('Enter');
		await expect(problem).toContainText('Check your connection');
		await expect(input).toHaveValue(TEST_PASSCODE);
		await expect(input).toHaveAttribute('type', 'password');
		await unlock.click();
		await expect(page).toHaveURL(settings);
	});

	test('Contents clears stale results and retries search and offline saves', async ({
		page
	}, testInfo) => {
		await addPastedBook(page, `Retry ${testInfo.project.name}`);
		const { list, sheet } = await openContents(page);
		const field = list.getByRole('searchbox');
		await field.fill('lamp');
		await expect(list.locator('mark')).toHaveText('lamp');
		await page.route('**/search?*', (route) => route.fulfill({ status: 503 }), { times: 1 });
		await field.fill('GREY and');
		await expect(list.getByRole('status')).toContainText('Check the connection');
		await expect(list.locator('mark')).toHaveCount(0);
		await list.getByRole('button', { name: 'Try again' }).click();
		await expect(list.locator('mark')).toHaveText('grey and');
		await list.getByRole('button', { name: 'Clear search' }).click();
		await expect(field).toBeFocused();

		await page.route('**/api/speech', (route) => route.fulfill({ status: 503 }), { times: 1 });
		await list.getByRole('button', { name: 'Save Chapter 2 for offline listening' }).click();
		const problem = sheet ? list.getByRole('alert') : page.getByRole('list', { name: 'Problems' });
		await expect(problem).toContainText('wasn\u2019t saved');
		await problem.getByRole('button', { name: 'Try again' }).click();
		await expect(list.getByRole('button', { name: /Chapter 2 is saved/ })).toBeVisible({
			timeout: 15000
		});
		await expect(problem).toBeHidden();
	});

	test('changing a line cancels the queue and a failed preview can be retried', async ({
		page
	}) => {
		const path = '**/api/qwen/preview';
		const pending = Promise.withResolvers<void>();
		const requests: unknown[] = [];
		await page.route(
			path,
			async (route) => {
				requests.push(route.request().postDataJSON());
				await pending.promise;
				await route.fulfill({ status: 503, json: { message: 'Old request' } });
			},
			{ times: 2 }
		);
		await openSettings(page);
		await page.getByRole('button', { name: 'Compare voices' }).click();
		const sheet = page.getByRole('dialog', { name: 'Compare voices' });
		await sheet.getByRole('button', { name: 'Play all' }).click();
		await expect.poll(() => requests.length).toBe(1);
		await expect(sheet.getByRole('status')).toContainText('Preparing River');
		await sheet.getByRole('button', { name: 'Next voice' }).click();
		await expect.poll(() => requests.length).toBe(2);
		await expect(sheet.getByRole('status')).toContainText('Preparing Cedar');
		await sheet.getByLabel('Test sentence').fill('A fresh sentence.');
		pending.resolve();
		const play = sheet.getByRole('button', { name: 'Play Cedar' });
		await page.route(path, (route) => route.fulfill({ status: 503, json: { message: 'Busy' } }), {
			times: 1
		});
		await play.click();
		await expect(sheet.getByRole('status')).toContainText('Busy');
		const response = page.waitForResponse(path);
		await play.click();
		expect((await response).ok()).toBe(true);
		await expect(sheet.getByRole('status')).not.toContainText(/Busy|Old request/);
	});

	test('retrying the Qwen3-TTS check keeps unsaved voice edits', async ({ page }) => {
		await page.route('**/api/status', (route) => route.fulfill({ status: 503 }), { times: 1 });
		await openSettings(page);
		await page.getByLabel('Language', { exact: true }).selectOption('fr');
		await page.getByRole('link', { name: 'Check Qwen3-TTS' }).click();
		await page.getByRole('button', { name: 'Retry connection' }).click();
		await expect(page.getByText(/^Connected/)).toBeVisible();
		await expect(page.getByLabel('Language', { exact: true })).toHaveValue('fr');
		await expect(page.getByText('Unsaved changes')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Retry connection' })).toHaveCount(0);
	});

	test('Listen starts at the saved chapter on the shelf and Read keeps the session', async ({
		page
	}, testInfo) => {
		const title = `On the record ${testInfo.project.name}`;
		await addPastedBook(page, title);
		const contents = await openContents(page);
		await contents.list.getByRole('button', { name: /^Chapter 2/ }).click();
		await libraryLink(page).click();
		await expect(page).toHaveURL('/');
		await expect(page.getByText('Chapter 2 of 3', { exact: false })).toBeVisible();
		// A fresh visit has no player or chapter data in memory.
		await page.reload();
		await settle(page);
		const current = page.getByRole('complementary', { name: 'Now reading' });
		await expect(page.getByRole('link', { name: new RegExp(title) })).toHaveCount(1);
		const listen = current.getByRole('button', { name: 'Listen' });
		await page.route(
			'**/api/speech',
			(route) => route.fulfill({ status: 503, json: { message: 'Offline' } }),
			{ times: 1 }
		);
		const first = page.waitForRequest('**/api/speech');
		await listen.click();
		expect((await first).postDataJSON()).toMatchObject({ chapter: 1, passage: 0 });
		await expect(current.getByRole('status')).toContainText('Qwen3-TTS');

		await page.emulateMedia({ reducedMotion: 'reduce' });
		await listen.click();
		await expect(current.getByText('Now playing')).toBeVisible();
		await expect(current.locator('.disc')).toHaveCSS('transform', 'none');
		await current.getByRole('button', { name: 'Pause' }).click();
		await expect(listen).toBeVisible();
		await current.getByRole('link', { name: 'Read', exact: true }).click();
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Chapter 2');
		await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
	});

	test('short dialogue is read together, and passage length is a setting', async ({
		page
	}, testInfo) => {
		const dialogue = [
			'\u201cYou came back.\u201d',
			'',
			'\u201cI said I would.\u201d',
			'',
			'\u201cYou say a lot of things.\u201d',
			'',
			'She laughed.',
			'',
			'The rain had stopped by the time they walked down to the harbour, and the lamps along the quay were coming on one by one.'
		].join('\n');
		await page.goto('/');
		await page.getByRole('button', { name: 'Add a book' }).click();
		const sheet = page.getByRole('dialog', { name: 'Add a book' });
		await sheet.getByPlaceholder('Title (optional)').fill(`Dialogue ${testInfo.project.name}`);
		await sheet.getByPlaceholder('Paste here').fill(dialogue);
		await sheet.getByRole('button', { name: 'Add', exact: true }).click();
		await expect(page).toHaveURL(/\/book\//);
		const reader = page.url();
		const chars: number[] = [];
		await page.route('**/api/speech', async (route) => {
			chars.push((route.request().postDataJSON() as { chars: number }).chars);
			await route.continue();
		});

		// Four short paragraphs, one passage: all of them are marked as the place to read from.
		const marked = page.locator('article.page p:has(.speaking)');
		await expect(marked).toHaveCount(4);
		await expect(marked.first()).toContainText('You came back.');
		await expect(marked.last()).toContainText('She laughed.');
		await page.getByRole('button', { name: 'Play' }).click();
		await expect.poll(() => chars.length).toBeGreaterThan(0);
		await page.getByRole('button', { name: 'Pause' }).click();
		expect(new Set(chars)).toEqual(new Set([125]));

		// A shorter length, saved for the library, is what the reader asks for next time.
		await openSettings(page);
		await page.getByLabel('Passage length').fill('60');
		await page.getByRole('button', { name: 'Save voice' }).click();
		await expect(page.getByText('Saved.')).toBeVisible();
		chars.length = 0;
		await page.goto(reader);
		await page.getByRole('button', { name: 'Play' }).click();
		await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
		await expect.poll(() => chars.length).toBeGreaterThan(0);
		expect(new Set(chars)).toEqual(new Set([60]));
		await page.getByRole('button', { name: 'Pause' }).click();

		// Back to the default for the other tests.
		await openSettings(page);
		await page.getByLabel('Passage length').fill('125');
		await page.getByRole('button', { name: 'Save voice' }).click();
		await expect(page.getByText('Saved.')).toBeVisible();
	});

	test('how much audio is prepared ahead is a setting', async ({ page }, testInfo) => {
		await addPastedBook(page, `Buffer ${testInfo.project.name}`);
		const reader = page.url();
		const priorities: string[] = [];
		await page.route('**/api/speech', async (route) => {
			priorities.push((route.request().postDataJSON() as { priority: string }).priority);
			await route.continue();
		});
		const listen = async () => {
			priorities.length = 0;
			await page.goto(reader);
			await page.getByRole('button', { name: 'Play' }).click();
			await expect(page.getByText('Preparing the next passage')).toBeHidden();
			await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
			await page.waitForTimeout(300);
			await page.getByRole('button', { name: 'Pause' }).click();
			return [...priorities];
		};

		// One passage ahead, started at once: the passage itself, then one prepared behind it.
		await openSettings(page);
		await page.getByLabel('Prepare ahead').fill('1');
		await expect(page.getByText(/1 passage, about \d+ s/)).toBeVisible();
		expect(await listen()).toEqual(['now', 'soon']);

		// Two ahead, both ready before playing: the wait asks for them first.
		await openSettings(page);
		await page.getByLabel('Prepare ahead').fill('2');
		await page.getByLabel('Before playing, have ready').fill('2');
		await expect(page.getByText('2 more passages')).toBeVisible();
		expect((await listen()).slice(0, 3)).toEqual(['now', 'now', 'now']);
	});
});

test('tapping a paragraph reads from there', async ({ page }, testInfo) => {
	await addPastedBook(page, `Tap ${testInfo.project.name}`);
	const seen = await recordPassages(page);
	await page.getByText('A second paragraph follows').click();
	await expect
		.poll(seen)
		.toEqual(expect.arrayContaining([expect.stringMatching(/^Chapter 1: A second paragraph/)]));
	expect((await seen()).some((s) => s.includes('The lamp'))).toBe(false);
	const pause = page.getByRole('button', { name: 'Pause' });
	if (await pause.isVisible()) await pause.click();
});

test('following the voice scrolls without gliding when motion is reduced', async ({
	page
}, testInfo) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.addInitScript(() => {
		const behaviours: string[] = [];
		(window as unknown as { behaviours: string[] }).behaviours = behaviours;
		const scroll = Element.prototype.scrollIntoView;
		Element.prototype.scrollIntoView = function (options?: boolean | ScrollIntoViewOptions) {
			if (typeof options === 'object') behaviours.push(options.behavior ?? 'auto');
			return scroll.call(this, options);
		};
	});
	await addPastedBook(page, `Still ${testInfo.project.name}`);
	await page.getByText('A second paragraph follows').click();
	const behaviours = () =>
		page.evaluate(() => (window as unknown as { behaviours: string[] }).behaviours);
	await expect.poll(behaviours).toContain('instant');
	expect(await behaviours()).not.toContain('smooth');
	const pause = page.getByRole('button', { name: 'Pause' });
	if (await pause.isVisible()) await pause.click();
});

test('chapter text stays below the safe area and fullscreen keeps the reading place', async ({
	page
}, testInfo) => {
	const narrow = testInfo.project.name !== 'desktop';
	if (narrow) {
		// Exercise an installed phone without the element Fullscreen API.
		await page.addInitScript(() =>
			Object.defineProperty(document, 'fullscreenEnabled', { value: false })
		);
	}
	const response = await page.request.post('/api/books/paste', {
		data: {
			title: 'A very long walk',
			text:
				'Chapter 1\n\n' +
				'The hills stood out sharply against the morning sky.\n\n'.repeat(100) +
				'Chapter 2\n\nWe walked to the sea.'
		}
	});
	const { id } = (await response.json()) as { id: string };
	await page.goto(`/book/${id}`);
	const main = page.getByRole('main');
	const enter = page.getByRole('button', { name: 'Enter fullscreen' });
	await expect(enter).toBeVisible();
	if (narrow)
		await page.evaluate(() => document.documentElement.style.setProperty('--safe-top', '48px'));
	await page.evaluate(() => document.fonts.ready);
	await main.evaluate((el) => el.scrollTo(0, 900));
	if (narrow) {
		const header = page.locator('header.top');
		await expect(header).toContainText('Chapter 1');
		const bottom = await header.evaluate((el) => el.getBoundingClientRect().bottom);
		expect(bottom).toBeGreaterThanOrEqual(48 + 44);
		expect(await main.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThanOrEqual(
			bottom
		);
		expect(
			await page.evaluate(() => document.elementFromPoint(innerWidth / 2, 12)?.closest('main'))
		).toBeNull();
	}
	const place = await main.evaluate((el) => el.scrollTop);
	await enter.click();
	const exit = page.getByRole('button', { name: 'Exit fullscreen' });
	await expect(exit).toBeFocused();
	await expect(libraryLink(page)).toBeHidden();
	await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
	expect(Math.abs((await main.evaluate((el) => el.scrollTop)) - place)).toBeLessThan(35);
	if (narrow) await page.keyboard.press('Escape');
	else await exit.click();
	await expect(enter).toBeFocused();
	await expect(libraryLink(page)).toBeVisible();
	expect(Math.abs((await main.evaluate((el) => el.scrollTop)) - place)).toBeLessThan(35);
});

test('Contents centres the current chapter and keeps Find visible', async ({ page }, testInfo) => {
	const chapters = Array.from(
		{ length: 40 },
		(_, i) => `Chapter ${i + 1}\n\nThe ${i + 1}th chapter, with a title long enough to wrap.`
	);
	const added = await page.request.post('/api/books/paste', {
		data: { title: `Sidebar ${testInfo.project.name}`, text: chapters.join('\n\n') },
		headers: { 'content-type': 'application/json' }
	});
	const { id } = (await added.json()) as { id: string };
	const placed = await page.request.put(`/api/books/${id}/progress`, {
		data: { chapter: 30, block: 0 },
		headers: { 'content-type': 'application/json' }
	});
	expect(placed.status()).toBe(204);
	await page.goto(`/book/${id}`);
	const { list, sheet } = await openContents(page);
	const viewport = sheet ? list.locator('ol.contents') : list;
	const current = list.locator('[aria-current="true"]');
	await expect(current).toHaveText(/Chapter 31/);
	await expect(list.getByRole('searchbox')).toBeInViewport({ ratio: 1 });
	await expect(current).toBeInViewport({ ratio: 1 });
	await expect
		.poll(async () => {
			const [box, row] = await Promise.all([viewport.boundingBox(), current.boundingBox()]);
			if (!box || !row) return Infinity;
			// Centred: chapters before and after it show too.
			return Math.abs(row.y + row.height / 2 - (box.y + box.height / 2)) / row.height;
		})
		.toBeLessThan(1);
	expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('finding words from Contents goes there, paused, and Play reads from there', async ({
	page
}, testInfo) => {
	await addPastedBook(page, `Find ${testInfo.project.name}`);
	// Contents opens with its chapters and the keyboard down; the field is at its top.
	const contents = await openContents(page);
	const field = contents.list.getByRole('searchbox', { name: 'Find in the book' });
	await expect(field).not.toBeFocused();
	await expect(contents.list.getByRole('button', { name: /^Chapter 2/ })).toBeVisible();

	await field.fill('zebra');
	await expect(contents.list.getByRole('status')).toHaveText(
		'Nothing found for \u201czebra\u201d.'
	);
	await field.fill('GREY and');
	await expect(contents.list.getByRole('status')).toHaveText('1 place in 1 chapter');
	// The places replace the chapters (and Make the audiobook).
	await expect(contents.list.getByRole('button', { name: /Make the audiobook/i })).toHaveCount(0);
	const hit = contents.list.getByRole('button', { name: /^Chapter 2/ });
	await expect(hit).toHaveCount(1);
	await expect(hit.locator('mark')).toHaveText('grey and');
	await hit.click();

	if (contents.sheet) await expect(page.getByRole('dialog', { name: 'Contents' })).toBeHidden();
	await expect(page.getByRole('heading', { level: 1, name: 'Chapter 2' })).toBeVisible();
	await expect(page.locator('article.page .speaking')).toHaveText('Morning came grey and quiet.');
	await expect(page.getByText('Your place is now here. Play reads from it.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
	expect(await page.evaluate(() => CSS.highlights.get('found')?.size)).toBe(1);

	const seen = await recordPassages(page);
	await page.getByRole('button', { name: 'Play' }).click();
	await expect
		.poll(seen)
		.toEqual(expect.arrayContaining([expect.stringMatching(/^Chapter 2: Morning came grey/)]));
	expect(await page.evaluate(() => CSS.highlights.has('found'))).toBe(false);

	// Contents shows its chapters again, the field empty; picked after reading, paused there.
	const again = await openContents(page);
	const field2 = again.list.getByRole('searchbox', { name: 'Find in the book' });
	await expect(field2).toHaveValue('');
	await expect(again.list.getByRole('button', { name: /^Chapter 3/ })).toBeVisible();
	await field2.fill('lamp');
	await again.list.getByRole('button', { name: /^Chapter 1/ }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Chapter 1' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
	await expect(page.locator('article.page .speaking')).toContainText('The lamp was lit');
});

test('/ goes to the find field', async ({ page }, testInfo) => {
	await addPastedBook(page, `Slash ${testInfo.project.name}`);
	await page.keyboard.press('/');
	const field = page.getByRole('searchbox', { name: 'Find in the book' }).locator('visible=true');
	await expect(field).toBeFocused();
	const sheet = page.getByRole('dialog', { name: 'Contents' });
	if (await sheet.isVisible()) {
		await page.keyboard.press('Escape');
		await expect(sheet).toBeHidden();
		await page.keyboard.press('/');
		await expect(field).toBeFocused();
	}
	// Typing a / in the field is just a character.
	await page.keyboard.type('a/b');
	await expect(field).toHaveValue('a/b');
});

test('a place deep in a long chapter is on screen after finding it and reopening the book', async ({
	page
}, testInfo) => {
	const paragraphs = Array.from(
		{ length: 400 },
		(_, i) => `Paragraph ${i + 1} goes on for a while, long enough to wrap onto a few lines.`
	);
	paragraphs[379] = 'Here, near the end, a quokka smiles at the reader.';
	const added = await page.request.post('/api/books/paste', {
		data: {
			title: `Deep ${testInfo.project.name}`,
			text: ['Chapter 1', ...paragraphs].join('\n\n')
		},
		headers: { 'content-type': 'application/json' }
	});
	const { id } = (await added.json()) as { id: string };
	await page.goto(`/book/${id}`);
	const contents = await openContents(page);
	await contents.list.getByRole('searchbox', { name: 'Find in the book' }).fill('quokka');
	await contents.list.getByRole('button', { name: /quokka/ }).click();
	await expect(page.locator('article.page').getByText('a quokka smiles')).toBeInViewport({
		ratio: 1
	});
	await expect
		.poll(() =>
			page.evaluate(() => {
				const range = [...(CSS.highlights.get('found') ?? [])][0] as Range | undefined;
				const top = range?.getBoundingClientRect().top ?? -1;
				return top > 0 && top < innerHeight;
			})
		)
		.toBe(true);

	// No browser scroll restoration or live player to bring the saved words back into view.
	await page.goto('/');
	await settle(page);
	await page
		.getByRole('link')
		.filter({ hasText: `Deep ${testInfo.project.name}` })
		.click();
	await expect(page.locator('article.page').getByText('a quokka smiles')).toBeInViewport({
		ratio: 1
	});
	await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
});

test('the player says how far into the book, unless this device turns it off', async ({
	page
}, testInfo) => {
	await addPastedBook(page, `Progress ${testInfo.project.name}`);
	const reader = page.url();
	const player = page.locator('[data-player]');
	await expect(player.getByText('0%', { exact: true })).toBeVisible();
	await expect(player.getByText('of the book')).toBeVisible();

	await openSettings(page);
	const show = page.getByRole('checkbox', { name: 'Show how far into the book I am' });
	await expect(show).toBeChecked();
	await show.uncheck();
	await page.goto(reader);
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
	await expect(player.getByText('of the book')).toHaveCount(0);
	await page.reload();
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
	await expect(player.getByText('of the book')).toHaveCount(0);

	await openSettings(page);
	await show.check();
	await page.goto(reader);
	await expect(player.getByText('of the book')).toBeVisible();
});

test('theme choice applies immediately and survives a reload', async ({ page }) => {
	await openSettings(page);
	await page.getByLabel('Sepia').check();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia');
	await page.reload();
	await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia');
	// The first paint restores the paper before the radio group reads the saved choice.
	await expect(page.getByLabel('Sepia')).toBeChecked();
	await page.getByLabel('Match device').check();
	await expect(page.getByLabel('Match device')).toBeChecked();
	await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
});

test('settings show Qwen3-TTS voices and save the voice', async ({ page }) => {
	await openSettings(page);
	await expect(page.getByText(/^Connected/)).toBeVisible();
	await page.getByRole('combobox', { name: 'Voice', exact: true }).selectOption('aiden');
	await page.getByRole('button', { name: 'Save voice' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await page.getByRole('combobox', { name: 'Voice', exact: true }).selectOption('ryan');
	await expect(page.getByText('Unsaved changes')).toBeVisible();
	await expect(page.getByText('Saved.')).toHaveCount(0);
	await page.reload();
	await expect(page.getByRole('combobox', { name: 'Voice', exact: true })).toHaveValue('aiden');
	await page.getByRole('combobox', { name: 'Voice', exact: true }).selectOption('ryan');
	await page.getByRole('button', { name: 'Save voice' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await page.reload();
	await expect(page.getByText(/^Connected/)).toBeVisible();
	await expect(page.getByRole('combobox', { name: 'Voice', exact: true })).toHaveValue('ryan');

	await page.getByRole('button', { name: 'Stop preparing audio' }).click();
	await expect(page.getByRole('list', { name: 'Notices' })).toContainText(
		'Qwen3-TTS stopped preparing audio.'
	);
});

test('dialogue can have a voice of its own, with a warning', async ({ page }) => {
	await openSettings(page);
	await expect(page.getByLabel('One voice')).toBeChecked();
	const second = page.getByRole('combobox', { name: 'Dialogue voice' });
	await expect(second).toHaveCount(0);
	await page.getByLabel('Narrator and dialogue').check();
	await expect(page.getByText('Experimental').first()).toBeVisible();
	await expect(page.getByText('Every character shares the dialogue voice.')).toBeVisible();
	await expect(second).toHaveValue('');
	await second.selectOption('clone:River');
	const pending = page.waitForResponse('**/api/qwen/preview');
	await page.getByRole('button', { name: 'Hear the dialogue voice' }).click();
	expect((await pending).request().postDataJSON()).toMatchObject({
		voice: 'clone:River',
		instructions: ''
	});
	await page.getByRole('button', { name: 'Save voice' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await page.reload();
	await expect(second).toHaveValue('clone:River');

	await page.getByLabel('One voice').check();
	await page.getByRole('button', { name: 'Save voice' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
});

test('compare added voices on the same line and keep favorites across pickers', async ({
	page
}) => {
	await openSettings(page);
	const voice = page.getByRole('combobox', { name: 'Voice', exact: true });
	const before = await voice.inputValue();
	const requests: unknown[] = [];
	page.on('request', (request) => {
		if (request.url().endsWith('/api/qwen/preview')) requests.push(request.postDataJSON());
	});
	const open = page.getByRole('button', { name: 'Compare voices' });
	await open.click();
	const sheet = page.getByRole('dialog', { name: 'Compare voices' });
	const sentence = sheet.getByLabel('Test sentence');
	const group = sheet.getByLabel('Voices to compare');
	const all = sheet.getByRole('button', { name: 'Play all' });
	await expect(group).toHaveValue('added');
	await expect(sheet.getByRole('listitem')).toHaveCount(2);
	await sentence.fill('  ');
	await expect(all).toBeDisabled();
	const text = 'I was certain I had seen that face before.';
	await sentence.fill(text);
	await all.click();
	await expect.poll(() => requests.length).toBe(2);
	await expect(all).toBeVisible();
	expect(requests).toMatchObject([
		{ text, settings: { voice: 'clone:River', instructions: '' } },
		{ text, settings: { voice: 'trained:Cedar', instructions: '' } }
	]);
	const star = sheet.getByRole('button', { name: 'Favorite River' });
	await star.click();
	await expect(star).toHaveAttribute('aria-pressed', 'true');
	await group.selectOption('favorites');
	await expect(sheet.getByRole('listitem')).toHaveCount(1);
	await sheet.getByRole('button', { name: 'Play River' }).click();
	await expect(all).toBeVisible();
	expect(requests).toHaveLength(2);
	await group.selectOption('all');
	await expect(sheet.getByRole('listitem')).toHaveCount(5);
	await sentence.fill('Can you hear it?');
	await sheet.getByRole('button', { name: 'Play River' }).click();
	await expect.poll(() => requests.at(-1)).toMatchObject({ text: 'Can you hear it?' });
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(voice).toHaveValue(before);
	await page.reload();
	await expect(voice.locator('optgroup[label="Favorites"] option')).toHaveText(/River/);
	await expect(voice).toHaveValue(before);
	await page.getByLabel('Narrator and dialogue').check();
	await expect(page.locator('#dialogue-voice optgroup[label="Favorites"] option')).toHaveText(
		/River/
	);
	await voice.selectOption('clone:River');
	await open.click();
	await star.click();
	await expect(star).toHaveAttribute('aria-pressed', 'false');
	await sheet.getByRole('button', { name: 'Close' }).click();
	await expect(voice).toHaveValue('clone:River');
	await expect(voice.locator('optgroup[label="Favorites"]')).toHaveCount(0);
});

test('a full cast: find the characters, then give one a voice', async ({ page }) => {
	const response = await page.request.post('/api/books/paste', {
		data: { title: 'The Cast', text: '"Yes," she said.\n\n"No."\n\n"Well."' }
	});
	const { id } = (await response.json()) as { id: string };
	await openSettings(page);
	await page.getByLabel('Full cast').check();
	await expect(page.getByText('It makes mistakes')).toBeVisible();
	await page.getByRole('button', { name: 'Save voice' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();

	await page.goto(`/book/${id}`);
	const contents = await openContents(page);
	await contents.list.getByRole('link', { name: 'Choose the cast' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Cast' })).toBeVisible();
	await page.getByRole('button', { name: 'Find the characters' }).click();
	const anna = page.getByRole('combobox', { name: 'Anna' });
	await expect(anna).toHaveValue('');
	await expect(page.getByRole('combobox', { name: 'Unnamed speaker' })).toBeVisible();
	const saved = page.waitForResponse((answer) => answer.request().method() === 'PUT');
	await anna.selectOption('clone:River');
	expect((await saved).status()).toBe(204);
	await page.reload();
	await expect(anna).toHaveValue('clone:River');
	await page.getByRole('button', { name: 'Compare voices' }).click();
	await expect(page.getByLabel('Test sentence')).toBeVisible();
	await page.getByRole('button', { name: 'Close', exact: true }).click();
	await expect(anna).toHaveValue('clone:River');

	const chapter = page.waitForResponse('**/api/speech*');
	await page.getByRole('link', { name: 'Book' }).click();
	await page.getByRole('button', { name: 'Play', exact: true }).first().click();
	expect((await chapter).request().postDataJSON()).toMatchObject({ bookId: id, split: 'cast' });

	await openSettings(page);
	await page.getByLabel('One voice').check();
	await page.getByRole('button', { name: 'Save voice' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await page.request.delete(`/api/books/${id}`);
});

test('switching Qwen models previews the unsaved voice and keeps saved settings', async ({
	page
}) => {
	await openSettings(page);
	const voice = page.getByRole('combobox', { name: 'Voice', exact: true });
	const style = page.getByLabel('Reading style');
	await expect(page.getByText(/Connected.*CustomVoice/)).toBeVisible();
	await style.fill('Softly.');
	await page.getByRole('button', { name: 'Refresh voices' }).click();
	await expect(style).toHaveValue('Softly.');
	const sample = async () => {
		const pending = page.waitForResponse('**/api/qwen/preview');
		await page.getByRole('button', { name: 'Hear this voice' }).click();
		const response = await pending;
		expect(response.status()).toBe(200);
		expect(response.headers()['content-type']).toBe('audio/wav');
		expect(response.headers()['cache-control']).toBe('no-store');
		return response.request().postDataJSON() as unknown;
	};
	expect(await sample()).toMatchObject({ voice: 'ryan', instructions: 'Softly.' });
	await voice.selectOption('clone:River');
	await expect(page.locator('#voice-settings strong')).toHaveText('Base');
	await expect(page.getByText(/Connected.*Base/)).toBeVisible();
	await expect(style).toHaveCount(0);
	expect(await sample()).toMatchObject({ voice: 'clone:River', instructions: '' });
	await voice.selectOption('trained:Cedar');
	await expect(page.locator('#voice-settings strong')).toHaveText('Cedar');
	await expect(voice.locator('optgroup[label="Trained voices"] option:checked')).toHaveText(
		'Cedar'
	);
	await expect(page.getByText(/Connected.*Cedar/)).toBeVisible();
	await expect(style).toHaveCount(0);
	expect(await sample()).toMatchObject({ voice: 'trained:Cedar', instructions: '' });
	await page.reload();
	await expect(voice).toHaveValue('ryan');
	await expect(style).toHaveValue('');
	await expect(page.getByText(/Connected.*CustomVoice/)).toBeVisible();
});

test('the whole book can be prepared ahead, and forgotten', async ({ page }, testInfo) => {
	await addPastedBook(page, `Whole ${testInfo.project.name}`);
	const contents = await openContents(page);
	const whole = contents.list.getByRole('region', { name: 'Audiobook' });
	await whole.getByRole('button', { name: 'Make the audiobook' }).click();
	// The fake Qwen3-TTS is quick: it soon says what the audiobook was made with.
	await expect(whole).toContainText(/Audiobook made with Ryan, CustomVoice/, {
		timeout: 15_000
	});
	await expect(whole).toContainText('Plays even with Qwen3-TTS off.');
	await whole.getByRole('button', { name: 'Forget' }).click();
	await expect(whole.getByRole('button', { name: 'Make the audiobook' })).toBeVisible();
});

test('removing a book asks first', async ({ page }, testInfo) => {
	const title = `Remove ${testInfo.project.name}`;
	await addPastedBook(page, title);
	await page.goto('/');
	const remove = page.getByRole('button', { name: `Remove ${title}` });

	await remove.click();
	const question = page.getByRole('alertdialog', { name: 'Remove this book?' });
	await expect(question).toContainText(title);
	// The safe answer has focus, and Escape means no.
	await expect(question.getByRole('button', { name: 'Keep it' })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(question).toBeHidden();
	await expect(remove).toBeVisible();

	await remove.click();
	await question.getByRole('button', { name: 'Remove the book' }).click();
	await expect(remove).toHaveCount(0);
});

test('a long title never hides the removal warning on reopening', async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 320, height: 570 });
	await page.addInitScript(() => localStorage.setItem('readhouse:text-size', 'extra-large'));
	const title = `Long ${testInfo.project.name} ${'Thunderstorm'.repeat(23)}`;
	await addPastedBook(page, title);
	await page.goto('/');
	const remove = page.getByRole('button', { name: `Remove ${title}` });
	await remove.click();
	const question = page.getByRole('alertdialog');
	const warning = question.getByText(/every\sdevice/);
	await expect(question.getByRole('button', { name: 'Keep it' })).toBeFocused();
	await question.getByText(title, { exact: true }).evaluate((node) => node.scrollIntoView(false));
	await expect(warning).not.toBeInViewport();
	await question.getByRole('button', { name: 'Keep it' }).click();
	await remove.click();
	await expect(warning).toBeInViewport();
	await expect(question.getByRole('button', { name: 'Keep it' })).toBeFocused();
});

test('removing offline copies leaves the book and compact player available', async ({
	page
}, testInfo) => {
	const title = `Copies ${testInfo.project.name}`;
	await addPastedBook(page, title);
	await libraryLink(page).click();
	await page.getByRole('link', { name: 'Settings' }).click();
	const remove = page.getByRole('button', { name: 'Remove offline copies' });
	const question = page.getByRole('alertdialog', { name: 'Remove offline copies?' });
	await remove.click();
	const keep = question.getByRole('button', { name: 'Keep copies' });
	await expect(keep).toBeFocused();
	await keep.click();
	await expect(question).toBeHidden();
	await remove.click();
	await question.getByRole('button', { name: 'Remove copies' }).click();
	await expect(page.getByRole('list', { name: 'Notices' })).toContainText('Offline copies removed');
	const mini = page.getByRole('complementary', { name: 'Now reading' });
	await mini.getByRole('button', { name: 'Play' }).click();
	await mini.getByRole('button', { name: 'Pause' }).click();
	await mini.getByRole('link', { name: new RegExp(title) }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Chapter 1' })).toBeVisible();
});

test('text can be made larger or smaller on this device', async ({ page }, testInfo) => {
	await addPastedBook(page, `Large ${testInfo.project.name}`);
	const reader = page.url();
	const size = () =>
		page
			.locator('article.page p')
			.first()
			.evaluate((p) => getComputedStyle(p).fontSize);
	expect(await size()).toBe('20px');

	await openSettings(page);
	await page.getByRole('radio', { name: 'Extra large' }).check();
	await page.goto(reader);
	expect(await size()).toBe('25px');
	await page.reload();
	expect(await size()).toBe('25px');
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
	// The player's controls fit inside its margins.
	const player = page.locator('[data-player]');
	const [bar, count] = await Promise.all([
		player.boundingBox(),
		player.getByText('of the book').boundingBox()
	]);
	const margin = await player.evaluate((el) => parseFloat(getComputedStyle(el).paddingRight));
	expect(count!.x + count!.width).toBeLessThanOrEqual(bar!.x + bar!.width - margin + 1);
	const controls = await player.getByRole('button').evaluateAll((buttons) =>
		buttons.map((button) => {
			const { width, left, right } = button.getBoundingClientRect();
			return { width, left, right };
		})
	);
	for (const [index, box] of controls.entries()) {
		expect(box.width).toBeGreaterThanOrEqual(44);
		if (index > 0) expect(box.left).toBeGreaterThanOrEqual(controls[index - 1].right);
	}
});

test('pages fit the screen without sideways scrolling', async ({ page }, testInfo) => {
	await addPastedBook(page, `Fit ${testInfo.project.name}`);
	for (const path of ['/', '/settings', page.url()]) {
		await page.goto(path);
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth
		);
		expect(overflow, path).toBeLessThanOrEqual(0);
	}
});

test('a saved chapter keeps playing without a connection', async ({ page, context }, testInfo) => {
	await addPastedBook(page, `Offline ${testInfo.project.name}`);
	// Let the service worker take control of the page first.
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
	});
	await page.reload();
	await expect(page.getByRole('heading', { level: 1, name: 'Chapter 1' })).toBeVisible();

	const contents = await openContents(page);
	await contents.list.getByRole('button', { name: 'Save Chapter 1 for offline listening' }).click();
	await expect(contents.list.getByRole('button', { name: /Chapter 1 is saved/ })).toBeVisible({
		timeout: 15_000
	});
	await contents.close();
	// Said again outside Contents, where it would otherwise go unseen.
	const notice = page.getByRole('list', { name: 'Notices' }).getByRole('listitem');
	await expect(notice).toHaveText(/Chapter 1 is saved for listening offline\./);
	await notice.getByRole('button', { name: 'Dismiss' }).click();
	await expect(notice).toHaveCount(0);

	const seen = await recordPassages(page);
	await context.setOffline(true);
	try {
		await page.getByRole('button', { name: 'Play' }).click();
		await expect
			.poll(seen, { timeout: 15_000 })
			.toEqual(
				expect.arrayContaining([
					expect.stringMatching(/^Chapter 1: The lamp was lit/),
					expect.stringMatching(/^Chapter 1: A second paragraph/)
				])
			);
		await expect(page.getByRole('alert')).toHaveCount(0);
	} finally {
		await context.setOffline(false);
	}
});

test('Add a book keeps the draft and puts a failed upload beside the file picker', async ({
	page
}) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/');
	await settle(page);
	const open = page.getByRole('button', { name: 'Add a book' });
	await open.click();
	const sheet = page.getByRole('dialog', { name: 'Add a book' });
	const submit = sheet.getByRole('button', { name: 'Add', exact: true });
	const text = sheet.getByPlaceholder('Paste here');
	await expect(submit).toBeInViewport({ ratio: 1 });
	await text.fill('   ');
	await expect(submit).toBeDisabled();
	await text.fill('A fresh page.');
	await expect(sheet.getByText('3 words')).toBeVisible();
	await sheet.getByLabel('Choose a file').setInputFiles({
		name: 'empty.txt',
		mimeType: 'text/plain',
		buffer: Buffer.alloc(0)
	});
	const alert = sheet.getByRole('alert');
	await expect(alert).toContainText('The file is empty.');
	await expect(alert).toBeInViewport({ ratio: 1 });
	await sheet.getByRole('button', { name: 'Close' }).click();
	await open.click();
	await expect(alert).toHaveCount(0);
	await expect(text).toHaveValue('A fresh page.');
	await expect(submit).toBeEnabled();
});

test('an AO3 paste suggests an editable title and keeps the notes around the story', async ({
	page
}) => {
	await page.goto('/');
	await page.getByRole('button', { name: 'Add a book' }).click();
	const sheet = page.getByRole('dialog', { name: 'Add a book' });
	const text = sheet.getByPlaceholder('Paste here');
	const title = sheet.getByPlaceholder('Title (optional)');
	const work = 'Archive of Our Own\nWork Header\nAfter Rain\nSky\nSummary:\nA walk.\n';
	const story = 'Chapter 1\nChapter Text\nThe clouds parted.\nActions';
	await text.fill(work + story);
	await expect(title).toHaveValue('After Rain');
	await text.fill('Ordinary text.');
	await expect(title).toHaveValue('');
	await text.fill(work + 'Notes:\nFor Jo.\n' + story);
	await title.fill('My collection');
	await text.fill(
		work + 'Notes:\nFor Jo.\n' + story.replace('Actions', 'Notes:\nThank you!\nActions')
	);
	await expect(title).toHaveValue('My collection');
	await expect(sheet.getByText('3 words')).toBeVisible();
	await sheet.getByRole('button', { name: 'Add', exact: true }).click();
	await expect(page.locator('.book-title')).toHaveText('My collection');
	await expect(page.locator('h1')).toHaveText('Chapter 1');
	const article = page.locator('article.page');
	await expect(article.locator('h2')).toHaveText([
		'Summary',
		'Author\u2019s notes',
		'Author\u2019s notes'
	]);
	await expect(article.locator('p')).toHaveText([
		'A walk.',
		'For Jo.',
		'The clouds parted.',
		'Thank you!'
	]);
	await expect(article.locator('[aria-current]')).toHaveText('The clouds parted.');
});

test('a file or link shared from another app arrives in the library', async ({
	page
}, testInfo) => {
	await page.goto('/');
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
	});
	await page.reload();

	// What Android does with the manifest's share_target: a multipart POST to /share.
	const share = (fields: Record<string, string>, file?: { name: string; text: string }) =>
		page.evaluate(
			async ({ fields, file }) => {
				const form = new FormData();
				for (const [key, value] of Object.entries(fields)) form.append(key, value);
				if (file) form.append('book', new File([file.text], file.name, { type: 'text/plain' }));
				const response = await fetch('/share', { method: 'POST', body: form, redirect: 'manual' });
				return response.type === 'opaqueredirect' || response.redirected;
			},
			{ fields, file }
		);

	const title = `Shared ${testInfo.project.name}`;
	expect(await share({}, { name: `${title}.txt`, text: STORY })).toBe(true);
	await page.goto('/?shared');
	// Offered, not added: any website could have posted it, so it waits for a tap.
	const sheet = page.getByRole('dialog', { name: 'Add a book' });
	await expect(sheet).toContainText(`${title}.txt`);
	await sheet.getByRole('button', { name: 'Add this book' }).click();
	await expect(page).toHaveURL(/\/book\/[0-9a-f-]{36}$/);
	await expect(page.getByRole('heading', { level: 1, name: 'Chapter 1' })).toBeVisible();

	// A bare link can't become a book; the sheet says what to do instead.
	expect(await share({ text: 'https://archiveofourown.org/works/1' })).toBe(true);
	await page.goto('/?shared');
	await expect(page.getByRole('dialog', { name: 'Add a book' })).toContainText(
		'can\u2019t open web links'
	);
	await expect(page).toHaveURL(/\/$/);
});

test('a missing book and an invalid link both lead back to the shelf', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	for (const [path, subject] of [
		['/book/00000000-0000-4000-8000-000000000000', 'book'],
		['/book/old-link', 'page']
	]) {
		const response = await page.goto(path);
		expect(response?.status()).toBe(404);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText(
			`This ${subject} isn\u2019t here.`
		);
		await expect(page.locator('.shelf .lean')).toHaveCSS('animation-name', 'none');
		await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
		await page.getByRole('link', { name: 'Back to the shelf' }).click();
		await expect(page).toHaveURL('/');
		await expect(page.getByRole('button', { name: 'Add a book' })).toBeVisible();
	}
});

test('Unlock hides the previous book when locking during playback', async ({ page }, testInfo) => {
	const locked = lockedURL();
	await page.goto(`${locked}/unlock`);
	await settle(page);
	await page.getByLabel('Passcode').fill(TEST_PASSCODE);
	await page.getByRole('button', { name: 'Unlock' }).click();
	await expect(page).toHaveURL(`${locked}/`);
	const title = `Private book ${testInfo.project.name}`;
	await addPastedBook(page, title, `${locked}/`);
	await page.getByRole('button', { name: 'Play' }).click();
	await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
	await libraryLink(page).click();
	await page.getByRole('link', { name: 'Settings' }).click();
	await expect(page.getByRole('complementary', { name: 'Now reading' })).toContainText(title);
	await page.getByRole('button', { name: 'Lock this device' }).click();
	await expect(page).toHaveURL(`${locked}/unlock`);
	await expect(page.getByLabel('Passcode')).toBeVisible();
	await expect(page.getByText(title)).toHaveCount(0);
	await expect(page.locator('[data-mini-player]')).toHaveCount(0);
});

test('a share to a locked device waits through unlocking', async ({ page }, testInfo) => {
	const locked = lockedURL();
	await page.goto(`${locked}/unlock`);
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
	});
	await page.reload();

	const name = `Locked share ${testInfo.project.name}.txt`;
	await page.evaluate(
		async ({ name, text }) => {
			const form = new FormData();
			form.append('book', new File([text], name, { type: 'text/plain' }));
			await fetch('/share', { method: 'POST', body: form, redirect: 'manual' });
		},
		{ name, text: STORY }
	);
	await page.goto(`${locked}/?shared`);
	await expect(page).toHaveURL(/\/unlock\?next=/);
	await page.getByLabel('Passcode').fill(TEST_PASSCODE);
	await page.getByRole('button', { name: 'Unlock' }).click();
	await expect(page.getByRole('dialog', { name: 'Add a book' })).toContainText(name);
});

test('marks the sentence being read in a long paragraph', async ({ page }, testInfo) => {
	await page.goto('/');
	const long =
		'The first sentence is here and it is fairly long, to make the point. ' +
		'The second sentence follows on, and it is also long enough to need room. ' +
		'A third sentence closes the paragraph neatly.';
	const response = await page.request.post('/api/books/paste', {
		data: { title: `Long ${testInfo.project.name}`, text: `${long}\n\nAfter.` },
		headers: { 'content-type': 'application/json' }
	});
	const { id } = await response.json();
	await page.goto(`/book/${id}`);
	await page.getByRole('button', { name: 'Play' }).click();
	const speaking = page.locator('article.page .speaking');
	await expect(speaking.first()).toContainText(/sentence/);
	await page.getByRole('button', { name: /^(Pause|Play)$/ }).click();
});

test('reading speed changes live, closes the sheet and survives reopening the book', async ({
	page
}, testInfo) => {
	await capturePlayerAudio(page);
	await addPastedBook(page, `Speed ${testInfo.project.name}`);
	await page.getByRole('button', { name: 'Play' }).click();
	await expect(page.locator('article.page .speaking').first()).toBeVisible();
	const trigger = page.getByRole('button', { name: /^Reading speed/ });
	const sheet = page.getByRole('dialog', { name: 'Reading speed' });
	await trigger.click();
	await expect(sheet.getByRole('button', { pressed: true })).toHaveAccessibleName(
		/^1\u00d7 60 min per hour of audio/
	);
	await sheet.getByRole('button', { name: /^1\.75\u00d7 34 min per hour of audio/ }).click();
	await expect(sheet).toBeHidden();
	await expect(trigger).toHaveAccessibleName('Reading speed: 1.75\u00d7');
	expect(
		await page.evaluate(
			() => (window as unknown as { playerAudio: HTMLAudioElement }).playerAudio.playbackRate
		)
	).toBe(1.75);
	await page.reload();
	await trigger.click();
	await expect(sheet.getByRole('button', { pressed: true })).toHaveAccessibleName(/^1\.75\u00d7/);
	await sheet.getByRole('button', { name: /^1\u00d7/ }).click();
	await expect(trigger).toHaveAccessibleName('Reading speed: 1\u00d7');
});

test('the sleep timer counts down, can be replaced and turns off without pausing', async ({
	page
}, testInfo) => {
	await page.clock.install();
	await addPastedBook(page, `Timer ${testInfo.project.name}`);
	const timer = page.getByRole('button', { name: /^Sleep timer/ });
	const sheet = page.getByRole('dialog', { name: 'Sleep timer' });
	await timer.click();
	await sheet.getByRole('button', { name: '30 min' }).click();
	await expect(sheet).toBeHidden();
	await page.clock.fastForward('02:00');
	await timer.click();
	await expect(sheet).toContainText('28 min left');
	await expect(sheet.getByText(/^Pauses at /)).toBeVisible();
	await sheet.getByRole('button', { name: '10 min' }).click();
	await expect(timer).toHaveAccessibleName('Sleep timer: 10 min');
	await timer.click();
	await sheet.getByRole('button', { name: 'Turn off' }).click();
	await expect(timer).toHaveAccessibleName('Sleep timer');
	await page.clock.fastForward('30:00');
	await expect(page.getByText('Sleep timer: paused. Sleep well.')).toBeHidden();
});

test('timer expiry returns keyboard focus to the paused reader', async ({
	page,
	isMobile
}, testInfo) => {
	test.skip(isMobile, 'Check keyboard focus on desktop');
	await page.clock.install();
	await addPastedBook(page, `Expiry ${testInfo.project.name}`);
	const timer = page.getByRole('button', { name: /^Sleep timer/ });
	const sheet = page.getByRole('dialog', { name: 'Sleep timer' });
	await timer.click();
	await sheet.getByRole('button', { name: '10 min' }).click();
	await timer.press('Enter');
	await sheet.getByRole('button', { name: 'Turn off' }).focus();
	await page.clock.fastForward('10:00');
	await expect(sheet).toBeHidden();
	await expect(timer).toBeFocused();
	await expect(page.getByText('Sleep timer: paused. Sleep well.')).toBeVisible();
});

test('the sleep timer can stop at the end of the chapter', async ({ page }, testInfo) => {
	await addPastedBook(page, `Sleep ${testInfo.project.name}`);
	await page.getByRole('button', { name: 'Sleep timer' }).click();
	await page
		.getByRole('dialog', { name: 'Sleep timer' })
		.getByRole('button', { name: 'End of chapter' })
		.click();
	await expect(page.getByRole('button', { name: 'Sleep timer: End of chapter' })).toBeVisible();
	await page.getByRole('button', { name: 'Play' }).click();
	await expect(page.getByText('Sleep timer: paused. Sleep well.')).toBeVisible({ timeout: 20_000 });
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Sleep timer', exact: true })).toBeVisible();
});

test('keyboard: space plays and pauses, arrows move between passages', async ({
	page,
	isMobile
}, testInfo) => {
	test.skip(isMobile, 'Keyboard shortcuts are for desktop');
	await addPastedBook(page, `Keys ${testInfo.project.name}`);
	await page
		.locator('article.page')
		.click({ position: { x: 5, y: 5 } })
		.catch(() => undefined);
	await page.getByRole('button', { name: /^(Pause|Play)$/ }).focus();
	await page.locator('body').press('Escape');
	await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
	await page.keyboard.press(' ');
	await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
	await page.keyboard.press(' ');
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
	await page.keyboard.press('ArrowRight');
	await expect(page.locator('article.page [aria-current="true"]')).toContainText(
		'A second paragraph'
	);
});

test('keyboard: after clicking a player button, space still plays and arrows still move', async ({
	page,
	isMobile
}, testInfo) => {
	test.skip(isMobile, 'Keyboard shortcuts are for desktop');
	await addPastedBook(page, `Clicked keys ${testInfo.project.name}`);
	const current = page.locator('article.page [aria-current="true"]');
	await page.getByRole('button', { name: 'Next passage' }).click();
	await expect(current).toContainText('A second paragraph');
	// Focus is still on Next: arrows move, and Space means play, not a second click on Next.
	await page.keyboard.press('ArrowLeft');
	await expect(current).toContainText('The lamp was lit');
	await page.keyboard.press(' ');
	await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
	await page.keyboard.press(' ');
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});

test('keyboard: shortcuts never fire inside a sheet', async ({ page, isMobile }, testInfo) => {
	test.skip(isMobile, 'Keyboard shortcuts are for desktop');
	await addPastedBook(page, `Sheet keys ${testInfo.project.name}`);
	const current = page.locator('article.page [aria-current="true"]');
	await page.getByRole('button', { name: /^Reading speed/ }).click();
	const sheet = page.getByRole('dialog', { name: 'Reading speed' });
	await expect(sheet).toBeVisible();
	await expect(sheet.getByRole('button', { pressed: true })).toBeFocused();
	await page.keyboard.press('ArrowRight');
	await page.keyboard.press('ArrowRight');
	await expect(sheet.getByRole('button', { name: /^1\.25\u00d7/ })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(sheet).toBeHidden();
	await expect(page.getByRole('button', { name: 'Reading speed: 1\u00d7' })).toBeFocused();
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
	await expect(current).toContainText('The lamp was lit');
	await page.keyboard.press('Enter');
	await page.keyboard.press('ArrowDown');
	await page.keyboard.press('Space');
	await expect(page.getByRole('button', { name: 'Reading speed: 1.5\u00d7' })).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(sheet.getByRole('button', { name: /^1\.5\u00d7/, pressed: true })).toBeFocused();
	await page.keyboard.press('Escape');
	await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
});

test('the reader stays within its script budget', async ({ page }, testInfo) => {
	test.skip(testInfo.project.name !== 'desktop', 'Same bundle on every device: measure once');
	await addPastedBook(page, `Budget ${testInfo.project.name}`);
	const reader = page.url();
	// A fresh page with the HTTP cache bypassed, so every script it needs is fetched again.
	const fresh = await page.context().browser()!.newPage();
	const scripts = new Map<string, number>();
	fresh.on('response', async (response) => {
		if (response.request().resourceType() !== 'script') return;
		scripts.set(response.url(), gzipSync(await response.body()).length);
	});
	await fresh.goto(reader);
	await expect(fresh.getByRole('heading', { level: 1, name: 'Chapter 1' })).toBeVisible();
	await fresh.waitForLoadState('networkidle');
	const total = [...scripts.values()].reduce((sum, size) => sum + size, 0);
	testInfo.annotations.push({
		type: 'budget',
		description: `${scripts.size} scripts, ${(total / 1024).toFixed(1)} KB gzipped`
	});
	// Backlog budget: initial JS for the reader at most 100 KB gzipped.
	expect(total).toBeLessThanOrEqual(100 * 1024);
	await fresh.close();
});
