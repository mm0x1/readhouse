import * as v from 'valibot';
import type { VoiceSettings } from '#lib/settings.js';
import { CatalogSchema, type QwenVoice } from '#lib/status.js';

export class QwenError extends Error {
	constructor(
		readonly status: 409 | 422 | 502 | 503,
		message: string
	) {
		super(message);
	}
}

export type Snapshot = {
	readonly engine: string | null;
	readonly model: string | null;
	/** Pre-migration recordings can be looked up but never regenerated. */
	readonly archivedKey?: readonly unknown[];
};

function invalid(): never {
	throw new QwenError(502, 'Unexpected response from Qwen3-TTS. Check the service version.');
}

/** Bound what we accept even if the server omits or misstates Content-Length. */
async function readBytes(response: Response, limit: number) {
	const reader = response.body?.getReader();
	if (!reader) invalid();
	const chunks: Uint8Array[] = [];
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		size += value.length;
		if (size > limit) {
			await reader.cancel();
			invalid();
		}
		chunks.push(value);
	}
	return Buffer.concat(chunks, size);
}

/** The service emits canonical mono PCM WAV with a 44-byte header. */
function validateWav(wav: Buffer) {
	if (
		wav.length <= 44 ||
		wav.length % 2 ||
		wav.toString('ascii', 0, 4) !== 'RIFF' ||
		wav.readUInt32LE(4) !== wav.length - 8 ||
		wav.toString('ascii', 8, 16) !== 'WAVEfmt ' ||
		wav.readUInt32LE(16) !== 16 ||
		wav.readUInt16LE(20) !== 1 ||
		wav.readUInt16LE(22) !== 1 ||
		wav.readUInt32LE(24) !== 24000 ||
		wav.readUInt32LE(28) !== 48000 ||
		wav.readUInt16LE(32) !== 2 ||
		wav.readUInt16LE(34) !== 16 ||
		wav.toString('ascii', 36, 40) !== 'data' ||
		wav.readUInt32LE(40) !== wav.length - 44
	)
		invalid();
}

export class Qwen {
	constructor(
		private readonly url: string,
		private readonly request: typeof fetch = fetch
	) {}

	async #call(path: string, signal: AbortSignal, body?: string) {
		try {
			const response = await this.request(new URL(path, this.url), {
				method: body ? 'POST' : 'GET',
				body,
				signal,
				redirect: 'manual',
				headers: body ? { 'content-type': 'application/json' } : undefined
			});
			if (!response.ok) {
				await response.body?.cancel();
				if (response.status === 409)
					throw new QwenError(
						409,
						'This voice or model has changed. Restore the original voice or make the audiobook again.'
					);
				if (response.status === 503)
					throw new QwenError(503, 'Qwen3-TTS is starting. Try again shortly.');
				throw new QwenError(
					502,
					'Qwen3-TTS could not complete the request. Check the service log.'
				);
			}
			const type = response.headers.get('content-type')?.split(';')[0];
			if (type !== (body ? 'audio/wav' : 'application/json')) {
				await response.body?.cancel();
				invalid();
			}
			return await readBytes(response, body ? 18 * 1024 * 1024 : 1024 * 1024);
		} catch (error) {
			if (error instanceof QwenError) throw error;
			throw new QwenError(
				503,
				'Qwen3-TTS is not answering. Start the speech service and try again.'
			);
		}
	}

	async voices(): Promise<QwenVoice[]> {
		const bytes = await this.#call('/v1/voices', AbortSignal.timeout(5000));
		try {
			return v.parse(CatalogSchema, JSON.parse(bytes.toString('utf8'))).voices;
		} catch {
			invalid();
		}
	}

	async snapshot(settings: VoiceSettings): Promise<Snapshot> {
		const profile = (await this.voices()).find(({ id }) => id === settings.voice);
		if (!profile)
			throw new QwenError(422, 'This voice is unavailable. Choose a voice in Settings.');
		return { engine: 'qwen3:' + profile.revision, model: profile.model };
	}

	async generate(text: string, settings: VoiceSettings, snapshot: Snapshot, signal: AbortSignal) {
		if (snapshot.archivedKey || !snapshot.engine?.startsWith('qwen3:'))
			throw new QwenError(
				409,
				'The original recording is missing. Make this audiobook again with Qwen3-TTS.'
			);
		const { voice, language, instructions, temperature, repetitionPenalty } = settings;
		const bytes = await this.#call(
			'/v1/speech',
			AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
			JSON.stringify({
				text,
				voice,
				language,
				instructions,
				temperature,
				repetitionPenalty,
				model: snapshot.model,
				revision: snapshot.engine.slice(6)
			})
		);
		validateWav(bytes);
		return bytes;
	}
}
