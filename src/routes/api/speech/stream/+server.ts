import { json } from '@sveltejs/kit';
import { app } from '#lib/server/app.js';
import { readJson } from '#lib/server/http.js';
import { narration, StreamSchema } from '#lib/server/narration.js';
import { speechFailure } from '#lib/server/speech-errors.js';
import type { RequestHandler } from './$types';

/** A POST authorizes one book from this exact position. Only a random ID enters media URLs. */
export const POST: RequestHandler = async ({ request }) => {
	const input = await readJson(request, StreamSchema, 1024);
	const { library, preparer, settings, qwen, streams, ffmpeg } = app();
	narration(library, input);
	const encoder = await ffmpeg;
	if (!encoder) return json(null);
	try {
		const saved = preparer.voice(input.bookId);
		const voice = saved?.settings ?? settings.voice();
		const snapshot = saved?.snapshot ?? (await qwen.snapshot(voice));
		return json(await streams.open(input, { settings: voice, snapshot }, encoder, request.signal));
	} catch (cause) {
		speechFailure(cause);
	}
};
