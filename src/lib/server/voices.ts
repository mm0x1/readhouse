/** Which voice reads a passage: the narrator, whoever has the dialogue, or a character's own. */

import type { Character } from '#lib/library.js';
import type { VoiceSettings } from '#lib/settings.js';
import type { Split } from '#lib/text/passages.js';
import type { Casting } from './cast.js';
import type { Preparer } from './prepare.js';
import type { Qwen, Snapshot } from './qwen.js';
import type { SettingsStore } from './settings.js';

type VoiceId = VoiceSettings['voice'];

/** Everything a book is read with. */
export interface BookVoice {
	settings: VoiceSettings;
	/** The narrator's engine and model. */
	snapshot: Snapshot;
	split?: Split;
	/** The engine and model of each other voice, by voice id. */
	others?: Readonly<Record<string, Snapshot>>;
	/** The voice of each character who has their own, by character id. Null without a cast. */
	speakers?: Readonly<Record<number, VoiceId>> | null;
}

/** A book whose speakers haven't been found yet is read by a narrator and a dialogue voice. */
export function splitFor({ mode }: VoiceSettings, hasCast: boolean): Split | undefined {
	if (mode === 'single') return undefined;
	return mode === 'cast' && hasCast ? 'cast' : 'dialogue';
}

/** The voices needed besides the narrator's. */
export function otherVoices(
	settings: VoiceSettings,
	speakers: BookVoice['speakers'] = null
): VoiceId[] {
	if (settings.mode === 'single') return [];
	const ids = new Set([settings.dialogueVoice, ...Object.values(speakers ?? {})]);
	return [...ids].filter((id) => id !== null && id !== settings.voice) as VoiceId[];
}

/** The settings and model for one passage. */
export function clipVoice(
	{ settings, snapshot, others = {}, speakers }: BookVoice,
	speaker: number | undefined
): Pick<BookVoice, 'settings' | 'snapshot'> {
	const id = speaker === undefined ? null : (speakers?.[speaker] ?? settings.dialogueVoice);
	if (!id || !others[id]) return { settings, snapshot };
	// Directions are written for the narrator.
	return { settings: { ...settings, voice: id, instructions: '' }, snapshot: others[id] };
}

const speakersOf = (characters: readonly Character[]): Record<number, VoiceId> =>
	Object.fromEntries(characters.flatMap(({ id, voice }) => (voice ? [[id, voice]] : [])));

/** The library's settings and the book's cast, with Qwen3-TTS's models as they are now. */
export async function liveVoice(
	{ qwen, casting }: { qwen: Qwen; casting: Casting },
	settings: VoiceSettings,
	bookId: string
): Promise<BookVoice> {
	const characters = settings.mode === 'cast' ? casting.characters(bookId) : null;
	const speakers = characters && speakersOf(characters);
	const { [settings.voice]: snapshot, ...others } = await qwen.snapshots([
		settings.voice,
		...otherVoices(settings, speakers)
	]);
	return { settings, snapshot, split: splitFor(settings, !!characters), others, speakers };
}

/** A prepared book is read with what it was prepared with: no need to ask Qwen3-TTS. */
export async function bookVoice(
	services: { preparer: Preparer; settings: SettingsStore; qwen: Qwen; casting: Casting },
	bookId: string
): Promise<BookVoice> {
	return services.preparer.voice(bookId) ?? liveVoice(services, services.settings.voice(), bookId);
}
