import { error, json } from '@sveltejs/kit';
import * as v from 'valibot';
import { app } from '#lib/server/app.js';
import { readJson } from '#lib/server/http.js';
import { speechFailure } from '#lib/server/speech-errors.js';
import { VoiceId } from '#lib/settings.js';
import type { RequestHandler } from './$types';

/** The book's characters and their voices, or how far finding them has got. */
export const GET: RequestHandler = ({ params }) => {
	const { library, casting } = app();
	if (!library.get(params.id)) error(404, 'No such book.');
	return json(casting.status(params.id));
};

/** Starts finding the book's characters. Once is enough: later calls change nothing. */
export const POST: RequestHandler = ({ params }) => {
	const { library, casting } = app();
	if (!library.get(params.id)) error(404, 'No such book.');
	casting.scan(params.id);
	return json(casting.status(params.id), { status: 202 });
};

const AssignSchema = v.strictObject({
	character: v.pipe(v.number(), v.integer(), v.minValue(1)),
	voice: v.nullable(VoiceId)
});

/** Gives a character a voice; null returns them to the dialogue voice. */
export const PUT: RequestHandler = async ({ params, request }) => {
	const { character, voice } = await readJson(request, AssignSchema, 256);
	const { casting, qwen } = app();
	if (voice) {
		try {
			await qwen.snapshots([voice]);
		} catch (cause) {
			speechFailure(cause);
		}
	}
	if (!casting.assign(params.id, character, voice)) error(404, 'No such character.');
	return new Response(null, { status: 204 });
};
