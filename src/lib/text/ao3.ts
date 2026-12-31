/**
 * Extracts the story from text copied off an AO3 work page (select all, copy, paste).
 *
 * Keeps the title, byline and chapter boundaries. Summaries and notes stay separate from
 * the spoken story. Navigation, tags and the footer stay out of the book.
 */

import type { Block } from '#lib/book.js';
import { collapseWhitespace, normalizeText } from './normalize';

const CHAPTER = /^Chapter\s+\d+(?::\s*.+)?$/i;
const STORY = /^(?:Chapter|Work) Text:?$/i;
const SUMMARY = /^(?:Chapter )?Summary:$/i;
const NOTES = /^(?:(?:Chapter|End) )?Notes:$/i;
const FOOTER = /^(?:Actions|Kudos|Comments|Footer)$/;
const FIELD =
	/^(?:Rating|Additional Tags|Published|Updated|Completed|Words|Chapters|Comments|Kudos|Bookmarks|Hits):/i;

const DETECTION = [
	/Archive of Our Own/i,
	/archiveofourown\.org/i,
	/^Work Header$/m,
	/^Rating:\s*$/m,
	/^Additional Tags:\s*$/m,
	/^Stats:\s*$/m
];

/** The first line of the preface page in AO3's own downloads. */
export const AO3_PREFACE = /Posted originally on the Archive of Our Own/i;

/** Lines AO3 adds around a work that are not the author's words, in downloads and pages. */
const AO3_BOILERPLATE = [
	/^\(?See the end of the (?:chapter|work) for (?:more )?notes\.?\)?$/i,
	/^Please drop by the Archive and comment to let the creator know if you enjoyed their work!?$/i
];

export const isAo3Boilerplate = (line: string): boolean =>
	AO3_BOILERPLATE.some((pattern) => pattern.test(line.trim()));

export function looksLikeAo3(text: string): boolean {
	return DETECTION.filter((pattern) => pattern.test(text)).length >= 2;
}

type Section = Extract<Block, { type: 'summary' | 'notes' | 'text' }>;
type Chapter = { readonly title: string | null; readonly sections: readonly Section[] };

export type Ao3Extract = {
	readonly title: string | null;
	readonly author: string | null;
	readonly chapters: readonly Chapter[];
	readonly text: string;
};

/** AO3 puts the work title and byline together after the stats, before any optional sections. */
function workHeader(lines: readonly string[], start: number) {
	const before = lines.slice(0, start).filter(Boolean);
	const header: string[] = [];
	for (let i = before.length - 1; i >= 0 && header.length < 2; i--) {
		const line = before[i];
		if (/^(?:Work Header|Archive of Our Own|Stats:)/i.test(line) || FIELD.test(line)) break;
		// Stats can put the value on its own line. A number alone can also be a real title.
		if (before[i - 1]?.endsWith(':') && FIELD.test(before[i - 1])) break;
		header.unshift(collapseWhitespace(line));
	}
	if (header.length === 2) return { title: header[0], author: header[1] };
	// Without a clear title/byline pair, prefer the explicit chapter title.
	return { title: CHAPTER.test(lines[start]) ? null : (header[0] ?? null), author: null };
}

function sectionType(line: string): Section['type'] | null {
	if (STORY.test(line)) return 'text';
	if (SUMMARY.test(line)) return 'summary';
	if (NOTES.test(line)) return 'notes';
	return null;
}

/** A chapter reference in a note or the prose need not start another chapter. */
function startsChapter(lines: readonly string[], index: number): boolean {
	if (!CHAPTER.test(lines[index])) return false;
	let next = index + 1;
	while (lines[next] === '') next++;
	return next < lines.length && sectionType(lines[next]) !== null;
}

/** Returns null for ordinary pastes or a page without story text. */
export function extractAo3(raw: string): Ao3Extract | null {
	const text = normalizeText(raw);
	if (!looksLikeAo3(text)) return null;

	const lines = text.split('\n').map((line) => line.trim());
	const start = lines.findIndex((line, i) => sectionType(line) || startsChapter(lines, i));
	if (start === -1) return null;
	const work = workHeader(lines, start);

	const chapters: Chapter[] = [];
	let title: string | null = null;
	let sections: Section[] = [];
	let hasStory = false;
	let type: Section['type'] | null = null;
	let content: string[] = [];

	function finishSection() {
		const body = content
			.join('\n')
			.replace(/\n{3,}/g, '\n\n')
			.trim();
		if (type && body) {
			sections.push({ type, text: body });
			if (type === 'text') hasStory = true;
		}
		content = [];
	}

	// Work-level sections before Chapter 1 belong at the start of that chapter.
	function finishChapter() {
		if (!hasStory) return;
		chapters.push({ title, sections });
		sections = [];
		hasStory = false;
	}

	for (let i = start; i < lines.length; i++) {
		const line = lines[i];
		if ((hasStory || type === 'text') && FOOTER.test(line)) break;
		const next = sectionType(line);
		if (next || startsChapter(lines, i)) {
			finishSection();
			if (!next) {
				finishChapter();
				title = collapseWhitespace(line);
			}
			type = next;
		} else if (type && !isAo3Boilerplate(line)) {
			content.push(line);
		}
	}
	finishSection();
	finishChapter();
	if (!chapters.length) return null;

	return {
		title: work.title ?? chapters[0].title,
		author: work.author,
		chapters,
		get text() {
			return chapters.flatMap((c) => c.sections.map((s) => s.text)).join('\n\n');
		}
	};
}
