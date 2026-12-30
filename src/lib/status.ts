import * as v from 'valibot';
import { CloneId, SPEAKERS, TrainedId } from './settings.js';

const revision = v.pipe(v.string(), v.regex(/^[a-f0-9]{40,64}$/));
const VoiceSchema = v.union([
	v.object({ id: v.picklist(SPEAKERS), model: v.literal('CustomVoice'), revision }),
	v.object({ id: CloneId, model: v.literal('Base'), revision }),
	v.pipe(
		v.object({ id: TrainedId, model: v.string(), revision }),
		v.check(
			({ id, model }) => model !== 'CustomVoice' && model !== 'Base' && id === 'trained:' + model
		)
	)
]);
export const CatalogSchema = v.object({
	engine: v.literal('qwen3'),
	voices: v.pipe(
		v.array(VoiceSchema),
		v.minLength(1),
		v.check((voices) => new Set(voices.map(({ id }) => id)).size === voices.length)
	)
});

export type QwenVoice = v.InferOutput<typeof VoiceSchema>;

export type ServerStatus = {
	readonly favorites: readonly string[];
	readonly qwen: {
		readonly error: string | null;
		readonly voices: readonly QwenVoice[];
	};
	readonly uploadMaxBytes: number;
	readonly pending: number;
};
