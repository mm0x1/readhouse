/**
 * The cast of a book: who says each quotation, worked out once per book by the speech service,
 * and the voice chosen for each character. Lines nobody was found for, and characters without a
 * voice, are read by the dialogue voice.
 */

import * as v from 'valibot';
import { isSpoken } from '#lib/book.js';
import type { CastStatus, Character } from '#lib/library.js';
import { VoiceId } from '#lib/settings.js';
import { quoteRuns } from '#lib/text/quotes.js';
import type { Database } from './db.js';
import type { Library } from './library.js';
import type { Qwen } from './qwen.js';

/** The characters worth offering a voice. Everyone after them has a line or two. */
const MAX_CHARACTERS = 24;
const SAMPLE_CHARS = 80;

const CharactersSchema = v.array(
	v.object({
		id: v.number(),
		name: v.nullable(v.string()),
		lines: v.number(),
		sample: v.string(),
		voice: v.nullable(VoiceId)
	})
);

export class Casting {
	readonly #scanning = new Set<string>();
	/** Why the last scan of a book failed, until it is tried again. */
	readonly #problems = new Map<string, string>();
	#queue: Promise<void> = Promise.resolve();
	readonly #stopped = new AbortController();

	constructor(
		private readonly db: Database,
		private readonly library: Library,
		private readonly qwen: Qwen
	) {}

	/** The book's characters, most lines first; null until its speakers have been found. */
	characters(bookId: string): Character[] | null {
		const row = this.db.statement(`SELECT characters FROM casts WHERE book_id = ?`).get(bookId) as
			{ characters: string } | undefined;
		return row ? v.parse(CharactersSchema, JSON.parse(row.characters)) : null;
	}

	has(bookId: string): boolean {
		return !!this.db.statement(`SELECT 1 FROM casts WHERE book_id = ?`).get(bookId);
	}

	status(bookId: string): CastStatus {
		const characters = this.characters(bookId);
		if (characters) return { state: 'ready', characters };
		if (this.#scanning.has(bookId)) return { state: 'scanning' };
		return { state: 'none', problem: this.#problems.get(bookId) ?? null };
	}

	/** Finds who says what, once. Books wait their turn; nothing here holds up playback. */
	scan(bookId: string): void {
		if (this.#scanning.has(bookId) || this.has(bookId)) return;
		this.#scanning.add(bookId);
		this.#problems.delete(bookId);
		this.#queue = this.#queue.then(async () => {
			try {
				await this.#scan(bookId);
			} catch (cause) {
				this.#problems.set(
					bookId,
					cause instanceof Error ? cause.message : 'Something went wrong.'
				);
			} finally {
				this.#scanning.delete(bookId);
			}
		});
	}

	/** Readhouse is shutting down: the speech service drops the scan when the request closes. */
	stop(): void {
		this.#stopped.abort();
	}

	/** Resolves once nothing is being scanned (for tests). */
	idle(): Promise<void> {
		return this.#queue;
	}

	/** Null gives the character back to the dialogue voice. False when there is no such character. */
	assign(bookId: string, id: number, voice: Character['voice']): boolean {
		const characters = this.characters(bookId);
		if (!characters?.some((character) => character.id === id)) return false;
		this.#save(
			bookId,
			characters.map((character) => (character.id === id ? { ...character, voice } : character))
		);
		return true;
	}

	#save(bookId: string, characters: readonly Character[]): void {
		this.db
			.statement(
				`INSERT INTO casts (book_id, characters) VALUES (?, ?)
				 ON CONFLICT (book_id) DO UPDATE SET characters = excluded.characters`
			)
			.run(bookId, JSON.stringify(characters));
	}

	async #scan(bookId: string): Promise<void> {
		const book = this.library.get(bookId);
		if (!book) return;
		let text = '';
		const quotes: { chapter: number; block: number; start: number; at: [number, number] }[] = [];
		for (let chapter = 0; chapter < book.chapterCount; chapter++) {
			this.library.blocks(bookId, chapter)?.forEach((block, index) => {
				if (!isSpoken(block)) return;
				if (block.type === 'text') {
					for (const { start, end, quote } of quoteRuns(block.text)) {
						if (!quote) continue;
						const at: [number, number] = [text.length + start, text.length + end];
						quotes.push({ chapter, block: index, start, at });
					}
				}
				text += block.text + '\n\n';
			});
		}
		if (!quotes.length) {
			throw new Error('This book has no dialogue in double quotation marks.');
		}
		const answer = await this.qwen.cast(
			// Python counts an emoji as one character and JavaScript as two: keep the places aligned.
			text.replace(/[\ud800-\udfff]/g, ' '),
			quotes.map(({ at }) => at),
			this.#stopped.signal
		);

		// Numbered from 1: to a passage, 0 is somebody unknown.
		const kept = answer.characters.slice(0, MAX_CHARACTERS);
		const ids = new Map(kept.map((character, i) => [character.id, i + 1]));
		const samples = new Map<number, string>();
		const chapters = new Map<number, Record<string, number>>();
		quotes.forEach(({ chapter, block, start, at }, i) => {
			const id = ids.get(answer.speakers[i] ?? NaN);
			if (!id) return;
			const line = text.slice(...at).trim();
			// The first line long enough to recognise somebody by.
			if (!samples.has(id) || samples.get(id)!.length < SAMPLE_CHARS / 2) samples.set(id, line);
			const speakers = chapters.get(chapter) ?? {};
			speakers[`${block}:${start}`] = id;
			chapters.set(chapter, speakers);
		});
		// The book may have been removed meanwhile.
		if (this.#stopped.signal.aborted || !this.library.get(bookId)) return;
		this.db.transaction(() => {
			this.#save(
				bookId,
				kept.map(({ name, lines }, i) => ({
					id: i + 1,
					name,
					lines,
					sample: shorten(samples.get(i + 1) ?? ''),
					voice: null
				}))
			);
			const insert = this.db.statement(
				`INSERT INTO cast_lines (book_id, chapter, speakers) VALUES (?, ?, ?)`
			);
			for (const [chapter, speakers] of chapters) {
				insert.run(bookId, chapter, JSON.stringify(speakers));
			}
		});
	}
}

const shorten = (line: string): string =>
	line.length <= SAMPLE_CHARS
		? line
		: line.slice(0, SAMPLE_CHARS).replace(/\s+\S*$/, '') + '\u2026';
