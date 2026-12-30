import * as v from 'valibot';
import { app } from '#lib/server/app.js';
import { readJson } from '#lib/server/http.js';
import { level } from '#lib/server/level.js';
import { speechFailure } from '#lib/server/speech-errors.js';
import { VoiceSettingsSchema } from '#lib/settings.js';
import { MAX_SAMPLE_CHARS, SAMPLES } from '#lib/voice-samples.js';
import type { RequestHandler } from './$types';

const Preview = v.union([
	VoiceSettingsSchema,
	v.strictObject({
		settings: VoiceSettingsSchema,
		text: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(MAX_SAMPLE_CHARS))
	})
]);

/** Audition the complete draft, without changing saved settings or filling the cache. */
export const POST: RequestHandler = async ({ request }) => {
	const input = await readJson(request, Preview, 8192);
	const settings = 'settings' in input ? input.settings : input;
	const text = 'text' in input ? input.text : SAMPLES[settings.language];
	const { qwen } = app();
	try {
		const profile = await qwen.snapshot(settings);
		const wav = await qwen.generate(text, settings, profile, request.signal);
		// Compare voices at the same listening level as a multi-voice book.
		return new Response('text' in input ? level(wav) : wav, {
			headers: { 'content-type': 'audio/wav', 'cache-control': 'no-store' }
		});
	} catch (cause) {
		speechFailure(cause);
	}
};
