/**
 * Plays a book aloud, passage by passage (see passages.ts: built by size, not by paragraph).
 *
 * - One audio element for the whole session, first played inside a user gesture: iOS only lets
 *   an element play programmatically after that.
 * - Every jump bumps `#generation`; async work started for an older generation is ignored, so
 *   fast tapping can never leave two passages playing or a stale one starting.
 * - The next few passages are requested ahead ("soon") and their audio warmed into the HTTP
 *   cache, so playback continues without gaps; prefetches are aborted on every jump. How many,
 *   and how many must be ready before a passage starts, is a per-device setting (buffer.ts).
 * - On a Home Screen iPhone a native HLS playlist takes over buffering and advancement.
 *   JavaScript follows the playback clock and can be suspended without interrupting speech.
 */

import { api, ApiError } from '#lib/client/api.js';
import {
	markChapterSaved,
	recallSpeech,
	rememberSpeech,
	requestPersistence,
	saveAudio
} from '#lib/client/offline.js';
import { passagesKey, type BookDetail, type ChapterContent } from '#lib/library.js';
import type { StreamState } from '#lib/speech.js';
import { readBuffer } from './buffer.js';
import { NativeStream, requestPlayback, useNativeStream } from './stream.js';
import { firstBlock, passageForBlock, type Split } from '#lib/text/passages.js';
import { chapterPositions, nextInChapter, previousInChapter, type Position } from './position.js';

export type PlayerStatus = 'idle' | 'loading' | 'playing' | 'paused' | 'error';

/** Stop after some minutes, or at the end of the current chapter. */
export type SleepTimer = { kind: 'minutes'; endsAt: number } | { kind: 'chapter' } | null;
const SLEEP_FADE_MS = 8_000;

const SAVE_INTERVAL_MS = 5_000;
const CHAPTER_CACHE = 6;
const SILENCE = '/silence.wav';
const RATE_KEY = 'readhouse:rate';
export const RATES = [0.5, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2] as const;

function readRate(): number {
	try {
		const stored = Number(localStorage.getItem(RATE_KEY));
		return RATES.includes(stored as (typeof RATES)[number]) ? stored : 1;
	} catch {
		return 1;
	}
}

function isAbort(error: unknown): boolean {
	return error instanceof DOMException && error.name === 'AbortError';
}

function describe(error: unknown): string {
	if (error instanceof ApiError) {
		if (error.status === 503)
			return 'Qwen3-TTS isn\u2019t answering. Check that it\u2019s running.';
		return error.message;
	}
	if (error instanceof DOMException && error.name === 'NotAllowedError') {
		return 'Tap play to start listening.';
	}
	if (error instanceof TypeError) return 'Readhouse can\u2019t be reached. Check your connection.';
	return 'Something went wrong while reading aloud.';
}

export class Player {
	status = $state<PlayerStatus>('idle');
	message = $state<string | null>(null);
	position = $state<Position>({ chapter: 0, passage: 0 });
	/** The chapter being shown/read. Raw: large and never mutated, so no deep proxy. */
	chapter = $state.raw<ChapterContent | null>(null);
	rate = $state(1);
	sleep = $state<SleepTimer>(null);

	readonly book: BookDetail;
	/** The passage length for this session; every chapter and request uses it. */
	readonly passageChars: number;
	readonly split?: Split;
	/** What this device remembers the book's audio under. */
	readonly passagesKey: string;
	#audio: HTMLAudioElement | null = null;
	#stream: NativeStream | null = null;
	#streamUnavailable = false;
	#switching = false;
	/** Position whose audio is loaded in the element, if any. */
	#loaded: string | null = null;
	#generation = 0;
	#current: AbortController | null = null;
	#prefetch: AbortController | null = null;
	// A plain cache, deliberately not reactive.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	readonly #chapters = new Map<number, Promise<ChapterContent>>();
	#lastSaved = 0;
	/** The chain of progress saves still in flight, or null when all have landed. */
	#saving: Promise<void> | null = null;
	#sleepTimer: ReturnType<typeof setTimeout> | null = null;
	#fadeTimer: ReturnType<typeof setInterval> | null = null;

	constructor(book: BookDetail, start: Position, chapter: ChapterContent) {
		this.book = book;
		this.passageChars = chapter.passageChars;
		this.split = chapter.split;
		this.passagesKey = passagesKey(chapter);
		this.position = start;
		this.chapter = chapter;
		this.#chapters.set(chapter.position, Promise.resolve(chapter));
		this.rate = readRate();
	}

	get active(): boolean {
		return this.status === 'playing' || this.status === 'loading';
	}

	/** Start the audio element during the tap, even if the library still needs to load the book. */
	static primeAudio(): HTMLAudioElement {
		requestPlayback();
		const audio = new Audio();
		audio.src = SILENCE;
		audio.play().catch(() => undefined);
		return audio;
	}

	/** Starts or resumes from a gesture, or with the element primed by that gesture. */
	play(primed?: HTMLAudioElement): void {
		const audio = this.#ensureAudio(primed);
		if (this.status === 'paused' && this.#stream) {
			void this.#resumeStream(this.#stream);
			return;
		}
		if (this.status === 'paused' && this.#loaded === key(this.position) && !audio.ended) {
			this.status = 'playing';
			audio.play().catch((error) => this.#fail(error));
			return;
		}
		void this.#start(this.position);
	}

	pause(): void {
		this.#generation++;
		this.#abort();
		if (this.status === 'loading') this.#closeStream();
		this.#audio?.pause();
		if (this.status !== 'idle') this.status = 'paused';
		this.#followStream();
		this.#save(true);
	}

	toggle(): void {
		if (this.active) this.pause();
		else this.play();
	}

	/** Moves to a place in the book; keeps playing if it was playing. Call from a gesture. */
	async seek(position: Position, autoplay = this.active): Promise<void> {
		this.#generation++;
		this.#abort();
		if (autoplay) {
			this.#ensureAudio();
			void this.#start(position);
			return;
		}
		this.#audio?.pause();
		this.#closeStream();
		this.#loaded = null;
		this.position = position;
		if (this.status !== 'idle') this.status = 'paused';
		// Save the new place now, not after its chapter loads: the reader may leave at once.
		this.#save(true);
		const generation = this.#generation;
		const chapter = await this.#chapter(position.chapter).catch(() => null);
		if (chapter && generation === this.#generation) this.chapter = chapter;
	}

	/** Moves to the passage holding a paragraph (a search hit), paused unless asked to play. */
	async seekBlock(chapterIndex: number, block: number, autoplay = false): Promise<void> {
		const chapter = await this.#chapter(chapterIndex);
		await this.seek(
			{ chapter: chapterIndex, passage: passageForBlock(chapter.passages, block) ?? 0 },
			autoplay
		);
	}

	next(): Promise<void> {
		return this.#skip(1);
	}

	previous(): Promise<void> {
		return this.#skip(-1);
	}

	/** Headset controls can arrive before the UI has caught up after a suspension. */
	async #skip(direction: 1 | -1): Promise<void> {
		const generation = this.#generation;
		try {
			const from =
				this.#stream && this.#audio
					? await this.#stream.locate(this.#audio.currentTime)
					: this.position;
			const target = await (direction > 0 ? this.#after(from) : this.#before(from));
			if (target && generation === this.#generation) await this.seek(target);
		} catch (error) {
			if (generation === this.#generation) this.#fail(error);
		}
	}

	async openChapter(index: number, autoplay = this.active): Promise<void> {
		if (index < 0 || index >= this.book.chapterCount) return;
		await this.seek({ chapter: index, passage: 0 }, autoplay);
	}

	setRate(rate: number): void {
		this.rate = rate;
		if (this.#audio) this.#audio.playbackRate = rate;
		if (this.sleep?.kind === 'minutes' && this.#stream && this.active)
			void this.#resumeStream(this.#stream);
		try {
			localStorage.setItem(RATE_KEY, String(rate));
		} catch {
			// Private mode or storage disabled: the rate just isn't remembered.
		}
	}

	/** Pauses after `minutes`, at the end of this chapter (`'chapter'`), or never (`null`). */
	setSleepTimer(choice: number | 'chapter' | null): void {
		this.#clearSleep();
		if (choice === null) {
			this.sleep = null;
		} else if (choice === 'chapter') {
			this.sleep = { kind: 'chapter' };
		} else {
			const endsAt = Date.now() + choice * 60_000;
			this.sleep = { kind: 'minutes', endsAt };
			this.#sleepTimer = setTimeout(
				() => this.#fadeToSleep(),
				Math.max(0, endsAt - Date.now() - SLEEP_FADE_MS)
			);
		}
		// The native playlist itself must stop at the boundary, even with JS suspended.
		if (this.#stream && this.active) void this.#resumeStream(this.#stream);
	}

	/**
	 * Lowers the volume over a few seconds, then pauses: kinder than a cut when falling asleep.
	 * (iOS doesn't let pages change the volume, so there it simply pauses on time.)
	 */
	#fadeToSleep(): void {
		const audio = this.#audio;
		if (!audio || !this.active) {
			this.#sleepNow();
			return;
		}
		const started = Date.now();
		this.#fadeTimer = setInterval(() => {
			const progress = (Date.now() - started) / SLEEP_FADE_MS;
			if (progress >= 1) this.#sleepNow();
			else audio.volume = Math.max(0, 1 - progress);
		}, 200);
	}

	#sleepNow(): void {
		// Pause before restoring the volume, or the last moment plays at full volume.
		this.pause();
		this.#clearSleep();
		this.sleep = null;
		this.message = 'Sleep timer: paused. Sleep well.';
	}

	#clearSleep(): void {
		if (this.#sleepTimer) clearTimeout(this.#sleepTimer);
		if (this.#fadeTimer) clearInterval(this.#fadeTimer);
		this.#sleepTimer = this.#fadeTimer = null;
		if (this.#audio) this.#audio.volume = 1;
	}

	/** Saves the reading position now, surviving page close (keepalive). */
	saveNow(): void {
		this.#save(true, true);
	}

	destroy(): void {
		this.#clearSleep();
		this.#generation++;
		this.#abort();
		this.#closeStream();
		document.removeEventListener('visibilitychange', this.#followStream);
		if (this.#audio) {
			this.#audio.pause();
			this.#audio.removeAttribute('src');
			this.#audio.load();
			this.#audio = null;
		}
		if ('mediaSession' in navigator) {
			navigator.mediaSession.metadata = null;
			navigator.mediaSession.playbackState = 'none';
		}
	}

	// --- internals --------------------------------------------------------------------------

	#ensureAudio(primed?: HTMLAudioElement): HTMLAudioElement {
		if (this.#audio) return this.#audio;
		const audio = primed ?? Player.primeAudio();
		audio.preload = 'auto';
		audio.preservesPitch = true;
		// Only while playing: a pause tapped just as a passage ends must not be undone by the
		// `ended` event that was already on its way.
		audio.addEventListener('ended', () => {
			if (this.status === 'playing' && !audio.src.endsWith(SILENCE) && audio.ended)
				void this.#advance(audio.currentTime);
		});
		audio.addEventListener('error', () => {
			if (audio.error && audio.src && !audio.src.endsWith(SILENCE) && !this.#switching) {
				if (this.#stream && this.active) this.#useClips();
				else this.#fail(new Error('audio'));
			}
		});
		audio.addEventListener('timeupdate', this.#followStream);
		document.addEventListener('visibilitychange', this.#followStream);
		audio.addEventListener('playing', () => {
			if (audio.src.endsWith(SILENCE)) return;
			if (this.status === 'paused' && this.#loaded) this.status = 'playing';
			if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
		});
		// Pauses and plays from outside (headphones unplugged, lock screen, other apps).
		audio.addEventListener('pause', () => {
			if (!audio.paused) return;
			if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
			if (!this.#switching && !audio.ended && this.status === 'playing') this.pause();
		});
		this.#audio = audio;
		this.#setupMediaSession();
		return audio;
	}

	#abort(): void {
		this.#current?.abort();
		this.#prefetch?.abort();
		this.#current = this.#prefetch = null;
	}

	#closeStream(): void {
		if (!this.#stream) return;
		this.#stream.close();
		this.#stream = null;
		this.#loaded = null;
		this.#audio?.removeAttribute('src');
		this.#audio?.load();
	}

	/** A paused live playlist may jump to its newest segment on resume. Reopen at the
	 * actual frame in the passage, even after the server has retired the idle playlist. */
	async #resumeStream(stream: NativeStream): Promise<void> {
		const generation = ++this.#generation;
		this.status = 'loading';
		this.#audio?.pause();
		const time = this.#audio?.currentTime ?? 0;
		try {
			const cue = await stream.locate(time);
			if (generation !== this.#generation) return;
			void this.#start(
				{ chapter: cue.chapter, passage: cue.passage },
				Math.max(0, time - cue.start)
			);
		} catch (error) {
			if (generation === this.#generation) this.#fail(error);
		}
	}

	#useClips(): void {
		this.#streamUnavailable = true;
		void this.#start(this.position);
		this.message = 'Continuous audio unavailable. Keep Readhouse open to listen.';
	}

	#followStream = (): void => {
		const stream = this.#stream;
		const audio = this.#audio;
		if (!stream || !audio || audio.ended || (document.hidden && !audio.paused)) return;
		void stream.follow(audio.currentTime, (state) => this.#moveStream(stream, state));
	};

	async #moveStream(stream: NativeStream, { cue }: StreamState): Promise<void> {
		const chapter = await this.#chapter(cue.chapter);
		if (stream !== this.#stream || this.#loaded === key(cue)) return;
		this.chapter = chapter;
		this.position = { chapter: cue.chapter, passage: cue.passage };
		this.#loaded = key(cue);
		this.#updateMediaSession();
		this.#save(this.status === 'paused');
	}

	async #source(
		position: Position,
		audio: HTMLAudioElement,
		signal: AbortSignal,
		offset: number
	): Promise<string> {
		const buffer = readBuffer();
		if (!this.#streamUnavailable && useNativeStream(audio)) {
			const sleep = this.sleep;
			const rate = this.rate;
			const state = await api
				.openStream(
					{
						bookId: this.book.id,
						...position,
						chars: this.passageChars,
						split: this.split,
						...buffer,
						offset,
						seconds:
							sleep?.kind === 'minutes'
								? Math.max(0, ((sleep.endsAt - Date.now()) * rate) / 1000)
								: undefined,
						chapterOnly: sleep?.kind === 'chapter'
					},
					signal
				)
				.catch((error: unknown) => this.#offlineAudio(position, error));
			if (typeof state === 'string') return state;
			if (state) {
				const stream = new NativeStream(state);
				// The timer can be changed while Qwen is preparing the opening passage.
				if (
					!signal.aborted &&
					(sleep !== this.sleep || (sleep?.kind === 'minutes' && rate !== this.rate))
				) {
					stream.close();
					return this.#source(position, audio, signal, offset);
				}
				if (signal.aborted) stream.close();
				else this.#stream = stream;
				return stream.url;
			}
			this.#streamUnavailable = true;
			this.message = 'Install FFmpeg on the server for background playback.';
		}
		const url = await this.#audioFor(position, 'now', signal);
		signal.throwIfAborted();
		await this.#readyAhead(position, buffer.before, signal);
		return url;
	}

	async #start(position: Position, offset = 0): Promise<void> {
		const generation = ++this.#generation;
		this.#abort();
		this.#closeStream();
		if (this.#loaded) this.#audio?.pause();
		this.#loaded = null;
		this.position = position;
		this.status = 'loading';
		this.message = null;
		const controller = new AbortController();
		this.#current = controller;
		try {
			const chapter = await this.#chapter(position.chapter);
			if (generation !== this.#generation) return;
			this.chapter = chapter;
			const audio = this.#ensureAudio();
			const url = await this.#source(position, audio, controller.signal, offset);
			if (generation !== this.#generation) return;

			this.#switching = true;
			audio.defaultPlaybackRate = this.rate;
			audio.src = url;
			audio.playbackRate = this.rate;
			this.#loaded = key(position);
			this.#switching = false;
			await audio.play();
			if (generation !== this.#generation) return;

			this.status = 'playing';
			this.#updateMediaSession();
			this.#save(false);
			if (!this.#stream) void this.#prefetchAfter(position, generation);
		} catch (error) {
			this.#switching = false;
			if (generation !== this.#generation || isAbort(error)) return;
			if (this.#stream && error instanceof DOMException && error.name === 'NotSupportedError') {
				this.#useClips();
				return;
			}
			this.#fail(error);
		}
	}

	async #advance(time: number): Promise<void> {
		const generation = this.#generation;
		const stream = this.#stream;
		if (stream) {
			try {
				const state = await stream.at(time);
				await this.#moveStream(stream, state);
				if (generation !== this.#generation) return;
				this.#closeStream();
				if (state.limited) {
					this.#sleepNow();
					return;
				}
				if (state.failed) {
					this.#fail(new ApiError('Narration stopped early. Press Play to retry.', 502));
					return;
				}
			} catch (error) {
				if (generation === this.#generation) this.#fail(error);
				return;
			}
		}
		const next = await this.#after(this.position).catch(() => null);
		if (generation !== this.#generation) return;
		if (!next) {
			this.status = 'idle';
			this.message = 'The end.';
			this.#save(true);
			return;
		}
		if (this.sleep?.kind === 'chapter' && next.chapter !== this.position.chapter) {
			// Stop at the chapter's end, but resume from the next chapter's start.
			this.position = next;
			this.#loaded = null;
			this.#sleepNow();
			return;
		}
		void this.#start(next);
	}

	#fail(error: unknown): void {
		this.#closeStream();
		this.status = 'error';
		this.message = describe(error);
		this.#audio?.pause();
	}

	async #prefetchAfter(from: Position, generation: number): Promise<void> {
		const controller = new AbortController();
		this.#prefetch = controller;
		let position: Position | null = from;
		try {
			for (let i = 0, ahead = readBuffer().ahead; i < ahead; i++) {
				position = await this.#after(position);
				if (!position || generation !== this.#generation) return;
				const url = await this.#audioFor(position, 'soon', controller.signal);
				// Pull the audio into the cache (it is immutable) so the switch is instant.
				const response = await fetch(url, { signal: controller.signal });
				await response.arrayBuffer();
			}
		} catch {
			// Prefetching is best effort; the real request will report any problem.
		}
	}

	/**
	 * Waits until the `count` passages after `from` are prepared (at once when they already are,
	 * which is the usual case once playing). Someone is waiting, so they go first in the queue.
	 */
	async #readyAhead(from: Position, count: number, signal: AbortSignal): Promise<void> {
		let position: Position | null = from;
		for (let i = 0; i < count; i++) {
			position = await this.#after(position).catch(() => null);
			if (!position) return;
			try {
				await this.#audioFor(position, 'now', signal);
			} catch (error) {
				// Best effort (offline, a passage that fails): play what is ready; the passage's own
				// turn will report a real problem.
				if (isAbort(error)) throw error;
				return;
			}
		}
	}

	/**
	 * The audio URL for a passage: asks the server (which generates it if needed) and remembers
	 * the answer, or falls back to what this device remembers when the server can't be reached.
	 */
	async #audioFor(
		position: Position,
		priority: 'now' | 'soon',
		signal: AbortSignal
	): Promise<string> {
		try {
			const { audio } = await api.speech(this.#request(position, priority), signal);
			void rememberSpeech(this.book.id, position, this.passagesKey, audio);
			return audio;
		} catch (error) {
			return this.#offlineAudio(position, error);
		}
	}

	async #offlineAudio(position: Position, error: unknown): Promise<string> {
		if (error instanceof TypeError || (error instanceof ApiError && error.status >= 502)) {
			const saved = await recallSpeech(this.book.id, position, this.passagesKey);
			if (saved) return saved;
		}
		throw error;
	}

	#request(position: Position, priority: 'now' | 'soon') {
		return {
			bookId: this.book.id,
			chapter: position.chapter,
			passage: position.passage,
			chars: this.passageChars,
			split: this.split,
			priority
		};
	}

	/**
	 * Prepares a whole chapter and saves its audio on this device for offline listening.
	 * Generation runs in the background queue behind whatever is playing.
	 */
	async saveChapter(
		index: number,
		onProgress: (done: number, total: number) => void,
		signal: AbortSignal
	): Promise<void> {
		void requestPersistence();
		const chapter = await this.#chapter(index);
		const positions = chapterPositions(chapter);
		onProgress(0, positions.length);
		for (const [done, position] of positions.entries()) {
			const { audio } = await api.speech(this.#request(position, 'soon'), signal);
			await rememberSpeech(this.book.id, position, this.passagesKey, audio);
			await saveAudio(audio, signal);
			onProgress(done + 1, positions.length);
		}
		await markChapterSaved(this.book.id, index, this.passagesKey);
	}

	async #after(position: Position): Promise<Position | null> {
		const chapter = await this.#chapter(position.chapter);
		const next = nextInChapter(chapter, position);
		if (next) return next;
		for (let index = position.chapter + 1; index < this.book.chapterCount; index++) {
			if ((await this.#chapter(index)).passages.length) return { chapter: index, passage: 0 };
		}
		return null;
	}

	async #before(position: Position): Promise<Position | null> {
		const previous = previousInChapter(position);
		if (previous) return previous;
		for (let index = position.chapter - 1; index >= 0; index--) {
			const count = (await this.#chapter(index)).passages.length;
			if (count) return { chapter: index, passage: count - 1 };
		}
		return null;
	}

	#chapter(index: number): Promise<ChapterContent> {
		let chapter = this.#chapters.get(index);
		if (!chapter) {
			chapter = api.chapter(this.book.id, index, this.passageChars, this.split);
			chapter.catch(() => this.#chapters.delete(index));
			this.#chapters.set(index, chapter);
			// Keep memory bounded on long books: drop the oldest other chapter.
			if (this.#chapters.size > CHAPTER_CACHE) {
				for (const old of this.#chapters.keys()) {
					if (old !== index && old !== this.position.chapter) {
						this.#chapters.delete(old);
						break;
					}
				}
			}
		}
		return chapter;
	}

	#save(force: boolean, keepalive = false): void {
		const now = Date.now();
		if (!force && now - this.#lastSaved < SAVE_INTERVAL_MS) return;
		this.#lastSaved = now;
		// Saved as a paragraph, so the place survives a change of passage length.
		const { chapter } = this.position;
		const passage =
			this.chapter?.position === chapter ? this.chapter.passages[this.position.passage] : undefined;
		const block = passage ? firstBlock(passage) : 0;
		// A page being hidden can't wait its turn; keepalive lets it finish after the page goes.
		if (keepalive) {
			api.saveProgress(this.book.id, chapter, block, true).catch(() => undefined);
			return;
		}
		// One at a time, so an older place can never land after a newer one.
		const saving: Promise<void> = (this.#saving ?? Promise.resolve())
			.then(() => api.saveProgress(this.book.id, chapter, block))
			.catch(() => undefined)
			.finally(() => {
				if (this.#saving === saving) this.#saving = null;
			});
		this.#saving = saving;
	}

	/** Resolves when every progress save made so far has landed; null when none is in flight. */
	saved(): Promise<void> | null {
		return this.#saving;
	}

	#setupMediaSession(): void {
		if (!('mediaSession' in navigator)) return;
		const session = navigator.mediaSession;
		session.setActionHandler('play', () => this.play());
		session.setActionHandler('pause', () => this.pause());
		session.setActionHandler('previoustrack', () => void this.previous());
		session.setActionHandler('nexttrack', () => void this.next());
	}

	#updateMediaSession(): void {
		if (!('mediaSession' in navigator)) return;
		const chapterTitle = this.book.chapters[this.position.chapter]?.title ?? this.book.title;
		navigator.mediaSession.metadata = new MediaMetadata({
			title: chapterTitle,
			artist: this.book.author ?? '',
			album: this.book.title,
			artwork: this.book.hasCover ? [{ src: `/api/books/${this.book.id}/cover` }] : []
		});
	}
}

function key(position: Position): string {
	return `${position.chapter}:${position.passage}`;
}
