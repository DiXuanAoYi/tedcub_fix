#!/usr/bin/env bash
set -euo pipefail

# Builds the Linux x64 portable archive. Tedcub has no native Linux shell in this repository;
# the portable launcher runs the embedded Node core server and opens the full web UI locally,
# using the same browser-mode application that the Windows/macOS shells host in WebView.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
OUT_DIR="${ROOT_DIR}/dist/linux"
STAGE_NAME="Tedcub-Linux-x64"
STAGE_DIR="${OUT_DIR}/${STAGE_NAME}"
ARCHIVE="${OUT_DIR}/${STAGE_NAME}.tar.gz"

VERSION="$(node -p "require('${ROOT_DIR}/package.json').version || '0.0.1'")"
BUILD="$(node -p "require('${ROOT_DIR}/package.json').tedcubBuild || '001'")"
echo "[tedcub-linux] Packaging Tedcub v${VERSION} (build ${BUILD}) Linux x64 portable archive..."

if [[ "${TEDCUB_SKIP_BUILD:-0}" != "1" ]]; then
  npm --prefix "${ROOT_DIR}" run build:web
  npm --prefix "${ROOT_DIR}" run build:server
fi

for required in \
  "${ROOT_DIR}/packages/server/dist/server.mjs" \
  "${ROOT_DIR}/packages/web-chat/dist/index.html" \
  "${ROOT_DIR}/vendor/sop-md/sop_md/core/engine.py" \
  "${ROOT_DIR}/scripts/detach.mjs" \
  "${SCRIPT_DIR}/Start-Tedcub.sh"; do
  if [[ ! -f "${required}" ]]; then
    echo "[tedcub-linux] Missing required build input: ${required}" >&2
    exit 1
  fi
done

rm -rf "${STAGE_DIR}"
mkdir -p "${STAGE_DIR}/app/packages/server/dist" \
  "${STAGE_DIR}/app/packages/web-chat/dist" \
  "${STAGE_DIR}/app/vendor" \
  "${STAGE_DIR}/app/scripts"

cp "${ROOT_DIR}/packages/server/dist/server.mjs" "${STAGE_DIR}/app/packages/server/dist/server.mjs"
cp -a "${ROOT_DIR}/packages/web-chat/dist/." "${STAGE_DIR}/app/packages/web-chat/dist/"
cp -a "${ROOT_DIR}/vendor/sop-md" "${STAGE_DIR}/app/vendor/sop-md"
cp -a "${ROOT_DIR}/skills" "${STAGE_DIR}/app/skills"
cp "${ROOT_DIR}/scripts/detach.mjs" "${STAGE_DIR}/app/scripts/detach.mjs"
install -m 755 "${SCRIPT_DIR}/Start-Tedcub.sh" "${STAGE_DIR}/Start-Tedcub.sh"
install -m 755 "${SCRIPT_DIR}/Install-Desktop-Shortcut.sh" "${STAGE_DIR}/Install-Desktop-Shortcut.sh"
cp "${ROOT_DIR}/LICENSE" "${STAGE_DIR}/LICENSE"
cp "${ROOT_DIR}/THIRD_PARTY_NOTICES.md" "${STAGE_DIR}/THIRD_PARTY_NOTICES.md"
if [[ -f "${ROOT_DIR}/docs/assets/tedcub-icon.png" ]]; then
  cp "${ROOT_DIR}/docs/assets/tedcub-icon.png" "${STAGE_DIR}/tedcub.png"
fi

# Lean production-only runtime package: keep the exact root/server runtime dependency versions,
# never shipping dev toolchains or workspace-only packages in the portable archive.
EMBED_DIR="${STAGE_DIR}/app" ROOT_DIR="${ROOT_DIR}" node <<'NODE'
const fs = require("node:fs");
const path = require("node:path");
const rootDir = process.env.ROOT_DIR;
const embedDir = process.env.EMBED_DIR;
const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
const serverPkg = JSON.parse(fs.readFileSync(path.join(rootDir, "packages/server/package.json"), "utf8"));
const runtimeDeps = {};
for (const [name, version] of Object.entries(rootPkg.dependencies || {})) {
  if (!name.startsWith("@chat-sop/")) runtimeDeps[name] = version;
}
for (const [name, version] of Object.entries(serverPkg.dependencies || {})) {
  if (!name.startsWith("@chat-sop/")) runtimeDeps[name] = version;
}
const embedded = {
  name: "tedcub",
  version: rootPkg.version || "0.0.1",
  tedcubBuild: rootPkg.tedcubBuild || "001",
  private: true,
  type: "module",
  dependencies: runtimeDeps,
};
fs.writeFileSync(path.join(embedDir, "package.json"), `${JSON.stringify(embedded, null, 2)}\n`, "utf8");
console.log(`[tedcub-linux] Embedded runtime dependencies: ${Object.keys(runtimeDeps).join(", ")}`);
NODE

echo "[tedcub-linux] Installing lean Linux production runtime dependencies..."
(cd "${STAGE_DIR}/app" && npm install --omit=dev --no-audit --no-fund --no-package-lock)

# Strip caches / metadata that should never ship in a release archive.
find "${STAGE_DIR}" -type d -name "__pycache__" -prune -exec rm -rf {} + 2>/dev/null || true
find "${STAGE_DIR}" -type f \( -name "*.pyc" -o -name "*.pyo" -o -name ".DS_Store" \) -delete 2>/dev/null || true

cat > "${STAGE_DIR}/README.txt" <<EOF
Tedcub v${VERSION} (${BUILD}) - Linux x64 Portable
=================================================

Quick Start:
1. Ensure Node.js 22.19+ is installed (https://nodejs.org/).
2. Run: ./Start-Tedcub.sh
3. The local UI opens at http://127.0.0.1:3789/ in your default browser.

This is the Linux browser-mode portable build. The full web UI and local core server are
embedded; Windows/macOS additionally have native WebView shells. Linux users can add a
desktop launcher with: ./Install-Desktop-Shortcut.sh

Useful environment variables:
- PORT=4000                 Use another local port.
- TEDCUB_NO_OPEN=1          Do not launch a browser automatically.
- TEDCUB_DATA_DIR=/path     Store config/chat data elsewhere (default: ~/.local/share/tedcub/data,
                             or the XDG_DATA_HOME equivalent).

User data & logs:
- Default data directory: ~/.local/share/tedcub/data
- The core server runs in the foreground; press Ctrl+C to stop it.

Headless/remote machines can run with TEDCUB_NO_OPEN=1 and forward PORT to their browser.
The built-in microphone button is available in browsers on http://127.0.0.1 (secure context).
EOF

rm -f "${ARCHIVE}"
tar -C "${OUT_DIR}" -czf "${ARCHIVE}" "${STAGE_NAME}"
sha="$(sha256sum "${ARCHIVE}" | awk '{print $1}')"
size="$(stat -c%s "${ARCHIVE}")"

echo "[tedcub-linux] Packaged successfully: ${ARCHIVE}"
echo "[tedcub-linux] Size: ${size} bytes"
echo "[tedcub-linux] SHA-256: ${sha}"
echo "[tedcub-linux] Top-level: Tedcub-Linux-x64/{Start-Tedcub.sh,Install-Desktop-Shortcut.sh,README.txt,tedcub.png,app/}"
