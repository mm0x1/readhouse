/**
 * The reader's view of the Readhouse API.
 *
 * Every request carries a JSON content type, even without a body: body-less cross-origin
 * checks compare full origins, which breaks behind an HTTPS proxy like `tailscale serve`.
 */

import type {
	BookDetail,
	BookSummary,
	CastStatus,
	ChapterContent,
	Character,
	Preparation,
	SearchResults
} from '#lib/library.js';
import type { VoiceSettings } from '#lib/settings.js';
import type { SpeechResult, StreamState } from '#lib/speech.js';
import type { BufferSettings } from '#lib/reader/buffer.js';
import type { ServerStatus } from '#lib/status.js';
import type { Split } from '#lib/text/passages.js';

export class ApiError extends Error {
	constructor(
		message: string,
		readonly status: number
	) {
		super(message);
	}
}

const JSON_HEADERS = { 'content-type': 'application/json', accept: 'application/json' };

async function send<T>(
	method: string,
	path: string,
	body?: unknown,
	init: RequestInit = {}
): Promise<T> {
	const response = await fetch(path, {
		method,
		headers: JSON_HEADERS,
		body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
		...init
	});
	if (!response.ok) throw await toError(response);
	if (response.status === 204) return undefined as T;
	return (await response.json()) as T;
}

async function toError(response: Response): Promise<ApiError> {
	let message = response.statusText || 'Something went wrong.';
	try {
		const body = (await response.json()) as { message?: unknown };
		if (typeof body.message === 'string') message = body.message;
	} catch {
		// Not JSON; keep the status text.
	}
	return new ApiError(message, response.status);
}

export interface SpeechRequest {
	bookId: string;
	chapter: number;
	passage: number;
	/** The passage length the chapter's passages were built with. */
	chars: number;
	split?: Split;
	priority: 'now' | 'soon';
}

export const api = {
	status: (signal?: AbortSignal) => send<ServerStatus>('GET', '/api/status', undefined, { signal }),
	books: () => send<BookSummary[]>('GET', '/api/books'),
	book: (id: string) => send<BookDetail>('GET', `/api/books/${id}`),
	/** `chars` and `split` are in the URL, so a cached chapter always carries matching passages. */
	chapter: (id: string, position: number, chars: number, split?: Split) =>
		send<ChapterContent>(
			'GET',
			`/api/books/${id}/chapters/${position}?chars=${chars}${split ? `&split=${split}` : ''}`
		),
	search: (id: string, query: string, signal?: AbortSignal) =>
		send<SearchResults>(
			'GET',
			`/api/books/${id}/search?q=${encodeURIComponent(query)}`,
			undefined,
			{ signal }
		),
	paste: (text: string, title: string | null) =>
		send<{ id: string }>('POST', '/api/books/paste', { text, title }),
	rename: (id: string, title: string, author: string | null) =>
		send<void>('PATCH', `/api/books/${id}`, { title, author }),
	remove: (id: string) => send<void>('DELETE', `/api/books/${id}`),
	/** `keepalive` lets the request finish while the page is being hidden or closed. */
	saveProgress: (id: string, chapter: number, block: number, keepalive = false) =>
		send<void>('PUT', `/api/books/${id}/progress`, { chapter, block }, { keepalive }),
	voice: () => send<VoiceSettings>('GET', '/api/settings/voice'),
	saveVoice: (settings: VoiceSettings) =>
		send<VoiceSettings>('PUT', '/api/settings/voice', settings),
	setFavorite: (voice: VoiceSettings['voice'], favorite: boolean) =>
		send<readonly string[]>('PUT', '/api/settings/favorite', { voice, favorite }),
	speech: (request: SpeechRequest, signal?: AbortSignal) =>
		send<SpeechResult>('POST', '/api/speech', request, { signal }),
	openStream: (
		request: Omit<SpeechRequest, 'priority'> &
			BufferSettings & {
				readonly chapterOnly: boolean;
				readonly offset: number;
				readonly seconds?: number;
			},
		signal: AbortSignal
	) => send<StreamState | null>('POST', '/api/speech/stream', request, { signal }),
	streamAt: (id: string, time: number) =>
		send<StreamState>('GET', `/api/speech/stream/${id}?time=${time}`),
	closeStream: (id: string) =>
		send<void>('DELETE', `/api/speech/stream/${id}`, undefined, { keepalive: true }),
	stopSpeech: () => send<void>('POST', '/api/speech/stop'),
	preparation: (id: string) => send<Preparation | null>('GET', `/api/books/${id}/prepare`),
	prepare: (id: string, action: 'start' | 'continue' | 'stop' | 'forget') =>
		send<Preparation | null>('POST', `/api/books/${id}/prepare`, { action }),
	cast: (id: string) => send<CastStatus>('GET', `/api/books/${id}/cast`),
	findCast: (id: string) => send<CastStatus>('POST', `/api/books/${id}/cast`),
	castVoice: (id: string, character: number, voice: Character['voice']) =>
		send<void>('PUT', `/api/books/${id}/cast`, { character, voice }),
	previewVoice: async (
		settings: VoiceSettings,
		signal: AbortSignal,
		text?: string
	): Promise<Blob> => {
		const response = await fetch('/api/qwen/preview', {
			method: 'POST',
			signal,
			headers: JSON_HEADERS,
			body: JSON.stringify(text === undefined ? settings : { settings, text })
		});
		if (!response.ok) throw await toError(response);
		return response.blob();
	},
	unlock: (passcode: string) => send<void>('POST', '/api/unlock', { passcode }),
	lock: () => send<void>('POST', '/api/lock'),

	/** Uploads a book file as the raw body. */
	async upload(file: File): Promise<{ id: string }> {
		const response = await fetch('/api/books', {
			method: 'POST',
			headers: {
				'content-type': 'application/octet-stream',
				accept: 'application/json',
				'x-filename': encodeURIComponent(file.name)
			},
			body: file
		});
		if (!response.ok) throw await toError(response);
		return (await response.json()) as { id: string };
	}
};
