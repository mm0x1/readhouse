/**
 * Speech generation with a disk cache.
 *
 * - Audio is cached by a hash of everything that shapes it (text, voice settings, engine and
 *   model), so the same passage is never generated twice and the URL can be cached forever.
 * - Qwen3-TTS works on one request at a time, so requests go through one queue. "now" (the
 *   passage someone is waiting to hear) jumps ahead of "soon" (prefetching), which jumps
 *   ahead of "later" (preparing a whole book in the background).
 * - Identical requests share one generation. A queued request that every caller has abandoned
 *   is dropped before it reaches Qwen3-TTS.
 * - The cache is capped; the least recently played audio is removed first. Audio pinned by a
 *   prepared book is never removed and doesn't count against the cap.
 * - A prepared book brings its own engine and model (`Snapshot`), so its audio is found
 *   without asking Qwen3-TTS, and is only generated while Qwen3-TTS still runs that model.
 */

import { createHash } from 'node:crypto';
import { mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { VoiceSettings } from '#lib/settings.js';
import type { Qwen, Snapshot } from './qwen.js';
import type { Database } from './db.js';
import { level } from './level.js';
import type { Transcoder } from './transcode.js';

export type Priority = 'now' | 'soon' | 'later';
const RANK: Record<Priority, number> = { now: 0, soon: 1, later: 2 };

export const AUDIO_HASH = /^[0-9a-f]{64}$/;

export interface CachedAudio {
	path: string;
	mime: string;
	bytes: number;
}

interface Listener {
	resolve: (hash: string) => void;
	reject: (error: unknown) => void;
}

interface Job {
	hash: string;
	text: string;
	settings: VoiceSettings;
	snapshot: Snapshot;
	controller: AbortController;
	priority: Priority;
	started: boolean;
	listeners: Set<Listener>;
}

export class SpeechCancelled extends Error {
	constructor() {
		super('Speech request cancelled');
	}
}

export class Speech {
	readonly #queue: Job[] = [];
	readonly #jobs = new Map<string, Job>();
	#running: Job | null = null;
	#dirReady: Promise<unknown> | null = null;

	private readonly db: Database;
	private readonly qwen: Qwen;
	private readonly dir: string;
	private readonly maxCacheBytes: number;
	private readonly transcoder: Promise<Transcoder | null>;

	constructor(options: {
		db: Database;
		qwen: Qwen;
		dir: string;
		maxCacheBytes: number;
		/** Compresses generated audio, if available. */
		transcoder?: Promise<Transcoder | null>;
	}) {
		this.db = options.db;
		this.qwen = options.qwen;
		this.dir = options.dir;
		this.maxCacheBytes = options.maxCacheBytes;
		this.transcoder = options.transcoder ?? Promise.resolve(null);
	}

	/** The cache key: everything that changes what the audio sounds like. */
	async key(text: string, settings: VoiceSettings, snapshot?: Snapshot | null): Promise<string> {
		const profile = snapshot ?? (await this.qwen.snapshot(settings));
		const parts = profile.archivedKey ?? [
			2,
			profile.engine,
			profile.model,
			settings.voice,
			settings.language,
			settings.instructions,
			settings.temperature,
			settings.repetitionPenalty
		];
		// Clips that sit next to another voice are levelled (see level.ts), so they sound different.
		const levelled = settings.mode === 'single' ? [] : ['level', 1];
		const material = JSON.stringify([...parts, ...levelled, text]);
		return createHash('sha256').update(material).digest('hex');
	}

	/** Looks up cached audio and marks it as recently used. */
	cached(hash: string): CachedAudio | null {
		if (!AUDIO_HASH.test(hash)) return null;
		const row = this.db.statement(`SELECT mime, bytes FROM audio WHERE hash = ?`).get(hash) as
			{ mime: string; bytes: number } | undefined;
		if (!row) return null;
		this.db.statement(`UPDATE audio SET used_at = ? WHERE hash = ?`).run(Date.now(), hash);
		return { path: join(this.dir, hash), mime: row.mime, bytes: row.bytes };
	}

	/** Resolves with the hash of the audio once it is in the cache. */
	async speak(
		text: string,
		settings: VoiceSettings,
		priority: Priority,
		signal?: AbortSignal,
		snapshot: Snapshot | null = null
	): Promise<string> {
		snapshot ??= await this.qwen.snapshot(settings);
		const hash = await this.key(text, settings, snapshot);
		const hit = this.cached(hash);
		if (hit && (await fileExists(hit.path, hit.bytes))) return hash;
		if (hit) this.db.statement(`DELETE FROM audio WHERE hash = ?`).run(hash);

		let job = this.#jobs.get(hash);
		if (!job) {
			job = {
				hash,
				text,
				settings,
				snapshot,
				controller: new AbortController(),
				priority,
				started: false,
				listeners: new Set()
			};
			this.#jobs.set(hash, job);
			this.#enqueue(job);
		} else if (RANK[priority] < RANK[job.priority] && !job.started) {
			this.#queue.splice(this.#queue.indexOf(job), 1);
			job.priority = priority;
			this.#enqueue(job);
		}
		return this.#wait(job, signal);
	}

	/** Drops everything queued and asks Qwen3-TTS to stop the generation in progress. */
	async stop(): Promise<void> {
		for (const job of this.#queue.splice(0))
			this.#settle(job, { ok: false, error: new SpeechCancelled() });
		this.#running?.controller.abort();
	}

	get pending(): number {
		return this.#queue.length + (this.#running ? 1 : 0);
	}

	/** After everything of its own priority or higher, before anything lower. */
	#enqueue(job: Job): void {
		const lower = this.#queue.findIndex((queued) => RANK[queued.priority] > RANK[job.priority]);
		this.#queue.splice(lower === -1 ? this.#queue.length : lower, 0, job);
		void this.#pump();
	}

	#wait(job: Job, signal?: AbortSignal): Promise<string> {
		return new Promise<string>((resolve, reject) => {
			if (signal?.aborted) {
				reject(new SpeechCancelled());
				this.#abandon(job);
				return;
			}
			const listener: Listener = {
				resolve: (hash) => {
					signal?.removeEventListener('abort', onAbort);
					resolve(hash);
				},
				reject: (error) => {
					signal?.removeEventListener('abort', onAbort);
					reject(error);
				}
			};
			const onAbort = () => {
				job.listeners.delete(listener);
				reject(new SpeechCancelled());
				this.#abandon(job);
			};
			job.listeners.add(listener);
			signal?.addEventListener('abort', onAbort, { once: true });
		});
	}

	/** A queued job nobody waits for any more never reaches Qwen3-TTS. A started one finishes. */
	#abandon(job: Job): void {
		if (job.listeners.size > 0 || job.started) return;
		const index = this.#queue.indexOf(job);
		if (index !== -1) this.#queue.splice(index, 1);
		this.#jobs.delete(job.hash);
	}

	#settle(job: Job, outcome: { ok: true } | { ok: false; error: unknown }): void {
		this.#jobs.delete(job.hash);
		for (const listener of job.listeners) {
			if (outcome.ok) listener.resolve(job.hash);
			else listener.reject(outcome.error);
		}
		job.listeners.clear();
	}

	async #pump(): Promise<void> {
		if (this.#running) return;
		while (this.#queue.length > 0) {
			const job = this.#queue.shift()!;
			job.started = true;
			this.#running = job;
			try {
				await this.#generate(job);
				this.#settle(job, { ok: true });
			} catch (error) {
				this.#settle(job, {
					ok: false,
					error: job.controller.signal.aborted ? new SpeechCancelled() : error
				});
			} finally {
				this.#running = null;
			}
		}
	}

	async #generate(job: Job): Promise<void> {
		this.#dirReady ??= mkdir(this.dir, { recursive: true });
		await this.#dirReady;
		const { signal } = job.controller;
		signal.throwIfAborted();
		const made = await this.qwen.generate(job.text, job.settings, job.snapshot, signal);
		const wav = job.settings.mode === 'single' ? made : level(made);
		let mime = 'audio/wav';
		const finalPath = join(this.dir, job.hash);
		const downloadPath = `${finalPath}.${process.pid}.download`;
		const compressedPath = `${finalPath}.${process.pid}.m4a`;
		let bytes = wav.length;
		try {
			await writeFile(downloadPath, wav, { flag: 'wx', signal });
			const transcoder = await this.transcoder;
			if (transcoder) {
				await transcoder.transcode(downloadPath, compressedPath);
				bytes = (await stat(compressedPath)).size;
				if (bytes === 0) throw new Error('Compressed audio is empty');
				signal.throwIfAborted();
				await rename(compressedPath, finalPath);
				mime = transcoder.mime;
			} else {
				signal.throwIfAborted();
				await rename(downloadPath, finalPath);
			}
		} finally {
			await rm(downloadPath, { force: true });
			await rm(compressedPath, { force: true });
		}

		const now = Date.now();
		this.db
			.statement(
				`INSERT INTO audio (hash, mime, bytes, created_at, used_at) VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT (hash) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes,
				 used_at = excluded.used_at`
			)
			.run(job.hash, mime, bytes, now, now);
		await this.#evict(job.hash);
	}

	/**
	 * Removes least recently used audio until the cache is back under 90% of its budget. Audio
	 * pinned by prepared books is never removed and doesn't count.
	 */
	async #evict(keep: string): Promise<void> {
		const unpinned = `hash NOT IN (SELECT hash FROM pinned_audio)`;
		const { total } = this.db
			.statement(`SELECT coalesce(sum(bytes), 0) AS total FROM audio WHERE ${unpinned}`)
			.get() as { total: number };
		if (total <= this.maxCacheBytes) return;
		let excess = total - this.maxCacheBytes * 0.9;
		const oldest = this.db
			.statement(
				`SELECT hash, bytes FROM audio WHERE hash != ? AND ${unpinned} ORDER BY used_at LIMIT 500`
			)
			.all(keep) as unknown as { hash: string; bytes: number }[];
		for (const { hash, bytes } of oldest) {
			if (excess <= 0) break;
			this.db.statement(`DELETE FROM audio WHERE hash = ?`).run(hash);
			await rm(join(this.dir, hash), { force: true });
			excess -= bytes;
		}
	}
}

async function fileExists(path: string, bytes: number): Promise<boolean> {
	try {
		return (await stat(path)).size === bytes;
	} catch {
		return false;
	}
}
