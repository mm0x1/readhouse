# Readhouse Qwen3-TTS service

This HTTP API is defined in [server.py](../qwen/server.py) and consumed by
[Readhouse](../src/lib/server/qwen.ts). It wraps the upstream
[Qwen3-TTS Python interface](https://github.com/QwenLM/Qwen3-TTS).
Use the [installation steps](../README.md#install-and-run) to start it on loopback.
Run `mise run qwen-paths` on the service host to see its [configured storage paths](setup.md#locations-and-overrides).
See [voice recordings](setup.md#voice-recordings) for how to add a speaker.
The upstream Gradio demo and generic OpenAI speech endpoints use other contracts.

## GET /v1/voices

The catalog is available once the service has loaded. The following abbreviated example shows
one preset. Every returned ID is unique.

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
- [Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base) loads when the voices directory
  contains a WAV. Each pair of files becomes one reusable prompt with an ID such as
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
catalog. A changed or missing voice returns HTTP 409 before synthesis.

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
- The service serializes GPU work. Closing a request interrupts decoding at a talker step.
  Readhouse shares active generations and prioritizes current playback over lookahead and
  audiobook preparation. Its Stop action aborts active passage generation and drops the queue.
- Use one worker. Each process has its own model memory and lock. The service provides no
  network authentication. Keep it private and put remote access controls on Readhouse.

## Reader routes

The reader serves `GET /api/status` with `qwen.voices` and `qwen.error`. The Settings form
reads and saves `/api/settings/voice`. It submits a complete draft to
`POST /api/qwen/preview`, which returns an uncached sample. Only the reader contacts the
service. Book playback and KOReader retain their existing routes and audio URL format.

## Checks

Run `mise run test-qwen` after setup to exercise the Python HTTP contract with stand-in
models. The reader’s Vitest and Playwright suites use [a local HTTP fake](../tests/fake-qwen.ts).
For a real check, use **Hear this voice** on a built-in and a paired recording. Make an
audiobook, stop the service, and replay it from the reader.
