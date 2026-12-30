import { error, json } from '@sveltejs/kit';
import { app } from '#lib/server/app.js';
import type { RequestHandler } from './$types';

/** Translate the native player's clock into a passage, including after a long suspension. */
export const GET: RequestHandler = ({ params, url }) => {
	const value = url.searchParams.get('time');
	const time = Number(value);
	if (!value?.trim() || !Number.isFinite(time) || time < 0) error(400, 'Invalid playback time.');
	return json(app().streams.get(params.id).state(time));
};

export const DELETE: RequestHandler = ({ params }) => {
	app().streams.close(params.id);
	return new Response(null, { status: 204 });
};
