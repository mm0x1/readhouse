import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';

// Let the iPhone project exercise native playlists when WebKitGTK has an HLS demuxer.
if (process.platform === 'linux') process.env.WEBKIT_GST_ENABLE_HLS_SUPPORT ??= '1';

const shared = {
	// As `mise run start` does: Readhouse enforces its own limits.
	BODY_SIZE_LIMIT: 'Infinity',
	SEGMENT_MAX_CHARS: '120',
	UPLOAD_MAX_MB: '1'
};

/**
 * Visual regression runs locally (`mise run check` and the pre-push hook).
 * Font rasterization varies across systems, so CI runs the functional projects.
 */
const visual = !process.env.CI;
/** README screenshots (`mise run screenshots`): only when asked for, never in the gate. */
const shots = visual && !!process.env.SHOTS;
/**
 * Locally every project gets servers of its own (a fake Qwen3-TTS, an open and a locked
 * Readhouse, each with its own library), so projects run side by side: tests change settings
 * and Qwen3-TTS state, and a shared server would let one project see another's changes. CI
 * runs one project per job, so there one set of servers is enough.
 */
const isolated = !process.env.CI;

type Stack = { qwen: number; app: number; locked: number; dir: string };
// A run owns only the temporary libraries it creates, even after a previous interrupted run.
const libraries = mkdtempDisposableSync(join(tmpdir(), 'readhouse-e2e-'));
process.once('exit', () => libraries.remove());
const stacks = new Map<string, Stack>();
/** The servers a project talks to; projects in `group` share them. */
function stack(group: string): Stack {
	const key = isolated ? group : group.startsWith('visual') ? 'visual' : 'functional';
	let found = stacks.get(key);
	if (!found) {
		const base = 4300 + stacks.size * 10;
		found = { qwen: base, app: base + 1, locked: base + 2, dir: join(libraries.path, key) };
		stacks.set(key, found);
	}
	return found;
}
/** A project's base URL, and the locked server's, which specs read with `lockedURL()`. */
function on(group: string) {
	const { app, locked } = stack(group);
	return {
		use: { baseURL: `http://127.0.0.1:${app}` },
		metadata: { locked: `http://127.0.0.1:${locked}` }
	};
}

const projects = [
	{ name: 'api', testMatch: /api\.spec\.ts/, ...on('api') },
	// Accessibility checks on one phone and the desktop: Android shows the same pages.
	{
		name: 'iphone',
		testMatch: /(ui|a11y)\.spec\.ts/,
		...on('iphone'),
		use: { ...devices['iPhone 15'], ...on('iphone').use }
	},
	{
		name: 'android',
		testMatch: /ui\.spec\.ts/,
		...on('android'),
		use: { ...devices['Pixel 7'], ...on('android').use }
	},
	{
		name: 'desktop',
		testMatch: /(ui|a11y)\.spec\.ts/,
		...on('desktop'),
		use: { ...devices['Desktop Chrome'], ...on('desktop').use }
	},
	...(visual
		? (
				[
					['visual-iphone', devices['iPhone 15']],
					['visual-android', devices['Pixel 7']],
					['visual-desktop', devices['Desktop Chrome']]
				] as const
			).map(([name, device]) => ({
				name,
				testMatch: /visual\.spec\.ts/,
				...on(name),
				use: { ...device, ...on(name).use }
			}))
		: []),
	// The README shots use the visual servers.
	...(shots
		? [
				{
					name: 'readme-phone',
					testMatch: /readme\.spec\.ts/,
					...on('visual-iphone'),
					use: { ...devices['iPhone 15'], deviceScaleFactor: 2, ...on('visual-iphone').use }
				},
				{
					name: 'readme-desktop',
					testMatch: /readme\.spec\.ts/,
					...on('visual-desktop'),
					use: {
						...devices['Desktop Chrome'],
						viewport: { width: 1280, height: 800 },
						deviceScaleFactor: 2,
						...on('visual-desktop').use
					}
				}
			]
		: [])
];

type WebServer = NonNullable<Exclude<PlaywrightTestConfig['webServer'], unknown[]>>;

/** Every stack's servers. The first open server builds the app; Playwright starts them in order. */
const servers = [...stacks.entries()].flatMap(
	([key, { qwen, app, locked, dir }], i): WebServer[] => {
		// Visual passages last a minute, so a "playing" screen holds still for its screenshot.
		const still = key.startsWith('visual');
		const QWEN_URL = `http://127.0.0.1:${qwen}`;
		return [
			{
				command: `node tests/fake-qwen.ts ${qwen}`,
				url: `${QWEN_URL}/v1/voices`,
				env: still ? { FAKE_DELAY_MS: '0', FAKE_MIN_SECONDS: '60' } : { FAKE_DELAY_MS: '50' },
				reuseExistingServer: false
			},
			{
				command: i === 0 ? 'vite build && node build' : 'node build',
				url: `http://127.0.0.1:${app}/api/status`,
				env: {
					...(still ? { BODY_SIZE_LIMIT: 'Infinity', REFERENCE_PAGE: '1' } : shared),
					QWEN_URL,
					PORT: String(app),
					HOST: '127.0.0.1',
					DATA_DIR: `${dir}/open`
				},
				reuseExistingServer: false,
				...(i === 0 && { timeout: 180_000 })
			},
			{
				command: 'node build',
				url: `http://127.0.0.1:${locked}/api/status`,
				env: {
					...shared,
					QWEN_URL,
					PORT: String(locked),
					HOST: '127.0.0.1',
					DATA_DIR: `${dir}/locked`,
					ACCESS_PASSCODE: 'correct horse'
				},
				reuseExistingServer: false
			}
		];
	}
);

export default defineConfig({
	testDir: 'tests/e2e',
	fullyParallel: false,
	workers: isolated ? '50%' : 1,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 1 : 0,
	reporter: process.env.CI ? 'github' : 'list',
	use: { trace: 'retain-on-failure' },
	snapshotPathTemplate: 'tests/visual/{projectName}/{arg}{ext}',
	expect: {
		toHaveScreenshot: { animations: 'disabled', caret: 'hide', scale: 'css' }
	},
	projects,
	webServer: servers
});
