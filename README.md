# Readhouse

Readhouse is a self-hosted ebook reader that reads aloud with
[Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS). Add an EPUB, a plain text file, or a
pasted chapter. Press **Play** to start listening while Readhouse prepares the next few
passages. Pick up where you left off on another device.

[Install and run](#install-and-run) · [Add a voice](#use-your-own-voice) · [Design a voice](#design-a-voice) ·
[Listen on a phone](docs/setup.md#listen-on-a-phone) · [Troubleshooting](docs/setup.md#troubleshooting)

<p>
  <img src="docs/screenshots/phone-library.png" width="260" alt="Library with a book to continue and a shelf of other titles">
  <img src="docs/screenshots/phone-reader.png" width="260" alt="Pride and Prejudice with the spoken passage highlighted">
  <img src="docs/screenshots/phone-find.png" width="260" alt="Search results in Contents with the matching words underlined">
</p>

## What you can do

- Read DRM-free EPUBs, text files and Archive of Our Own (AO3) downloads. Search the book
  from **Contents** or tap a paragraph to listen from there.
- Preview nine built-in voices, clone a voice from a recording and transcript, or
  [design a narrator from a description](#design-a-voice). All use Qwen3-TTS.
- Read dialogue in a second voice, or give each character their own. Both are
  [experimental](#more-than-one-voice).
- Adjust playback speed, set a sleep timer and follow the highlighted passage. Reading
  preferences stay on each device. Books, progress and voice settings are shared.
- Prepare an entire audiobook on the server or save individual chapters to a phone for
  offline listening.

When both services run on the same computer, speech generation stays local. No cloud TTS
account is required. Access from a phone still requires a connection to the reader unless
you have saved the chapter for offline listening.

![Desktop reader with the chapter list beside the current passage](docs/screenshots/desktop-reader.png)

## Install and run

**Model weights are downloaded during setup.** A regular Git clone contains the reader,
the speech service and their setup scripts. You can start with the built-in voices
without supplying a recording or training a model.

The bundled speech service targets **Linux with a CUDA-capable NVIDIA GPU**, BF16 support
and a driver compatible with [PyTorch’s CUDA 12.8 build](https://pytorch.org/get-started/previous-versions/).
Install Git, Bash, [mise](https://mise.jdx.dev/getting-started.html) and
[uv](https://docs.astral.sh/uv/getting-started/installation/). Check that
`nvidia-smi` can see your GPU. Install [FFmpeg](https://ffmpeg.org/download.html)
on the reader computer for smaller AAC files, continuous streaming in the iPhone
Home Screen app and KOReader PCM output. Without FFmpeg the reader plays WAV files.

If you already have a compatible speech service, follow the
[reader-only instructions](docs/setup.md#use-an-existing-speech-service).

### First install

Run these commands in a terminal. Review [mise.toml](mise.toml) before trusting it.
If you already cloned Readhouse, start at `mise trust` inside the repository.

```bash
git clone https://github.com/mm0x1/readhouse.git
cd readhouse
mise trust
mise install
mise x -- pnpm install --frozen-lockfile
test -f .env || cp .env.example .env
mise run setup-qwen
mise run qwen-paths
```

`mise install` supplies Node.js and pnpm. `setup-qwen` uses uv to create a Python
3.12 environment, installs the CUDA build of PyTorch and downloads **CustomVoice**
and **Base** from Hugging Face. Allow about **9.1 GB for those weights** plus space
for dependencies and caches. The last command prints the local installation, model
and voice directories. The [location guide](docs/setup.md#locations-and-overrides)
explains how to choose a different drive before setup.

Only [designing a voice from text](#design-a-voice) needs the separate **VoiceDesign**
download (about 4.5 GB). For an existing installation, see [Updates](docs/setup.md#updates).

### Start or restart

From the Readhouse folder, start the reader and local Qwen3-TTS together. The first
launch builds the reader. Leave this terminal running.

```bash
./start.sh
```

Qwen may print `SoX could not be found` or `flash-attn is not installed` during
startup. Both are optional for Readhouse. Wait for `Application startup complete`,
then check the connection and play a sample.

1. Open [Settings](http://127.0.0.1:3000/settings). Check **Qwen3-TTS → Connected**.
   If the models are still loading, choose **Retry connection** once startup finishes.
2. Select a voice and language. Try **Hear this voice**, then **Save voice** if you made
   changes. Ryan and English are the defaults.
3. Open the [Library](http://127.0.0.1:3000/), choose **Add a book** and paste a short
   paragraph. Open the book and press **Play**.

Press **Ctrl+C** in the terminal to stop both services. Run `./start.sh` again to restart.
The production reader defaults to this computer only. See the
[network guide](docs/setup.md#listen-on-a-phone) to use another device.

In a book, choose **Enter fullscreen** or press **F** to hide navigation. Use the
exit icon, **F** or **Esc** to return. Browsers that restrict fullscreen keep their
own controls. The reading position and audio stay in place.

## Use your own voice

Run this from the repository to find the installation, model cache, voices folder and
Python interpreter on your system. It works before setup as well.

```bash
mise run qwen-paths
```

1. In the folder labelled **Voices**, put a recording and matching UTF-8 transcript, for
   example `River.wav` and `River.txt`. Use a speaker you have permission to clone.
2. Choose a clean, complete sentence with one speaker and no music. Start with 5–12 seconds.
   Write exactly what was said, including repetitions, with natural punctuation.
3. Restart the speech service, choose **Refresh voices** in Settings and select **River**
   under **Cloned voices**. Preview it and save.

For a fine-tuned checkpoint, see [Trained voices](docs/setup.md#trained-voices).
Choose it under **Trained voices** in the same voice picker.

Readhouse shows the model below **Voice** and selects it automatically. Built-in
voices use **CustomVoice** and accept optional reading directions. Cloned voices
share **Base**, each with its own recording and transcript. See
[voice requirements and examples](docs/setup.md#voice-recordings) for accepted formats,
names and troubleshooting.

![Voice settings with the Ryan preset and a sample reading direction](docs/screenshots/desktop-voice.png)

### Compare voices for a story

Open **Settings → Voice → Compare voices**, or use **Compare voices** on a book’s
Cast page. Enter a line from the story (up to 300 characters). Tap a name to hear
one voice or **Play all** to listen in order. **Added voices** includes your cloned
and trained voices. **All voices** also includes the built-in speakers.

Tap a star to save a favorite across devices. Choose **Favorites** to hear just
your shortlist. Favorites also appear first in the narrator, dialogue and cast
pickers. To change the narrator, choose a voice in Settings and select **Save voice**.
Listening and starring leave your current narrator alone. The panel keeps samples
in memory for replay until you edit the sentence or close it.

### More than one voice

**Settings → Voice → Who reads** has two experimental modes besides the usual single voice:

- **Narrator and dialogue** reads everything in double quotation marks in a second voice.
- **Full cast** works out who says each line, so you can give the main characters their own
  voices. It needs one more install, `mise run setup-cast`, and it makes mistakes. See
  [Full cast](docs/setup.md#full-cast) for how well it does and how to set it up.

### Design a voice

You can make a new narrator without a recording. After `mise run setup-qwen`,
stop Readhouse with **Ctrl+C** to free GPU memory. Run these commands from the
repository on the speech computer. The first downloads the optional model once.

```bash
mise run setup-voice-design
mise run voice-design
```

Open [Qwen’s local demo](http://127.0.0.1:8000). Enter the words to speak under
**Text** and describe the voice under **Voice Design Instruction**. Choose **Generate**
and download a take you like. Save it with its transcript as a [cloned voice](#use-your-own-voice).
Stop the demo with **Ctrl+C** and run `./start.sh` again. See the
[step-by-step guide](docs/setup.md#design-a-voice) for a sample prompt.

## Guides

- [Setup, configuration, storage, backups and updates](docs/setup.md)
- [Readhouse Qwen3-TTS API](docs/qwen-api.md)
- [Manual device checks](docs/device-checklist.md)
- [Design system](DESIGN.md)

## Development

Run `./start.sh --dev` for hot reload with local Qwen3-TTS. On your phone, open the
**Network** URL Vite prints for Wi-Fi or Tailscale (usually port `5173`). Dev mode
listens on all IPv4 interfaces by default. Use it only on trusted networks.

Run `mise run setup` to install project dependencies, the Playwright browsers and the
pre-push hook. For UI work without a GPU, run `mise run fake-qwen ::: dev` instead of the
production services. The fake serves silent WAVs on the speech port. Use **test data**
when running development servers.

| Command | Purpose |
| --- | --- |
| `mise x -- pnpm check` | Check Svelte and TypeScript |
| `mise x -- pnpm exec vitest run` | Run unit and server tests |
| `mise run test-qwen` | Test the speech API after `setup-qwen` without loading model weights |
| `mise run check` | Run the full project checks including Playwright |
| `mise run screenshots` | Recreate README images from sample books |

Visual comparisons run locally. Font rendering varies by platform, so review differences
before refreshing baselines with `mise run visual:update`. CI runs the functional browser tests.

## License

Readhouse is [MIT licensed](LICENSE). The separately downloaded
[Qwen3-TTS package](https://github.com/QwenLM/Qwen3-TTS),
[CustomVoice](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice),
[Base](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base) and
[VoiceDesign](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign) have their own licenses.
So do [ModernBookNLP](https://github.com/gasmichel/ModernBookNLP_QA) and the models it uses for a full cast.

A Motherhouse app.
