# Setting up Readhouse

The [quick start](../README.md#install-and-run) installs both services on one Linux computer.
The **reader** stores the library and serves the website. The **speech service** runs
Qwen3-TTS. A browser only needs to reach the reader.

| If you want to… | Start here |
| --- | --- |
| Run everything locally | [Check the requirements](#requirements) |
| Connect an existing Qwen service | [Install just the reader](#use-an-existing-speech-service) |
| Find the installed files | [Locations and overrides](#locations-and-overrides) |
| Add a cloned voice | [Voice recordings](#voice-recordings) |
| Create a voice from a description | [Design a voice](#design-a-voice) |
| Give characters their own voices | [Full cast](#full-cast) |
| Connect another device | [Listen on a phone](#listen-on-a-phone) |
| Keep the library safe | [Storage and backups](#storage-and-backups) |
| Update an existing install | [Updates](#updates) |

## Requirements

- **Reader** — install Git and [mise](https://mise.jdx.dev/getting-started.html).
  The project pins Node.js and pnpm in [mise.toml](../mise.toml). Use
  `mise x -- pnpm` to run that version of the package manager.
- **Local speech** — use Bash on Linux with an NVIDIA GPU that supports BF16 and a driver
  compatible with the [CUDA 12.8 PyTorch wheels](https://pytorch.org/get-started/previous-versions/).
  The service uses the first visible CUDA device. Install
  [uv](https://docs.astral.sh/uv/getting-started/installation/) to create the dedicated
  Python 3.12 environment. There is no CPU or Apple Silicon mode in this launcher.
- **Disk and internet** — setup downloads CUDA libraries, Python packages and two pinned
  Qwen3-TTS 1.7B model snapshots (about 9.1 GB together). The optional VoiceDesign
  model adds about 4.5 GB. Allow extra room for dependencies and package caches.
  Voice generation uses local weights once setup finishes.
- **Optional audio tools** — install [FFmpeg](https://ffmpeg.org/download.html) on the reader
  machine for AAC compression, continuous Home Screen playback on iPhone and KOReader PCM
  output. Without FFmpeg the web reader keeps WAV audio. The default speech path uses
  PyTorch attention and reads recordings with
  SoundFile. It does not require FlashAttention or the SoX command.

Check that the tools are available in your terminal before running the
[first install](../README.md#first-install).

```bash
git --version
mise --version
uv --version
nvidia-smi
```

If `nvidia-smi` cannot see the GPU, correct the driver or device access first. The reader
can run while speech is offline. The local service must start successfully to synthesize
a new passage.

## Start and check the services

After [first install](../README.md#first-install), run `./start.sh` in the Readhouse
folder. It builds the reader if needed, then runs the reader and local Qwen3-TTS in
one terminal. Press **Ctrl+C** to stop both. Use `./start.sh --dev` for hot reload.

For separate logs, run `mise run build` first, then use two terminals in that same folder.

| Terminal | Command | Expected result |
| --- | --- | --- |
| Speech | `mise run qwen` | After the models load, the service listens on `127.0.0.1:8890`. |
| Reader | `mise run start` | The production build serves the library on port `3000` by default. |

Open [Settings](http://127.0.0.1:3000/settings) and look for **Connected** under
**Qwen3-TTS**. **Hear this voice** synthesizes a short passage using your unsaved choices.
**Save voice** applies the choices to new passages across the library. Existing prepared
audiobooks keep the settings they were made with.

For a direct check, run this on the speech machine. Use the configured port if it differs.

```bash
curl -fsS http://127.0.0.1:8890/v1/voices
```

Expect JSON with `"engine":"qwen3"` and a list of voices containing `ryan`. A working
catalog establishes connectivity. Preview a voice to check actual audio generation.

## Locations and overrides

Run `mise run qwen-paths` to show the exact paths for your current environment. This
command does not install anything, access the network or load models.

| Location | Contents |
| --- | --- |
| `qwen/` inside the repository | Launcher, Python service, model revisions and tests |
| `$XDG_DATA_HOME/readhouse/qwen3` | Default installation. If `XDG_DATA_HOME` is unset, empty or relative, the base is `$HOME/.local/share`. |
| `.venv/` inside the installation | Isolated Python runtime and dependencies |
| `models/` inside the installation | CustomVoice, Base and optional VoiceDesign weights |
| `models/trained/<name>/` inside the installation | A local single-speaker Qwen3-TTS checkpoint for each trained narrator |
| `voices/` inside the installation | Your recordings and transcripts |
| `cast/` inside the installation | Optional speaker detection for a full cast, with its own Python environment |
| `data/` inside the repository by default | Reader database, cached audio, and signing key if a passcode is enabled |

The launcher reads **shell environment variables**. Export overrides before both setup
and startup. Use absolute paths. For example, to select a different location before
installing, run the following in the same terminal.

```bash
export READHOUSE_QWEN_HOME="$HOME/speech/readhouse"
export QWEN_VOICES_DIR="$HOME/speech/recordings"
mise run qwen-paths
mise run setup-qwen
./start.sh
```

`READHOUSE_QWEN_HOME` overrides the default installation root. `QWEN_VOICES_DIR` can
independently select another recording directory. For an existing install, point
`READHOUSE_QWEN_HOME` at the directory containing `.venv` and `models`. Changing the
variable does not move files. To keep the overrides across sessions, set them in the
shell profile or service manager that starts Qwen.

If port 8890 is occupied, use `QWEN_PORT=8891 ./start.sh`. The launcher sets
`QWEN_URL` for the reader to match the local service. To use a different server, follow
[Use an existing speech service](#use-an-existing-speech-service).

When running the services separately, use matching ports. For example, launch Qwen with
`QWEN_PORT=8891 mise run qwen` and set `QWEN_URL=http://127.0.0.1:8891` in `.env`.
Restart the reader after editing its configuration.

## How the model is chosen

**Settings → Voice** shows the active model directly below the selected voice.

| Voice picker group | Model | What changes when you switch voices |
| --- | --- | --- |
| Built-in voices | CustomVoice | The built-in speaker and any reading directions |
| Cloned voices | Base | The recording and transcript, including voices made with VoiceDesign |
| Trained voices | The named checkpoint | The model weights and speaker |

Only models that are reading take GPU memory: the ones for the voices chosen in
**Settings** or a book's cast. A model loads the first time one of its voices reads, which
takes a few seconds, and leaves the GPU after ten minutes without use. If another model needs
the room, the one used longest ago leaves sooner.

Adding more recording pairs lets you keep many narrators on one Base model. Each
trained checkpoint takes about 4 GB while it is in use. A cast with more trained voices
than fit still works, with a pause each time one is swapped in. Previously prepared audiobooks
keep the voice chosen when they were made. Start a new playback session to hear a
changed voice in an unprepared book.

## Design a voice

[Qwen’s Voice Design then Clone workflow](https://github.com/QwenLM/Qwen3-TTS#voice-design-then-clone)
starts with a description. Save one take as a reference so the same voice can narrate
new passages. Generating a fresh design for every paragraph can change the speaker.

1. Finish `mise run setup-qwen`. Run `mise run setup-voice-design` once to download
   the pinned 1.7B VoiceDesign weights (about 4.5 GB). This step is optional for readers
   who already have a recording.
2. Stop `./start.sh` with **Ctrl+C** to free GPU memory. From the repository run
   `mise run voice-design`. Open [the local GUI](http://127.0.0.1:8000) on the
   same computer. It runs separately from Readhouse and only listens on loopback.
3. Enter a complete sentence or two under **Text**. For example, “The lighthouse stood
   at the end of a narrow path. By the time we reached it, the whole sky had turned to gold.”
4. Set **Language** and write a separate **Voice Design Instruction**. Try “A warm,
   low English voice, unhurried and gently curious. Tell a story to one listener with
   natural changes in pitch and clear, soft consonants.”
5. Select **Generate**. Listen for complete words, clean pauses and consistent delivery.
   Download a clean take from **Output Audio**. Save it as `River.wav` beside `River.txt`
   in the **Voices** folder from `mise run qwen-paths`. The text file contains only
   the words you hear. Use a different name for each narrator.
6. Stop the demo with **Ctrl+C**, restart `./start.sh` and choose **Settings → Qwen3-TTS
   → Refresh voices**. Pick **Cloned voices → River** and **Hear this voice**. Save
   it after listening to the preview. Readhouse uses Base for the book, so the demo
   can stay closed.

See [Voice recordings](#voice-recordings) for naming, audio length and transcript limits.

## Trained voices

To add a fine-tuned Qwen3-TTS 12Hz 1.7B CustomVoice checkpoint, open the **Models**
folder printed by `mise run qwen-paths`. Put a complete, trusted checkpoint in a
subfolder such as `trained/Cedar/`. That folder should contain `config.json`,
`model.safetensors`, the tokenizer files and the `speech_tokenizer/` directory.
Use a single-speaker model. The service reads its speaker ID from the checkpoint.

The directory name appears as both the voice and the model. Use 1–64 letters or
digits with optional hyphens or underscores after the first character. The names
`Base` and `CustomVoice` are reserved. You can install more models than fit on the GPU.

Restart Qwen, refresh voices in **Settings**, then choose **Trained voices → Cedar**.
Use **Hear this voice** before saving. Replacing a checkpoint changes its audio
cache key. Existing prepared books retain their recordings.

## Full cast

A full cast is experimental. Readhouse finds the dialogue by its double quotation marks.
[ModernBookNLP](https://github.com/gasmichel/ModernBookNLP_QA) then works out who says each
line, once per book.

1. Run `mise run setup-cast` after `mise run setup-qwen`. It downloads about 4.6 GB of
   models plus Python packages and takes about 12 GB of disk. Restart Qwen3-TTS.
2. In **Settings → Voice → Who reads**, choose **Full cast** and a **Dialogue voice**. Save.
3. Open a book, then **Contents → Choose the cast → Find the characters**. A novel takes a
   minute or two and needs about 5 GB of free GPU memory while it runs. New passages
   take longer meanwhile. The models are unloaded as soon as it finishes.
4. Give the main characters a voice. Each choice is saved at once and applies to new passages.
   If one person is listed under two names, give both the same voice.

Expect mistakes. On three labelled novels, with voices for the six characters who speak most,
2–10% of lines were read in another character's voice and 12–20% of all lines belonged to one
of those six but fell back to the dialogue voice. First-person narrators and long exchanges
without "she said" are the hardest. Lines cannot be corrected one by one.

Books with single quotation marks, or dialogue set off by dashes, are read by the narrator.
An audiobook keeps the voices it was made with until you make it again.

## Voice recordings

**Built-in voices** use [CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice).
Try a short reading direction such as “Use an even pace and a gentle, conversational tone.”
Preview the same passage across voices before saving. Under **Advanced**, reset temperature
and repetition penalty to use the model defaults.

**Cloned voices** use [Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base).
One recording and its matching transcript create a reusable voice prompt. No fine-tuning
or upload is needed. Base draws its delivery from the recording, so the style field is
hidden for a clone.

1. Choose a recording you have permission to use. Pick one speaker in a quiet room, at
   a steady level, with the tone and pacing you want. Avoid background music, reverb,
   noise processing artifacts, clipped words and overlapping speech.
2. Start with a complete sentence of about 5–12 seconds. Readhouse accepts **1–30 seconds**
   of non-silent WAV audio. Renaming an MP3 to `.wav` does not convert it.
3. Put the pair directly in the **Voices** directory printed by `mise run qwen-paths`.
   Match the names exactly, including case. Use lowercase `.wav` and `.txt` extensions.
   The shared name must start with an ASCII letter or digit and may contain up to 64
   letters, digits, underscores or hyphens.

```text
voices/
  River.wav
  River.txt
```

4. Put only the exact spoken words in the UTF-8 text file, including repeated words.
   Use natural punctuation and omit timestamps and speaker labels. The transcript
   must contain 1–1,000 characters after trimming whitespace.
5. Restart Qwen, choose **Settings → Qwen3-TTS → Refresh voices**, then select **River**
   under **Cloned voices**. Choose the language of the book, preview and save.

The service reads the folder at startup. A missing transcript or invalid recording can
prevent startup. Move an incomplete pair out of the folder while you correct it.

## Reader configuration

For a new checkout, copy [`.env.example`](../.env.example) to `.env` in the repository root.
Keep `.env` private. The production reader reads it at startup. Exported environment
variables take precedence. The Qwen launcher uses the shell variables described above.

| Variable | Default without an override | Meaning |
| --- | --- | --- |
| `HOST` | `127.0.0.1` with `./start.sh` | Production reader address. Bare `mise run start` defaults to `0.0.0.0` without a setting. |
| `PORT` | `3000` | Production reader port |
| `ACCESS_PASSCODE` | Unset | Require a passcode on all devices. Use a long, unique value of at least six characters. |
| `QWEN_URL` | `http://127.0.0.1:8890` | Origin of the private speech service |
| `DATA_DIR` | `data` | Reader storage. Relative paths start at the reader’s working directory. |
| `AUDIO_FORMAT` | `auto` | Use AAC if FFmpeg is available. Set `original` for WAV. |
| `AUDIO_CACHE_MAX_MB` | `2048` | Unpinned server audio budget, from 64 to 1,000,000 MiB |
| `UPLOAD_MAX_MB` | `64` | Maximum book upload, from 1 to 1,024 MiB |

## Use an existing speech service

If you already have a server implementing the [Readhouse Qwen3 API](qwen-api.md), install
the reader only. Run the [first install](../README.md#first-install) steps through creation
of `.env`. Set `QWEN_URL` to the server origin without a path or a `/v1` suffix. Then run
`mise run build` and `mise run start`. The browser only needs the reader address.

The stock Qwen demo and generic OpenAI speech endpoints use different request formats.
For a separate GPU host, keep the service private. One option is an SSH tunnel from the
reader machine. Replace `user@gpu-host` with your own SSH destination and keep the tunnel
open while reading.

```bash
ssh -N -L 127.0.0.1:8890:127.0.0.1:8890 user@gpu-host
```

With that tunnel the reader can use the default `QWEN_URL`. Books remain in the reader’s
library, but the text of each requested passage and its voice settings go to the speech
machine. Use a server you trust.

## Listen on a phone

Start both services and set `ACCESS_PASSCODE` in the reader’s private `.env` before
allowing other devices to connect. The speech service has no authentication. Keep its
port on loopback and expose only the reader to your own devices.

### Development over Wi-Fi or Tailscale

Run `./start.sh --dev` and open the **Network** URL Vite prints for your computer’s
Wi-Fi address on the same network, or its Tailscale address when both devices are
connected to Tailscale. The port is usually `5173`. No separate proxy is needed.

Dev mode listens on all IPv4 interfaces by default, so use it only on trusted networks.
The `HOST` and `PORT` entries in `.env` apply to production. Qwen stays on loopback.

### Private HTTPS with Tailscale

Keep `HOST=127.0.0.1`. With [Tailscale](https://tailscale.com) running on both devices,
run [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve) in
another terminal on the reader machine.

```bash
tailscale serve --bg 3000
```

Open the HTTPS URL it prints on your phone. For offline listening, save a chapter from
**Contents** while connected, then try playing it in airplane mode. Use **Add to Home
Screen** to install the web app.

### Background listening on iPhone

Install FFmpeg on the computer running the reader and restart Readhouse. Open
the installed app, start **Play** and wait for speech before switching apps or
locking the screen. Keep the server awake and the phone connected.

For an online Home Screen session with native [HTTP Live Streaming](https://developer.apple.com/streaming/)
support, the phone requests one continuous stream. Its media requests let the server
generate more speech across chapter boundaries while page scripts are suspended.
The highlight catches up when you reopen the reader. The stream uses the usual
audio cache. It does not save a second audiobook on disk.

Safari tabs, offline chapters and devices without the required streaming support
play individual passages. If the installed app reports that continuous audio is
unavailable, check `ffmpeg -version` in the reader's environment and try Safari
while troubleshooting. See the [device checklist](device-checklist.md#installed-app).

### Trusted local network

For access on a trusted LAN, set `HOST=0.0.0.0` in `.env` and restart the reader.
Open `http://<reader-lan-address>:3000` on the phone. Plain HTTP leaves traffic
unencrypted and limits offline features on phones. Prefer private HTTPS when possible.
Do not forward either service’s port to the public internet.

## Storage and backups

| Audio | Where it lives | How to manage it |
| --- | --- | --- |
| Preview | Transient response | Nothing to clean up |
| Ordinary generated passages | `DATA_DIR/audio/` | Least recently used passages are evicted as new audio exceeds the cache budget. |
| Prepared audiobooks | Pinned in the same folder | **Contents → Forget** makes the audio eligible for eviction. Pinned audio is outside the budget. |
| Saved chapters | Browser storage on that device | **Settings → Playback → Remove offline copies** |

**Make the audiobook** lets the reader play a book with the speech service stopped.
The reader must still be reachable unless you saved the chapters on the device.
Changing the recording, transcript or model revision changes the voice’s cache identity.
If preparation pauses after a change, restore the original files and restart Qwen to
continue, or forget the previous preparation and start again.

To back up the library, stop the reader and copy the entire `DATA_DIR`, including
`readhouse.db`, `audio/` and `secret.key` if present. Back up `.env` and voice
recording pairs separately and keep all copies private. To restore, stop the services,
restore those files to their configured locations and restart both services. The
installation’s Python environment and standard model downloads can be recreated
with `mise run setup-qwen`. Run `mise run setup-voice-design` again if you use the
design demo. Back up any custom trained checkpoints separately.

## Updates

Stop both services and back up your files first. For a checkout based on the current
published history, run these commands in the repository.

```bash
git pull --ff-only
mise install
mise x -- pnpm install --frozen-lockfile
mise run setup-qwen
mise run build
./start.sh
```

If the checkout predates a repository history reset, clone into a **new folder** and
follow the first-install steps. Keep the old checkout until you have restored and checked
your library. Point `DATA_DIR` at your existing data or copy the backed-up folder.
Run only one reader process against a database at a time.

For libraries from older speech engines, Readhouse keeps the books, progress, compatible
language and passage length. New speech defaults to Ryan. Earlier model checkpoints
cannot be loaded by Qwen. Complete pinned recordings can still play from the original
audio files. Use **Make it again** to replace an old recording or finish an incomplete one.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| `mise` or `uv` is missing | Follow the installation links above, reopen your terminal and check the command is on `PATH`. |
| No Qwen environment or cached model found | Check `mise run qwen-paths` and any overrides. Run `mise run setup-qwen` in the same environment as the service. |
| GPU unavailable or out of memory | Check `nvidia-smi` and close other programs that use the GPU. A book with one narrator needs about 6 GB free. Each more trained voice, cloned voices together and built-in voices together add about 4 GB. |
| Connection failed | Check the Qwen terminal for startup errors, test `/v1/voices` and match `QWEN_URL` to the speech port. Then choose **Retry connection**. |
| A voice is missing | Check filename case, extensions, WAV duration and transcript. Restart Qwen before selecting **Refresh voices**. |
| Playback stalls | Try shorter passages for faster starts or increase **Prepare ahead** in **Settings → Playback**. For slower hardware, prepare the whole audiobook first. |
| No offline option | Use HTTPS on the phone and save a chapter before disconnecting. |
