/** Brings a clip to roughly the same loudness as every other, so changing voice isn't a jump. */

const HEADER = 44;
/** Samples in 50 ms at 24 kHz: short enough to tell speech from pauses. */
const WINDOW = 1200;
const FULL_SCALE = 32768;
const TARGET = 0.1;
const CEILING = 0.9;
/** Quieter than this is a pause, and says nothing about how loud the voice is. */
const PAUSE = 0.01;
/** Never lift a near-silent clip so far that its noise becomes the loudest part. */
const MAX_GAIN = 6;

/** `wav` is mono 16-bit PCM with a 44-byte header, as qwen.ts has already checked. */
export function level<T extends ArrayBufferLike>(wav: Buffer<T>) {
	let peak = 0;
	let energy = 0;
	let windows = 0;
	for (let start = HEADER; start < wav.length; start += WINDOW * 2) {
		const end = Math.min(wav.length, start + WINDOW * 2);
		let sum = 0;
		for (let i = start; i < end; i += 2) {
			const sample = wav.readInt16LE(i) / FULL_SCALE;
			peak = Math.max(peak, Math.abs(sample));
			sum += sample * sample;
		}
		const mean = sum / ((end - start) / 2);
		if (mean < PAUSE * PAUSE) continue;
		energy += mean;
		windows++;
	}
	if (!windows) return wav;
	const gain = Math.min(TARGET / Math.sqrt(energy / windows), CEILING / peak, MAX_GAIN);
	const levelled = Buffer.from(wav);
	for (let i = HEADER; i < wav.length; i += 2)
		levelled.writeInt16LE(Math.round(wav.readInt16LE(i) * gain), i);
	return levelled;
}
