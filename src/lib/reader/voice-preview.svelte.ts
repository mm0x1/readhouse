import { api } from '#lib/client/api.js';
import { voiceName, type VoiceSettings } from '#lib/settings.js';
import { session } from './session.svelte.js';

/** One audio element per tap, including when the rest of the list plays on iOS. */
export class VoicePreview {
	current = $state.raw<{
		readonly id: string;
		readonly position: number;
		readonly total: number;
	} | null>(null);
	loading = $state(false);
	stop = () => {};
	next = () => {};

	constructor(private readonly onError: (message: string) => void) {}

	play(ids: readonly string[], settings: VoiceSettings, text?: string, clips?: Map<string, Blob>) {
		this.stop();
		session.player?.pause();
		const audio = new Audio('/silence.wav');
		void audio.play().catch(() => undefined);
		let index = 0;
		let url: string | undefined;
		let pending: ReturnType<typeof prepare> | undefined;

		function prepare(id: string) {
			const controller = new AbortController();
			const draft = {
				...settings,
				voice: id,
				instructions: id === settings.voice ? settings.instructions : ''
			};
			const cached = clips?.get(id);
			const sample = cached
				? Promise.resolve(cached)
				: api.previewVoice(draft, controller.signal, text);
			// A request can fail while the previous voice is still playing.
			const result = sample.then(
				(blob) => ({ blob }),
				(error: unknown) => ({ error })
			);
			return { id, controller, result };
		}

		function release() {
			audio.onended = audio.onerror = null;
			audio.pause();
			if (url) URL.revokeObjectURL(url);
			url = undefined;
		}

		this.stop = () => {
			pending?.controller.abort();
			release();
			this.current = null;
			this.loading = false;
			this.next = this.stop = () => {};
		};

		const advance = async () => {
			const id = ids[index++];
			if (!id) return this.stop();
			if (index > 1) release();
			if (pending?.id !== id) {
				pending?.controller.abort();
				pending = prepare(id);
			}
			const track = { id, position: index, total: ids.length };
			this.current = track;
			this.loading = true;
			const fail = (cause?: unknown) => {
				if (this.current !== track) return;
				this.stop();
				const reason = cause instanceof Error ? ' ' + cause.message : '';
				this.onError(`Couldn\u2019t play ${voiceName(id)}.${reason}`);
			};
			try {
				const result = await pending.result;
				if (this.current !== track) return;
				if ('error' in result) return fail(result.error);
				const { blob } = result;
				clips?.set(id, blob);
				url = URL.createObjectURL(blob);
				audio.src = url;
				audio.onended = this.next;
				audio.onerror = fail;
				await audio.play();
				if (this.current !== track) return;
				this.loading = false;
				// Overlap playback with just one generation. Skip can reuse the pending take.
				if (ids[index]) pending = prepare(ids[index]);
			} catch (error) {
				fail(error);
			}
		};
		this.next = () => void advance();
		this.next();
	}
}
