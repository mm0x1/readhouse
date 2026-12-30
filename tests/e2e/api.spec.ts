/**
 * The HTTP API against a real production build, with the fake Qwen3-TTS behind it.
 * Covers the happy paths and the ways a hostile or broken client could misuse each endpoint.
 */

import { expect, test, type APIRequestContext } from '@playwright/test';
import type { ChapterContent } from '../../src/lib/library.js';
import { strToU8, zipSync } from 'fflate';
import { hasFfmpeg, lockedURL } from './books.js';

function epub(): Buffer {
	const xhtml = (body: string) =>
		`<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title></head><body>${body}</body></html>`;
	return Buffer.from(
		zipSync({
			mimetype: strToU8('application/epub+zip'),
			'META-INF/container.xml': strToU8(
				'<container><rootfiles><rootfile full-path="content.opf"/></rootfiles></container>'
			),
			'content.opf':
				strToU8(`<package version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
				<dc:title>Fixture Book</dc:title><dc:creator>Ann Author</dc:creator></metadata>
				<manifest>
					<item id="a" href="a.xhtml" media-type="application/xhtml+xml"/>
					<item id="b" href="b.xhtml" media-type="application/xhtml+xml"/>
					<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
					<item id="cover" href="cover.png" media-type="image/png" properties="cover-image"/>
				</manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>`),
			'nav.xhtml': strToU8(
				xhtml(
					'<nav epub:type="toc" xmlns:epub="http://www.idpf.org/2007/ops"><ol><li><a href="a.xhtml">First</a></li><li><a href="b.xhtml">Second</a></li></ol></nav>'
				)
			),
			'a.xhtml': strToU8(
				xhtml(
					'<p>The first paragraph is long enough that it has to be split into several segments before it can be spoken by the engine. A second sentence makes quite sure of that, whatever the limit happens to be today.</p><hr/><p>After the break.</p>'
				)
			),
			'b.xhtml': strToU8(xhtml('<p>Second chapter.</p>')),
			'cover.png': new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
		})
	);
}

async function upload(request: APIRequestContext, body: Buffer, name: string) {
	return request.post('/api/books', {
		data: body,
		headers: { 'content-type': 'application/octet-stream', 'x-filename': encodeURIComponent(name) }
	});
}

test.describe.configure({ mode: 'serial' });

let bookId: string;

test('reports Qwen3-TTS status and voices', async ({ request }) => {
	const response = await request.get('/api/status');
	expect(response.ok()).toBe(true);
	const status = await response.json();
	expect(status.qwen.error).toBeNull();
	expect(status.qwen.voices).toContainEqual(
		expect.objectContaining({ id: 'ryan', model: 'CustomVoice' })
	);
	expect(status.qwen.voices).toContainEqual(
		expect.objectContaining({ id: 'clone:River', model: 'Base' })
	);
});

test('stars are idempotent and custom samples never save a voice', async ({ request }) => {
	const settings = await (await request.get('/api/settings/voice')).json();
	const star = (voice: string, favorite: boolean) =>
		request.put('/api/settings/favorite', { data: { voice, favorite } });
	const sample = (text: string) => request.post('/api/qwen/preview', { data: { settings, text } });
	expect((await star('clone:Missing', true)).status()).toBe(422);
	expect((await star('invalid', true)).status()).toBe(400);
	expect(await (await star('clone:River', true)).json()).toEqual(['clone:River']);
	expect(await (await star('clone:River', true)).json()).toEqual(['clone:River']);
	await star('trained:Cedar', true);
	await star('clone:River', false);
	expect((await (await request.get('/api/status')).json()).favorites).toEqual(['trained:Cedar']);
	expect(await (await star('trained:Cedar', false)).json()).toEqual([]);
	expect((await sample('   ')).status()).toBe(400);
	expect((await sample('a'.repeat(301))).status()).toBe(400);
	const response = await sample('The lamp flickered.');
	expect(response.status()).toBe(200);
	expect(response.headers()['cache-control']).toBe('no-store');
	expect(response.headers()['content-type']).toBe('audio/wav');
	expect(await (await request.get('/api/settings/voice')).json()).toEqual(settings);
});

test('sends security headers', async ({ request }) => {
	const page = await request.get('/');
	const headers = page.headers();
	expect(headers['content-security-policy']).toContain("default-src 'self'");
	expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
	expect(headers['content-security-policy']).toMatch(/script-src 'self' 'nonce-/);
	expect(headers['x-content-type-options']).toBe('nosniff');
	expect(headers['x-frame-options']).toBe('DENY');
	expect(headers['referrer-policy']).toBe('no-referrer');
	expect(headers['access-control-allow-origin']).toBeUndefined();
	const api = await request.get('/api/books');
	expect(api.headers()['cache-control']).toBe('no-store');
});

test('imports an EPUB and serves its chapters and cover', async ({ request }) => {
	const response = await upload(request, epub(), 'fixture.epub');
	expect(response.status()).toBe(201);
	bookId = (await response.json()).id;

	const book = await (await request.get(`/api/books/${bookId}`)).json();
	expect(book).toMatchObject({ title: 'Fixture Book', author: 'Ann Author', chapterCount: 2 });
	expect(book.chapters.map((c: { title: string }) => c.title)).toEqual(['First', 'Second']);

	// With the passage length in the URL the response never changes, so it caches forever.
	const chapter = await request.get(`/api/books/${bookId}/chapters/0?chars=80`);
	expect(chapter.headers()['cache-control']).toContain('immutable');
	const content = await chapter.json();
	expect(content.blocks[1]).toEqual({ type: 'break' });
	expect(content.passageChars).toBe(80);
	// The long first paragraph is several passages; the scene break ends a passage.
	expect(content.passages.length).toBeGreaterThan(2);
	expect(content.passages.at(-1).pieces).toEqual([
		{ block: 2, start: 0, end: 'After the break.'.length }
	]);
	expect((await request.get(`/api/books/${bookId}/chapters/0?chars=5`)).status()).toBe(400);

	const cover = await request.get(`/api/books/${bookId}/cover`);
	expect(cover.headers()['content-type']).toBe('image/png');
	expect(cover.headers()['content-security-policy']).toContain('sandbox');
});

test('cuts a chapter where the dialogue changes voice, only when asked', async ({ request }) => {
	const added = await upload(request, Buffer.from('"In this?" she said. It rained.'), 'box.txt');
	const { id } = (await added.json()) as { id: string };
	const chapter = (query: string) => request.get(`/api/books/${id}/chapters/0?chars=125${query}`);
	const one = (await (await chapter('')).json()) as ChapterContent;
	expect(one.passages).toHaveLength(1);
	expect(one).not.toHaveProperty('split');
	const two = (await (await chapter('&split=dialogue')).json()) as ChapterContent;
	expect(two.split).toBe('dialogue');
	expect(two.passages.map((passage) => passage.speaker)).toEqual([0, undefined]);
	expect((await chapter('&split=everyone')).status()).toBe(400);

	const speech = (data: object) =>
		request.post('/api/speech', {
			data: { bookId: id, chapter: 0, passage: 1, chars: 125, priority: 'now', ...data }
		});
	expect((await speech({ split: 'dialogue' })).status()).toBe(200);
	// Passage 1 only exists once the dialogue has been cut out.
	expect((await speech({})).status()).toBe(422);
	expect((await speech({ split: 'everyone' })).status()).toBe(400);
});

test('finds a book\u2019s characters and gives them voices', async ({ request }) => {
	const added = await upload(request, Buffer.from('"Yes," she said.\n\n"No."\n\n"Well."'), 'c.txt');
	const { id } = (await added.json()) as { id: string };
	const cast = `/api/books/${id}/cast`;
	expect(await (await request.get(cast)).json()).toEqual({ state: 'none', problem: null });
	// There is nothing to cut by until the speakers are known.
	const chapter = () => request.get(`/api/books/${id}/chapters/0?chars=125&split=cast`);
	expect((await chapter()).status()).toBe(404);
	expect((await request.post(cast, { data: {} })).status()).toBe(202);
	await expect
		.poll(async () => ((await (await request.get(cast)).json()) as { state: string }).state)
		.toBe('ready');
	const { passages } = (await (await chapter()).json()) as ChapterContent;
	expect(passages.map((passage) => passage.speaker)).toEqual([1, undefined, 2, 0]);

	const assign = (data: object) => request.put(cast, { data });
	expect((await assign({ character: 1, voice: 'clone:River' })).status()).toBe(204);
	expect((await assign({ character: 1, voice: null })).status()).toBe(204);
	expect((await assign({ character: 9, voice: null })).status()).toBe(404);
	expect((await assign({ character: 1, voice: 'clone:Missing' })).status()).toBe(422);
	for (const bad of [{ character: 0, voice: null }, { character: 1 }, { character: 1, voice: 'x' }])
		expect((await assign(bad)).status()).toBe(400);
	const nowhere = '/api/books/00000000-0000-4000-8000-000000000000/cast';
	expect((await request.get(nowhere)).status()).toBe(404);
	expect((await request.post(nowhere, { data: {} })).status()).toBe(404);
});

test('imports plain text and AO3 pastes', async ({ request }) => {
	const txt = await upload(
		request,
		Buffer.from('Chapter 1\n\nHello.\n\nChapter 2\n\nBye.'),
		't.txt'
	);
	expect(txt.status()).toBe(201);
	const paste = await request.post('/api/books/paste', {
		data: {
			text: 'Archive of Our Own\nWork Header\nRating:\nChapter 2: Snow\nChapter Text\nIt snowed.\nActions'
		}
	});
	expect(paste.status()).toBe(201);
	const book = await (await request.get(`/api/books/${(await paste.json()).id}`)).json();
	expect(book.title).toBe('Chapter 2: Snow');
});

test('rejects files it cannot read and files that are too large', async ({ request }) => {
	const binary = await upload(request, Buffer.from([0, 1, 2, 0, 0, 3]), 'x.bin');
	expect(binary.status()).toBe(422);
	expect((await binary.json()).message).toContain('EPUB');
	// Over UPLOAD_MAX_MB (1 here): refused by Readhouse itself, with its own message.
	const huge = await upload(request, Buffer.alloc(1.5 * 1024 * 1024, 'a'), 'big.txt');
	expect(huge.status()).toBe(413);
	expect((await huge.json()).message).toContain('the limit is 1 MB');
	// Under it but over adapter-node's 512 KB default: a book this size must get in.
	const big = await upload(
		request,
		Buffer.from('Chapter 1\n\n' + 'The rain kept falling on the roof. '.repeat(20_000)),
		'big.txt'
	);
	expect(big.status()).toBe(201);
	const zip = await upload(request, Buffer.from(zipSync({ 'a.txt': strToU8('x') })), 'x.epub');
	expect(zip.status()).toBe(422);
});

test('blocks cross-site state changes', async ({ request }) => {
	const evil = await request.delete(`/api/books/${bookId}`, {
		headers: { origin: 'http://evil.example' }
	});
	expect(evil.status()).toBe(403);
	const fetchMeta = await request.put(`/api/books/${bookId}/progress`, {
		data: { chapter: 0, block: 0 },
		headers: { 'sec-fetch-site': 'cross-site' }
	});
	expect(fetchMeta.status()).toBe(403);
	expect((await request.get(`/api/books/${bookId}`)).status()).toBe(200);
});

test('validates every input', async ({ request }) => {
	const progress = (data: unknown, headers?: Record<string, string>) =>
		request.put(`/api/books/${bookId}/progress`, { data: data as object, headers });
	expect((await progress({ chapter: 0, block: 2 })).status()).toBe(204);
	expect((await progress({ chapter: 0, block: 99 })).status()).toBe(422);
	expect((await progress({ chapter: -1, block: 0 })).status()).toBe(400);
	expect((await progress({ chapter: 0, block: 0, extra: true })).status()).toBe(400);
	expect((await progress({ chapter: '0', block: 0 })).status()).toBe(400);
	const notJson = await request.put(`/api/books/${bookId}/progress`, {
		data: 'chapter=0',
		headers: { 'content-type': 'text/plain' }
	});
	// SvelteKit's CSRF guard (403) or our JSON check (415): either way, refused.
	expect([403, 415]).toContain(notJson.status());

	expect((await request.get('/api/books/not-a-uuid')).status()).toBe(404);
	expect((await request.get(`/api/books/${bookId}/chapters/01`)).status()).toBe(404);
	expect((await request.get(`/api/books/${bookId}/chapters/9`)).status()).toBe(404);
	expect((await request.get('/api/audio/../../etc/passwd')).status()).toBe(404);

	const voice = await request.put('/api/settings/voice', {
		data: { ...(await (await request.get('/api/settings/voice')).json()), temperature: 5 }
	});
	expect(voice.status()).toBe(400);
	const saved = await (await request.get('/api/settings/voice')).json();
	for (const changes of [
		{ voice: 'old.wav' },
		{ mode: 'opera' },
		{ dialogueVoice: 'old.wav' },
		{ language: 'xx' },
		{ narratorEnabled: false },
		{ instructions: 'x'.repeat(501) },
		{ voice: 'clone:River', instructions: 'loud' }
	]) {
		expect(
			(await request.put('/api/settings/voice', { data: { ...saved, ...changes } })).status()
		).toBe(400);
	}
	expect(
		(
			await request.post('/api/qwen/preview', { data: { ...saved, voice: 'clone:Missing' } })
		).status()
	).toBe(422);
	expect(
		(
			await request.put('/api/settings/voice', { data: { ...saved, voice: 'clone:Missing' } })
		).status()
	).toBe(422);
	expect(
		(
			await request.put('/api/settings/voice', {
				data: { ...saved, mode: 'dialogue', dialogueVoice: 'clone:Missing' }
			})
		).status()
	).toBe(422);
	expect(await (await request.get('/api/settings/voice')).json()).toEqual(saved);
});

test('finds words in a book, and only in that book', async ({ request }) => {
	const search = (q: string, id = bookId) =>
		request.get(`/api/books/${id}/search?q=${encodeURIComponent(q)}`);
	const response = await search('after the BRE');
	expect(response.ok()).toBe(true);
	expect(response.headers()['cache-control']).toBe('no-store');
	expect(await response.json()).toEqual({
		hits: [
			{
				chapter: 0,
				block: 2,
				parts: [
					{ text: 'After the break', match: true },
					{ text: '.', match: false }
				]
			}
		],
		total: 1,
		chapters: 1
	});
	expect(await (await search('"; DROP TABLE books; --')).json()).toMatchObject({ total: 0 });
	expect(await (await search('')).json()).toEqual({ hits: [], total: 0, chapters: 0 });
	expect((await search('x'.repeat(201))).status()).toBe(400);
	expect((await search('after', '00000000-0000-4000-8000-000000000000')).status()).toBe(404);
	const other = (await (await request.get('/api/books')).json()).find(
		(b: { id: string }) => b.id !== bookId
	);
	expect(await (await search('after the break', other.id)).json()).toMatchObject({ total: 0 });
});

test('speaks a passage and serves the audio with ranges and caching', async ({ request }) => {
	const speech = await request.post('/api/speech', {
		data: { bookId, chapter: 0, passage: 0, chars: 80, priority: 'now' }
	});
	expect(speech.status()).toBe(200);
	const { audio, passages } = await speech.json();
	expect(passages).toBeGreaterThan(2);
	expect(audio).toMatch(/^\/api\/audio\/[0-9a-f]{64}$/);

	const full = await request.get(audio);
	expect(full.status()).toBe(200);
	expect(full.headers()['cache-control']).toContain('immutable');
	const body = await full.body();
	// AAC when ffmpeg is installed (AUDIO_FORMAT=auto), otherwise Qwen3-TTS's WAV.
	if (full.headers()['content-type'] === 'audio/mp4') {
		expect(body.subarray(4, 8).toString()).toBe('ftyp');
	} else {
		expect(full.headers()['content-type']).toBe('audio/wav');
		expect(body.subarray(0, 4).toString()).toBe('RIFF');
	}

	const partial = await request.get(audio, { headers: { range: 'bytes=0-9' } });
	expect(partial.status()).toBe(206);
	expect(partial.headers()['content-range']).toBe(`bytes 0-9/${body.length}`);
	expect((await partial.body()).length).toBe(10);

	const suffix = await request.get(audio, { headers: { range: 'bytes=-4' } });
	expect((await suffix.body()).equals(body.subarray(-4))).toBe(true);

	const unsatisfiable = await request.get(audio, { headers: { range: `bytes=${body.length}-` } });
	expect(unsatisfiable.status()).toBe(416);

	const notModified = await request.get(audio, {
		headers: { 'if-none-match': full.headers()['etag'] }
	});
	expect(notModified.status()).toBe(304);
});

test('splits and speaks text from KOReader, and serves it as raw PCM', async ({ request }) => {
	const text = 'The rain kept on all evening. '.repeat(20);
	const split = await request.post('/api/speak/passages', { data: { text } });
	expect(split.status()).toBe(200);
	const { passages } = await split.json();
	expect(passages.length).toBeGreaterThan(2);
	expect(passages.join(' ')).toBe(text.trim());

	const speak = await request.post('/api/speak', {
		data: { text: passages[0], priority: 'now' }
	});
	expect(speak.status()).toBe(200);
	const { audio } = await speak.json();
	expect(audio).toMatch(/^\/api\/audio\/[0-9a-f]{64}$/);
	// The same text again comes from the cache, at the same address.
	const again = await request.post('/api/speak', { data: { text: passages[0], priority: 'soon' } });
	expect((await again.json()).audio).toBe(audio);

	const pcm = await request.get(`${audio}/pcm`, { headers: { 'accept-encoding': 'gzip, br' } });
	// Decoding needs ffmpeg, like AAC compression: stored audio is AAC exactly when it is there
	// (AUDIO_FORMAT=auto). Without it the Kindle gets a clear refusal instead of noise.
	const stored = await request.get(audio);
	if (stored.headers()['content-type'] !== 'audio/mp4') {
		expect(pcm.status()).toBe(501);
		expect((await pcm.json()).message).toContain('ffmpeg');
		return;
	}
	expect(pcm.status()).toBe(200);
	expect(pcm.headers()['x-pcm-format']).toBe('s16le;rate=22050;channels=1');
	expect(pcm.headers()['content-encoding']).toBeUndefined();
	const samples = await pcm.body();
	expect(samples.length).toBeGreaterThan(0);
	expect(samples.length % 2).toBe(0);
	expect(samples.subarray(0, 4).toString()).not.toBe('RIFF');
});

test('refuses KOReader text it should not speak', async ({ request }) => {
	const speak = (data: object) => request.post('/api/speak', { data });
	expect((await speak({ text: '  \n ', priority: 'now' })).status()).toBe(422);
	expect((await speak({ text: 'word '.repeat(300), priority: 'now' })).status()).toBe(422);
	expect((await speak({ text: 'x'.repeat(5000), priority: 'now' })).status()).toBe(400);
	expect((await speak({ text: 'Hello.', priority: 'later' })).status()).toBe(400);
	expect((await speak({ text: 'Hello.', priority: 'now', voice: 'x.wav' })).status()).toBe(400);

	const split = (data: object) => request.post('/api/speak/passages', { data });
	expect((await split({ text: 'a'.repeat(20_001) })).status()).toBe(400);
	expect((await split({ text: 42 })).status()).toBe(400);
	expect((await split({ text: '' })).status()).toBe(200);

	expect((await request.get(`/api/audio/${'0'.repeat(64)}/pcm`)).status()).toBe(404);
});

test('compresses pages and JSON, never audio', async ({ request }) => {
	const page = await request.get(`/book/${bookId}`, { headers: { 'accept-encoding': 'gzip, br' } });
	expect(page.headers()['content-encoding']).toBe('br');
	expect(page.headers()['vary']).toContain('Accept-Encoding');
	expect(await page.text()).toContain('<!doctype html>');

	const long = await request.post('/api/books/paste', {
		data: { text: 'The rain kept on all evening. '.repeat(200) }
	});
	const chapter = await request.get(`/api/books/${(await long.json()).id}/chapters/0?chars=125`, {
		headers: { 'accept-encoding': 'gzip' }
	});
	expect(chapter.headers()['content-encoding']).toBe('gzip');
	expect((await chapter.json()).passages.length).toBeGreaterThan(10);

	const speech = await request.post('/api/speech', {
		data: { bookId, chapter: 0, passage: 0, chars: 80, priority: 'now' }
	});
	const { audio } = await speech.json();
	const sound = await request.get(audio, { headers: { 'accept-encoding': 'gzip, br' } });
	expect(sound.headers()['content-encoding']).toBeUndefined();
});

test('the native playlist only exposes authorized book audio and honours time limits', async ({
	request
}) => {
	const path = '/api/speech/stream';
	const start = {
		bookId,
		chapter: 0,
		passage: 0,
		chars: 80,
		before: 0,
		ahead: 3,
		chapterOnly: false
	};
	for (const extra of [{ before: 4 }, { ahead: 30 }, { offset: -1 }, { text: 'arbitrary' }]) {
		expect((await request.post(path, { data: { ...start, ...extra } })).status()).toBe(400);
	}
	expect((await request.post(path, { data: { ...start, chapter: 7 } })).status()).toBe(404);
	const opened = await request.post(path, { data: { ...start, offset: 0.15, seconds: 0.24 } });
	expect(opened.status()).toBe(200);
	const state = await opened.json();
	if (!hasFfmpeg()) {
		expect(state).toBeNull();
		return;
	}
	expect(state).toMatchObject({ limited: true, failed: false, cue: { chapter: 0, passage: 0 } });
	expect(state.cue.start).toBeCloseTo(-0.128, 4);
	expect(state.cue.end).toBeCloseTo(0.256, 4);
	const session = `${path}/${state.id}`;
	const playlist = await request.get(`${session}/index.m3u8`);
	expect(playlist.headers()['content-type']).toBe('application/vnd.apple.mpegurl');
	expect(playlist.headers()['cache-control']).toContain('no-store');
	expect(await playlist.text()).toContain('#EXTINF:0.256000,\n0.aac\n#EXT-X-ENDLIST');
	const segment = await request.get(`${session}/0.aac`);
	expect(segment.headers()['content-type']).toBe('audio/aac');
	expect((await segment.body()).toString('ascii', 0, 3)).toBe('ID3');
	const range = await request.get(`${session}/0.aac`, { headers: { range: 'bytes=0-1' } });
	expect(range.status()).toBe(206);
	expect(await range.body()).toEqual((await segment.body()).subarray(0, 2));
	expect((await request.get(`${session}/1.aac`)).status()).toBe(404);
	expect((await request.get(`${session}?time=-1`)).status()).toBe(400);
	expect(await (await request.get(`${session}?time=0.2`)).json()).toEqual(state);
	expect((await request.delete(session, { headers: JSON_HEADERS })).status()).toBe(204);
	expect((await request.get(`${session}/index.m3u8`)).status()).toBe(404);
});

test('refuses to speak what is not there', async ({ request }) => {
	const speak = (data: object) => request.post('/api/speech', { data });
	const base = { bookId, chapter: 0, passage: 0, chars: 80, priority: 'soon' };
	expect((await speak({ ...base, passage: 50 })).status()).toBe(422);
	expect((await speak({ ...base, chars: 10 })).status()).toBe(400);
	expect((await speak({ ...base, chapter: 7 })).status()).toBe(404);
	expect((await speak({ ...base, priority: 'urgent' })).status()).toBe(400);
	expect((await speak({ ...base, text: 'arbitrary text' })).status()).toBe(400);
});

// The reader always sends JSON, even without a body: SvelteKit's own CSRF guard compares full
// origins (scheme included) for body-less requests, which fails behind an HTTPS proxy such as
// `tailscale serve`. Our hook checks those requests by host instead.
const JSON_HEADERS = { 'content-type': 'application/json' };

test('deletes a book completely', async ({ request }) => {
	expect((await request.delete(`/api/books/${bookId}`, { headers: JSON_HEADERS })).status()).toBe(
		204
	);
	expect((await request.get(`/api/books/${bookId}`)).status()).toBe(404);
	expect((await request.get(`/api/books/${bookId}/chapters/0`)).status()).toBe(404);
	expect((await request.get(`/api/books/${bookId}/cover`)).status()).toBe(404);
	expect((await request.delete(`/api/books/${bookId}`, { headers: JSON_HEADERS })).status()).toBe(
		404
	);
});

test('accepts same-host requests through an HTTPS proxy', async ({ request, baseURL }) => {
	const response = await request.post('/api/speech/stop', {
		headers: { ...JSON_HEADERS, origin: baseURL!.replace('http:', 'https:') }
	});
	expect(response.status()).toBe(204);
});

test('the reference sheet is not served unless asked for', async ({ request }) => {
	expect((await request.get('/reference')).status()).toBe(404);
});

test('prepare checks the book and the action', async ({ request }) => {
	const book = await upload(request, Buffer.from('Chapter 1\n\nShort.'), 'p.txt');
	const { id } = await book.json();
	const prepare = (target: string, action: unknown) =>
		request.post(`/api/books/${target}/prepare`, { data: { action } });
	expect((await prepare(id, 'explode')).status()).toBe(400);
	expect((await prepare('00000000-0000-4000-8000-000000000000', 'start')).status()).toBe(404);
	const status = await request.get(`/api/books/${id}/prepare`);
	expect(status.status()).toBe(200);
	expect(await status.json()).toBeNull();
});

test.describe('with a passcode', () => {
	test('locks the API and pages until unlocked', async ({ playwright }) => {
		const request = await playwright.request.newContext({ baseURL: lockedURL() });
		expect((await request.get('/api/books')).status()).toBe(401);
		const speak = await request.post('/api/speak', {
			data: { text: 'Hello.', priority: 'now' },
			headers: { origin: lockedURL() }
		});
		expect(speak.status()).toBe(401);
		const stream = '/api/speech/stream';
		expect((await request.post(stream, { data: {} })).status()).toBe(401);
		for (const part of ['index.m3u8', '0.aac']) {
			expect((await request.get(`${stream}/${bookId}/${part}`)).status()).toBe(401);
		}
		const page = await request.get('/', { maxRedirects: 0 });
		expect(page.status()).toBe(303);
		expect(page.headers()['location']).toBe('/unlock?next=%2F');

		const wrong = await request.post('/api/unlock', { data: { passcode: 'nope' } });
		expect(wrong.status()).toBe(401);
		const right = await request.post('/api/unlock', {
			data: { passcode: 'correct horse' },
			headers: { origin: lockedURL() }
		});
		expect(right.status()).toBe(204);
		const cookie = right.headers()['set-cookie'];
		expect(cookie).toContain('HttpOnly');
		expect(cookie).toContain('SameSite=Strict');
		// Over plain http a Secure cookie would be dropped (Safari, and Chrome on a LAN address).
		expect(cookie).not.toContain('Secure');
		expect((await request.get('/api/books')).status()).toBe(200);

		await request.post('/api/lock', { headers: { ...JSON_HEADERS, origin: lockedURL() } });
		expect((await request.get('/api/books')).status()).toBe(401);
		await request.dispose();
	});

	test('rejects forged and expired session cookies', async ({ playwright }) => {
		const forged = await playwright.request.newContext({
			baseURL: lockedURL(),
			extraHTTPHeaders: { cookie: `readhouse_session=${Date.now()}.AAAA` }
		});
		expect((await forged.get('/api/books')).status()).toBe(401);
		await forged.dispose();
	});
});
