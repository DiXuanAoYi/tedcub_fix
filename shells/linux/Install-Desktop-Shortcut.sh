#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APPS_DIR="${XDG_DATA_HOME:-${HOME}/.local/share}/applications"
DESKTOP_FILE="${APPS_DIR}/tedcub.desktop"

mkdir -p "${APPS_DIR}"
chmod +x "${ROOT_DIR}/Start-Tedcub.sh"

cat > "${DESKTOP_FILE}" <<EOF
[Desktop Entry]
Type=Application
Name=Tedcub
Comment=Local-first AI desktop chat OS
Exec="${ROOT_DIR}/Start-Tedcub.sh"
Icon=${ROOT_DIR}/tedcub.png
Terminal=false
Categories=Utility;Chat;
StartupNotify=true
EOF

chmod +x "${DESKTOP_FILE}"
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "${APPS_DIR}" >/dev/null 2>&1 || true
fi

echo "[Tedcub] Installed desktop shortcut: ${DESKTOP_FILE}"
echo "[Tedcub] If your desktop does not list it immediately, log out and back in or mark it trusted."
