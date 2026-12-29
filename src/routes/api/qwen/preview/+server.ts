import { app } from '#lib/server/app.js';
import { readJson } from '#lib/server/http.js';
import { speechFailure } from '#lib/server/speech-errors.js';
import { VoiceSettingsSchema, type VoiceSettings } from '#lib/settings.js';
import type { RequestHandler } from './$types';

const samples: Record<VoiceSettings['language'], string> = {
	auto: 'It was a bright cold day in April. The first train was just pulling into the station.',
	en: 'It was a bright cold day in April. The first train was just pulling into the station.',
	de: 'Es war ein heller, kalter Apriltag. Der erste Zug fuhr gerade in den Bahnhof ein.',
	es: 'Era un d\u00eda fr\u00edo y luminoso de abril. El primer tren estaba llegando a la estaci\u00f3n.',
	fr: 'C\u2019\u00e9tait une journ\u00e9e claire et froide d\u2019avril. Le premier train entrait en gare.',
	it: 'Era una fredda e luminosa giornata di aprile. Il primo treno stava entrando in stazione.',
	ja: '\u56db\u6708\u306e\u3088\u304f\u6674\u308c\u305f\u5bd2\u3044\u65e5\u3060\u3063\u305f\u3002\u59cb\u767a\u5217\u8eca\u304c\u3061\u3087\u3046\u3069\u99c5\u306b\u5165\u3063\u3066\u304d\u305f\u3002',
	ko: '\uc0ac\uc6d4\uc758 \ub9d1\uace0 \ucd94\uc6b4 \ub0a0\uc774\uc5c8\ub2e4. \uccab \uae30\ucc28\uac00 \ub9c9 \uc5ed\uc73c\ub85c \ub4e4\uc5b4\uc624\uace0 \uc788\uc5c8\ub2e4.',
	pt: 'Era um dia frio e claro de abril. O primeiro trem estava chegando \u00e0 esta\u00e7\u00e3o.',
	ru: '\u0411\u044b\u043b \u044f\u0441\u043d\u044b\u0439 \u0445\u043e\u043b\u043e\u0434\u043d\u044b\u0439 \u0430\u043f\u0440\u0435\u043b\u044c\u0441\u043a\u0438\u0439 \u0434\u0435\u043d\u044c. \u041f\u0435\u0440\u0432\u044b\u0439 \u043f\u043e\u0435\u0437\u0434 \u043a\u0430\u043a \u0440\u0430\u0437 \u043f\u0440\u0438\u0431\u044b\u0432\u0430\u043b \u043d\u0430 \u0441\u0442\u0430\u043d\u0446\u0438\u044e.',
	'zh-cn':
		'\u56db\u6708\u7684\u8fd9\u4e00\u5929\uff0c\u9633\u5149\u660e\u5a9a\uff0c\u5929\u6c14\u5bd2\u51b7\u3002\u7b2c\u4e00\u73ed\u5217\u8f66\u6b63\u7f13\u7f13\u9a76\u5165\u8f66\u7ad9\u3002'
};

/** Audition the complete draft, without changing saved settings or filling the cache. */
export const POST: RequestHandler = async ({ request }) => {
	const settings = await readJson(request, VoiceSettingsSchema, 4096);
	const { qwen } = app();
	try {
		const profile = await qwen.snapshot(settings);
		const wav = await qwen.generate(samples[settings.language], settings, profile, request.signal);
		return new Response(wav, {
			headers: { 'content-type': 'audio/wav', 'cache-control': 'no-store' }
		});
	} catch (cause) {
		speechFailure(cause);
	}
};
