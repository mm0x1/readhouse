/** Finds the dialogue in a paragraph by its double quotation marks. Pure and deterministic. */

/** A stretch of a paragraph, end exclusive. Together the runs cover the whole paragraph. */
export interface Run {
	start: number;
	end: number;
	quote: boolean;
}

const CLOSERS: Readonly<Record<string, string>> = {
	'"': '"',
	'\u201c': '\u201d',
	'\u201e': '\u201c\u201d',
	'\u00ab': '\u00bb',
	'\u300c': '\u300d'
};
const WORD = /[\p{L}\p{N}]/u;

/** A title or a word in quotes sits inside its sentence, with no punctuation of its own. */
function isSpeech(before: string, inner: string): boolean {
	return /[.,!?\u2026\u2014\u2013-]$/.test(inner.trimEnd()) || !/[\p{L}\p{N}]$/u.test(before);
}

export function quoteRuns(text: string): Run[] {
	const runs: Run[] = [];
	const add = (start: number, end: number, quote: boolean) => {
		if (start >= end) return;
		const last = runs.at(-1);
		if (last && (last.quote === quote || !WORD.test(text.slice(start, end)))) {
			// Stray punctuation stays with what it follows.
			last.end = end;
		} else if (last && !WORD.test(text.slice(last.start, last.end))) {
			last.end = end;
			last.quote = quote;
		} else runs.push({ start, end, quote });
	};

	let from = 0;
	for (let i = 0; i < text.length; i++) {
		const closers = CLOSERS[text[i]];
		// A straight mark after a letter or digit closes nothing we opened: 5'10", for example.
		if (!closers || (text[i] === '"' && WORD.test(text[i - 1] ?? ''))) continue;
		let close = i + 1;
		while (close < text.length && !closers.includes(text[close])) close++;
		// Speech that runs on into the next paragraph has no closing mark in this one.
		const end = Math.min(text.length, close + 1);
		if (isSpeech(text.slice(0, i).trimEnd(), text.slice(i + 1, close))) {
			add(from, i, false);
			add(i, end, true);
			from = end;
		}
		i = end - 1;
	}
	add(from, text.length, false);
	return runs;
}
