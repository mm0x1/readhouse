import { describe, expect, it } from 'vitest';
import { Playlist } from './hls.js';

// 24 kHz mono ADTS with one identifying payload byte in each eight-byte packet.
function recording(length: number) {
	return Buffer.concat(
		Array.from({ length }, (_, i) => Buffer.of(0xff, 0xf1, 0x58, 0x40, 0x01, 0x1f, 0xfc, i))
	);
}

describe('packed audio', () => {
	it('paces publication, keeps frames intact and timestamps them across passages', async () => {
		const audio = recording(77);
		const list = new Playlist(async () => audio);
		for (let passage = 0; passage < 6; passage++)
			await list.append({ chapter: 0, passage }, 'hash');
		const start = list.manifest(true);
		expect(start).toContain('#EXT-X-PLAYLIST-TYPE:EVENT');
		expect(start).not.toContain('3.aac');
		expect(start).not.toContain('ENDLIST');
		expect(list.manifest(true)).toBe(start);
		expect(await list.segment(3)).toBeNull();
		const data: Buffer[] = [];
		let frames = 0;
		for (let index = 0; index < 12; index++) {
			expect(list.manifest(true)).toContain(`\n${index}.aac\n`);
			const segment = (await list.segment(index))!;
			const tag = segment.data;
			expect(tag.toString('ascii', 10, 14)).toBe('PRIV');
			expect(tag.toString('ascii', 20, 65)).toBe('com.apple.streaming.transportStreamTimestamp\0');
			expect(tag.readBigUInt64BE(65)).toBe(BigInt(frames * 3840));
			const packets = tag.subarray(10 + tag[9]);
			data.push(packets);
			frames += packets.length / 8;
		}
		expect(Buffer.concat(data)).toEqual(Buffer.concat(Array<Buffer>(6).fill(audio)));
		expect(list.manifest(true)).toContain('#EXT-X-ENDLIST');
		expect(list.cue((77 * 1024) / 24000).passage).toBe(1);
	});

	it('trims a resumed passage and timed stop only at complete frames', async () => {
		const list = new Playlist(async () => recording(100), 1.1, 0.3);
		await list.append({ chapter: 2, passage: 1 }, 'hash');
		expect(list.limited).toBe(true);
		expect(list.manifest(true)).toContain('#EXT-X-ENDLIST');
		expect(list.cue(0).start).toBeCloseTo((-25 * 1024) / 24000);
		expect((await list.segment(0))!.data.subarray(73)).toEqual(
			recording(100).subarray(25 * 8, 33 * 8)
		);
	});

	it('rejects empty, truncated or invalid output before advertising it', async () => {
		for (const broken of [Buffer.alloc(0), recording(1).subarray(0, 7), Buffer.alloc(8)]) {
			const list = new Playlist(async () => broken);
			await expect(list.append({ chapter: 0, passage: 0 }, 'hash')).rejects.toThrow();
			expect(list.count).toBe(0);
		}
	});
});
