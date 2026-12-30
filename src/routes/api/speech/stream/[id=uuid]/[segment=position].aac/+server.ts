import { app } from '#lib/server/app.js';
import { audioResponse } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ params, request }) => {
	const data = await app().streams.get(params.id).segment(params.segment);
	return audioResponse(
		request,
		data.length,
		{ 'content-type': 'audio/aac' },
		(start, end) => new Uint8Array(data.subarray(start, end + 1))
	);
};
