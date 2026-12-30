/**
 * A stand-in for the Readhouse Qwen3 API: same endpoints and response shapes, instant (or
 * deliberately slow) short WAV files, and switches for failure. Lets tests and local UI work
 * run without a GPU.
 *
 * Run standalone: `node tests/fake-qwen.ts [port]`.
 */

import { createServer, type IncomingMessage } from 'node:http';

export interface FakeQwenOptions {
	port?: number;
	/** Delay before each generation answers. */
	delayMs?: number;
	voices?: string[];
	/** Shortest passage, in seconds: long passages keep a "playing" screen still for screenshots. */
	minSeconds?: number;
	/** Seconds per character: 0.01 by default, so tests move fast; about 0.065 is speaking pace. */
	secondsPerChar?: number;
}

export interface FakeQwen {
	url: string;
	/** Text of every generation request, in order. */
	generated: string[];
	readonly last: unknown;
	/** The last book sent to have its speakers found. */
	readonly cast: { text: string; quotes: [number, number][] } | null;
	setRevision(revision: string): void;
	setDelay(ms: number): void;
	setFailing(failing: boolean): void;
	setReady(ready: boolean): void;
	close(): Promise<void>;
}

/** A mono 16-bit PCM WAV of silence: 0.5 s plus 10 ms per character, so tests can observe each passage. */
export function silentWav(text: string, minSeconds = 0, secondsPerChar = 0.01): Buffer {
	const sampleRate = 24000;
	const seconds = Math.max(minSeconds, 0.5 + Math.min(text.length, 2000) * secondsPerChar);
	const samples = Math.round(sampleRate * seconds);
	const data = samples * 2;
	const wav = Buffer.alloc(44 + data);
	wav.write('RIFF', 0);
	wav.writeUInt32LE(36 + data, 4);
	wav.write('WAVE', 8);
	wav.write('fmt ', 12);
	wav.writeUInt32LE(16, 16);
	wav.writeUInt16LE(1, 20);
	wav.writeUInt16LE(1, 22);
	wav.writeUInt32LE(sampleRate, 24);
	wav.writeUInt32LE(sampleRate * 2, 28);
	wav.writeUInt16LE(2, 32);
	wav.writeUInt16LE(16, 34);
	wav.write('data', 36);
	wav.writeUInt32LE(data, 40);
	return wav;
}

async function readBody(request: IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(chunk as Buffer);
	return Buffer.concat(chunks).toString('utf8');
}

export async function startFakeQwen(options: FakeQwenOptions = {}): Promise<FakeQwen> {
	let delay = options.delayMs ?? 0;
	let failing = false;
	let ready = true;
	const generated: string[] = [];
	const voices = options.voices ?? ['ryan', 'aiden', 'serena', 'clone:River'];
	let revision = 'a'.repeat(40);
	let last: unknown = null;
	let cast: FakeQwen['cast'] = null;
	const server = createServer(async (request, response) => {
		if (!ready) return void response.writeHead(503).end();
		const catalog = voices.map((id) => ({
			id,
			model: id.startsWith('trained:')
				? id.slice('trained:'.length)
				: id.startsWith('clone:')
					? 'Base'
					: 'CustomVoice',
			revision
		}));
		if (request.url === '/v1/voices' && request.method === 'GET') {
			response.writeHead(200, { 'content-type': 'application/json' });
			response.end(JSON.stringify({ engine: 'qwen3', voices: catalog }));
			return;
		}
		if (request.url === '/v1/cast' && request.method === 'POST') {
			const { text, quotes } = JSON.parse(await readBody(request)) as {
				text: string;
				quotes: [number, number][];
			};
			cast = { text, quotes };
			response.writeHead(200, { 'content-type': 'application/json' });
			// The service sends spaces while it works.
			response.write(' ');
			if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
			if (failing) return void response.end('{"error": "scan failed"}');
			// Two people take turns, and every third line could be anybody's.
			const speakers = quotes.map((_, i) => [0, 7, null][i % 3]);
			const lines = (id: number) => speakers.filter((speaker) => speaker === id).length;
			const characters = [
				{ id: 0, name: 'Anna', lines: lines(0) },
				{ id: 7, name: null, lines: lines(7) }
			].filter((character) => character.lines);
			return void response.end(JSON.stringify({ characters, speakers }));
		}
		if (request.url !== '/v1/speech' || request.method !== 'POST')
			return void response.writeHead(404).end();
		if (failing) return void response.writeHead(500).end();
		const input = JSON.parse(await readBody(request)) as Record<string, unknown>;
		last = input;
		const voice = catalog.find((v) => v.id === input.voice);
		if (!voice || voice.model !== input.model || voice.revision !== input.revision)
			return void response.writeHead(409).end();
		if (typeof input.text !== 'string' || (voice.model !== 'CustomVoice' && input.instructions))
			return void response.writeHead(422).end();
		generated.push(input.text);
		if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
		if (response.destroyed) return;
		response.writeHead(200, { 'content-type': 'audio/wav' });
		response.end(silentWav(input.text, options.minSeconds, options.secondsPerChar));
	});
	await new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(options.port ?? 0, '127.0.0.1', resolve);
	});
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('No server port');
	return {
		url: 'http://127.0.0.1:' + address.port,
		generated,
		get last() {
			return last;
		},
		get cast() {
			return cast;
		},
		setRevision: (next) => (revision = next),
		setDelay: (ms) => (delay = ms),
		setFailing: (value) => (failing = value),
		setReady: (value) => (ready = value),
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			})
	};
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const port = Number(process.argv[2] ?? 8890);
	const fake = await startFakeQwen({
		voices: ['ryan', 'aiden', 'serena', 'clone:River', 'trained:Cedar'],
		port,
		delayMs: Number(process.env.FAKE_DELAY_MS ?? 300),
		minSeconds: Number(process.env.FAKE_MIN_SECONDS ?? 0),
		secondsPerChar: Number(process.env.FAKE_SECONDS_PER_CHAR ?? 0.01)
	});
	console.log(`Fake Qwen listening on ${fake.url}`);
}
