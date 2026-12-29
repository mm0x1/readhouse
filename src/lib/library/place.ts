import type { BookSummary } from '#lib/library.js';

/** Prefer the live chapter, since a playing book may move ahead of its last save. */
export function placeInBook(
	book: BookSummary,
	{
		chapter = book.progress?.chapter,
		compact = false
	}: {
		readonly chapter?: number;
		readonly compact?: boolean;
	} = {}
): string {
	if (chapter !== undefined)
		return `${compact ? 'Ch.' : 'Chapter'} ${chapter + 1} of ${book.chapterCount}`;
	return `Unread \u00b7 ${book.chapterCount} ${book.chapterCount === 1 ? 'chapter' : 'chapters'}`;
}
