import { app } from '#lib/server/app.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ params }) =>
	new Response(app().streams.get(params.id).manifest(), {
		headers: {
			'content-type': 'application/vnd.apple.mpegurl',
			'cache-control': 'private, no-store'
		}
	});
