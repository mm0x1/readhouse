/** The answer to a speech request. */
export interface SpeechResult {
	/** URL of the audio; immutable, safe to cache forever. */
	audio: string;
	/** How many passages the chapter has. */
	passages: number;
}

/** Times on the media clock. When resuming partway through a passage its start is negative. */
export type StreamCue = {
	readonly chapter: number;
	readonly passage: number;
	readonly start: number;
	readonly end: number;
};

export type StreamState = {
	readonly id: string;
	readonly cue: StreamCue;
	readonly failed: boolean;
	readonly limited: boolean;
};
