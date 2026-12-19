#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="${ROOT_DIR}/app"

if [[ ! -f "${APP_DIR}/packages/server/dist/server.mjs" ]]; then
  echo "[Tedcub] Missing embedded server bundle. Please re-extract the release archive." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "[Tedcub] Node.js 22.19+ is required, but 'node' was not found in PATH." >&2
  exit 1
fi

if ! node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 19) ? 0 : 1)'; then
  echo "[Tedcub] Node.js 22.19+ is required; found $(node --version)." >&2
  exit 1
fi

PORT="${PORT:-3789}"
export PORT
export TEDCUB_DATA_DIR="${TEDCUB_DATA_DIR:-${XDG_DATA_HOME:-${HOME}/.local/share}/tedcub/data}"
mkdir -p "${TEDCUB_DATA_DIR}"

URL="http://127.0.0.1:${PORT}/"
echo "[Tedcub] Starting local core server at ${URL}"
echo "[Tedcub] User data directory: ${TEDCUB_DATA_DIR}"
echo "[Tedcub] Press Ctrl+C to stop."

# Open the browser only after the local core responds. Headless/SSH launches simply skip this.
if [[ "${TEDCUB_NO_OPEN:-0}" != "1" ]] && command -v xdg-open >/dev/null 2>&1; then
  (
    for _ in $(seq 1 60); do
      if node -e 'require("node:http").get(process.argv[1], (r) => { r.resume(); process.exit(r.statusCode === 200 ? 0 : 1); }).on("error", () => process.exit(1));' "${URL}api/health" >/dev/null 2>&1; then
        xdg-open "${URL}" >/dev/null 2>&1 || true
        exit 0
      fi
      sleep 0.5
    done
  ) &
fi

cd "${APP_DIR}"
exec node packages/server/dist/server.mjs
