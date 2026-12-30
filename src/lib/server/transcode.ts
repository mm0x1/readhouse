/**
 * Optional audio compression with ffmpeg: Qwen3-TTS's WAV becomes mono AAC (M4A) at 48 kbps,
 * about eight times smaller, which matters for phones on mobile data and for audio saved for
 * offline listening. AAC in M4A plays in every current browser, Safari included.
 *
 * It also decodes cached audio to raw PCM for the KOReader plugin, whose Kindle can't decode
 * anything itself.
 *
 * ffmpeg is spawned with an argument list (no shell), on file paths Readhouse chose itself.
 */

import { execFile, spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import type { CachedAudio } from './speech.js';

const PROBE_TIMEOUT_MS = 5_000;
const TRANSCODE_TIMEOUT_MS = 120_000;

export interface Transcoder {
	readonly mime: string;
	transcode(input: string, output: string): Promise<void>;
}

function run(binary: string, args: string[], timeout: number): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(binary, args, {
			stdio: ['ignore', 'ignore', 'pipe'],
			timeout,
			killSignal: 'SIGKILL'
		});
		let stderr = '';
		child.stderr.on('data', (chunk: Buffer) => {
			stderr = (stderr + chunk.toString()).slice(-2000);
		});
		child.on('error', reject);
		child.on('close', (code, signal) => {
			if (code === 0) resolve();
			else reject(new Error(`${binary} failed (${signal ?? code}): ${stderr.trim().slice(-500)}`));
		});
	});
}

/** Raw audio for the KOReader plugin, signed 16-bit little-endian mono samples. */
export const PCM_RATE = 22050;

export class Ffmpeg implements Transcoder {
	readonly mime = 'audio/mp4';

	constructor(private readonly binary: string) {}

	transcode(input: string, output: string): Promise<void> {
		return run(
			this.binary,
			[
				'-hide_banner',
				'-loglevel',
				'error',
				'-nostdin',
				'-y',
				'-i',
				input,
				'-vn',
				'-ac',
				'1',
				'-c:a',
				'aac',
				'-b:a',
				'48k',
				'-movflags',
				'+faststart',
				'-f',
				'mp4',
				output
			],
			TRANSCODE_TIMEOUT_MS
		);
	}
	/** Packed AAC for native HLS. Reuse the cached AAC frames without a second lossy encode. */
	async aac(audio: CachedAudio, signal: AbortSignal): Promise<Buffer> {
		const codec =
			audio.mime === 'audio/mp4'
				? ['-c:a', 'copy']
				: ['-ac', '1', '-ar', '24000', '-c:a', 'aac', '-b:a', '48k'];
		const { stdout } = await promisify(execFile)(
			this.binary,
			['-v', 'error', '-nostdin', '-i', audio.path, '-vn', ...codec, '-f', 'adts', 'pipe:1'],
			{ encoding: 'buffer', signal, timeout: TRANSCODE_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }
		);
		return stdout;
	}

	/** Streams `input` decoded to raw PCM; aborting `signal` stops ffmpeg. */
	decode(input: string, signal: AbortSignal): ReadableStream<Uint8Array> {
		const child = spawn(
			this.binary,
			[
				'-hide_banner',
				'-loglevel',
				'error',
				'-nostdin',
				'-i',
				input,
				'-vn',
				'-ac',
				'1',
				'-ar',
				String(PCM_RATE),
				'-f',
				's16le',
				'-'
			],
			{
				stdio: ['ignore', 'pipe', 'ignore'],
				timeout: TRANSCODE_TIMEOUT_MS,
				killSignal: 'SIGKILL',
				signal
			}
		);
		// Aborting (the client hung up) reports an AbortError here; the stream just ends.
		child.on('error', () => {});
		return Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>;
	}
}

export async function findFfmpeg(binary = 'ffmpeg'): Promise<Ffmpeg | null> {
	try {
		await run(binary, ['-hide_banner', '-loglevel', 'error', '-version'], PROBE_TIMEOUT_MS);
		return new Ffmpeg(binary);
	} catch {
		return null;
	}
}
