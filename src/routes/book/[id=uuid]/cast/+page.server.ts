import { error } from '@sveltejs/kit';
import { app } from '#lib/server/app.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params }) => {
	const { library, settings, preparer, casting } = app();
	const book = library.get(params.id);
	if (!book) error(404, 'This book is not in your library.');
	return {
		book: { id: book.id, title: book.title },
		cast: casting.status(book.id),
		voice: settings.voice(),
		prepared: preparer.voice(book.id) !== null
	};
};
