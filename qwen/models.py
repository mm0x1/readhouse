"""Readhouse's local Qwen3-TTS installation and model pins."""
import hashlib
import json
import os
import re
from pathlib import Path

from huggingface_hub import snapshot_download
from huggingface_hub.errors import LocalEntryNotFoundError

# qwen/manage.sh sets the same paths for setup, serving and tests.
REVISIONS = {
    "CustomVoice": "0c0e3051f131929182e2c023b9537f8b1c68adfe",
    "Base": "fd4b254389122332181a7c3db7f27e918eec64e3",
}
# Voice design is an optional, separate GUI. Never load it in the speech server.
DESIGN_REVISION = "5ecdb67327fd37bb2e042aab12ff7391903235d3"


def model_path(name: str, *, download=False) -> str:
    return snapshot_download(
        "Qwen/Qwen3-TTS-12Hz-1.7B-" + name,
        revision=DESIGN_REVISION if name == "VoiceDesign" else REVISIONS[name],
        cache_dir=Path(os.environ["READHOUSE_QWEN_HOME"]) / "models",
        allow_patterns=["*.json", "*.safetensors", "*.txt"],
        local_files_only=not download,
    )


def speakers(folder):
    """A checkpoint's type and speakers, from its settings alone."""
    config = json.loads((folder / "config.json").read_text(encoding="utf-8"))
    return config.get("tts_model_type"), sorted(name.lower() for name in config["talker_config"].get("spk_id") or {})


def assets(folder):
    """The files that shape a checkpoint's sound, the speech tokenizer and generation settings included."""
    return [path for path in sorted(folder.rglob("*"))
            if path.is_file() and path.suffix in {".json", ".safetensors", ".txt"}]


def fingerprint(folder):
    """Quick to compare, unlike a hash: tells whether the files are still the ones that were hashed."""
    files = [(path.relative_to(folder).as_posix(), path.stat()) for path in assets(folder)]
    return [(name, stat.st_ino, stat.st_size, stat.st_mtime_ns) for name, stat in files]


def trained_models():
    """Only directories installed by the operator can register a model."""
    root = Path(os.environ["READHOUSE_QWEN_HOME"]) / "models" / "trained"
    for path in sorted(root.glob("*")):
        if path.name.startswith(".") or not path.is_dir():
            continue
        if path.name in REVISIONS or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}", path.name):
            raise ValueError(f"Invalid or reserved trained model name: {path.name}")
        if not (path / "model.safetensors").is_file():
            raise ValueError(f"Missing model.safetensors for {path.name}")
        files = fingerprint(path)
        digest = hashlib.sha256()
        for asset in assets(path):
            digest.update(asset.relative_to(path).as_posix().encode() + b"\0")
            with asset.open("rb") as source:
                digest.update(hashlib.file_digest(source, "sha256").digest())
        yield path, digest.hexdigest(), files


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--voice-design", action="store_true")
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    for name in (["VoiceDesign"] if args.voice_design else REVISIONS):
        try:
            print(model_path(name, download=args.download))
        except LocalEntryNotFoundError:
            setup = "setup-voice-design" if args.voice_design else "setup-qwen"
            raise SystemExit(f"Missing {name} model. Run mise run {setup} first.") from None
