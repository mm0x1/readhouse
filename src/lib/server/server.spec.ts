import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { silentWav, startFakeQwen, type FakeQwen } from '../../../tests/fake-qwen.js';
import type { ParsedBook } from '#lib/book.js';
import { DEFAULT_VOICE_SETTINGS } from '#lib/settings.js';
import { createServices, type Services } from './app.js';
import { Qwen } from './qwen.js';
import { SpeechCancelled } from './speech.js';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { Database, MIGRATIONS } from './db.js';
import { Library } from './library.js';

const hasFfmpeg = (() => {
	try {
		execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' });
		return true;
	} catch {
		return false;
	}
})();

let fake: FakeQwen;
let dir: string;
let services: Services;

beforeAll(async () => {
	fake = await startFakeQwen();
});
afterAll(() => fake.close());

function make(overrides: { audioCacheMaxBytes?: number; audioFormat?: 'auto' | 'original' } = {}) {
	dir = mkdtempSync(join(tmpdir(), 'readhouse-test-'));
	services = createServices({
		dataDir: dir,
		qwenUrl: fake.url,
		uploadMaxBytes: 1024 * 1024,
		audioCacheMaxBytes: overrides.audioCacheMaxBytes ?? 64 * 1024 * 1024,
		audioFormat: overrides.audioFormat ?? 'original',
		passcode: undefined
	});
}

beforeEach(() => {
	fake.setDelay(0);
	fake.setFailing(false);
	make();
});
afterEach(() => {
	services.db.close();
	rmSync(dir, { recursive: true, force: true });
});

const book: ParsedBook = {
	title: 'Test',
	author: 'Author',
	language: 'en',
	source: 'txt',
	startChapter: 0,
	chapters: [
		{ title: 'One', blocks: [{ type: 'text', text: 'Hello.' }, { type: 'break' }] },
		{ title: 'Two', blocks: [{ type: 'text', text: 'World.' }] }
	],
	cover: { bytes: new Uint8Array([1, 2, 3]), mime: 'image/png' }
};

describe('Library', () => {
	it('stores and reads back a book with chapters, cover and word counts', () => {
		const id = services.library.add(book);
		const detail = services.library.get(id);
		expect(detail).toMatchObject({
			title: 'Test',
			chapterCount: 2,
			wordCount: 2,
			hasCover: true,
			progress: null
		});
		expect(detail?.chapters).toEqual([
			{ title: 'One', wordCount: 1 },
			{ title: 'Two', wordCount: 1 }
		]);
		expect(services.library.chapter(id, 0, 125)?.blocks).toEqual(book.chapters[0].blocks);
		expect(services.library.chapter(id, 2, 125)).toBeNull();
		expect(services.library.cover(id)?.mime).toBe('image/png');
	});

	it('lists books most recently opened first', () => {
		const a = services.library.add({ ...book, title: 'A' });
		const b = services.library.add({ ...book, title: 'B' });
		services.library.markOpened(a);
		expect(services.library.list().map((x) => x.id)).toEqual([a, b]);
	});

	it('saves progress only for positions inside the book', () => {
		const id = services.library.add(book);
		expect(services.library.saveProgress(id, 1, 0)).toBe('saved');
		expect(services.library.saveProgress(id, 1, 1)).toBe('out-of-range');
		expect(services.library.saveProgress(id, 5, 0)).toBe('out-of-range');
		expect(services.library.saveProgress('nope', 0, 0)).toBe('no-book');
		expect(services.library.get(id)?.progress).toMatchObject({ chapter: 1, block: 0 });
	});

	it('deletes a book with its chapters, cover and progress', () => {
		const id = services.library.add(book);
		services.library.saveProgress(id, 0, 0);
		expect(services.library.remove(id)).toBe(true);
		expect(services.library.get(id)).toBeNull();
		const orphans = services.db
			.statement(
				`SELECT (SELECT count(*) FROM chapters) + (SELECT count(*) FROM covers) + (SELECT count(*) FROM progress) AS n`
			)
			.get() as { n: number };
		expect(orphans.n).toBe(0);
		expect(services.library.remove(id)).toBe(false);
	});

	it('finds the places where words appear, in reading order, whatever the case or accents', () => {
		const id = services.library.add({
			...book,
			chapters: [
				{ title: 'One', blocks: [{ type: 'heading', text: 'At Netherfield' }, { type: 'break' }] },
				{
					title: 'Two',
					blocks: [
						{ type: 'text', text: 'Nobody here.' },
						{ type: 'text', text: 'A note came from NETHERFIELD; the servant waited.' },
						{ type: 'text', text: 'The caf\u00e9 was closed. Netherfield again.' }
					]
				}
			]
		});
		const other = services.library.add(book);
		const results = services.library.search(id, 'netherf', 50);
		expect(results).toMatchObject({ total: 3, chapters: 2 });
		expect(results?.hits.map((hit) => [hit.chapter, hit.block])).toEqual([
			[0, 0],
			[1, 1],
			[1, 2]
		]);
		expect(results?.hits[1].parts).toEqual([
			{ text: 'A note came from ', match: false },
			{ text: 'NETHERFIELD', match: true },
			{ text: '; the servant waited.', match: false }
		]);
		expect(services.library.search(id, 'Cafe', 50)?.total).toBe(1);
		expect(services.library.search(id, 'servant waited', 50)?.total).toBe(1);
		expect(services.library.search(id, 'waited servant', 50)?.total).toBe(0);
		expect(services.library.search(id, 'netherfield', 1)).toMatchObject({ total: 3 });
		expect(services.library.search(id, 'netherfield', 1)?.hits).toHaveLength(1);
		expect(services.library.search(other, 'netherfield', 50)?.total).toBe(0);
		expect(services.library.search(id, '" OR *', 50)).toEqual({ hits: [], total: 0, chapters: 0 });
		expect(services.library.search('nope', 'netherfield', 50)).toBeNull();
	});

	it('forgets a book\u2019s text for search when the book is removed', () => {
		const id = services.library.add(book);
		services.library.remove(id);
		const left = services.db.statement(`SELECT count(*) AS n FROM block_search`).get() as {
			n: number;
		};
		expect(left.n).toBe(0);
	});

	it('makes books imported before search findable', () => {
		const path = join(dir, 'old.db');
		const old = new DatabaseSync(path);
		for (const sql of MIGRATIONS.slice(0, 3)) old.exec(sql);
		old.exec(`PRAGMA user_version = 3`);
		old.exec(
			`INSERT INTO books (id, title, source, chapter_count, word_count, created_at)
			 VALUES ('b', 'Old', 'txt', 1, 3, 0)`
		);
		old
			.prepare(
				`INSERT INTO chapters (book_id, position, title, blocks, block_count, word_count)
				 VALUES ('b', 0, 'One', ?, 3, 3)`
			)
			.run(
				JSON.stringify([
					{ type: 'heading', text: 'Opening' },
					{ type: 'break' },
					{ type: 'text', text: 'An old book.' }
				])
			);
		old.close();
		const db = new Database(path);
		const library = new Library(db);
		expect(library.search('b', 'old book', 50)?.hits).toEqual([
			{
				chapter: 0,
				block: 2,
				parts: [
					{ text: 'An ', match: false },
					{ text: 'old book', match: true },
					{ text: '.', match: false }
				]
			}
		]);
		db.close();
	});

	it('rolls back a failed import completely', () => {
		expect(() =>
			services.library.add({ ...book, chapters: [{ title: 'Empty', blocks: [] }] })
		).toThrow();
		expect(services.library.list()).toEqual([]);
	});
});

describe('Settings', () => {
	it('returns defaults, saves, and ignores invalid stored fields', () => {
		expect(services.settings.voice()).toEqual(DEFAULT_VOICE_SETTINGS);
		services.settings.saveVoice({ ...DEFAULT_VOICE_SETTINGS, voice: 'aiden' });
		expect(services.settings.voice().voice).toBe('aiden');
		services.db
			.statement(`UPDATE settings SET data = ? WHERE id = 1`)
			.run(JSON.stringify({ voice: 'serena', temperature: 99, language: 'xx' }));
		expect(services.settings.voice()).toEqual({ ...DEFAULT_VOICE_SETTINGS, voice: 'serena' });
	});

	it('keeps only compatible preferences from pre-Qwen settings', () => {
		services.db.statement('INSERT INTO settings (id,data) VALUES (1,?)').run(
			JSON.stringify({
				voice: 'old.wav',
				narratorEnabled: true,
				temperature: 0.4,
				language: 'de',
				passageChars: 240
			})
		);
		expect(services.settings.voice()).toEqual({
			...DEFAULT_VOICE_SETTINGS,
			language: 'de',
			passageChars: 240
		});
	});
});

describe('Qwen client', () => {
	it('discovers built-in and reference speakers with their model revision', async () => {
		const voices = await services.qwen.voices();
		expect(voices).toContainEqual({ id: 'ryan', model: 'CustomVoice', revision: 'a'.repeat(40) });
		expect(voices).toContainEqual({ id: 'clone:River', model: 'Base', revision: 'a'.repeat(40) });
	});

	it('sends the exact Qwen settings and returns the generated WAV', async () => {
		const settings = {
			...DEFAULT_VOICE_SETTINGS,
			voice: 'aiden',
			instructions: 'Warm',
			temperature: 0.8,
			repetitionPenalty: 1.1
		};
		const profile = await services.qwen.snapshot(settings);
		const wav = await services.qwen.generate(
			'Hi.',
			settings,
			profile,
			new AbortController().signal
		);
		expect(wav).toEqual(silentWav('Hi.'));
		expect(fake.last).toEqual({
			text: 'Hi.',
			voice: 'aiden',
			instructions: 'Warm',
			temperature: 0.8,
			repetitionPenalty: 1.1,
			language: 'en',
			model: 'CustomVoice',
			revision: 'a'.repeat(40)
		});
	});

	it('uses Base for a reference and rejects an instruction on that voice', async () => {
		const settings = { ...DEFAULT_VOICE_SETTINGS, voice: 'clone:River' };
		await services.speech.speak('Test.', settings, 'now');
		expect(fake.last).toMatchObject({
			model: 'Base',
			voice: 'clone:River',
			instructions: '',
			temperature: null,
			repetitionPenalty: null
		});
		expect(() => services.settings.saveVoice({ ...settings, instructions: 'Fast' })).toThrow();
	});

	it('keeps the trained model name and revision when saving and reading', async () => {
		const id = 'trained:Cedar';
		const trained = await startFakeQwen({ voices: [id] });
		try {
			const client = new Qwen(trained.url);
			const settings = { ...DEFAULT_VOICE_SETTINGS, voice: id };
			services.settings.saveVoice(settings);
			expect(services.settings.voice()).toEqual(settings);
			const profile = await client.snapshot(settings);
			expect(profile).toEqual({ engine: 'qwen3:' + 'a'.repeat(40), model: 'Cedar' });
			await client.generate('Test.', settings, profile, new AbortController().signal);
			expect(trained.last).toMatchObject({ model: 'Cedar', voice: id, instructions: '' });
			expect(() => services.settings.saveVoice({ ...settings, instructions: 'Fast' })).toThrow();
		} finally {
			await trained.close();
		}
	});

	it('rejects missing voices, duplicate profiles and other providers', async () => {
		await expect(
			services.qwen.snapshot({ ...DEFAULT_VOICE_SETTINGS, voice: 'clone:missing' })
		).rejects.toMatchObject({ status: 422 });
		const voices = await services.qwen.voices();
		for (const data of [
			{ engine: 'other', voices },
			{ engine: 'qwen3', voices: [...voices, ...voices] },
			{ engine: 'qwen3', voices: [{ ...voices[0], model: 'Base' }] },
			{ engine: 'qwen3', voices: [{ ...voices[0], id: 'trained:Cedar', model: 'Oak' }] },
			{ engine: 'qwen3', voices: [{ ...voices[0], id: 'trained:Base', model: 'Base' }] }
		]) {
			const client = new Qwen(fake.url, async () => Response.json(data));
			await expect(client.voices()).rejects.toMatchObject({ status: 502 });
		}
	});

	it('reports startup and recovers when the service is ready', async () => {
		fake.setReady(false);
		try {
			await expect(services.qwen.voices()).rejects.toMatchObject({ status: 503 });
		} finally {
			fake.setReady(true);
		}
		expect(await services.qwen.voices()).toHaveLength(4);
	});

	it('reports an unreachable server clearly', async () => {
		const offline = new Qwen('http://127.0.0.1:9');
		await expect(offline.voices()).rejects.toMatchObject({ status: 503 });
	});

	it('says when the graphics card is full', async () => {
		const profile = await services.qwen.snapshot(DEFAULT_VOICE_SETTINGS);
		const client = new Qwen(fake.url, async () => new Response(null, { status: 507 }));
		await expect(
			client.generate('x', DEFAULT_VOICE_SETTINGS, profile, new AbortController().signal)
		).rejects.toMatchObject({ status: 503, message: expect.stringContaining('graphics card') });
	});

	it('never follows redirects or accepts URLs in place of speech', async () => {
		const profile = await services.qwen.snapshot(DEFAULT_VOICE_SETTINGS);
		for (const response of [
			Response.redirect('http://evil.example/x'),
			Response.json({ url: 'http://evil.example/x' }),
			new Response(new Uint8Array(silentWav('Hi.').subarray(0, 48)), {
				headers: { 'content-type': 'audio/wav' }
			})
		]) {
			const client = new Qwen(fake.url, async (input, options) => {
				expect(String(input)).toBe(fake.url + '/v1/speech');
				expect(options?.redirect).toBe('manual');
				return response;
			});
			await expect(
				client.generate('x', DEFAULT_VOICE_SETTINGS, profile, new AbortController().signal)
			).rejects.toMatchObject({ status: 502 });
		}
	});
});

describe('Speech', () => {
	it('generates once, then serves from the cache', async () => {
		const before = fake.generated.length;
		const a = await services.speech.speak('Cached text.', DEFAULT_VOICE_SETTINGS, 'now');
		const b = await services.speech.speak('Cached text.', DEFAULT_VOICE_SETTINGS, 'now');
		expect(a).toBe(b);
		expect(fake.generated.length - before).toBe(1);
		const audio = services.speech.cached(a)!;
		const bytes = await readFile(audio.path);
		expect(bytes.subarray(0, 4).toString()).toBe('RIFF');
		expect(audio.mime).toBe('audio/wav');
	});

	it('keys the cache on style and revision but not passage length', async () => {
		const key = (settings: typeof DEFAULT_VOICE_SETTINGS) => services.speech.key('Same.', settings);
		const base = await key(DEFAULT_VOICE_SETTINGS);
		expect(await key({ ...DEFAULT_VOICE_SETTINGS, passageChars: 350 })).toBe(base);
		expect(await key({ ...DEFAULT_VOICE_SETTINGS, instructions: 'Soft' })).not.toBe(base);
		fake.setRevision('b'.repeat(40));
		try {
			expect(await key(DEFAULT_VOICE_SETTINGS)).not.toBe(base);
		} finally {
			fake.setRevision('a'.repeat(40));
		}
	});

	it('keys the cache by voice settings', async () => {
		const a = await services.speech.speak('Same.', DEFAULT_VOICE_SETTINGS, 'now');
		const b = await services.speech.speak(
			'Same.',
			{ ...DEFAULT_VOICE_SETTINGS, voice: 'aiden' },
			'now'
		);
		expect(a).not.toBe(b);
	});

	it('shares one generation between identical concurrent requests', async () => {
		fake.setDelay(50);
		const before = fake.generated.length;
		const results = await Promise.all(
			[1, 2, 3].map(() => services.speech.speak('Concurrent.', DEFAULT_VOICE_SETTINGS, 'soon'))
		);
		expect(new Set(results).size).toBe(1);
		expect(fake.generated.length - before).toBe(1);
	});

	it('puts "now" ahead of queued prefetches', async () => {
		fake.setDelay(30);
		const start = fake.generated.length;
		const soon = ['S1', 'S2', 'S3'].map((t) =>
			services.speech.speak(t, DEFAULT_VOICE_SETTINGS, 'soon')
		);
		await new Promise((r) => setTimeout(r, 5));
		const now = services.speech.speak('NOW', DEFAULT_VOICE_SETTINGS, 'now');
		await Promise.all([...soon, now]);
		const order = fake.generated.slice(start);
		expect(order[0]).toBe('S1');
		expect(order[1]).toBe('NOW');
	});

	it('drops an abandoned prefetch before it reaches Qwen', async () => {
		fake.setDelay(40);
		const start = fake.generated.length;
		const first = services.speech.speak('Busy.', DEFAULT_VOICE_SETTINGS, 'now');
		const controller = new AbortController();
		const dropped = services.speech.speak(
			'Never needed.',
			DEFAULT_VOICE_SETTINGS,
			'soon',
			controller.signal
		);
		controller.abort();
		await expect(dropped).rejects.toBeInstanceOf(SpeechCancelled);
		await first;
		await new Promise((r) => setTimeout(r, 60));
		expect(fake.generated.slice(start)).toEqual(['Busy.']);
	});

	it('stops the active request, drops waiting requests and leaves no partial files', async () => {
		fake.setDelay(400);
		const before = fake.generated.length;
		const active = services.speech.speak('Ongoing.', DEFAULT_VOICE_SETTINGS, 'now');
		await expect.poll(() => fake.generated.length).toBe(before + 1);
		const waiting = services.speech.speak('Waiting.', DEFAULT_VOICE_SETTINGS, 'soon');
		await expect.poll(() => services.speech.pending).toBe(2);
		const stopped = Promise.allSettled([active, waiting]);
		await services.speech.stop();
		for (const outcome of await stopped) {
			expect(outcome).toMatchObject({ status: 'rejected', reason: expect.any(SpeechCancelled) });
		}
		expect(services.speech.pending).toBe(0);
		expect(fake.generated.slice(before)).toEqual(['Ongoing.']);
		expect(readdirSync(join(dir, 'audio'))).toEqual([]);
	});

	it('reports Qwen failures to every waiting caller and recovers', async () => {
		fake.setFailing(true);
		await expect(
			services.speech.speak('Fails.', DEFAULT_VOICE_SETTINGS, 'now')
		).rejects.toMatchObject({ status: 502 });
		fake.setFailing(false);
		await expect(services.speech.speak('Fails.', DEFAULT_VOICE_SETTINGS, 'now')).resolves.toMatch(
			/^[0-9a-f]{64}$/
		);
	});

	it('evicts the least recently played audio when over budget', async () => {
		services.db.close();
		rmSync(dir, { recursive: true, force: true });
		make({ audioCacheMaxBytes: 12_000 });
		const first = await services.speech.speak('a'.repeat(1000), DEFAULT_VOICE_SETTINGS, 'now');
		const second = await services.speech.speak('b'.repeat(1000), DEFAULT_VOICE_SETTINGS, 'now');
		expect(services.speech.cached(first)).toBeNull();
		expect(services.speech.cached(second)).not.toBeNull();
		expect(readdirSync(join(dir, 'audio'))).toEqual([second]);
	});

	it.runIf(hasFfmpeg)('compresses audio to AAC when ffmpeg is available', async () => {
		services.db.close();
		rmSync(dir, { recursive: true, force: true });
		make({ audioFormat: 'auto' });
		const hash = await services.speech.speak(
			'Compressed. '.repeat(20),
			DEFAULT_VOICE_SETTINGS,
			'now'
		);
		const audio = services.speech.cached(hash)!;
		expect(audio.mime).toBe('audio/mp4');
		const bytes = await readFile(audio.path);
		expect(bytes.subarray(4, 8).toString()).toBe('ftyp');
		expect(readdirSync(join(dir, 'audio'))).toEqual([hash]);
	});

	it('regenerates when a cached file has gone missing', async () => {
		const hash = await services.speech.speak('Vanishing.', DEFAULT_VOICE_SETTINGS, 'now');
		rmSync(join(dir, 'audio', hash));
		const before = fake.generated.length;
		expect(await services.speech.speak('Vanishing.', DEFAULT_VOICE_SETTINGS, 'now')).toBe(hash);
		expect(fake.generated.length - before).toBe(1);
	});
});

describe.runIf(hasFfmpeg)('Home Screen narration', () => {
	async function open(chapterOnly = false, ahead = 1) {
		const bookId = services.library.add({
			...book,
			chapters: Array.from({ length: 9 }, (_, i) => ({
				title: String(i),
				blocks: i === 1 ? [{ type: 'break' }] : [{ type: 'text', text: `Line ${i}.` }]
			}))
		});
		const settings = DEFAULT_VOICE_SETTINGS;
		const snapshot = await services.qwen.snapshot(settings);
		const { id } = await services.streams.open(
			{ bookId, chapter: 0, passage: 0, chars: 125, ahead, before: 0, chapterOnly },
			{ settings, snapshot },
			(await services.ffmpeg)!,
			new AbortController().signal
		);
		return services.streams.get(id);
	}

	it('keeps a bounded queue driven by segment demand, including over empty chapters', async () => {
		const before = fake.generated.length;
		const stream = await open();
		expect(stream.manifest().match(/\.aac/g)).toHaveLength(3);
		const first = stream.state(0).cue;
		expect(stream.state(first.end).cue.chapter).toBe(2);
		expect(stream.state(99).cue.chapter).toBe(3);
		expect(stream.manifest()).not.toContain('ENDLIST');
		await expect(stream.segment(3)).rejects.toMatchObject({ status: 404 });
		expect(fake.generated.length - before).toBe(3);
		const firstAudio = await stream.segment(0);
		await expect.poll(() => stream.state(99).cue.chapter).toBe(4);
		expect(stream.manifest()).toContain('3.aac');
		expect(await stream.segment(0)).toEqual(firstAudio);
		expect(fake.generated.length - before).toBe(4);
		services.streams.closeBook(stream.input.bookId);
		expect(() => services.streams.get(stream.id)).toThrow();
	});

	it('stops at a chapter boundary even without player callbacks', async () => {
		const stream = await open(true);
		expect(stream.manifest()).toContain('#EXT-X-ENDLIST');
		expect(stream.state(99)).toMatchObject({ failed: false, cue: { chapter: 0 } });
		services.streams.close(stream.id);
	});

	it('lets available audio finish but distinguishes a failed generation from the end', async () => {
		const stream = await open(false, 4);
		fake.setFailing(true);
		stream.manifest();
		await expect.poll(() => stream.state(99).failed).toBe(true);
		expect(stream.manifest()).toContain('#EXT-X-ENDLIST');
		expect((await stream.segment(0)).toString('ascii', 0, 3)).toBe('ID3');
		services.streams.close(stream.id);
	});
});

describe('Preparing a whole book', () => {
	const prose: ParsedBook = {
		title: 'Whole',
		author: null,
		language: 'en',
		source: 'txt',
		startChapter: 0,
		cover: null,
		chapters: [
			{ title: 'One', blocks: [{ type: 'text', text: 'The first chapter has one passage.' }] },
			{
				title: 'Two',
				blocks: [
					{
						type: 'text',
						text: 'The second chapter is longer. ' + 'It goes on a while. '.repeat(12)
					}
				]
			}
		]
	};

	it('generates and pins every passage, then reads with its snapshot after settings change', async () => {
		const id = services.library.add(prose);
		const engine = await services.qwen.snapshot(DEFAULT_VOICE_SETTINGS);
		services.preparer.start(id, DEFAULT_VOICE_SETTINGS, engine);
		await services.preparer.idle();
		const status = services.preparer.status(id)!;
		expect(status).toMatchObject({ state: 'ready', model: 'CustomVoice' });
		expect(status.done).toBe(status.total);
		expect(status.total).toBeGreaterThan(2);
		const pins = services.db
			.statement(`SELECT count(*) AS n FROM pinned_audio WHERE book_id = ?`)
			.get(id) as { n: number };
		expect(pins.n).toBe(status.total);

		// The library's voice changes; the book keeps the voice it was prepared with.
		services.settings.saveVoice({ ...DEFAULT_VOICE_SETTINGS, voice: 'aiden' });
		expect(services.preparer.voice(id)!.settings.voice).toBe('ryan');
	});

	it('plays older pinned recordings without contacting a backend and refuses to synthesize missing ones', async () => {
		const id = services.library.add(prose);
		const settings = {
			voice: 'Example.wav',
			narratorEnabled: false,
			language: 'en',
			temperature: null,
			repetitionPenalty: null,
			rvcVoice: 'Disabled',
			pitch: 0,
			passageChars: 180
		};
		services.db
			.statement(
				"INSERT INTO prepared_books(book_id,settings,engine,model,state,started_at) VALUES (?,?,'previous','model','ready',1)"
			)
			.run(id, JSON.stringify(settings));
		const voice = services.preparer.voice(id)!;
		expect(voice.settings.passageChars).toBe(180);
		const hash = createHash('sha256')
			.update(
				JSON.stringify([
					1,
					'previous',
					'model',
					'Example.wav',
					false,
					'',
					'',
					'en',
					null,
					null,
					'Disabled',
					0,
					'Saved.'
				])
			)
			.digest('hex');
		await mkdir(join(dir, 'audio'), { recursive: true });
		const audio = silentWav('Saved.');
		await writeFile(join(dir, 'audio', hash), audio);
		services.db.statement("INSERT INTO audio VALUES (?,'audio/wav',?,1,1)").run(hash, audio.length);
		services.db.statement('INSERT INTO pinned_audio VALUES (?,?)').run(id, hash);
		const before = fake.generated.length;
		fake.setReady(false);
		try {
			const speak = (text: string) =>
				services.speech.speak(text, voice.settings, 'now', undefined, voice.snapshot);
			await expect(speak('Saved.')).resolves.toBe(hash);
			await expect(speak('Lost.')).rejects.toMatchObject({ status: 409 });
			expect(fake.generated.length).toBe(before);
			services.db.statement("UPDATE prepared_books SET state='paused' WHERE book_id=?").run(id);
			expect(services.preparer.status(id)).toMatchObject({ state: 'paused', remake: true });
		} finally {
			fake.setReady(true);
		}
	});

	it('plays a prepared book with Qwen switched off', async () => {
		const own = await startFakeQwen();
		const ownDir = mkdtempSync(join(tmpdir(), 'readhouse-prep-'));
		const local = createServices({
			dataDir: ownDir,
			qwenUrl: own.url,
			uploadMaxBytes: 1024 * 1024,
			audioCacheMaxBytes: 64 * 1024 * 1024,
			audioFormat: 'original',
			passcode: undefined
		});
		try {
			const id = local.library.add(prose);
			local.preparer.start(
				id,
				DEFAULT_VOICE_SETTINGS,
				await local.qwen.snapshot(DEFAULT_VOICE_SETTINGS)
			);
			await local.preparer.idle();
			await own.close();
			const voice = local.preparer.voice(id)!;
			const chapter = local.library.chapter(id, 1, voice.settings.passageChars)!;
			const { passageText } = await import('#lib/text/passages.js');
			const text = passageText(chapter.blocks, chapter.passages[0]);
			// No Qwen at all: the snapshot names the model, the audio is already there.
			const hash = await local.speech.speak(text, voice.settings, 'now', undefined, voice.snapshot);
			expect(local.speech.cached(hash)).not.toBeNull();
		} finally {
			local.db.close();
			rmSync(ownDir, { recursive: true, force: true });
		}
	});

	it('pauses with a reason when Qwen switches to another model', async () => {
		// Slow enough that the switch lands while the book is still being prepared.
		fake.setDelay(150);
		const id = services.library.add(prose);
		services.preparer.start(
			id,
			DEFAULT_VOICE_SETTINGS,
			await services.qwen.snapshot(DEFAULT_VOICE_SETTINGS)
		);
		fake.setRevision('b'.repeat(40));
		try {
			await services.preparer.idle();
			const status = services.preparer.status(id)!;
			expect(status.state).toBe('paused');
			expect(status.message).toContain('voice or model has changed');
			// Switched back, it continues with its own settings and finishes.
			fake.setRevision('a'.repeat(40));
			services.preparer.continue(id);
			await services.preparer.idle();
			expect(services.preparer.status(id)!.state).toBe('ready');
		} finally {
			fake.setRevision('a'.repeat(40));
		}
	});

	it('keeps pinned audio when the cache is over budget, and forgets on request', async () => {
		make({ audioCacheMaxBytes: 1 });
		const id = services.library.add(prose);
		services.preparer.start(
			id,
			DEFAULT_VOICE_SETTINGS,
			await services.qwen.snapshot(DEFAULT_VOICE_SETTINGS)
		);
		await services.preparer.idle();
		const total = services.preparer.status(id)!.total;
		// Unpinned audio over a one-byte budget is evicted; the book's isn't.
		await services.speech.speak('Something else entirely.', DEFAULT_VOICE_SETTINGS, 'now');
		const kept = services.db
			.statement(
				`SELECT count(*) AS n FROM audio WHERE hash IN (SELECT hash FROM pinned_audio WHERE book_id = ?)`
			)
			.get(id) as { n: number };
		expect(kept.n).toBe(total);
		services.preparer.forget(id);
		expect(services.preparer.status(id)).toBeNull();
	});

	it('prepares behind prefetching ("later" after "soon")', async () => {
		fake.setDelay(30);
		const start = fake.generated.length;
		const later = ['L1', 'L2'].map((t) =>
			services.speech.speak(t, DEFAULT_VOICE_SETTINGS, 'later')
		);
		await new Promise((r) => setTimeout(r, 5));
		const soon = services.speech.speak('SOON', DEFAULT_VOICE_SETTINGS, 'soon');
		await Promise.all([...later, soon]);
		expect(fake.generated.slice(start)).toEqual(['L1', 'SOON', 'L2']);
	});
});
