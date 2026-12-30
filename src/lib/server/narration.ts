import { error } from '@sveltejs/kit';
import * as v from 'valibot';
import { AHEAD_MIN, AHEAD_MAX } from '#lib/reader/buffer.js';
import { PASSAGE_MAX_CHARS, PASSAGE_MIN_CHARS, passageText, SPLITS } from '#lib/text/passages.js';
import type { Library } from './library.js';

export const SplitSchema = v.picklist(SPLITS);

const index = v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(10_000_000));
const place = {
	bookId: v.pipe(v.string(), v.uuid()),
	chapter: index,
	passage: index,
	chars: v.pipe(
		v.number(),
		v.integer(),
		v.minValue(PASSAGE_MIN_CHARS),
		v.maxValue(PASSAGE_MAX_CHARS)
	),
	/** Absent when one voice reads everything. */
	split: v.optional(SplitSchema)
};
export const SpeechSchema = v.strictObject({ ...place, priority: v.picklist(['now', 'soon']) });
export const StreamSchema = v.pipe(
	v.strictObject({
		...place,
		ahead: v.pipe(v.number(), v.integer(), v.minValue(AHEAD_MIN), v.maxValue(AHEAD_MAX)),
		before: v.pipe(v.number(), v.integer(), v.minValue(0)),
		offset: v.optional(v.pipe(v.number(), v.minValue(0), v.maxValue(3600))),
		seconds: v.optional(v.pipe(v.number(), v.minValue(0), v.maxValue(7200))),
		chapterOnly: v.boolean()
	}),
	v.check(({ before, ahead }) => before <= ahead)
);
export type StreamInput = v.InferOutput<typeof StreamSchema>;

/** Only library text can be narrated. Each player uses the passage size it opened with. */
export function narration(library: Library, input: Pick<StreamInput, keyof typeof place>) {
	const chapter = library.chapter(input.bookId, input.chapter, input.chars, input.split);
	if (!chapter) error(404, 'No such chapter.');
	const passage = chapter.passages[input.passage];
	if (!passage) error(422, 'Nothing to read there.');
	return { chapter, passage, text: passageText(chapter.blocks, passage) };
}
