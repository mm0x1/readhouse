/** How speech failures become HTTP errors, for every endpoint that speaks. */

import { error } from '@sveltejs/kit';
import { QwenError } from './qwen.js';
import { SpeechCancelled } from './speech.js';

export function speechFailure(cause: unknown): never {
	if (cause instanceof SpeechCancelled) error(409, 'Cancelled.');
	if (cause instanceof QwenError) error(cause.status, cause.message);
	throw cause;
}
