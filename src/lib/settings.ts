/** Shared across devices. All synthesis settings contribute to the audio cache key. */
import * as v from 'valibot';
import { DEFAULT_PASSAGE_CHARS, PASSAGE_MAX_CHARS, PASSAGE_MIN_CHARS } from './text/passages.js';

export const LANGUAGES = [
	'auto',
	'en',
	'de',
	'es',
	'fr',
	'it',
	'ja',
	'ko',
	'pt',
	'ru',
	'zh-cn'
] as const;
export const SPEAKERS = [
	'ryan',
	'aiden',
	'serena',
	'vivian',
	'uncle_fu',
	'eric',
	'dylan',
	'ono_anna',
	'sohee'
] as const;
export const CloneId = v.pipe(v.string(), v.regex(/^clone:[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/));

export const TrainedId = v.pipe(v.string(), v.regex(/^trained:[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/));

export function acceptsDirections(id: string): boolean {
	return SPEAKERS.some((speaker) => speaker === id);
}

export function voiceName(id: string): string {
	if (id.startsWith('trained:')) return id.slice('trained:'.length);
	return id
		.replace(/^clone:/, '')
		.replace(/[_-]/g, ' ')
		.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export const VoiceSettingsSchema = v.pipe(
	v.strictObject({
		voice: v.union([v.picklist(SPEAKERS), CloneId, TrainedId]),
		instructions: v.pipe(v.string(), v.maxLength(500)),
		language: v.picklist(LANGUAGES),
		temperature: v.nullable(v.pipe(v.number(), v.minValue(0.1), v.maxValue(1))),
		repetitionPenalty: v.nullable(v.pipe(v.number(), v.minValue(1), v.maxValue(2))),
		passageChars: v.pipe(
			v.number(),
			v.integer(),
			v.minValue(PASSAGE_MIN_CHARS),
			v.maxValue(PASSAGE_MAX_CHARS)
		)
	}),
	v.check(
		(settings) => acceptsDirections(settings.voice) || !settings.instructions,
		'Only built-in voices accept instructions.'
	)
);

export type VoiceSettings = v.InferOutput<typeof VoiceSettingsSchema>;

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
	voice: 'ryan',
	instructions: '',
	language: 'en',
	temperature: null,
	repetitionPenalty: null,
	passageChars: DEFAULT_PASSAGE_CHARS
};
