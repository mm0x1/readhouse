/**
 * The listening session: one player for the whole app, so audio keeps going while browsing the
 * library. Browser only; the server never creates a player.
 */

import { passagesKey, type BookDetail, type ChapterContent } from '#lib/library.js';
import { Player } from './player.svelte.js';
import type { Position } from './position.js';

let current = $state<Player | null>(null);

export const session = {
	get player(): Player | null {
		return current;
	},

	/** The player for this book, reusing the running one if it is the same book. */
	open(book: BookDetail, start: Position, chapter: ChapterContent): Player {
		// The same book, cut into the same passages: keep going.
		if (current?.book.id === book.id && current.passagesKey === passagesKey(chapter)) {
			return current;
		}
		current?.saveNow();
		current?.destroy();
		current = new Player(book, start, chapter);
		return current;
	},

	/** The book has been deleted. Never write a final position to a missing book. */
	forget(id: string): void {
		if (current?.book.id !== id) return;
		current?.destroy();
		current = null;
	}
};
