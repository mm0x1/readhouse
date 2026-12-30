#!/usr/bin/env bash
# The installer, service and tests must agree on the location of the Python environment.
set -euo pipefail
here="$(cd -- "$(dirname -- "$0")" && pwd)"
data="${XDG_DATA_HOME:-$HOME/.local/share}"
if [[ "$data" != /* ]]; then data="$HOME/.local/share"; fi
export READHOUSE_QWEN_HOME="${READHOUSE_QWEN_HOME:-$data/readhouse/qwen3}"
export QWEN_VOICES_DIR="${QWEN_VOICES_DIR:-$READHOUSE_QWEN_HOME/voices}"
if [[ "$READHOUSE_QWEN_HOME" != /* || "$QWEN_VOICES_DIR" != /* ]]; then
    echo "READHOUSE_QWEN_HOME and QWEN_VOICES_DIR must be absolute paths." >&2
    exit 2
fi
python="$READHOUSE_QWEN_HOME/.venv/bin/python"

# Speaker detection for a full cast is optional and has its own environment.
cast="$READHOUSE_QWEN_HOME/cast"
cast_source=https://github.com/gasmichel/ModernBookNLP_QA
cast_revision=84f1f34f6f0ec7c6e9c558b4371e61ea2354d95b

case "${1:-}" in
    paths)
        printf 'Installation: %s\nModels: %s/models\nVoices: %s\nPython: %s\n' \
            "$READHOUSE_QWEN_HOME" "$READHOUSE_QWEN_HOME" "$QWEN_VOICES_DIR" "$python"
        exit 0
        ;;
    start|test|setup-voice-design|voice-design)
        if [[ ! -x "$python" ]]; then
            echo "No Qwen environment at $READHOUSE_QWEN_HOME. Run mise run setup-qwen first." >&2
            exit 1
        fi
        if [[ "$1" == test ]]; then
            exec "$python" -m unittest discover -s "$here" -v
        fi
        if [[ "$1" == setup-voice-design ]]; then
            export HF_HUB_DISABLE_XET=1 HF_HUB_DOWNLOAD_TIMEOUT=600
            exec "$python" "$here/models.py" --voice-design --download
        fi
        if [[ "$1" == voice-design ]]; then
            export HF_HUB_OFFLINE=1 GRADIO_ANALYTICS_ENABLED=False GRADIO_SHARE=False
            checkpoint="$("$python" "$here/models.py" --voice-design)"
            exec "$python" -m qwen_tts.cli.demo "$checkpoint" \
                --ip 127.0.0.1 --port 8000 --no-flash-attn --concurrency 1
        fi
        exec "$python" "$here/server.py"
        ;;
    setup|setup-cast) ;;
    *) echo "Usage: bash qwen/manage.sh {setup|setup-cast|start|test|paths|setup-voice-design|voice-design}" >&2; exit 2 ;;
esac

# The regular setup installs only the models used by the reader.
if ! command -v uv >/dev/null 2>&1; then
    echo "Install uv first: https://docs.astral.sh/uv/getting-started/installation/" >&2
    exit 1
fi
mkdir -p "$READHOUSE_QWEN_HOME" "$QWEN_VOICES_DIR"
if [[ "$1" == setup-cast ]]; then
    export UV_HTTP_TIMEOUT=600
    if [[ ! -d "$cast/source/.git" ]]; then git clone --quiet --no-checkout "$cast_source" "$cast/source"; fi
    git -C "$cast/source" checkout --quiet "$cast_revision"
    # server.py offers a full cast once this Python exists, so it is moved into place last.
    environment="$cast/.venv"
    if [[ ! -x "$environment/bin/python" ]]; then
        environment="$cast/.venv-new"
        uv venv --clear --relocatable --python 3.12 "$environment"
        uv pip install --python "$environment/bin/python" torch==2.10.0 --index-url https://download.pytorch.org/whl/cu128
        uv pip install --python "$environment/bin/python" transformers==4.57.6 spacy==3.8.14 torch-geometric==2.8.0 \
            huggingface-hub==0.36.2 safetensors networkx pandas numpy 'setuptools<81' \
            https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl
    fi
    # Files already there are kept, so running this again completes an interrupted setup.
    HOME="$cast" HF_HOME="$cast/hf" "$environment/bin/python" "$here/cast.py" --download
    if [[ "$environment" != "$cast/.venv" ]]; then mv "$environment" "$cast/.venv"; fi
    echo "Full cast is ready. Restart Qwen3-TTS, then scan a book from its Contents."
    exit 0
fi
export UV_HTTP_TIMEOUT=600 UV_CONCURRENT_DOWNLOADS=3
if [[ ! -x "$python" ]]; then
    uv venv --python 3.12 "$READHOUSE_QWEN_HOME/.venv"
fi
uv pip install --python "$python" torch==2.10.0 torchaudio==2.10.0 --index-url https://download.pytorch.org/whl/cu128
uv pip install --python "$python" qwen-tts==0.1.1 fastapi==0.170.1 uvicorn==0.58.0 \
    huggingface-hub==0.36.2 soundfile==0.14.0 pydantic==2.14.4
HF_HUB_DISABLE_XET=1 HF_HUB_DOWNLOAD_TIMEOUT=600 "$python" "$here/models.py" --download
