import { json } from '@sveltejs/kit';
import { app } from '#lib/server/app.js';
import { QwenError } from '#lib/server/qwen.js';
import type { ServerStatus } from '#lib/status.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	const { qwen, config, speech, settings } = app();
	let status: ServerStatus['qwen'];
	try {
		status = { error: null, voices: await qwen.voices() };
	} catch (cause) {
		if (!(cause instanceof QwenError)) throw cause;
		status = { error: cause.message, voices: [] };
	}
	return json({
		qwen: status,
		favorites: settings.favorites(),
		uploadMaxBytes: config.uploadMaxBytes,
		pending: speech.pending
	} satisfies ServerStatus);
};
