import { error } from '@sveltejs/kit';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { app } from '#lib/server/app.js';
import { audioResponse, IMMUTABLE } from '#lib/server/http.js';
import type { RequestHandler } from './$types';

/**
 * Serves cached audio. Supports single byte ranges, which Safari requires for media, and
 * conditional requests. The URL is a content hash, so it never changes meaning.
 */
export const GET: RequestHandler = ({ params, request }) => {
	const audio = app().speech.cached(params.hash);
	if (!audio) error(404, 'No such audio.');
	const etag = `"${params.hash}"`;
	const common = {
		'content-type': audio.mime,
		'accept-ranges': 'bytes',
		etag,
		...IMMUTABLE
	};
	if (request.headers.get('if-none-match') === etag) {
		return new Response(null, { status: 304, headers: common });
	}

	return audioResponse(
		request,
		audio.bytes,
		common,
		(start, end) => Readable.toWeb(createReadStream(audio.path, { start, end })) as ReadableStream
	);
};
