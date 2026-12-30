import { json } from '@sveltejs/kit';
import { app } from '#lib/server/app.js';
import { readJson } from '#lib/server/http.js';
import { narration, StreamSchema } from '#lib/server/narration.js';
import { speechFailure } from '#lib/server/speech-errors.js';
import { bookVoice } from '#lib/server/voices.js';
import type { RequestHandler } from './$types';

/** A POST authorizes one book from this exact position. Only a random ID enters media URLs. */
export const POST: RequestHandler = async ({ request }) => {
	const input = await readJson(request, StreamSchema, 1024);
	const services = app();
	narration(services.library, input);
	const encoder = await services.ffmpeg;
	if (!encoder) return json(null);
	try {
		const voice = await bookVoice(services, input.bookId);
		return json(await services.streams.open(input, voice, encoder, request.signal));
	} catch (cause) {
		speechFailure(cause);
	}
};
