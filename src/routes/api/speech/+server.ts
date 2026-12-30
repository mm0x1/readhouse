import { json } from '@sveltejs/kit';
import { app } from '#lib/server/app.js';
import { readJson } from '#lib/server/http.js';
import { speechFailure } from '#lib/server/speech-errors.js';
import type { SpeechResult } from '#lib/speech.js';
import { narration, SpeechSchema } from '#lib/server/narration.js';
import { bookVoice, clipVoice } from '#lib/server/voices.js';
import type { RequestHandler } from './$types';

/**
 * Makes sure the audio for one passage exists, generating it if needed. The text comes from
 * the library, never from the request.
 */
export const POST: RequestHandler = async ({ request }) => {
	const input = await readJson(request, SpeechSchema, 1024);
	const services = app();
	const { chapter, passage, text } = narration(services.library, input);

	try {
		const voice = clipVoice(await bookVoice(services, input.bookId), passage.speaker);
		const hash = await services.speech.speak(
			text,
			voice.settings,
			input.priority,
			request.signal,
			voice.snapshot
		);
		return json({
			audio: `/api/audio/${hash}`,
			passages: chapter.passages.length
		} satisfies SpeechResult);
	} catch (cause) {
		speechFailure(cause);
	}
};
