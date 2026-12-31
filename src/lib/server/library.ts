/** The library: books, chapters, covers and reading progress. */

import * as v from 'valibot';
import { buildPassages, type SpeakerAt, type Split } from '#lib/text/passages.js';
import { countWords, isSpoken, type Block, type BookSource, type ParsedBook } from '#lib/book.js';
import type {
	BookSummary,
	BookDetail,
	ChapterContent,
	Progress,
	SearchResults
} from '#lib/library.js';
import type { Database } from './db';
import { MATCH_END, MATCH_START, searchPhrase, snippetParts } from './search';

const BlocksSchema = v.array(
	v.variant('type', [
		v.object({ type: v.literal('text'), text: v.string() }),
		v.object({ type: v.literal('heading'), text: v.string() }),
		v.object({ type: v.literal('summary'), text: v.string() }),
		v.object({ type: v.literal('notes'), text: v.string() }),
		v.object({ type: v.literal('break') })
	])
);

/** A character id for each quotation, by `block:start`. */
const SpeakersSchema = v.record(v.string(), v.number());

interface BookRow {
	id: string;
	title: string;
	author: string | null;
	language: string | null;
	source: BookSource;
	chapter_count: number;
	start_chapter: number;
	word_count: number;
	created_at: number;
	opened_at: number | null;
	has_cover: number;
	progress_chapter: number | null;
	progress_block: number | null;
	progress_at: number | null;
}

const BOOK_COLUMNS = `
	b.id, b.title, b.author, b.language, b.source, b.chapter_count, b.start_chapter, b.word_count,
	b.created_at, b.opened_at,
	EXISTS (SELECT 1 FROM covers c WHERE c.book_id = b.id) AS has_cover,
	p.chapter AS progress_chapter, p.block AS progress_block, p.updated_at AS progress_at
	FROM books b LEFT JOIN progress p ON p.book_id = b.id`;

function toSummary(row: BookRow): BookSummary {
	const progress: Progress | null =
		row.progress_chapter === null || row.progress_block === null || row.progress_at === null
			? null
			: { chapter: row.progress_chapter, block: row.progress_block, updatedAt: row.progress_at };
	return {
		id: row.id,
		title: row.title,
		author: row.author,
		language: row.language,
		source: row.source,
		chapterCount: row.chapter_count,
		startChapter: row.start_chapter,
		wordCount: row.word_count,
		createdAt: row.created_at,
		openedAt: row.opened_at,
		hasCover: row.has_cover === 1,
		progress
	};
}

/** Parsed chapters kept in memory: playback asks for the same chapter once per segment. */
const CHAPTER_CACHE_SIZE = 16;

/** Words of context around a search hit (FTS5 allows up to 64). */
const SNIPPET_WORDS = 20;

export class Library {
	readonly #chapters = new Map<string, ChapterContent>();

	constructor(private readonly db: Database) {}

	list(): BookSummary[] {
		const rows = this.db
			.statement(`SELECT ${BOOK_COLUMNS} ORDER BY coalesce(b.opened_at, b.created_at) DESC`)
			.all() as unknown as BookRow[];
		return rows.map(toSummary);
	}

	get(id: string): BookDetail | null {
		const row = this.db.statement(`SELECT ${BOOK_COLUMNS} WHERE b.id = ?`).get(id) as
			BookRow | undefined;
		if (!row) return null;
		const chapters = this.db
			.statement(`SELECT title, word_count FROM chapters WHERE book_id = ? ORDER BY position`)
			.all(id) as unknown as { title: string; word_count: number }[];
		return {
			...toSummary(row),
			chapters: chapters.map((c) => ({ title: c.title, wordCount: c.word_count }))
		};
	}

	/** A chapter's text alone; null when there is no such chapter. */
	blocks(id: string, position: number): Block[] | null {
		const row = this.db
			.statement(`SELECT blocks FROM chapters WHERE book_id = ? AND position = ?`)
			.get(id, position) as { blocks: string } | undefined;
		return row ? v.parse(BlocksSchema, JSON.parse(row.blocks)) : null;
	}

	/** Who speaks in a chapter; null when the book has no cast yet (see cast.ts). */
	#speakers(id: string, position: number, split: Split): SpeakerAt | null {
		if (split === 'dialogue') return () => 0;
		const row = this.db
			.statement(
				`SELECT l.speakers FROM casts c
				 LEFT JOIN cast_lines l ON l.book_id = c.book_id AND l.chapter = ?
				 WHERE c.book_id = ?`
			)
			.get(position, id) as { speakers: string | null } | undefined;
		if (!row) return null;
		const speakers = v.parse(SpeakersSchema, JSON.parse(row.speakers ?? '{}'));
		return (block, start) => speakers[`${block}:${start}`] ?? 0;
	}

	/** A chapter with its passages built for `passageChars` and `split` (see passages.ts). */
	chapter(
		id: string,
		position: number,
		passageChars: number,
		split?: Split
	): ChapterContent | null {
		const key = `${id}:${position}:${passageChars}:${split ?? ''}`;
		const cached = this.#chapters.get(key);
		if (cached) {
			// Re-insert to mark as most recently used.
			this.#chapters.delete(key);
			this.#chapters.set(key, cached);
			return cached;
		}
		const row = this.db
			.statement(`SELECT title, blocks FROM chapters WHERE book_id = ? AND position = ?`)
			.get(id, position) as { title: string; blocks: string } | undefined;
		const speakerAt = split && this.#speakers(id, position, split);
		if (!row || speakerAt === null) return null;
		const blocks = v.parse(BlocksSchema, JSON.parse(row.blocks));
		const chapter: ChapterContent = {
			position,
			title: row.title,
			blocks,
			passages: buildPassages(blocks, passageChars, 'en', speakerAt),
			passageChars,
			...(split && { split })
		};
		this.#chapters.set(key, chapter);
		if (this.#chapters.size > CHAPTER_CACHE_SIZE) {
			this.#chapters.delete(this.#chapters.keys().next().value!);
		}
		return chapter;
	}

	/**
	 * The places in a book where `query`'s words appear together, in reading order; null when
	 * there is no such book.
	 */
	search(id: string, query: string, limit: number): SearchResults | null {
		if (!this.db.statement(`SELECT 1 FROM books WHERE id = ?`).get(id)) return null;
		const phrase = searchPhrase(query);
		if (!phrase) return { hits: [], total: 0, chapters: 0 };
		const { total, chapters } = this.db
			.statement(
				`SELECT count(*) AS total, count(DISTINCT chapter) AS chapters FROM block_search
				 WHERE block_search MATCH ? AND book_id = ?`
			)
			.get(phrase, id) as { total: number; chapters: number };
		const rows = this.db
			.statement(
				`SELECT chapter, block, snippet(block_search, 0, ?, ?, ?, ${SNIPPET_WORDS}) AS snippet
				 FROM block_search WHERE block_search MATCH ? AND book_id = ?
				 ORDER BY chapter, block LIMIT ?`
			)
			.all(MATCH_START, MATCH_END, '\u2026', phrase, id, limit) as unknown as {
			chapter: number;
			block: number;
			snippet: string;
		}[];
		const hits = rows.map((row) => ({
			chapter: row.chapter,
			block: row.block,
			parts: snippetParts(row.snippet)
		}));
		return { hits, total, chapters };
	}

	cover(id: string): { mime: string; bytes: Uint8Array } | null {
		const row = this.db.statement(`SELECT mime, bytes FROM covers WHERE book_id = ?`).get(id) as
			{ mime: string; bytes: Uint8Array } | undefined;
		return row ?? null;
	}

	/** Stores a parsed book in one transaction and returns its new id. */
	add(book: ParsedBook): string {
		if (book.chapters.length === 0) throw new Error('A book needs at least one chapter');
		if (book.chapters.some((c) => c.blocks.length === 0)) {
			throw new Error('Every chapter needs at least one block');
		}
		const id = crypto.randomUUID();
		const now = Date.now();
		const chapterWords = book.chapters.map((c) => countWords(c.blocks));
		this.db.transaction(() => {
			this.db
				.statement(
					`INSERT INTO books (id, title, author, language, source, chapter_count, start_chapter, word_count, created_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
				)
				.run(
					id,
					book.title,
					book.author,
					book.language,
					book.source,
					book.chapters.length,
					Math.min(Math.max(0, book.startChapter), book.chapters.length - 1),
					chapterWords.reduce((a, b) => a + b, 0),
					now
				);
			const insertChapter = this.db.statement(
				`INSERT INTO chapters (book_id, position, title, blocks, block_count, word_count)
				 VALUES (?, ?, ?, ?, ?, ?)`
			);
			const insertSearch = this.db.statement(
				`INSERT INTO block_search (text, book_id, chapter, block) VALUES (?, ?, ?, ?)`
			);
			book.chapters.forEach((chapter, position) => {
				insertChapter.run(
					id,
					position,
					chapter.title,
					JSON.stringify(chapter.blocks satisfies Block[]),
					chapter.blocks.length,
					chapterWords[position]
				);
				chapter.blocks.forEach((block, index) => {
					if (isSpoken(block)) insertSearch.run(block.text, id, position, index);
				});
			});
			if (book.cover) {
				this.db
					.statement(`INSERT INTO covers (book_id, mime, bytes) VALUES (?, ?, ?)`)
					.run(id, book.cover.mime, book.cover.bytes);
			}
		});
		return id;
	}

	/** Returns false when there was no such book. */
	remove(id: string): boolean {
		for (const key of this.#chapters.keys())
			if (key.startsWith(`${id}:`)) this.#chapters.delete(key);
		return this.db.statement(`DELETE FROM books WHERE id = ?`).run(id).changes > 0;
	}

	rename(id: string, title: string, author: string | null): boolean {
		return (
			this.db
				.statement(`UPDATE books SET title = ?, author = ? WHERE id = ?`)
				.run(title, author, id).changes > 0
		);
	}

	markOpened(id: string): void {
		this.db.statement(`UPDATE books SET opened_at = ? WHERE id = ?`).run(Date.now(), id);
	}

	/**
	 * Saves the reading position. Positions outside the book are rejected so a stale or
	 * forged request can't store a place that doesn't exist.
	 */
	saveProgress(id: string, chapter: number, block: number): 'saved' | 'no-book' | 'out-of-range' {
		const row = this.db
			.statement(`SELECT block_count FROM chapters WHERE book_id = ? AND position = ?`)
			.get(id, chapter) as { block_count: number } | undefined;
		if (!row) {
			const exists = this.db.statement(`SELECT 1 FROM books WHERE id = ?`).get(id);
			return exists ? 'out-of-range' : 'no-book';
		}
		if (block >= row.block_count) return 'out-of-range';
		this.db
			.statement(
				`INSERT INTO progress (book_id, chapter, block, updated_at) VALUES (?, ?, ?, ?)
				 ON CONFLICT (book_id) DO UPDATE SET chapter = excluded.chapter, block = excluded.block,
				 updated_at = excluded.updated_at`
			)
			.run(id, chapter, block, Date.now());
		return 'saved';
	}
}
