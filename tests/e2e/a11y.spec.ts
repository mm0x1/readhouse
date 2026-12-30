/**
 * Automated accessibility checks (axe, WCAG 2.2 A and AA) on every screen, in every theme, on a
 * phone and a desktop. They catch contrast, names, labels, landmarks and ARIA misuse; what a
 * screen reader actually says is checked by hand (device checklist).
 */

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { addBook, lockedURL, PRIDE, settle, useTheme } from './books.js';

const THEMES = ['light', 'dark', 'sepia'] as const;

/** No violations, and no contrast left unchecked, once transitions have ended. */
async function expectNoViolations(page: Page) {
	await settle(page);
	// Colours are measured where they settle, not halfway through a transition (a cancelled
	// one has settled too).
	await page.evaluate(() =>
		Promise.all(
			document
				.getAnimations()
				.filter((animation) => animation instanceof CSSTransition)
				.map((animation) => animation.finished.catch(() => {}))
		)
	);
	const { violations, incomplete } = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'])
		.analyze();
	const unchecked = incomplete.filter((result) => result.id === 'color-contrast');
	expect(
		[...violations, ...unchecked].map(
			(v) =>
				`${v.id}: ${v.nodes.map((n) => `${n.target.join(' ')} (${n.any[0]?.message ?? n.failureSummary})`).join(', ')}`
		)
	).toEqual([]);
}

// Axe includes inert controls behind opaque native dialogs in the background
// of each line of text. Keep the dialog in place and measure its own paper.
// Library and Settings each have a separate full-page check.
async function checkConfirmation(page: Page) {
	const question = page.getByRole('alertdialog');
	await question.evaluate((dialog) => {
		dialog.style.visibility = 'visible';
		document.body.style.visibility = 'hidden';
	});
	await expect(question).toBeVisible();
	await expectNoViolations(page);
}

for (const theme of THEMES) {
	test.describe(theme, () => {
		test.beforeEach(({ page }) => useTheme(page, theme));

		test('library and Add a book', async ({ page }) => {
			await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
			await page.goto('/');
			await expectNoViolations(page);
			await page.getByRole('button', { name: 'Add a book' }).click();
			await expect(page.getByRole('dialog', { name: 'Add a book' })).toBeVisible();
			await expectNoViolations(page);
		});

		test('reader, playing and paused, and Contents', async ({ page }) => {
			const id = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
			await page.goto(`/book/${id}`);
			// Beside the opening paragraph's drop cap axe can't place the marked sentence's
			// background, so reading starts at the next paragraph (the same colours).
			await page.getByText('However little known').click();
			await expect(page.locator('article.page .speaking')).toContainText('However');
			await expectNoViolations(page);
			await page.getByRole('button', { name: 'Pause' }).click();
			await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
			await expectNoViolations(page);
			// Contents as it opens, then with places found in it.
			const contents = page.getByRole('button', { name: 'Contents' });
			if (await contents.isVisible()) {
				await contents.click();
				await expect(page.getByRole('dialog', { name: 'Contents' })).toBeVisible();
				await expectNoViolations(page);
			}
			await page
				.getByRole('searchbox', { name: 'Find in the book' })
				.locator('visible=true')
				.fill('Bennet');
			await expect(page.getByText(/places? in/).locator('visible=true')).toBeVisible();
			await expectNoViolations(page);
		});

		test('Reading speed', async ({ page }) => {
			const id = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
			await page.goto(`/book/${id}`);
			await page.getByRole('button', { name: /^Reading speed/ }).click();
			await expect(page.getByRole('dialog', { name: 'Reading speed' })).toBeVisible();
			await expectNoViolations(page);
		});

		test('Sleep timer, off and running', async ({ page }) => {
			const id = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
			await page.goto(`/book/${id}`);
			const timer = page.getByRole('button', { name: /^Sleep timer/ });
			await timer.click();
			const sheet = page.getByRole('dialog', { name: 'Sleep timer' });
			await expect(sheet).toBeVisible();
			await expectNoViolations(page);
			await sheet.getByRole('button', { name: '30 min' }).click();
			await timer.click();
			await expect(sheet.getByRole('button', { name: 'Turn off' })).toBeVisible();
			await expectNoViolations(page);
		});

		test('Settings', async ({ page }) => {
			await page.goto('/settings');
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
			await expectNoViolations(page);
		});

		test('Settings with more than one voice', async ({ page }) => {
			await page.goto('/settings');
			await page.getByLabel('Full cast').check();
			await expect(page.getByRole('combobox', { name: 'Dialogue voice' })).toBeVisible();
			await expectNoViolations(page);
		});

		test('Compare voices', async ({ page }) => {
			await page.goto('/settings');
			await page.getByRole('button', { name: 'Compare voices' }).click();
			await expect(page.getByLabel('Test sentence')).toBeVisible();
			await expectNoViolations(page);
		});

		test('Cast, before and after finding the characters', async ({ page }) => {
			const id = await addBook(page, 'Pride and Prejudice', 'Jane Austen', PRIDE);
			await page.goto(`/book/${id}/cast`);
			const find = page.getByRole('button', { name: 'Find the characters' });
			await expect(find).toBeVisible();
			await expectNoViolations(page);
			await find.click();
			await expect(page.getByRole('combobox', { name: 'Anna' })).toBeEnabled();
			await expectNoViolations(page);
		});

		test('library and device removal confirmations', async ({ page }) => {
			const title = `Pride and Prejudice (${theme} edition)`;
			await addBook(page, title, 'Jane Austen', PRIDE);
			await page.goto('/');
			await page.getByRole('button', { name: `Remove ${title}`, exact: true }).click();
			const question = page.getByRole('alertdialog');
			await expect(question).toHaveAccessibleDescription(
				/every\sdevice.*Pride and Prejudice.*Jane Austen/
			);
			await checkConfirmation(page);
			await page.goto('/settings');
			await page.getByRole('button', { name: 'Remove offline copies' }).click();
			await expect(question).toHaveAccessibleDescription(/this device only/);
			await checkConfirmation(page);
		});

		test('Unlock and missing passcode', async ({ page }) => {
			await page.goto(`${lockedURL()}/unlock`);
			await expectNoViolations(page);
			await page.getByRole('button', { name: 'Unlock' }).click();
			await expect(page.getByRole('alert')).toContainText('Enter your passcode');
			await expectNoViolations(page);
		});

		test('a missing book', async ({ page }) => {
			await page.goto('/book/00000000-0000-4000-8000-000000000000');
			await expectNoViolations(page);
		});
	});
}
