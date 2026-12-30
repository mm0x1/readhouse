/** Audio-only HLS (RFC 8216, sections 3.4 and 4.3). No second copy of the book on disk. */
import type { StreamCue } from '#lib/speech.js';
import type { Position } from '#lib/reader/position.js';

// Qwen outputs 24 kHz. One AAC-LC frame has 1024 samples, or 3840 ticks at 90 kHz.
const TICKS = 90_000;
const FRAME = 3840;
const TARGET = 2;
// 50 frames (2.133 s) lets a demuxer probe the stream without reading the next ID3 tag.
const PER_SEGMENT = 50;
// A live player can start three segments back from the published edge, even when
// EXT-X-START requests the beginning. Never let that edge pass unrequested speech.
const LEAD = 3;
const HEADER =
	[
		'#EXTM3U',
		'#EXT-X-VERSION:6',
		'#EXT-X-PLAYLIST-TYPE:EVENT',
		'#EXT-X-START:TIME-OFFSET=0,PRECISE=YES',
		`#EXT-X-TARGETDURATION:${TARGET}`,
		'#EXT-X-MEDIA-SEQUENCE:0'
	].join('\n') + '\n';

/** Apple packed audio carries the first frame's 33-bit timestamp in an ID3v2.4 PRIV tag. */
function timestamp(ticks: number) {
	const owner = Buffer.from('com.apple.streaming.transportStreamTimestamp\0');
	const data = Buffer.alloc(8);
	data.writeBigUInt64BE(BigInt(ticks % 2 ** 33));
	// Both tag and frame fit in a single synchsafe size byte.
	const size = owner.length + data.length;
	return Buffer.concat([
		Buffer.from('ID3\x04\0\0\0\0\0'),
		Buffer.of(size + 10),
		Buffer.from('PRIV\0\0\0'),
		Buffer.of(size, 0, 0),
		owner,
		data
	]);
}

/** Frame boundaries in FFmpeg's ADTS output, including the end of the last frame. */
function boundaries(aac: Buffer) {
	const offsets = [0];
	if (!aac.length) throw new Error('Empty AAC');
	for (let offset = 0; offset < aac.length;) {
		if (
			offset + 7 > aac.length ||
			(aac.readUInt16BE(offset) & 0xfff6) !== 0xfff0 ||
			((aac[offset + 2] >> 2) & 15) !== 6 ||
			(aac[offset + 6] & 3) !== 0
		)
			throw new Error('Expected 24 kHz ADTS with one frame per packet');
		const length = (aac.readUInt32BE(offset + 2) >> 5) & 0x1fff;
		if (length < 7 || offset + length > aac.length) throw new Error('Invalid ADTS length');
		offset += length;
		offsets.push(offset);
	}
	return offsets;
}

/** Resume and sleep boundaries are accurate to one AAC frame. Keep one clock across clips. */
function pack(aac: Buffer, start: number, offset: number, limit: number) {
	const parts: { data: Buffer; ticks: number }[] = [];
	const frames = boundaries(aac);
	const skip = start === 0 ? Math.min(frames.length - 2, Math.floor((offset * TICKS) / FRAME)) : 0;
	const end = Math.min(frames.length - 1, skip + (limit - start) / FRAME);
	for (let i = skip; i < end; i += PER_SEGMENT) {
		const next = Math.min(i + PER_SEGMENT, end);
		const ticks = (next - i) * FRAME;
		parts.push({
			data: Buffer.concat([timestamp(start), aac.subarray(frames[i], frames[next])]),
			ticks
		});
		start += ticks;
	}
	return { parts, skipped: skip * FRAME };
}

type Clip = { readonly hash: string; readonly cue: StreamCue; readonly start: number };

export class Playlist {
	readonly #clips: Clip[] = [];
	readonly #segments: { clip: number; part: number; ticks: number }[] = [];
	readonly #recent = new Map<number, ReturnType<typeof pack>>();
	#requested = -1;
	#published = 0;
	#manifest = HEADER;
	#ticks = 0;

	readonly #limit: number;

	constructor(
		private readonly read: (hash: string) => Promise<Buffer>,
		private readonly offset = 0,
		seconds = Infinity
	) {
		this.#limit = Math.max(1, Math.ceil((seconds * TICKS) / FRAME)) * FRAME;
	}

	get limited() {
		return this.#ticks >= this.#limit;
	}

	get count() {
		return this.#clips.length;
	}

	get ready() {
		return this.#segments.length >= this.#requested + 1 + LEAD;
	}

	async #audio(clip: Pick<Clip, 'hash' | 'start'>) {
		const key = clip.start;
		const hit = this.#recent.get(key);
		if (hit) return hit;
		const parts = pack(await this.read(clip.hash), clip.start, this.offset, this.#limit);
		// Older segments can be rewrapped from the normal, size-limited cache on a seek.
		if (this.#recent.size >= 4) this.#recent.delete(this.#recent.keys().next().value!);
		this.#recent.set(key, parts);
		return parts;
	}

	async append(position: Position, hash: string) {
		const start = this.#ticks;
		const { parts, skipped } = await this.#audio({ hash, start });
		for (const [part, { ticks }] of parts.entries()) {
			this.#segments.push({ clip: this.count, part, ticks });
			this.#ticks += ticks;
		}
		this.#clips.push({
			hash,
			start,
			cue: { ...position, start: (start - skipped) / TICKS, end: this.#ticks / TICKS }
		});
	}

	cue(seconds: number): StreamCue {
		return (this.#clips.find(({ cue }) => seconds < cue.end) ?? this.#clips.at(-1)!).cue;
	}

	async segment(index: number) {
		const entry = this.#segments[index];
		if (!entry || index >= this.#published) return null;
		const { parts } = await this.#audio(this.#clips[entry.clip]);
		this.#requested = Math.max(this.#requested, index);
		return { clip: entry.clip, data: parts[entry.part].data };
	}

	manifest(complete: boolean) {
		const published = Math.min(this.#segments.length, this.#requested + 1 + LEAD);
		while (this.#published < published) {
			const index = this.#published++;
			const { ticks } = this.#segments[index];
			this.#manifest += `#EXTINF:${(ticks / TICKS).toFixed(6)},\n${index}.aac\n`;
		}
		return complete && published === this.#segments.length
			? this.#manifest + '#EXT-X-ENDLIST\n'
			: this.#manifest;
	}
}
