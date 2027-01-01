"""Exercise the real HTTP and audio boundary without a GPU or model downloads."""
import io
import os
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import soundfile as sf
import torch
from fastapi import HTTPException
from fastapi.testclient import TestClient

import models
import server


class FakeModel:
    def __init__(self):
        self.model = self
        self.talker = torch.nn.Identity()
        self.prompts = []
        self.requests = []

    def get_supported_speakers(self):
        return ["ryan"]

    def create_voice_clone_prompt(self, ref_audio, ref_text):
        self.prompts.append((ref_audio, ref_text))
        return "clone prompt"

    def speak(self, **kwargs):
        self.talker(torch.zeros(1))
        self.requests.append(kwargs)
        return [np.full(24000, 0.125, dtype=np.float32)], 24000

    generate_custom_voice = speak
    generate_voice_clone = speak


class ServiceTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.path = Path(directory) / "Test.wav"
        self.samples = np.full((44100, 2), 0.25)
        sf.write(self.path, self.samples, 44100)
        self.transcript = self.path.with_suffix(".txt")
        self.transcript.write_text("A short line.")
        self.enterContext(patch.dict(os.environ, QWEN_VOICES_DIR=directory, READHOUSE_QWEN_HOME=directory))
        self.models = {"CustomVoice": FakeModel(), "Base": FakeModel()}
        self.enterContext(patch.object(server, "load_model", self.models.__getitem__))
        self.client = self.enterContext(TestClient(server.app))
        response = self.client.get("/v1/voices")
        self.assertEqual(response.json()["engine"], "qwen3")
        self.profiles = {v["id"]: v for v in response.json()["voices"]}

    def request(self, name="ryan", **changes):
        profile = self.profiles[name]
        return dict(
            text="A new passage.", voice=name, model=profile["model"],
            revision=profile["revision"], language="en", instructions="",
            temperature=None, repetitionPenalty=None,
        ) | changes

    def test_preset_and_wave(self):
        body = self.request(instructions="Warm", temperature=0.8, repetitionPenalty=1.1)
        response = self.client.post("/v1/speech", json=body)
        self.assertEqual(response.headers["content-type"], "audio/wav")
        with sf.SoundFile(io.BytesIO(response.content)) as wav:
            self.assertEqual((wav.samplerate, wav.channels, wav.subtype), (24000, 1, "PCM_16"))
            self.assertEqual(wav.frames, 24000)
        self.assertEqual(self.models["CustomVoice"].requests, [dict(
            text="A new passage.", language="English", speaker="ryan", instruct="Warm",
            temperature=0.8, repetition_penalty=1.1
        )])

    def test_trained_voice_uses_its_own_checkpoint_and_revision(self):
        folder = self.path.parent / "models" / "trained" / "Cedar"
        folder.mkdir(parents=True)
        weights = folder / "model.safetensors"
        weights.write_bytes(b"first")
        trained = FakeModel()
        trained.tts_model_type = "custom_voice"
        trained.get_supported_speakers = lambda: ["reader"]
        with patch.object(server, "load_checkpoint", return_value=trained) as load:
            synth = server.Synthesizer()
            load.assert_called_once_with(str(folder))
            profile = synth.voices["trained:Cedar"]
            self.assertEqual(profile["model"], "Cedar")
            request = server.Speech(**self.request(
                voice=profile["id"], model=profile["model"], revision=profile["revision"]
            ))
            synth.generate(request, threading.Event())
            self.assertEqual(trained.requests[0]["speaker"], "reader")
            self.assertFalse(self.models["CustomVoice"].requests)
            weights.write_bytes(b"second")
            changed = server.Synthesizer()
            with self.assertRaises(HTTPException) as caught:
                changed.generate(request, threading.Event())
            self.assertEqual(caught.exception.status_code, 409)
            trained.get_supported_speakers = lambda: ["one", "two"]
            with self.assertRaisesRegex(ValueError, "single-speaker"):
                server.Synthesizer()

    def test_prompt_is_reused_and_not_exposed(self):
        model = self.models["Base"]
        for _ in range(2):
            response = self.client.post("/v1/speech", json=self.request("clone:Test"))
            self.assertEqual(response.status_code, 200)
        self.assertEqual(len(model.prompts), 1)
        (mono, rate), text = model.prompts[0]
        self.assertEqual((mono.shape, rate, text), ((44100,), 44100, "A short line."))
        self.assertEqual(model.requests[0], dict(
            text="A new passage.", language="English", voice_clone_prompt="clone prompt"
        ))
        self.assertEqual(set(self.profiles["clone:Test"]), {"id", "model", "revision"})

    def test_reference_identity_includes_sound_and_transcript(self):
        original = server.load_reference(self.path)[2]
        self.transcript.write_text("A different line.")
        changed = server.load_reference(self.path)[2]
        self.assertNotEqual(original, changed)
        sf.write(self.path, self.samples * 2, 44100)
        self.assertNotEqual(changed, server.load_reference(self.path)[2])
        self.transcript.write_text("")
        with self.assertRaises(ValueError):
            server.load_reference(self.path)

    def test_bad_requests_never_generate(self):
        for params in (dict(model="Base"), dict(revision="changed"), dict(voice="missing")):
            response = self.client.post("/v1/speech", json=self.request(**params))
            self.assertEqual(response.status_code, 409)
        for body in (self.request("clone:Test", instructions="Fast"), self.request(language="xx"),
                     self.request(text=" "), self.request(text="x" * 1001),
                     self.request(voice_path="/tmp/input.wav")):
            self.assertEqual(self.client.post("/v1/speech", json=body).status_code, 422)
        self.assertEqual(self.models["CustomVoice"].requests, [])
        self.assertEqual(self.models["Base"].requests, [])

    def test_stop_removes_hook_and_next_request_works(self):
        stop = threading.Event()
        stop.set()
        with self.assertRaises(HTTPException) as caught:
            server.app.state.synth.generate(server.Speech(**self.request()), stop)
        self.assertEqual(caught.exception.status_code, 409)
        self.assertEqual(self.client.post("/v1/speech", json=self.request()).status_code, 200)


    def install_cast(self, script):
        """Stand in for the cast environment with a small program that gets the same job."""
        python = self.path.parent / "cast" / ".venv" / "bin" / "python"
        python.parent.mkdir(parents=True)
        python.write_text(f"#!{sys.executable}\n{script}")
        python.chmod(0o755)

    def test_cast_is_optional(self):
        body = {"text": "Hello.", "quotes": []}
        self.assertEqual(self.client.post("/v1/cast", json=body).status_code, 501)

    def test_cast_runs_in_its_own_process_and_answers(self):
        self.install_cast(
            "import json, os, sys\njob = json.load(sys.stdin)\n"
            "print(json.dumps({'characters': [], 'speakers': [None] * len(job['quotes']), 'home': os.environ['HOME']}))"
        )
        response = self.client.post("/v1/cast", json={"text": '"Yes." "No."', "quotes": [[0, 6], [7, 12]]})
        self.assertEqual(response.headers["content-type"], "application/json")
        self.assertEqual(response.json()["speakers"], [None, None])
        self.assertEqual(response.json()["home"], str(self.path.parent / "cast"))

    def test_cast_reports_failure_and_checks_its_input(self):
        self.install_cast("raise SystemExit(1)")
        self.assertIn("error", self.client.post("/v1/cast", json={"text": "Hi.", "quotes": []}).json())
        for body in ({"text": "", "quotes": []}, {"text": "Hi.", "quotes": [[0, 9]]},
                     {"text": "Hi.", "quotes": [[2, 1]]}, {"text": "Hi.", "quotes": [[0]]},
                     {"text": "Hi.", "quotes": [], "path": "/tmp"}):
            self.assertEqual(self.client.post("/v1/cast", json=body).status_code, 422)


class CodecTests(unittest.TestCase):
    def load(self, folder, content):
        codec = folder / "speech_tokenizer"
        codec.mkdir(parents=True)
        (codec / "config.json").write_text("{}")
        (codec / "model.safetensors").write_bytes(content)
        speaker, sound = (torch.nn.Linear(2, 2).to(torch.bfloat16) for _ in range(2))
        model = SimpleNamespace(talker=speaker, speech_tokenizer=SimpleNamespace(model=sound))
        with patch("qwen_tts.Qwen3TTSModel.from_pretrained", return_value=SimpleNamespace(model=model)):
            return server.load_checkpoint(str(folder)).model

    def test_voices_share_one_codec_in_full_precision(self):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(patch.dict(server.codecs, clear=True))
        one, two, other = (self.load(root / name, data) for name, data in (("a", b"1"), ("b", b"1"), ("c", b"2")))
        self.assertIs(one.speech_tokenizer, two.speech_tokenizer)
        self.assertIsNot(one.speech_tokenizer, other.speech_tokenizer)
        for model in (one, two, other):
            self.assertEqual(model.speech_tokenizer.model.weight.dtype, torch.float32)
            self.assertEqual(model.talker.weight.dtype, torch.bfloat16)


class PathTests(unittest.TestCase):
    def test_voice_design_is_optional_and_offline_at_launch(self):
        self.assertNotIn("VoiceDesign", models.REVISIONS)
        with patch.dict(os.environ, READHOUSE_QWEN_HOME="/example"), \
                patch.object(models, "snapshot_download") as download:
            models.model_path("VoiceDesign")
            args = download.call_args
            self.assertEqual(args.args[0], "Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign")
            self.assertRegex(args.kwargs["revision"], r"^[a-f0-9]{40}$")
            self.assertEqual(args.kwargs["cache_dir"], Path("/example/models"))
            self.assertTrue(args.kwargs["local_files_only"])
            models.model_path("VoiceDesign", download=True)
            self.assertFalse(download.call_args.kwargs["local_files_only"])

    def paths(self, **overrides):
        # This command must work on a fresh machine with no installed service.
        script = Path(__file__).with_name("manage.sh")
        result = subprocess.run(
            ["bash", str(script), "paths"], text=True, capture_output=True, check=True,
            env={"HOME": "/example", "PATH": os.environ["PATH"], **overrides},
        )
        return dict(line.split(": ", 1) for line in result.stdout.splitlines())

    def test_default_data_home(self):
        root = "/example/.local/share/readhouse/qwen3"
        self.assertEqual(self.paths(), {
            "Installation": root, "Models": root + "/models",
            "Voices": root + "/voices", "Python": root + "/.venv/bin/python",
        })
        self.assertEqual(self.paths(XDG_DATA_HOME="relative"), self.paths())
        self.assertEqual(self.paths(XDG_DATA_HOME="/data")["Models"], "/data/readhouse/qwen3/models")

    def test_explicit_folders_take_precedence(self):
        paths = self.paths(XDG_DATA_HOME="/data", READHOUSE_QWEN_HOME="/custom root",
                           QWEN_VOICES_DIR="/my voices")
        self.assertEqual(paths["Voices"], "/my voices")
        self.assertEqual(paths["Python"], "/custom root/.venv/bin/python")
        self.assertEqual(paths["Models"], "/custom root/models")
        with self.assertRaises(subprocess.CalledProcessError):
            self.paths(READHOUSE_QWEN_HOME="relative")
