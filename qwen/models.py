"""Readhouse's local Qwen3-TTS installation and model pins."""
import os
from pathlib import Path

from huggingface_hub import snapshot_download

# qwen/manage.sh sets the same paths for setup, serving and tests.
REVISIONS = {
    "CustomVoice": "0c0e3051f131929182e2c023b9537f8b1c68adfe",
    "Base": "fd4b254389122332181a7c3db7f27e918eec64e3",
}


def model_path(name: str, *, download=False) -> str:
    return snapshot_download(
        "Qwen/Qwen3-TTS-12Hz-1.7B-" + name,
        revision=REVISIONS[name],
        cache_dir=Path(os.environ["READHOUSE_QWEN_HOME"]) / "models",
        allow_patterns=["*.json", "*.safetensors", "*.txt"],
        local_files_only=not download,
    )


if __name__ == "__main__":
    for name in REVISIONS:
        print(model_path(name, download=True))
