/**
 * The server's long-lived services, created on first use so that building the app never
 * opens the database or contacts Qwen.
 */

import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
	ACCESS_PASSCODE,
	QWEN_URL,
	AUDIO_CACHE_MAX_MB,
	AUDIO_FORMAT,
	DATA_DIR,
	UPLOAD_MAX_MB
} from '$app/env/private';
import { Access } from './access.js';
import { Qwen } from './qwen.js';
import { Casting } from './cast.js';
import { Database } from './db.js';
import { Library } from './library.js';
import { SettingsStore } from './settings.js';
import { Preparer } from './prepare.js';
import { Speech } from './speech.js';
import { Streams } from './streams.js';
import { findFfmpeg, type Ffmpeg } from './transcode.js';

export interface Config {
	dataDir: string;
	uploadMaxBytes: number;
}

export interface Services {
	config: Config;
	db: Database;
	library: Library;
	settings: SettingsStore;
	qwen: Qwen;
	speech: Speech;
	streams: Streams;
	/** Whole books prepared ahead with the settings of that moment. */
	preparer: Preparer;
	/** Who speaks in each book, for a full cast. */
	casting: Casting;
	access: Access;
	/** Shared by compression, native streaming and the KOReader plugin. */
	ffmpeg: Promise<Ffmpeg | null>;
}

export function createServices(options: {
	dataDir: string;
	qwenUrl: string;
	uploadMaxBytes: number;
	audioCacheMaxBytes: number;
	audioFormat: 'auto' | 'original';
	passcode: string | undefined;
	fetch?: typeof fetch;
}): Services {
	const dataDir = resolve(options.dataDir);
	mkdirSync(dataDir, { recursive: true });
	const db = new Database(join(dataDir, 'readhouse.db'));
	const qwen = new Qwen(options.qwenUrl, options.fetch);

	const library = new Library(db);
	const ffmpeg = findFfmpeg();
	const speech = new Speech({
		db,
		qwen,
		dir: join(dataDir, 'audio'),
		maxCacheBytes: options.audioCacheMaxBytes,
		transcoder: options.audioFormat === 'auto' ? ffmpeg : undefined
	});

	return {
		config: {
			dataDir,
			uploadMaxBytes: options.uploadMaxBytes
		},
		db,
		library,
		settings: new SettingsStore(db),
		qwen,
		speech,
		streams: new Streams(library, speech),
		preparer: new Preparer(db, library, speech),
		casting: new Casting(db, library, qwen),
		access: new Access(options.passcode, dataDir),
		ffmpeg
	};
}

let services: Services | undefined;

export function app(): Services {
	if (!services) {
		// adapter-node emits this once in-flight requests have finished after SIGTERM or SIGINT:
		// close the database so its write-ahead log is folded in and nothing is left half done.
		process.once('sveltekit:shutdown', () => {
			services?.casting.stop();
			services?.db.close();
			services = undefined;
		});
	}
	services ??= createServices({
		dataDir: DATA_DIR,
		qwenUrl: QWEN_URL,
		uploadMaxBytes: UPLOAD_MAX_MB * 1024 * 1024,
		audioCacheMaxBytes: AUDIO_CACHE_MAX_MB * 1024 * 1024,
		audioFormat: AUDIO_FORMAT,
		passcode: ACCESS_PASSCODE
	});
	return services;
}
