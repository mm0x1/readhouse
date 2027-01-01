"""Loopback Qwen3-TTS service. Only the Readhouse server talks to this process."""
import asyncio
import hashlib
import io
import os
import re
import threading
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["GRADIO_ANALYTICS_ENABLED"] = "False"

import numpy as np
import soundfile as sf
import torch
import uvicorn
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from models import REVISIONS, model_path, trained_models

LANGUAGES = {
    "auto": "Auto", "en": "English", "zh-cn": "Chinese", "de": "German",
    "es": "Spanish", "fr": "French", "it": "Italian", "ja": "Japanese",
    "ko": "Korean", "pt": "Portuguese", "ru": "Russian",
}


class Speech(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    model: str = Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$")
    voice: str = Field(min_length=1, max_length=80)
    revision: str = Field(min_length=1, max_length=100)
    text: str = Field(min_length=1, max_length=1000)
    instructions: str = Field(max_length=500)
    language: str
    temperature: float | None = Field(ge=0.1, le=1.0)
    repetitionPenalty: float | None = Field(ge=1.0, le=2.0)


class Book(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    text: str = Field(min_length=1, max_length=12_000_000)
    quotes: list[Annotated[list[int], Field(min_length=2, max_length=2)]] = Field(max_length=200_000)


codecs = {}


def load_model(name: str):
    return load_checkpoint(model_path(name))


def load_checkpoint(path: str):
    from qwen_tts import Qwen3TTSModel

    model = Qwen3TTSModel.from_pretrained(
        path, device_map="cuda:0", dtype=torch.bfloat16, attn_implementation="sdpa"
    )
    model.model.speech_tokenizer = shared_codec(Path(path) / "speech_tokenizer", model.model.speech_tokenizer)
    return model


def shared_codec(folder, codec):
    """One copy for every checkpoint that ships the same codec, in full precision.

    In bfloat16 it misreads nearly every frame of a reference recording and plays all speech back
    further from the original. Sharing it costs less memory than a small copy for each voice."""
    digest = hashlib.sha256((folder / "config.json").read_bytes())
    with (folder / "model.safetensors").open("rb") as weights:
        digest.update(hashlib.file_digest(weights, "sha256").digest())
    key = digest.hexdigest()
    if key not in codecs:
        codec.model.to(torch.float32)
        codecs[key] = codec
    return codecs[key]


def load_reference(path):
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}", path.stem):
        raise ValueError(f"Use letters, numbers, hyphens and underscores for {path.name}")
    transcript = path.with_suffix(".txt").read_text(encoding="utf-8").strip()
    if not transcript or len(transcript) > 1000:
        raise ValueError(f"Provide a matching transcript for {path.name} (1-1000 characters)")
    with sf.SoundFile(path) as source:
        if source.format != "WAV" or not 1 <= source.frames / source.samplerate <= 30:
            raise ValueError(f"Expected a 1-30 second WAV for {path.name}")
        samples = source.read(dtype="float32", always_2d=True).mean(axis=1)
        rate = source.samplerate
    if not np.isfinite(samples).all() or not samples.any():
        raise ValueError(f"Invalid or silent recording in {path.name}")
    digest = hashlib.sha256(f"{REVISIONS['Base']}:{rate}:{transcript}\0".encode())
    digest.update(samples.tobytes())
    return (samples, rate), transcript, digest.hexdigest()


class Synthesizer:
    def __init__(self):
        self.models = {"CustomVoice": load_model("CustomVoice")}
        self.voices = {
            name: {"id": name, "model": "CustomVoice", "revision": REVISIONS["CustomVoice"]}
            for name in sorted(self.models["CustomVoice"].get_supported_speakers())
        }
        self.trained_speakers = {}
        for path, revision in trained_models():
            model = load_checkpoint(str(path))
            speakers = model.get_supported_speakers() or []
            if model.model.tts_model_type != "custom_voice" or len(speakers) != 1:
                raise ValueError(f"{path.name} must be a single-speaker CustomVoice checkpoint")
            voice = "trained:" + path.name
            self.models[path.name] = model
            self.trained_speakers[voice] = speakers[0]
            self.voices[voice] = {"id": voice, "model": path.name, "revision": revision}
        self.prompts = {}
        voices = Path(os.environ["QWEN_VOICES_DIR"])
        if not voices.is_dir():
            raise ValueError(f"Missing voice directory: {voices}. Check QWEN_VOICES_DIR or run setup.")
        for path in sorted(voices.glob("*.wav")):
            audio, transcript, revision = load_reference(path)
            if "Base" not in self.models:
                self.models["Base"] = load_model("Base")
            voice = "clone:" + path.stem
            self.prompts[voice] = self.models["Base"].create_voice_clone_prompt(
                ref_audio=audio, ref_text=transcript
            )
            self.voices[voice] = {"id": voice, "model": "Base", "revision": revision}

    def generate(self, data: Speech, cancelled: threading.Event) -> bytes:
        profile = self.voices.get(data.voice)
        if not profile or profile["model"] != data.model or profile["revision"] != data.revision:
            raise HTTPException(409, "Voice or model changed")
        if data.language not in LANGUAGES or not data.text.strip():
            raise HTTPException(422, "Unsupported language or empty text")
        if data.model != "CustomVoice" and data.instructions:
            raise HTTPException(422, "Instructions require CustomVoice")
        options = dict(text=data.text, language=LANGUAGES[data.language])
        if data.temperature is not None:
            options["temperature"] = data.temperature
        if data.repetitionPenalty is not None:
            options["repetition_penalty"] = data.repetitionPenalty

        # qwen-tts 0.1.1 builds its own generation kwargs and ignores stopping_criteria.
        # Check at each talker step so a disconnected request never returns partial speech.
        def check_cancelled(module, inputs):
            if cancelled.is_set():
                raise HTTPException(409, "Cancelled")

        model = self.models[profile["model"]]
        hook = model.model.talker.register_forward_pre_hook(check_cancelled)
        try:
            if data.model == "Base":
                waves, rate = model.generate_voice_clone(
                    voice_clone_prompt=self.prompts[data.voice], **options
                )
            else:
                waves, rate = model.generate_custom_voice(
                    speaker=self.trained_speakers.get(data.voice, data.voice),
                    instruct=data.instructions, **options
                )
        finally:
            hook.remove()
        samples = np.asarray(waves[0])
        if (rate != 24000 or samples.ndim != 1 or not 0 < len(samples) <= rate * 360
                or not np.isfinite(samples).all() or not samples.any()):
            raise HTTPException(502, "Invalid generated waveform")
        audio = io.BytesIO()
        sf.write(audio, samples, rate, format="WAV", subtype="PCM_16")
        return audio.getvalue()


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.synth = Synthesizer()
    app.state.gpu = asyncio.Lock()
    app.state.casting = asyncio.Lock()
    yield


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None)


@app.get("/v1/voices")
async def voices():
    return {"engine": "qwen3", "voices": list(app.state.synth.voices.values())}


def cast_home():
    return Path(os.environ["READHOUSE_QWEN_HOME"]) / "cast"


def cast_python():
    return cast_home() / ".venv" / "bin" / "python"


async def scan(job: bytes):
    """Speaker detection has its own process: when it ends, its models leave the GPU."""
    home = cast_home()
    async with app.state.casting:
        process = await asyncio.create_subprocess_exec(
            str(cast_python()), str(Path(__file__).with_name("cast.py")),
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            env=os.environ | {
                "HOME": str(home), "HF_HOME": str(home / "hf"), "HF_HUB_OFFLINE": "1",
                "PYTHONPATH": str(home / "source" / "ModernBookNLP"), "TOKENIZERS_PARALLELISM": "false",
            },
        )
        work = asyncio.create_task(process.communicate(job))
        try:
            while not work.done():
                await asyncio.wait([work], timeout=5)
                # JSON allows leading spaces. They keep a long scan from looking like a dead connection.
                yield b" "
            answer, _ = await work
            yield answer if process.returncode == 0 else b'{"error": "scan failed"}'
        finally:
            work.cancel()
            if process.returncode is None:
                process.kill()
                await process.wait()


@app.post("/v1/cast")
async def cast(data: Book):
    if not cast_python().is_file():
        raise HTTPException(501, "Run mise run setup-cast")
    if any(not 0 <= start < end <= len(data.text) for start, end in data.quotes):
        raise HTTPException(422, "Quotations must lie inside the text")
    return StreamingResponse(scan(data.model_dump_json().encode()), media_type="application/json")


@app.post("/v1/speech")
async def speech(data: Speech, request: Request):
    async with app.state.gpu:
        if await request.is_disconnected():
            raise HTTPException(409, "Cancelled")
        cancelled = threading.Event()
        task = asyncio.create_task(asyncio.to_thread(app.state.synth.generate, data, cancelled))
        try:
            while not task.done():
                await asyncio.wait([task], timeout=0.2)
                if await request.is_disconnected():
                    cancelled.set()
            return Response(await task, media_type="audio/wav")
        finally:
            cancelled.set()


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("QWEN_PORT", "8890")))
