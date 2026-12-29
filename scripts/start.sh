#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "$0")/.."

case "$*" in
	"") reader=start ;;
	--dev) reader=dev ;;
	-h | --help)
		echo "Usage: ./start.sh [--dev]"
		echo "Start Readhouse and local Qwen3-TTS. Press Ctrl+C to stop both."
		echo "Use --dev for hot reload on all IPv4 interfaces, including Wi-Fi and Tailscale."
		exit 0
		;;
	*)
		echo "Usage: ./start.sh [--dev]" >&2
		exit 2
		;;
esac

if ! command -v mise >/dev/null 2>&1; then
	echo "mise is not installed: https://mise.jdx.dev/getting-started.html" >&2
	exit 1
fi

# Reuse the installed reader on subsequent starts. Qwen setup is always explicit.
if [[ ! -x node_modules/.bin/vite ]]; then
	mise install
	mise x -- pnpm install --frozen-lockfile
fi

# Leave dev binding to the mise dev task so Vite prints the phone URLs.
if [[ "$reader" == start ]]; then
	if [[ ! -f build/index.js ]]; then
		mise run build
	fi
	# Read only the production host. Never execute .env as shell code.
	if [[ -z ${HOST:-} && -f .env ]]; then
		HOST="$(mise x -- node --env-file=.env -p 'process.env.HOST ?? ""')"
	fi
	export HOST="${HOST:-127.0.0.1}"
fi

# Pair the reader with the local service this command starts, even on a custom port.
export QWEN_URL="http://127.0.0.1:${QWEN_PORT:-8890}"
echo "Starting Readhouse and Qwen3-TTS. Press Ctrl+C to stop both."
exec mise run --jobs 2 qwen ::: "$reader"
