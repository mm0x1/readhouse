import { api } from '#lib/client/api.js';
import type { StreamCue, StreamState } from '#lib/speech.js';

/** Safari tabs already play individual clips correctly. Only the installed Apple web app
 * needs a continuous native media source to keep reading while its JS is suspended. */
export function useNativeStream(audio: HTMLAudioElement): boolean {
	return (
		'standalone' in navigator &&
		navigator.standalone === true &&
		navigator.onLine &&
		!!audio.canPlayType('application/vnd.apple.mpegurl')
	);
}

/** Ask WebKit to treat this session as long-form audio on the initiating gesture. */
export function requestPlayback(): void {
	if (!('audioSession' in navigator)) return;
	const session = navigator.audioSession;
	if (session && typeof session === 'object' && 'type' in session) {
		try {
			session.type = 'playback';
		} catch {
			// Some versions expose the experimental API without allowing this type.
		}
	}
}

/** Media requests can run far ahead. Only the playback clock identifies the passage heard. */
export class NativeStream {
	readonly url: string;
	#checking = false;
	#retryAfter = 0;
	#cue: StreamCue;
	readonly #id: string;

	constructor(initial: StreamState) {
		this.#id = initial.id;
		this.url = `/api/speech/stream/${initial.id}/index.m3u8`;
		this.#cue = initial.cue;
	}

	async locate(time: number): Promise<StreamCue> {
		if (time >= this.#cue.start && time < this.#cue.end) return this.#cue;
		return (await this.at(time)).cue;
	}

	async follow(time: number, move: (state: StreamState) => Promise<void>): Promise<void> {
		if (this.#checking || !Number.isFinite(time) || Date.now() < this.#retryAfter) return;
		if (time >= this.#cue.start && time < this.#cue.end) return;
		this.#checking = true;
		try {
			const state = await this.at(time);
			await move(state);
			this.#cue = state.cue;
		} catch {
			// A disconnected page may still have buffered audio. Rejoin on a later timeupdate.
			this.#retryAfter = Date.now() + 2000;
		} finally {
			this.#checking = false;
		}
	}

	at(time: number): Promise<StreamState> {
		return api.streamAt(this.#id, time);
	}

	close(): void {
		void api.closeStream(this.#id).catch(() => undefined);
	}
}
