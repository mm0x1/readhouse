import { randomUUID } from 'node:crypto';
import { error } from '@sveltejs/kit';
import { nextInChapter, type Position } from '#lib/reader/position.js';
import type { StreamState } from '#lib/speech.js';
import { Playlist } from './hls.js';
import type { Library } from './library.js';
import { narration, type StreamInput } from './narration.js';
import type { Speech } from './speech.js';
import type { Ffmpeg } from './transcode.js';
import { clipVoice, type BookVoice } from './voices.js';

/**
 * A Home Screen web app can be suspended between passages. Native HLS segment
 * requests drive the speech queue, even if no more page scripts run. A playlist
 * reload alone must never keep generating a paused or abandoned book.
 */
class BookStream {
	readonly id = randomUUID();
	readonly #abort = new AbortController();
	readonly #playlist: Playlist;
	#next: Position | null;
	#requested = 0;
	#filling = false;
	#failed = false;

	constructor(
		readonly input: StreamInput,
		private readonly voice: BookVoice,
		private readonly library: Library,
		private readonly speech: Speech,
		ffmpeg: Ffmpeg
	) {
		this.#next = { chapter: input.chapter, passage: input.passage };
		this.#playlist = new Playlist(
			async (hash) => {
				const audio = speech.cached(hash);
				if (!audio) error(410, 'Audio expired. Press Play again.');
				return ffmpeg.aac(audio, this.#abort.signal);
			},
			input.offset,
			input.seconds
		);
	}

	async #append(position: Position, priority: 'now' | 'soon', signal: AbortSignal) {
		signal.throwIfAborted();
		const { bookId, chars, split, chapterOnly } = this.input;
		const place = { bookId, chars, split, chapter: position.chapter, passage: position.passage };
		const { chapter, passage, text } = narration(this.library, place);
		const { settings, snapshot } = clipVoice(this.voice, passage.speaker);
		const hash = await this.speech.speak(text, settings, priority, signal, snapshot);
		signal.throwIfAborted();
		await this.#playlist.append(position, hash);
		if (this.#playlist.limited) {
			this.#next = null;
			return;
		}
		this.#next = nextInChapter(chapter, position);
		if (this.#next || chapterOnly) return;
		for (let i = position.chapter + 1; ; i++) {
			const next = this.library.chapter(bookId, i, chars, split);
			if (!next) return;
			if (next.passages.length) {
				this.#next = { chapter: i, passage: 0 };
				return;
			}
		}
	}

	async ready(signal: AbortSignal) {
		const opening = AbortSignal.any([signal, this.#abort.signal]);
		while (this.#next && (!this.#playlist.ready || this.#playlist.count <= this.input.before)) {
			try {
				await this.#append(this.#next, 'now', opening);
			} catch (cause) {
				if (!this.#playlist.count || opening.aborted) throw cause;
				// Play the available audio even if a later passage could not be prepared.
				this.#failed = true;
				break;
			}
		}
		opening.throwIfAborted();
	}

	async #fill() {
		if (this.#filling || this.#failed) return;
		this.#filling = true;
		try {
			while (
				this.#next &&
				(!this.#playlist.ready || this.#playlist.count <= this.#requested + this.input.ahead)
			) {
				await this.#append(this.#next, 'soon', this.#abort.signal);
			}
		} catch {
			// Drain the audio we have. The end handler must distinguish this from the end of the book.
			this.#failed = true;
		} finally {
			this.#filling = false;
		}
	}

	manifest() {
		void this.#fill();
		return this.#playlist.manifest(this.#next === null || this.#failed);
	}

	async segment(index: number) {
		const part = await this.#playlist.segment(index);
		if (!part) error(404, 'No such audio segment.');
		this.#requested = Math.max(this.#requested, part.clip);
		void this.#fill();
		return part.data;
	}

	state(time: number): StreamState {
		return {
			id: this.id,
			cue: this.#playlist.cue(time),
			failed: this.#failed,
			limited: this.#playlist.limited
		};
	}

	close() {
		this.#abort.abort();
	}
}

/** Released explicitly on jumps and book changes, or after the phone disappears. */
export class Streams {
	readonly #active = new Map<string, { stream: BookStream; idle: NodeJS.Timeout }>();

	constructor(
		private readonly library: Library,
		private readonly speech: Speech
	) {}

	async open(input: StreamInput, voice: BookVoice, ffmpeg: Ffmpeg, signal: AbortSignal) {
		if (this.#active.size >= 8) error(429, 'Too many open audio streams.');
		const stream = new BookStream(input, voice, this.library, this.speech, ffmpeg);
		const idle = setTimeout(() => this.close(stream.id), 10 * 60_000).unref();
		this.#active.set(stream.id, { stream, idle });
		try {
			await stream.ready(signal);
			return stream.state(0);
		} catch (cause) {
			this.close(stream.id);
			throw cause;
		}
	}

	get(id: string) {
		const entry = this.#active.get(id);
		if (!entry) error(404, 'This audio stream has ended.');
		entry.idle.refresh();
		return entry.stream;
	}

	close(id: string) {
		const entry = this.#active.get(id);
		if (!entry) return;
		clearTimeout(entry.idle);
		entry.stream.close();
		this.#active.delete(id);
	}

	closeBook(bookId: string) {
		for (const [id, { stream }] of this.#active) {
			if (stream.input.bookId === bookId) this.close(id);
		}
	}
}
