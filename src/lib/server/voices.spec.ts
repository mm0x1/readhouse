import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { silentWav, startFakeQwen, type FakeQwen } from '../../../tests/fake-qwen.js';
import { DEFAULT_VOICE_SETTINGS, type VoiceSettings } from '#lib/settings.js';
import { createServices, type Services } from './app.js';
import { level } from './level.js';
import { bookVoice, clipVoice, liveVoice } from './voices.js';

const two: VoiceSettings = {
	...DEFAULT_VOICE_SETTINGS,
	instructions: 'Softly.',
	mode: 'dialogue',
	dialogueVoice: 'clone:River'
};

/** Half a second of pause, then half a second of a steady tone. */
function tone(amplitude: number): Buffer {
	const wav = silentWav('x'.repeat(50));
	for (let i = 44 + 24000; i < wav.length; i += 2)
		wav.writeInt16LE(Math.round(Math.sin(i / 20) * amplitude * 32767), i);
	return wav;
}
function loudness(wav: Buffer): number {
	let sum = 0;
	for (let i = 44 + 24000; i < wav.length; i += 2) sum += (wav.readInt16LE(i) / 32768) ** 2;
	return Math.sqrt(sum / ((wav.length - 44 - 24000) / 2));
}

describe('level', () => {
	it('brings quiet and loud clips to about the same loudness without clipping', () => {
		const [quiet, loud] = [tone(0.05), tone(0.8)].map(level);
		expect(loudness(quiet) / loudness(loud)).toBeCloseTo(1, 1);
		expect(quiet.length).toBe(tone(0.05).length);
		expect(quiet.subarray(0, 44)).toEqual(tone(0.05).subarray(0, 44));
	});

	it('leaves silence alone and never lifts a faint clip all the way', () => {
		const silent = silentWav('Hush.');
		expect(level(silent)).toEqual(silent);
		expect(loudness(level(tone(0.016)))).toBeLessThan(0.08);
	});
});

describe('Narrator and dialogue', () => {
	let fake: FakeQwen;
	let services: Services;
	let dir: string;
	let id: string;

	beforeEach(async () => {
		fake = await startFakeQwen();
		dir = mkdtempSync(join(tmpdir(), 'readhouse-voices-'));
		services = createServices({
			dataDir: dir,
			qwenUrl: fake.url,
			uploadMaxBytes: 1024 * 1024,
			audioCacheMaxBytes: 64 * 1024 * 1024,
			audioFormat: 'original',
			passcode: undefined
		});
		id = services.library.add({
			title: 'The Box',
			author: null,
			language: 'en',
			source: 'txt',
			startChapter: 0,
			cover: null,
			chapters: [
				{ title: 'One', blocks: [{ type: 'text', text: '\u201cIn this?\u201d she said.' }] }
			]
		});
	});
	afterEach(async () => {
		services.db.close();
		await fake.close();
		rmSync(dir, { recursive: true, force: true });
	});

	it('gives dialogue its own voice and model, and keeps directions for the narrator', async () => {
		const voice = await liveVoice(services, two, id);
		expect(voice.split).toBe('dialogue');
		expect(clipVoice(voice, undefined)).toMatchObject({
			settings: { voice: 'ryan', instructions: 'Softly.' },
			snapshot: { model: 'CustomVoice' }
		});
		expect(clipVoice(voice, 0)).toMatchObject({
			settings: { voice: 'clone:River', instructions: '' },
			snapshot: { model: 'Base' }
		});
	});

	it('reads dialogue as the narrator when no second voice is chosen', async () => {
		const voice = await liveVoice(services, { ...two, dialogueVoice: null }, id);
		expect(clipVoice(voice, 0).settings.voice).toBe('ryan');
	});

	it('says so when the dialogue voice is gone', async () => {
		await expect(
			liveVoice(services, { ...two, dialogueVoice: 'clone:Gone' }, id)
		).rejects.toMatchObject({ status: 422 });
		// One voice never needs it.
		await expect(
			liveVoice(services, { ...two, mode: 'single', dialogueVoice: 'clone:Gone' }, id)
		).resolves.toMatchObject({ settings: { voice: 'ryan' } });
	});

	it('keeps levelled clips apart from the ones made for one voice', async () => {
		const key = (settings: VoiceSettings) => services.speech.key('Same.', settings);
		expect(await key({ ...two, mode: 'single' })).not.toBe(await key(two));
		expect(await key({ ...two, dialogueVoice: null })).toBe(await key(two));
	});

	it('prepares a book with both voices, and reads it that way with Qwen off', async () => {
		const voice = await liveVoice(services, two, id);
		services.preparer.start(id, voice.settings, voice.snapshot, voice);
		await services.preparer.idle();
		expect(services.preparer.status(id)).toMatchObject({
			state: 'ready',
			total: 2,
			voice: 'ryan',
			others: ['clone:River']
		});
		expect(fake.generated).toEqual(['\u201cIn this?\u201d', 'she said.']);
		expect(fake.last).toMatchObject({ voice: 'ryan' });

		services.settings.saveVoice(DEFAULT_VOICE_SETTINGS);
		fake.setReady(false);
		const kept = await bookVoice(services, id);
		const { settings, snapshot } = clipVoice(kept, 0);
		const hash = await services.speech.speak(
			'\u201cIn this?\u201d',
			settings,
			'now',
			undefined,
			snapshot
		);
		expect(services.speech.cached(hash)).not.toBeNull();
		expect(fake.generated).toHaveLength(2);
	});

	describe('with a full cast', () => {
		const cast: VoiceSettings = { ...two, mode: 'cast' };
		const say = (...lines: string[]) =>
			services.library.add({
				title: 'The Cast',
				author: null,
				language: 'en',
				source: 'txt',
				startChapter: 0,
				cover: null,
				chapters: [
					{ title: 'One', blocks: lines.map((text) => ({ type: 'text', text })) },
					{ title: 'Two', blocks: [{ type: 'text', text: 'Nobody spoke.' }] }
				]
			});
		const speakers = (bookId: string) =>
			services.library.chapter(bookId, 0, 125, 'cast')?.passages.map((passage) => passage.speaker);

		it('finds who speaks once, and cuts passages between them', async () => {
			const book = say(
				'\u201cYes.\u201d',
				'\u201cNo,\u201d he said. \u201cNo.\u201d',
				'It rained.'
			);
			expect(services.casting.status(book)).toEqual({ state: 'none', problem: null });
			expect(speakers(book)).toBeUndefined();
			expect((await liveVoice(services, cast, book)).split).toBe('dialogue');

			services.casting.scan(book);
			expect(services.casting.status(book)).toEqual({ state: 'scanning' });
			await services.casting.idle();
			expect(services.casting.characters(book)).toEqual([
				{ id: 1, name: 'Anna', lines: 1, sample: '\u201cYes.\u201d', voice: null },
				{ id: 2, name: null, lines: 1, sample: '\u201cNo,\u201d', voice: null }
			]);
			// Anna, the other one, narration, somebody unknown, narration.
			expect(speakers(book)).toEqual([1, 2, undefined, 0, undefined]);
			expect(services.library.chapter(book, 1, 125, 'cast')?.passages).toHaveLength(1);
			expect((await liveVoice(services, cast, book)).split).toBe('cast');
			expect((await liveVoice(services, two, book)).split).toBe('dialogue');
		});

		it('sends places that still match after an emoji', async () => {
			const book = say('Rain \u{1f327}. \u201cHello.\u201d');
			services.casting.scan(book);
			await services.casting.idle();
			const { text, quotes } = fake.cast!;
			expect([...text]).toHaveLength(text.length);
			expect(text.slice(...quotes[0])).toBe('\u201cHello.\u201d');
		});

		it('gives a character a voice, and everyone else the dialogue voice', async () => {
			const book = say('\u201cYes.\u201d', '\u201cNo.\u201d', '\u201cWell.\u201d');
			services.casting.scan(book);
			await services.casting.idle();
			expect(services.casting.assign(book, 1, 'serena')).toBe(true);
			expect(services.casting.assign(book, 9, 'serena')).toBe(false);
			const voice = await liveVoice(services, cast, book);
			const heard = [undefined, 0, 1, 2].map((who) => clipVoice(voice, who).settings.voice);
			expect(heard).toEqual(['ryan', 'clone:River', 'serena', 'clone:River']);
			// The other modes ignore the cast.
			expect(clipVoice(await liveVoice(services, two, book), 1).settings.voice).toBe('clone:River');
			services.casting.assign(book, 1, null);
			expect(clipVoice(await liveVoice(services, cast, book), 1).settings.voice).toBe(
				'clone:River'
			);
		});

		it('keeps an audiobook as it was made when the cast changes', async () => {
			const make = async (book: string) => {
				const voice = await liveVoice(services, cast, book);
				services.preparer.start(book, voice.settings, voice.snapshot, voice);
				await services.preparer.idle();
			};
			const book = say('\u201cYes.\u201d', '\u201cNo.\u201d');
			await make(book);
			services.casting.scan(book);
			await services.casting.idle();
			// Made before its speakers were found.
			expect((await bookVoice(services, book)).split).toBe('dialogue');

			services.casting.assign(book, 1, 'serena');
			await make(book);
			services.casting.assign(book, 1, 'aiden');
			const kept = await bookVoice(services, book);
			expect(kept.split).toBe('cast');
			expect(clipVoice(kept, 1).settings.voice).toBe('serena');
			expect(services.preparer.status(book)).toMatchObject({
				state: 'ready',
				others: ['clone:River', 'serena']
			});
		});

		it('says why a scan failed, and lets it be tried again', async () => {
			const book = say('\u201cYes.\u201d');
			fake.setFailing(true);
			services.casting.scan(book);
			await services.casting.idle();
			expect(services.casting.status(book)).toMatchObject({
				state: 'none',
				problem: expect.stringContaining('graphics card')
			});
			fake.setFailing(false);
			services.casting.scan(book);
			await services.casting.idle();
			expect(services.casting.status(book)).toMatchObject({ state: 'ready' });

			const quiet = say('Nobody spoke.');
			services.casting.scan(quiet);
			await services.casting.idle();
			expect(services.casting.status(quiet)).toMatchObject({
				problem: expect.stringContaining('no dialogue')
			});
		});

		it('drops a scan when Readhouse shuts down', async () => {
			const book = say('\u201cYes.\u201d');
			fake.setDelay(60_000);
			services.casting.scan(book);
			setTimeout(() => services.casting.stop(), 50);
			await services.casting.idle();
			expect(services.casting.has(book)).toBe(false);
		});

		it('forgets a book removed while it was being scanned', async () => {
			const book = say('\u201cYes.\u201d');
			fake.setDelay(50);
			services.casting.scan(book);
			services.library.remove(book);
			await services.casting.idle();
			expect(services.casting.status(book)).toEqual({ state: 'none', problem: null });

			fake.setDelay(0);
			const next = say('\u201cYes.\u201d');
			services.casting.scan(next);
			await services.casting.idle();
			services.library.remove(next);
			expect(services.casting.has(next)).toBe(false);
		});
	});
});
