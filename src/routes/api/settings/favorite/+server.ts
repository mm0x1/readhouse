import { json } from '@sveltejs/kit';
import * as v from 'valibot';
import { VoiceId } from '#lib/settings.js';
import { app } from '#lib/server/app.js';
import { readJson } from '#lib/server/http.js';
import { speechFailure } from '#lib/server/speech-errors.js';
import type { RequestHandler } from './$types';

const change = v.strictObject({ voice: VoiceId, favorite: v.boolean() });

export const PUT: RequestHandler = async ({ request }) => {
	const { voice, favorite } = await readJson(request, change, 512);
	const { settings, qwen } = app();
	if (favorite) {
		try {
			await qwen.snapshots([voice]);
		} catch (cause) {
			speechFailure(cause);
		}
	}
	return json(settings.setFavorite(voice, favorite));
};
