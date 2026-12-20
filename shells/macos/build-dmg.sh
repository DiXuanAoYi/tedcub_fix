#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROTOTYPE_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
OUT_DIR="${PROTOTYPE_DIR}/dist/macos"
APP_BUNDLE="${OUT_DIR}/Tedcub.app"
DMG_PATH="${OUT_DIR}/Tedcub-macOS.dmg"
RW_DMG_PATH="${OUT_DIR}/Tedcub-macOS-rw.dmg"
STAGE_DIR="$(mktemp -d)"
MOUNT_POINT="/Volumes/Tedcub"
VOL_NAME="Tedcub"
NOTARIZE_ONLY="${TEDCUB_NOTARIZE_ONLY:-0}"

for arg in "$@"; do
  case "${arg}" in
    --notarize-only)
      NOTARIZE_ONLY="1"
      ;;
    --help|-h)
      cat <<'USAGE'
Usage: build-dmg.sh [--notarize-only]
  --notarize-only   Skip steps 1-5 and resume notarization + stapling + 12-gate verify
                    on an existing signed dist/macos/Tedcub-macOS.dmg.
Env flags:
  TEDCUB_NOTARY_PROFILE   Keychain profile name (default auto-detects 'tedcub-notary')
  TEDCUB_NOTARY_KEY_PATH / TEDCUB_NOTARY_KEY_ID / TEDCUB_NOTARY_ISSUER
  TEDCUB_SKIP_NOTARIZE=1  Skip Apple notarization (local testing only; never distribute)
  TEDCUB_NOTARIZE_ONLY=1  Same as --notarize-only
USAGE
      exit 0
      ;;
  esac
done

cleanup() {
  if [[ -d "${MOUNT_POINT}" ]]; then
    hdiutil detach "${MOUNT_POINT}" -quiet -force >/dev/null 2>&1 || true
  fi
  rm -rf "${STAGE_DIR}" "${RW_DMG_PATH}"
}
trap cleanup EXIT

NOTARY_AUTH=()
resolve_notary_auth() {
  if [[ "${TEDCUB_SKIP_NOTARIZE:-0}" == "1" ]]; then
    return 0
  fi
  echo "[Tedcub DMG] 0/6 Preflight: checking Apple notarization credentials (fail-fast)..."
  if [[ -n "${TEDCUB_NOTARY_PROFILE:-}" ]]; then
    NOTARY_AUTH=(--keychain-profile "${TEDCUB_NOTARY_PROFILE}")
  elif [[ -n "${TEDCUB_NOTARY_KEY_PATH:-}" && -n "${TEDCUB_NOTARY_KEY_ID:-}" && -n "${TEDCUB_NOTARY_ISSUER:-}" ]]; then
    if [[ ! -f "${TEDCUB_NOTARY_KEY_PATH}" ]]; then
      echo "[Tedcub DMG] FATAL: TEDCUB_NOTARY_KEY_PATH does not exist: ${TEDCUB_NOTARY_KEY_PATH}" >&2
      exit 1
    fi
    NOTARY_AUTH=(--key "${TEDCUB_NOTARY_KEY_PATH}" --key-id "${TEDCUB_NOTARY_KEY_ID}" --issuer "${TEDCUB_NOTARY_ISSUER}")
  elif xcrun notarytool history --keychain-profile "tedcub-notary" >/dev/null 2>&1; then
    NOTARY_AUTH=(--keychain-profile "tedcub-notary")
  else
    echo "[Tedcub DMG] FATAL: Missing Apple notarization credentials (caught at step 0/6 before building)." >&2
    echo "One-time setup (recommended):" >&2
    echo "  xcrun notarytool store-credentials \"tedcub-notary\" --key <AuthKey.p8> --key-id <KEY_ID> --issuer <ISSUER_UUID>" >&2
    echo "Or pass TEDCUB_NOTARY_PROFILE / (TEDCUB_NOTARY_KEY_PATH + TEDCUB_NOTARY_KEY_ID + TEDCUB_NOTARY_ISSUER)." >&2
    exit 1
  fi
}

resolve_notary_auth

if [[ "${NOTARIZE_ONLY}" == "1" ]]; then
  if [[ ! -f "${DMG_PATH}" ]]; then
    echo "[Tedcub DMG] FATAL: --notarize-only requested, but DMG does not exist: ${DMG_PATH}" >&2
    exit 1
  fi
  echo "[Tedcub DMG] 1-5/6 Skipping build/pack (--notarize-only); resuming from existing signed DMG: ${DMG_PATH}"
else
if [[ "${TEDCUB_SKIP_SOP_CHECK:-0}" != "1" && -f "${PROTOTYPE_DIR}/scripts/sync-sop-core.mjs" ]]; then
  echo "[Tedcub DMG] 0/6 Verifying vendor/sop-md parity with upstream SOP.md core..."
  node "${PROTOTYPE_DIR}/scripts/sync-sop-core.mjs" --check
fi

if [[ "${TEDCUB_SKIP_VENDOR_CHECK:-0}" != "1" && -f "${PROTOTYPE_DIR}/scripts/sync-core-capabilities.mjs" ]]; then
  echo "[Tedcub DMG] 0/6 Verifying vendor/agentlimb & vendor/cua-driver parity..."
  node "${PROTOTYPE_DIR}/scripts/sync-core-capabilities.mjs" --check
fi

if [[ "${TEDCUB_SKIP_APP_BUILD:-0}" != "1" ]]; then
  echo "[Tedcub DMG] 1/6 Building Layer 1 web-chat production bundle..."
  npm --prefix "${PROTOTYPE_DIR}" run build:web

  echo "[Tedcub DMG] 2/6 Building standalone native macOS Tedcub.app (Developer ID signed + Hardened Runtime)..."
  TEDCUB_EMBED_SERVER=1 TEDCUB_STRIP_LOCAL_PATH=1 TEDCUB_SIGN_MODE=developer-id TEDCUB_SKIP_WEB_BUILD=1 bash "${SCRIPT_DIR}/build-app.sh"
else
  echo "[Tedcub DMG] 1-2/6 Reusing freshly built standalone Tedcub.app..."
fi

verify_sanitized_app_bundle() {
  echo "[Tedcub DMG] Autopsy gate: verifying Developer ID signature, Hardened Runtime & clean embedded bundle..."
  local sign_info
  sign_info="$(codesign -dvv "${APP_BUNDLE}" 2>&1 || true)"
  if echo "${sign_info}" | grep -q "Signature=adhoc"; then
    echo "[Tedcub DMG] FATAL: Tedcub.app is ad-hoc signed! Public DMG requires Developer ID Application + notarization." >&2
    echo "${sign_info}" >&2
    exit 1
  fi
  if ! echo "${sign_info}" | grep -q "Developer ID Application"; then
    echo "[Tedcub DMG] FATAL: Tedcub.app is NOT signed with Developer ID Application! Aborting DMG packaging." >&2
    echo "${sign_info}" >&2
    exit 1
  fi
  if echo "${sign_info}" | grep -q "Apple Development"; then
    echo "[Tedcub DMG] FATAL: Apple Development debug cert detected on public Tedcub.app! Aborting DMG packaging." >&2
    echo "${sign_info}" >&2
    exit 1
  fi
  if ! echo "${sign_info}" | grep -q "Runtime Version="; then
    echo "[Tedcub DMG] FATAL: Hardened Runtime (--options runtime) missing on Tedcub.app! Aborting DMG packaging." >&2
    echo "${sign_info}" >&2
    exit 1
  fi
  if ! echo "${sign_info}" | grep -q "Timestamp="; then
    echo "[Tedcub DMG] FATAL: Secure timestamp (--timestamp) missing on Tedcub.app! Aborting DMG packaging." >&2
    echo "${sign_info}" >&2
    exit 1
  fi

  if [[ -x /usr/libexec/PlistBuddy ]]; then
    local proto_path=""
    proto_path="$(/usr/libexec/PlistBuddy -c "Print :TedcubPrototypePath" "${APP_BUNDLE}/Contents/Info.plist" 2>/dev/null || true)"
    if [[ -n "${proto_path}" ]]; then
      echo "[Tedcub DMG] FATAL: Info.plist TedcubPrototypePath is non-empty (${proto_path})! Aborting DMG packaging." >&2
      exit 1
    fi
  fi

  # Universal Binary & Minimum macOS Version Gate:
  # Prevent shipping arm64-only or host-SDK-locked binaries (e.g., minos 27.2 showing a prohibition icon on macOS 13–15).
  local main_bin="${APP_BUNDLE}/Contents/MacOS/Tedcub"
  local expected_min_os="${TEDCUB_MACOS_MIN_VERSION:-13.0}"
  local plist_min_os=""
  if [[ -x /usr/libexec/PlistBuddy ]]; then
    plist_min_os="$(/usr/libexec/PlistBuddy -c "Print :LSMinimumSystemVersion" "${APP_BUNDLE}/Contents/Info.plist" 2>/dev/null || true)"
  fi
  if [[ -z "${plist_min_os}" || "${plist_min_os}" != "${expected_min_os}" ]]; then
    echo "[Tedcub DMG] FATAL: Info.plist LSMinimumSystemVersion='${plist_min_os}' != expected '${expected_min_os}'!" >&2
    exit 1
  fi

  local bin_archs=""
  bin_archs="$(lipo -archs "${main_bin}" 2>/dev/null || true)"
  if [[ "${bin_archs}" != *"arm64"* || "${bin_archs}" != *"x86_64"* ]]; then
    echo "[Tedcub DMG] FATAL: Tedcub executable is not a Universal binary (arm64 + x86_64)! Found archs: '${bin_archs}'" >&2
    exit 1
  fi

  for slice_arch in arm64 x86_64; do
    local slice_minos=""
    slice_minos="$(vtool -arch "${slice_arch}" -show-build "${main_bin}" 2>/dev/null | awk '/minos/ {print $2; exit}' || true)"
    if [[ -z "${slice_minos}" ]]; then
      echo "[Tedcub DMG] FATAL: Could not read LC_BUILD_VERSION minos for ${slice_arch} slice!" >&2
      exit 1
    fi
    local minos_ok=""
    minos_ok="$(node -e '
      const parse = (s) => s.split(".").map((n) => parseInt(n, 10) || 0);
      const a = parse(process.argv[1]);
      const b = parse(process.argv[2]);
      for (let i = 0; i < 3; i++) {
        if ((a[i] || 0) !== (b[i] || 0)) { console.log((a[i] || 0) < (b[i] || 0) ? "1" : "0"); process.exit(0); }
      }
      console.log("1");
    ' "${slice_minos}" "${expected_min_os}")"
    if [[ "${minos_ok}" != "1" ]]; then
      echo "[Tedcub DMG] FATAL: ${slice_arch} slice minos (${slice_minos}) exceeds macOS floor (${expected_min_os})! Users on macOS 13–15 will see a prohibition icon." >&2
      exit 1
    fi
  done

  local embed_dir="${APP_BUNDLE}/Contents/Resources/prototype"
  if [[ ! -d "${embed_dir}" ]]; then
    echo "[Tedcub DMG] FATAL: Embedded Resources/prototype missing in standalone DMG bundle!" >&2
    exit 1
  fi

  if [[ -d "${embed_dir}/node_modules" ]]; then
    local single_arch_bins=""
    while IFS= read -r -d '' bin_file; do
      local ftype
      ftype="$(file -b "${bin_file}")"
      if echo "${ftype}" | grep -q "Mach-O" && ! echo "${ftype}" | grep -q "universal binary"; then
        single_arch_bins+="${bin_file} (${ftype})"$'\n'
      fi
    done < <(find "${embed_dir}/node_modules" -type f \( -name "*.node" -o -name "*.dylib" -o -name "*.so" -o -perm +111 \) -print0)
    if [[ -n "${single_arch_bins}" ]]; then
      echo "[Tedcub DMG] FATAL: Non-universal Mach-O binary detected inside embedded node_modules (breaks Intel/Apple Silicon parity):" >&2
      echo "${single_arch_bins}" | head -n 10 >&2
      exit 1
    fi
  fi

  local bad_files
  bad_files="$(find "${embed_dir}" -name node_modules -prune -o \( -name ".env" -o \( -name ".env.*" ! -name ".env.example" \) -o -name "*.db" -o -name "*.sqlite*" -o -name "trails.log" -o -name "hot-context*.yaml" -o -name "sop-workspace.yaml" -o -name "data" -o -name "runs" -o -name ".tedcub" \) -print 2>/dev/null | head -n 10 || true)"
  if [[ -n "${bad_files}" ]]; then
    echo "[Tedcub DMG] FATAL: Private runtime/secret files detected in bundle:" >&2
    echo "${bad_files}" >&2
    exit 1
  fi

  node -e '
    const { execFileSync } = require("node:child_process");
    const fs = require("node:fs");
    const path = require("node:path");
    const embedDir = process.argv[1];
    const cuaBin = path.join(embedDir, "vendor", "cua-driver", "cua-driver");
    if (fs.existsSync(cuaBin)) {
      const ft = execFileSync("file", ["-b", cuaBin], { encoding: "utf8" }).trim();
      if (!ft.includes("Mach-O") || !ft.includes("universal binary")) {
        console.error("[Tedcub DMG] FATAL: Embedded cua-driver is not Universal Mach-O:", ft);
        process.exit(1);
      }
      const allowedCua = new Set(["runner", "Shared"]);
      const badCua = [...new Set(
        Array.from(fs.readFileSync(cuaBin).toString("latin1").matchAll(/\/Users\/([A-Za-z0-9._-]+)\//g))
          .map((m) => m[1])
          .filter((u) => !allowedCua.has(u))
      )];
      if (badCua.length > 0) {
        console.error("[Tedcub DMG] FATAL: Unexpected user path(s) in cua-driver binary:", badCua.join(", "));
        process.exit(1);
      }
    }
    const piiRe = /\/Users\/(?!(?:you|username|user|Shared)\/)[A-Za-z0-9._-]+\/|[A-Z]:\\Users\\(?!(?:you|username|user)\\)[A-Za-z0-9._-]+\\|-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:\b(?:sk-[A-Za-z0-9]{24,}|ghp_[A-Za-z0-9]{30,}|gho_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AIza[0-9A-Za-z\-_]{30,})\b)/;
    const extraRe = process.env.TEDCUB_PII_EXTRA_RE ? new RegExp(process.env.TEDCUB_PII_EXTRA_RE) : null;
    const binExts = new Set([".png",".jpg",".jpeg",".webp",".gif",".icns",".ico",".woff",".woff2",".pdf",".mp3",".wav",".zip",".pyc",".pyo",".node",".dylib",".so",".exe",".dll"]);
    const hits = [];
    function walk(dir) {
      if (!fs.existsSync(dir)) return;
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(p);
        else if (ent.isFile()) {
          if (binExts.has(path.extname(ent.name).toLowerCase())) continue;
          const buf = fs.readFileSync(p);
          if (buf.includes(0)) continue;
          const text = buf.toString("utf8");
          if (piiRe.test(text) || (extraRe && extraRe.test(text))) {
            hits.push(path.relative(embedDir, p));
          }
        }
      }
    }
    for (const sub of ["packages", "skills", "vendor", "scripts"]) {
      walk(path.join(embedDir, sub));
    }
    if (hits.length > 0) {
      console.error("[Tedcub DMG] FATAL: Private path / secret hit inside embedded bundle:", hits.slice(0, 10).join(", "));
      process.exit(1);
    }
  ' "${embed_dir}"
  echo "[Tedcub DMG] Autopsy gate PASSED (Universal arm64+x86_64, minos <= ${expected_min_os}, Developer ID + Hardened Runtime + Timestamp, 0 arch-locked deps, 0 local paths/secrets)."
}

verify_sanitized_app_bundle

echo "[Tedcub DMG] 3/6 Preparing branded installer stage (background + volume icon)..."
cp -R "${APP_BUNDLE}" "${STAGE_DIR}/Tedcub.app"
ln -s /Applications "${STAGE_DIR}/Applications"

mkdir -p "${STAGE_DIR}/.background"
BG_PNG="${STAGE_DIR}/.background/dmg-bg.png"
swift "${SCRIPT_DIR}/generate-dmg-bg.swift" --bg "${BG_PNG}"

ICON_SRC="${APP_BUNDLE}/Contents/Resources/AppIcon.icns"
VOL_ICON_ICNS="$(dirname "${STAGE_DIR}")/TedcubVolumeIcon.icns"
VOL_ICONSET_DIR="$(dirname "${STAGE_DIR}")/TedcubVolIcon.iconset"
rm -rf "${VOL_ICONSET_DIR}" "${VOL_ICON_ICNS}"
if [[ -f "${ICON_SRC}" && -f "${SCRIPT_DIR}/generate-vol-icon.swift" ]]; then
  mkdir -p "${VOL_ICONSET_DIR}"
  swift "${SCRIPT_DIR}/generate-vol-icon.swift" "${ICON_SRC}" "${VOL_ICONSET_DIR}"
  iconutil -c icns "${VOL_ICONSET_DIR}" -o "${VOL_ICON_ICNS}"
  rm -rf "${VOL_ICONSET_DIR}"
fi

echo "[Tedcub DMG] 4/6 Creating styled Finder installer window & compressing UDZO DMG..."
rm -f "${DMG_PATH}" "${RW_DMG_PATH}"
if [[ -d "${MOUNT_POINT}" ]]; then
  hdiutil detach "${MOUNT_POINT}" -quiet -force >/dev/null 2>&1 || true
fi

# Create generous read-write image first so Finder can write .DS_Store layout & custom volume icon flag
hdiutil create \
  -volname "${VOL_NAME}" \
  -srcfolder "${STAGE_DIR}" \
  -ov \
  -format UDRW \
  "${RW_DMG_PATH}" >/dev/null

ATTACH_OUT="$(hdiutil attach -readwrite -noverify -noautoopen "${RW_DMG_PATH}")"
DEVICE="$(echo "${ATTACH_OUT}" | awk '/Apple_HFS|Apple_APFS/ {print $1; exit}')"
MOUNT_POINT="$(echo "${ATTACH_OUT}" | awk -F '\t' '/\/Volumes\// {print $NF; exit}')"

if [[ -n "${MOUNT_POINT}" && -d "${MOUNT_POINT}" ]]; then
  # Wait briefly for Finder to register the freshly mounted volume, then apply layout via POSIX alias
  sleep 1
  osascript <<EOF
tell application "Finder"
  set dmgFolder to (POSIX file "${MOUNT_POINT}" as alias)
  open dmgFolder
  delay 0.8
  set win to container window of dmgFolder
  set current view of win to icon view
  set toolbar visible of win to false
  set statusbar visible of win to false
  set the bounds of win to {220, 140, 880, 560}
  set viewOptions to the icon view options of win
  set arrangement of viewOptions to not arranged
  set icon size of viewOptions to 128
  set text size of viewOptions to 13
  set background picture of viewOptions to (POSIX file "${MOUNT_POINT}/.background/dmg-bg.png" as alias)
  set position of item "Tedcub.app" of win to {175, 212}
  set position of item "Applications" of win to {485, 212}
  update dmgFolder without registering applications
  delay 0.8
  close win
end tell
EOF

  # Apply Apple-native silver installer disk volume icon AFTER Finder writes .DS_Store so CustomIcon flag is preserved
  if [[ -f "${VOL_ICON_ICNS}" ]]; then
    cp "${VOL_ICON_ICNS}" "${MOUNT_POINT}/.VolumeIcon.icns"
    if command -v SetFile >/dev/null 2>&1; then
      SetFile -a C "${MOUNT_POINT}" || true
      SetFile -a V "${MOUNT_POINT}/.VolumeIcon.icns" || true
    fi
  fi

  sync
  hdiutil detach "${DEVICE:-${MOUNT_POINT}}" -quiet || hdiutil detach "${MOUNT_POINT}" -quiet -force
fi

hdiutil convert "${RW_DMG_PATH}" -format UDZO -imagekey zlib-level=9 -o "${DMG_PATH}" >/dev/null

echo "[Tedcub DMG] 5/6 Stamping silver installer disk icon & signing Tedcub-macOS.dmg..."
if [[ -f "${VOL_ICON_ICNS}" ]]; then
  swift "${SCRIPT_DIR}/generate-dmg-bg.swift" --stamp-icon "${VOL_ICON_ICNS}" "${DMG_PATH}" || true
  rm -f "${VOL_ICON_ICNS}"
fi

DMG_SIGN_ID="${TEDCUB_SIGN_IDENTITY:-$(security find-identity -v -p codesigning 2>/dev/null | grep "Developer ID Application" | head -n 1 | awk '{print $2}' || true)}"
if [[ -z "${DMG_SIGN_ID}" ]]; then
  echo "[Tedcub DMG] FATAL: No 'Developer ID Application' certificate found to sign DMG." >&2
  exit 1
fi
codesign --force --timestamp --sign "${DMG_SIGN_ID}" "${DMG_PATH}"
fi

if [[ "${TEDCUB_SKIP_NOTARIZE:-0}" == "1" ]]; then
  echo "[Tedcub DMG] WARNING: TEDCUB_SKIP_NOTARIZE=1 set — skipping Apple notarization & staple (do NOT distribute publicly)." >&2
else
  echo "[Tedcub DMG] 6/6 Submitting DMG to Apple Notary Service & stapling ticket..."

  NOTARY_OUT="$(xcrun notarytool submit "${DMG_PATH}" "${NOTARY_AUTH[@]}" --wait 2>&1)" || {
    echo "${NOTARY_OUT}" >&2
    exit 1
  }
  echo "${NOTARY_OUT}"
  if ! echo "${NOTARY_OUT}" | grep -q "status: Accepted"; then
    SUBMISSION_ID="$(echo "${NOTARY_OUT}" | awk '/id:/ {print $2; exit}')"
    if [[ -n "${SUBMISSION_ID}" ]]; then
      xcrun notarytool log "${SUBMISSION_ID}" "${NOTARY_AUTH[@]}" >&2 || true
    fi
    echo "[Tedcub DMG] FATAL: Apple notarization did not return Accepted!" >&2
    exit 1
  fi

  xcrun stapler staple "${DMG_PATH}"
  xcrun stapler validate "${DMG_PATH}"
  spctl -a -t open --context context:primary-signature -vv "${DMG_PATH}"
fi

if [[ "${TEDCUB_SKIP_POST_VERIFY:-0}" != "1" && -f "${PROTOTYPE_DIR}/scripts/verify-macos-release.mjs" ]]; then
  echo "[Tedcub DMG] Running fixed post-packaging release verification gate (verify-macos-release.mjs)..."
  VERIFY_ARGS=("${DMG_PATH}")
  if [[ "${TEDCUB_SKIP_NOTARIZE:-0}" == "1" ]]; then
    VERIFY_ARGS+=(--skip-notary)
  fi
  node "${PROTOTYPE_DIR}/scripts/verify-macos-release.mjs" "${VERIFY_ARGS[@]}"
fi

echo "[Tedcub DMG] Packaged & verified successfully: ${DMG_PATH}"
ls -lh "${DMG_PATH}"
