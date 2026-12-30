import { json } from '@sveltejs/kit';
import { VoiceSettingsSchema } from '#lib/settings.js';
import { speechFailure } from '#lib/server/speech-errors.js';
import { app } from '#lib/server/app.js';
import { readJson } from '#lib/server/http.js';
import { otherVoices } from '#lib/server/voices.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = () => json(app().settings.voice());

export const PUT: RequestHandler = async ({ request }) => {
	const settings = await readJson(request, VoiceSettingsSchema, 4096);
	const { settings: store, qwen } = app();
	const saved = store.voice();
	const known = [saved.voice, ...otherVoices(saved)];
	const chosen = [settings.voice, ...otherVoices(settings)].filter((id) => !known.includes(id));
	if (chosen.length) {
		try {
			await qwen.snapshots(chosen);
		} catch (cause) {
			speechFailure(cause);
		}
	}
	return json(store.saveVoice(settings));
};
