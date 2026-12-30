import { error, json } from '@sveltejs/kit';
import * as v from 'valibot';
import { app } from '#lib/server/app.js';
import { speechFailure } from '#lib/server/speech-errors.js';
import { readJson } from '#lib/server/http.js';
import { liveVoice } from '#lib/server/voices.js';
import type { RequestHandler } from './$types';

/** How far preparing the whole book has got, or null when it isn't prepared. */
export const GET: RequestHandler = ({ params }) => {
	const { library, preparer } = app();
	if (!library.get(params.id)) error(404, 'No such book.');
	return json(preparer.status(params.id));
};

const ActionSchema = v.strictObject({
	action: v.picklist(['start', 'continue', 'stop', 'forget'])
});

/**
 * `start` prepares the book with the library's settings and Qwen3-TTS's model as they are now
 * (replacing an earlier preparation); `continue` resumes a paused one with its own settings;
 * `stop` pauses; `forget` returns the book to the library's settings.
 */
export const POST: RequestHandler = async ({ params, request }) => {
	const { action } = await readJson(request, ActionSchema, 256);
	const services = app();
	const { library, preparer, settings } = services;
	if (!library.get(params.id)) error(404, 'No such book.');
	if (action === 'start') {
		try {
			const voice = await liveVoice(services, settings.voice(), params.id);
			preparer.start(params.id, voice.settings, voice.snapshot, voice);
		} catch (cause) {
			speechFailure(cause);
		}
	} else if (action === 'continue') preparer.continue(params.id);
	else if (action === 'stop') preparer.stop(params.id);
	else preparer.forget(params.id);
	return json(preparer.status(params.id));
};
