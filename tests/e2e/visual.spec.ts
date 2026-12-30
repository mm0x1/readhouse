/**
 * Visual regression: the key screens in every theme, compared with the committed baselines in
 * `tests/visual/`. Local only (see playwright.config.ts). After a reviewed change, refresh the
 * baselines with `mise run visual:update`.
 *
 * The visual server has its own library, emptied before each test, and a fake Qwen3-TTS whose
 * passages last a minute, so every screen is the same on every run.
 */

import { expect, test, type Page } from '@playwright/test';
import {
	addBook,
	CAROL,
	emptyLibrary,
	JSON_HEADERS,
	lockedURL,
	MOBY,
	PRIDE,
	settle,
	useTheme
} from './books.js';

const THEMES = ['light', 'dark', 'sepia'] as const;
const LONG_TITLE =
	'The Entirely Unplanned Consequences of Borrowing a Library Book in the Middle of a Thunderstorm';
/** The shelf: four books, one of them part read, one with the longest names we expect (AO3). */
async function stockLibrary(page: Page): Promise<string> {
	await addBook(page, LONG_TITLE, 'an_extremely_long_pseudonym_without_spaces', CAROL);
	await addBook(page, 'A Christmas Carol', 'Charles Dickens', CAROL);
	await addBook(page, 'Moby-Dick', 'Herman Melville', MOBY);
	const pride = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
	const placed = await page.request.put(`/api/books/${pride}/progress`, {
		data: { chapter: 0, block: 2 },
		headers: JSON_HEADERS
	});
	expect(placed.status()).toBe(204);
	// Opening it is what puts it in the library's continue plate.
	await page.goto(`/book/${pride}`);
	await expect(page.getByRole('heading', { level: 1, name: 'Chapter 1' })).toBeVisible();
	return pride;
}

for (const theme of THEMES) {
	test.describe(theme, () => {
		test.beforeEach(async ({ page }) => {
			await useTheme(page, theme);
			await emptyLibrary(page);
		});

		test('library, empty', async ({ page }) => {
			await page.goto('/');
			await settle(page);
			await expect(page).toHaveScreenshot(`${theme}-library-empty.png`);
		});

		test('library', async ({ page }) => {
			await stockLibrary(page);
			await page.goto('/');
			await settle(page);
			await expect(page).toHaveScreenshot(`${theme}-library.png`);
		});

		test('add a book', async ({ page }) => {
			await page.goto('/');
			await page.getByRole('button', { name: 'Add a book' }).click();
			await expect(page.getByRole('dialog', { name: 'Add a book' })).toBeVisible();
			await settle(page);
			await expect(page).toHaveScreenshot(`${theme}-add-book.png`);
		});

		test('reader', async ({ page }) => {
			const id = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
			await page.goto(`/book/${id}`);
			await expect(page.getByRole('heading', { level: 1, name: 'Chapter 1' })).toBeVisible();
			await settle(page);
			await expect(page).toHaveScreenshot(`${theme}-reader.png`);
		});

		test('reader, larger text', async ({ page }) => {
			test.skip(theme !== 'light', 'Size, not colour: one theme is enough');
			// The earlier "Larger" reading size, carried over as Extra large.
			await page.addInitScript(() => localStorage.setItem('readhouse:reading-size', 'larger'));
			const id = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
			await page.goto(`/book/${id}`);
			await expect(page.getByRole('heading', { level: 1, name: 'Chapter 1' })).toBeVisible();
			await settle(page);
			await expect(page).toHaveScreenshot(`${theme}-reader-larger.png`);
		});

		test('reader, dialogue playing', async ({ page }) => {
			const dialogue = [
				'\u201cYou came back.\u201d',
				'\u201cI said I would.\u201d',
				'\u201cYou say a lot of things.\u201d',
				'She laughed.',
				'The rain had stopped by the time they walked down to the harbour, and the lamps along the quay were coming on one by one.'
			].join('\n\n');
			const id = await addBook(page, 'The Harbour', 'an_extremely_long_pseudonym', dialogue);
			await page.goto(`/book/${id}`);
			await settle(page);
			await page.getByRole('button', { name: 'Play' }).click();
			// One passage over four short paragraphs, in reverse ink while it is read.
			await expect(page.locator('article.page.playing p:has(.speaking)')).toHaveCount(4);
			await expect(page.getByText('Preparing the next passage')).toBeHidden();
			await expect(page).toHaveScreenshot(`${theme}-reader-dialogue.png`);
			await page.getByRole('button', { name: 'Pause' }).click();
		});

		test('reader, playing', async ({ page }) => {
			const id = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
			await page.goto(`/book/${id}`);
			await settle(page);
			await page.getByRole('button', { name: 'Play' }).click();
			await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
			await expect(page.locator('article.page .speaking').first()).toBeVisible();
			// Pause and the highlight show while the audio is still loading; wait until it plays.
			await expect(page.getByText('Preparing the next passage')).toBeHidden();
			await expect(page).toHaveScreenshot(`${theme}-reader-playing.png`);
			// Paused looks like the reader screen above (the passage is tinted), so no second shot.
			await page.getByRole('button', { name: 'Pause' }).click();
		});

		test('contents', async ({ page }) => {
			const id = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
			await page.goto(`/book/${id}`);
			const button = page.getByRole('button', { name: 'Contents' });
			test.skip(!(await button.isVisible()), 'On desktop the contents are in the reader');
			await button.click();
			await expect(page.getByRole('dialog', { name: 'Contents' })).toBeVisible();
			await settle(page);
			await expect(page).toHaveScreenshot(`${theme}-contents.png`);
		});

		test('find in the book', async ({ page }) => {
			const id = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
			await page.goto(`/book/${id}`);
			const button = page.getByRole('button', { name: 'Contents' });
			if (await button.isVisible()) await button.click();
			const field = page
				.getByRole('searchbox', { name: 'Find in the book' })
				.locator('visible=true');
			await field.fill('Mr. Bennet');
			await expect(page.getByText('4 places in 2 chapters')).toBeVisible();
			await field.blur();
			await settle(page);
			await expect(page).toHaveScreenshot(`${theme}-find.png`);
		});

		test('remove a book', async ({ page }) => {
			await addBook(page, LONG_TITLE, 'an_extremely_long_pseudonym_without_spaces', CAROL);
			await page.goto('/');
			await page.getByRole('button', { name: `Remove ${LONG_TITLE}` }).click();
			await expect(page.getByRole('alertdialog', { name: 'Remove this book?' })).toBeVisible();
			await settle(page);
			await expect(page).toHaveScreenshot(`${theme}-remove-book.png`);
		});

		test.describe(() => {
			// page.route can't see requests from a page a service worker controls.
			test.use({ serviceWorkers: 'block' });

			test('reader, preparing', async ({ page }) => {
				const id = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
				// Qwen3-TTS never answers, so the player keeps waiting with its turning mark.
				await page.route('**/api/speech', () => {});
				await page.goto(`/book/${id}`);
				await settle(page);
				await page.getByRole('button', { name: 'Play' }).click();
				await expect(page.getByText('Preparing the next passage')).toBeVisible();
				await page.evaluate(() => document.fonts.ready);
				await expect(page).toHaveScreenshot(`${theme}-reader-preparing.png`);
			});

			test('saving a chapter, then a problem', async ({ page }) => {
				const id = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
				// Two passages are prepared, then Qwen3-TTS stops answering: first the rule stands part
				// filled, then the save fails into a notice.
				let answered = 0;
				let fail = false;
				await page.route('**/api/speech', async (route) => {
					if (fail) {
						await route.fulfill({
							status: 503,
							json: { message: 'Qwen3-TTS isn\u2019t answering. Check that it\u2019s running.' }
						});
					} else if (answered++ < 2) await route.continue();
				});
				await page.goto(`/book/${id}`);
				const button = page.getByRole('button', { name: 'Contents' });
				const sheet = await button.isVisible();
				if (sheet) await button.click();
				const list = sheet
					? page.getByRole('dialog', { name: 'Contents' })
					: page.getByRole('navigation', { name: 'Contents' });
				await list.getByRole('button', { name: 'Save Chapter 1 for offline listening' }).click();
				await expect(list.getByText('2 of', { exact: false })).toBeVisible();
				// Not settle(): the third passage is held, so the network never goes quiet.
				await page.evaluate(() => document.fonts.ready);
				await expect(page).toHaveScreenshot(`${theme}-saving.png`);

				fail = true;
				await list.getByRole('button', { name: 'Stop saving Chapter 1' }).click();
				await list.getByRole('button', { name: 'Save Chapter 1 for offline listening' }).click();
				if (sheet) await list.getByRole('button', { name: 'Close' }).click();
				await expect(page.getByRole('list', { name: 'Problems' })).toContainText(
					'wasn\u2019t saved'
				);
				await settle(page);
				await expect(page).toHaveScreenshot(`${theme}-save-problem.png`);
			});
		});

		test('settings', async ({ page }) => {
			// Disk usage fluctuates while the service worker caches files. Use a fixed
			// device reading for screenshots and keep the actual formatting under test.
			await page.addInitScript(() => {
				Object.defineProperty(navigator.storage, 'estimate', {
					value: async () => ({ usage: 24 * 1024 * 1024 })
				});
			});
			await page.goto('/settings');
			await expect(page.getByText(/^Connected/)).toBeVisible();
			await expect(page.getByText('Readhouse uses 24 MB')).toBeVisible();
			await settle(page);
			// The frame is fixed to the viewport, so full-page captures break it: top, then bottom.
			await expect(page).toHaveScreenshot(`${theme}-settings.png`);
			await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
			await expect(page).toHaveScreenshot(`${theme}-settings-end.png`);
		});

		test('settings with more than one voice', async ({ page }) => {
			await page.goto('/settings');
			await expect(page.getByText(/^Connected/)).toBeVisible();
			await page.getByLabel('Full cast').check();
			await page.getByRole('combobox', { name: 'Dialogue voice' }).selectOption('clone:River');
			await page.getByText('Who reads').scrollIntoViewIfNeeded();
			await settle(page);
			await expect(page.locator('#voice-settings')).toHaveScreenshot(`${theme}-voices.png`);
		});

		test('cast', async ({ page }) => {
			const id = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
			await page.goto(`/book/${id}/cast`);
			await page.getByRole('button', { name: 'Find the characters' }).click();
			const anna = page.getByRole('combobox', { name: 'Anna' });
			await expect(anna).toBeEnabled();
			await anna.selectOption('clone:River');
			await settle(page);
			await expect(page).toHaveScreenshot(`${theme}-cast.png`);
		});

		test('book not found', async ({ page }) => {
			await page.goto('/book/00000000-0000-4000-8000-000000000000');
			await expect(page.getByRole('heading', { level: 1 })).toHaveText(
				'This book isn\u2019t here.'
			);
			await settle(page);
			await expect(page).toHaveScreenshot(`${theme}-not-found.png`);
		});

		test('reference sheet', async ({ page }) => {
			await page.goto('/reference');
			await expect(
				page.getByRole('heading', { level: 1, name: 'Readhouse reference' })
			).toBeVisible();
			await settle(page);
			await expect(page).toHaveScreenshot(`${theme}-reference.png`, { fullPage: true });
		});

		test('unlock', async ({ page }) => {
			await page.goto(`${lockedURL()}/unlock`);
			await settle(page);
			await expect(page).toHaveScreenshot(`${theme}-unlock.png`);
		});
	});
}
