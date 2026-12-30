import { error } from '@sveltejs/kit';
import { app } from '#lib/server/app.js';
import { splitFor } from '#lib/server/voices.js';
import { passageForBlock } from '#lib/text/passages.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const { library, settings, preparer, casting } = app();
	const book = library.get(params.id);
	if (!book) error(404, 'This book is not in your library.');
	library.markOpened(book.id);

	// A prepared book keeps the passage length and voices it was prepared with.
	const prepared = preparer.voice(book.id);
	const shared = settings.voice();
	const { passageChars } = prepared?.settings ?? shared;
	const split = prepared ? prepared.split : splitFor(shared, casting.has(book.id));
	const saved = book.progress;
	const chapterIndex =
		saved && saved.chapter < book.chapterCount ? saved.chapter : book.startChapter;
	const chapter = library.chapter(book.id, chapterIndex, passageChars, split)!;
	// The place is saved as a paragraph, so it survives a change of passage length.
	const passage =
		saved && saved.chapter === chapterIndex
			? (passageForBlock(chapter.passages, saved.block) ?? 0)
			: 0;

	return {
		book,
		chapter,
		start: { chapter: chapterIndex, passage },
		passageChars,
		/** Whether to offer a voice for each character. */
		cast: shared.mode === 'cast'
	};
};
