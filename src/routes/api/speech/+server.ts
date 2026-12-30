import { json } from '@sveltejs/kit';
import { app } from '#lib/server/app.js';
import { readJson } from '#lib/server/http.js';
import { speechFailure } from '#lib/server/speech-errors.js';
import type { SpeechResult } from '#lib/speech.js';
import { narration, SpeechSchema } from '#lib/server/narration.js';
import type { RequestHandler } from './$types';

/**
 * Makes sure the audio for one passage exists, generating it if needed. The text comes from
 * the library, never from the request.
 */
export const POST: RequestHandler = async ({ request }) => {
	const input = await readJson(request, SpeechSchema, 1024);
	const { library, settings, speech, preparer } = app();
	// A prepared book is read with what it was prepared with: no need to ask Qwen3-TTS.
	const prepared = preparer.voice(input.bookId);

	const { chapter, text } = narration(library, input);

	try {
		const hash = await speech.speak(
			text,
			prepared?.settings ?? settings.voice(),
			input.priority,
			request.signal,
			prepared?.snapshot ?? null
		);
		return json({
			audio: `/api/audio/${hash}`,
			passages: chapter.passages.length
		} satisfies SpeechResult);
	} catch (cause) {
		speechFailure(cause);
	}
};
