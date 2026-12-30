import { describe, expect, it } from 'vitest';
import type { Block } from '#lib/book.js';
import { buildPassages, passageText } from './passages';
import { quoteRuns } from './quotes';

const marked = (text: string) =>
	quoteRuns(text).map(
		({ start, end, quote }) => (quote ? 'D:' : 'N:') + text.slice(start, end).trim()
	);

describe('quoteRuns', () => {
	it('separates speech from the words around it, covering the whole paragraph', () => {
		const text = '\u201cTobias,\u201d she said quietly, \u201cthat isn\u2019t the right box.\u201d';
		expect(marked(text)).toEqual([
			'D:\u201cTobias,\u201d',
			'N:she said quietly,',
			'D:\u201cthat isn\u2019t the right box.\u201d'
		]);
		const runs = quoteRuns(text);
		expect(runs[0].start).toBe(0);
		expect(runs.at(-1)?.end).toBe(text.length);
		runs.slice(1).forEach((run, i) => expect(run.start).toBe(runs[i].end));
	});

	it('reads straight marks in pairs, and not as inches', () => {
		expect(marked('"In this?" He was 5\'10" and wet. "In this."')).toEqual([
			'D:"In this?"',
			'N:He was 5\'10" and wet.',
			'D:"In this."'
		]);
	});

	it('leaves titles and words in quotes to the narrator', () => {
		const text = 'She had read \u201cThe Harbour\u201d twice and called it \u201cfine\u201d.';
		expect(marked(text)).toEqual([`N:${text}`]);
	});

	it('keeps speech that runs on into the next paragraph', () => {
		expect(marked('He sighed. \u201cIt began in the spring.')).toEqual([
			'N:He sighed.',
			'D:\u201cIt began in the spring.'
		]);
	});

	it('knows German and French marks', () => {
		expect(marked('\u201eNein.\u201c Er ging.')).toEqual(['D:\u201eNein.\u201c', 'N:Er ging.']);
		expect(marked('\u00ab Non. \u00bb Il partit.')).toEqual([
			'D:\u00ab Non. \u00bb',
			'N:Il partit.'
		]);
	});

	it('never makes a run of punctuation alone', () => {
		expect(marked('\u2014 \u201cYes.\u201d \u2014 \u201cNo.\u201d')).toEqual([
			'D:\u2014 \u201cYes.\u201d \u2014 \u201cNo.\u201d'
		]);
		expect(quoteRuns('')).toEqual([]);
	});
});

describe('passages for two voices', () => {
	const blocks: Block[] = [
		{ type: 'heading', text: '\u201cThe Box\u201d' },
		{ type: 'text', text: '\u201cIn this?\u201d' },
		{ type: 'text', text: '\u201cIn this,\u201d he said. Water ran off the lid.' }
	];
	const read = (split: boolean) =>
		buildPassages(blocks, 500, 'en', split ? () => 0 : undefined).map(
			(passage) => [passage.speaker, passageText(blocks, passage)] as const
		);

	it('breaks where the voice changes and joins lines that share one', () => {
		expect(read(true)).toEqual([
			[undefined, '\u201cThe Box\u201d'],
			[0, '\u201cIn this?\u201d \u201cIn this,\u201d'],
			[undefined, 'he said. Water ran off the lid.']
		]);
	});

	it('changes nothing for one voice', () => {
		expect(read(false)).toEqual([
			[undefined, '\u201cThe Box\u201d'],
			[undefined, '\u201cIn this?\u201d \u201cIn this,\u201d he said. Water ran off the lid.']
		]);
	});
});
