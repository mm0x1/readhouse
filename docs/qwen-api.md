# Readhouse Qwen3-TTS service

This HTTP API is defined in [server.py](../qwen/server.py) and consumed by
[Readhouse](../src/lib/server/qwen.ts). It wraps the upstream
[Qwen3-TTS Python interface](https://github.com/QwenLM/Qwen3-TTS).
Use the [installation steps](../README.md#install-and-run) to start it on loopback.
Run `mise run qwen-paths` on the service host to see its [configured storage paths](setup.md#locations-and-overrides).
See [voice recordings](setup.md#voice-recordings) for how to add a speaker.
The upstream Gradio demo and generic OpenAI speech endpoints use other contracts.

## GET /v1/voices

The catalog lists every installed voice as soon as the service has started. Listing a voice does
not load its model. The following abbreviated example shows one preset. Every returned ID is unique.

```json
{
  "engine": "qwen3",
  "voices": [
    {
      "id": "ryan",
      "model": "CustomVoice",
      "revision": "0c0e3051f131929182e2c023b9537f8b1c68adfe"
    }
  ]
}
```

- [CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice) exposes the nine
  built-in speakers. Its revision is the pinned model commit.
- [Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base) reads the recordings in the
  voices directory. Each pair of files becomes one reusable prompt with an ID such as
  `clone:River`. The revision covers the model commit, audio samples, sample rate and
  transcript. The catalog omits audio, transcripts and filesystem paths.
- A [trained checkpoint](setup.md#trained-voices) has a voice ID such as
  `trained:Cedar` and the model name `Cedar`. The revision covers model weights,
  configuration and tokenizer assets. Requests use the registered voice and model
  from the catalog. File paths stay local to the service.
- A recording must have a matching text file. Startup errors identify unusable references.
  Restart the service after adding or changing a pair.

## POST /v1/speech

Send JSON with every field below. Copy the model and revision for the selected voice from the
catalog. A changed or missing voice returns HTTP 409 before synthesis. So does a trained voice
whose files were replaced after the service started, until the next restart.

```json
{
  "text": "The path led through the woods.",
  "voice": "ryan",
  "model": "CustomVoice",
  "revision": "0c0e3051f131929182e2c023b9537f8b1c68adfe",
  "language": "en",
  "instructions": "Read quietly.",
  "temperature": null,
  "repetitionPenalty": null
}
```

- Send one nonblank passage of up to 1,000 characters. The reader splits longer texts.
- Language codes are `auto`, `en`, `de`, `es`, `fr`, `it`, `ja`, `ko`, `pt`, `ru`, `zh-cn`.
- Instructions allow up to 500 characters for built-in voices. Send an empty string for Base and trained voices.
- Null uses the pinned model’s sampling defaults. Readhouse accepts temperature from 0.1 to 1
  and repetition penalty from 1 to 2. Invalid inputs return HTTP 422.
- Success is a single `audio/wav` body with a 44-byte RIFF header and mono signed 16-bit PCM
  at 24 kHz. The service produces up to 360 seconds per response. It writes no audio to disk.
- A model loads with the first request for one of its voices. It is unloaded after ten minutes
  without one, or sooner when another model needs the memory. If a passage still does not fit
  with the GPU to itself, the service returns HTTP 507.
- The service serializes GPU work. Closing a request interrupts decoding at a talker step.
  Readhouse shares active generations and prioritizes current playback over lookahead and
  audiobook preparation. Its Stop action aborts active passage generation and drops the queue.
- Use one worker. Each process has its own model memory and lock. The service provides no
  network authentication. Keep it private and put remote access controls on Readhouse.

## POST /v1/cast

Finds who says each quotation in a book. It needs `mise run setup-cast` and returns HTTP 501
without it.

```json
{ "text": "\u201cYes,\u201d said Anna.", "quotes": [[0, 6]] }
```

- Send the whole book as one text of up to 12 million characters, and each quotation as its
  start and end in Unicode code points, end exclusive and in order. Places outside the text
  return HTTP 422.
- Success is `{"characters": [{"id": 3, "name": "Anna", "lines": 1}], "speakers": [3]}`.
  Characters come with the most lines first. A name is null when the book never gives one.
  `speakers` has one entry per quotation, null when the service is less than 70% sure.
- The response starts at once and sends spaces while it works, which JSON allows, so that a
  long scan is not taken for a dead connection. A scan that fails ends with an `error` field.
- [cast.py](../qwen/cast.py) runs as a separate process with its own Python environment. It
  uses up to 6 GB of GPU memory, or `CAST_MEMORY_GB`, loads one model at a time and exits when
  done. One book is scanned at a time. Closing the request stops it.

## Reader routes

The reader serves `GET /api/status` with `qwen.voices`, `qwen.error` and a top-level
`favorites` array of voice IDs. Send `{"voice":"clone:River","favorite":true}` to
`PUT /api/settings/favorite` to star an available voice. Send `false` to remove
the star. Each response contains the updated array. Stars are shared across devices
and independent of `/api/settings/voice` and the audiobook cache.

`POST /api/qwen/preview` accepts a complete voice settings draft for the default
sample, or an object with `settings` (the draft) and `text` (1–300 characters after
trimming) for a comparison. Comparisons use the same volume adjustment as multi-voice
books. Both return an uncached WAV without saving the draft or the text. Only the
reader contacts the service. Book playback and KOReader retain their existing routes
and audio URL format.

## Checks

Run `mise run test-qwen` after setup to exercise the Python HTTP contract with stand-in
models. The reader’s Vitest and Playwright suites use [a local HTTP fake](../tests/fake-qwen.ts).
For a real check, use **Hear this voice** on a built-in and a paired recording. Make an
audiobook, stop the service, and replay it from the reader.
