#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROTOTYPE_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
OUT_DIR="${PROTOTYPE_DIR}/dist/macos"
APP_BUNDLE="${OUT_DIR}/Tedcub.app"
CONTENTS_DIR="${APP_BUNDLE}/Contents"
MACOS_DIR="${CONTENTS_DIR}/MacOS"
RESOURCES_DIR="${CONTENTS_DIR}/Resources"

mkdir -p "${MACOS_DIR}" "${RESOURCES_DIR}"

ICON_SRC="${SCRIPT_DIR}/Resources/AppIcon.icns"
LOGO_SVG="${PROTOTYPE_DIR}/packages/web-chat/public/tedcub-logo.svg"
if [[ ! -f "${ICON_SRC}" && -f "${LOGO_SVG}" ]]; then
  echo "[Tedcub macOS] Generating native AppIcon.icns from tedcub-logo.svg..."
  python3 "${SCRIPT_DIR}/generate-icon.py" "${LOGO_SVG}" "${ICON_SRC}"
fi
if [[ -f "${ICON_SRC}" ]]; then
  cp "${ICON_SRC}" "${RESOURCES_DIR}/AppIcon.icns"
fi

if [[ "${TEDCUB_SKIP_SERVER_BUILD:-0}" != "1" ]]; then
  echo "[Tedcub macOS] Building precompiled Node core server bundle..."
  npm --prefix "${PROTOTYPE_DIR}" run build:server
fi

MACOS_MIN_VERSION="${TEDCUB_MACOS_MIN_VERSION:-13.0}"
# Default to a Universal binary (Apple Silicon arm64 + Intel x86_64) targeting macOS 13.0+
# so a single Tedcub.app / Tedcub-macOS.dmg installs and runs natively across macOS 13–27+
# on both Apple Silicon and Intel Macs (prevents host-SDK minos lockouts such as minos 27.2).
BUILD_ARCHS="${TEDCUB_MACOS_ARCHS:-arm64 x86_64}"

# Generate the host-embedded native bridge source from shells/shared/native-bridge.js.
echo "[Tedcub macOS] Generating native bridge source..."
node "${PROTOTYPE_DIR}/scripts/generate-native-bridge.mjs"

SWIFT_SOURCES=(
  "${SCRIPT_DIR}/Sources/main.swift"
  "${SCRIPT_DIR}/Sources/PermissionAssistant.swift"
  "${SCRIPT_DIR}/Sources/TedcubUpdater.swift"
  "${SCRIPT_DIR}/Sources/GeneratedNativeBridge.swift"
)

echo "[Tedcub macOS] Compiling native Swift WKWebView thin shell (archs: ${BUILD_ARCHS}, min macOS: ${MACOS_MIN_VERSION})..."
SLICE_BINS=()
for arch in ${BUILD_ARCHS}; do
  slice_out="${MACOS_DIR}/Tedcub.${arch}"
  echo "[Tedcub macOS]   -> swiftc target ${arch}-apple-macos${MACOS_MIN_VERSION}"
  swiftc \
    -O \
    -target "${arch}-apple-macos${MACOS_MIN_VERSION}" \
    -framework Cocoa \
    -framework WebKit \
    -framework Security \
    "${SWIFT_SOURCES[@]}" \
    -o "${slice_out}"
  SLICE_BINS+=("${slice_out}")
done

if [[ "${#SLICE_BINS[@]}" -gt 1 ]]; then
  lipo -create "${SLICE_BINS[@]}" -output "${MACOS_DIR}/Tedcub"
  rm -f "${SLICE_BINS[@]}"
else
  mv "${SLICE_BINS[0]}" "${MACOS_DIR}/Tedcub"
fi

chmod +x "${MACOS_DIR}/Tedcub"

# Stamp current local prototype path and single-source package.json version into generated bundle Info.plist
APP_VERSION="$(node -p "require('${PROTOTYPE_DIR}/package.json').version || '0.0.1'")"
APP_BUILD="$(node -p "require('${PROTOTYPE_DIR}/package.json').tedcubBuild || '001'")"
if [[ "${TEDCUB_STRIP_LOCAL_PATH:-0}" == "1" ]]; then
  sed "s|__PROTOTYPE_PATH__||g" "${SCRIPT_DIR}/Info.plist" > "${CONTENTS_DIR}/Info.plist"
else
  sed "s|__PROTOTYPE_PATH__|${PROTOTYPE_DIR}|g" "${SCRIPT_DIR}/Info.plist" > "${CONTENTS_DIR}/Info.plist"
fi
if [[ -x /usr/libexec/PlistBuddy ]]; then
  /usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString ${APP_VERSION}" "${CONTENTS_DIR}/Info.plist"
  /usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${APP_BUILD}" "${CONTENTS_DIR}/Info.plist"
  /usr/libexec/PlistBuddy -c "Set :LSMinimumSystemVersion ${MACOS_MIN_VERSION}" "${CONTENTS_DIR}/Info.plist"
fi

# Standalone DMG / embedded distribution mode: copy sanitized prebuilt server + web-chat/dist +
# vendored SOP core + lean production-only runtime node_modules (zero dev/arch-specific binaries)
# into Tedcub.app/Contents/Resources/prototype so the Universal app launches cleanly on both
# Apple Silicon and Intel Macs outside the source tree.
EMBED_DIR="${RESOURCES_DIR}/prototype"
if [[ "${TEDCUB_EMBED_SERVER:-0}" == "1" || "${TEDCUB_STRIP_LOCAL_PATH:-0}" == "1" ]]; then
  echo "[Tedcub macOS] Embedding standalone prebuilt server + web-chat/dist + vendor/sop-md + lean runtime node_modules..."
  rm -rf "${EMBED_DIR}"
  mkdir -p "${EMBED_DIR}/packages/server/dist" "${EMBED_DIR}/packages/web-chat" "${EMBED_DIR}/vendor" "${EMBED_DIR}/scripts"
  # Ensure fresh web-chat production dist before embedding (unless caller just built it)
  if [[ "${TEDCUB_SKIP_WEB_BUILD:-0}" != "1" || ! -d "${PROTOTYPE_DIR}/packages/web-chat/dist" ]]; then
    npm --prefix "${PROTOTYPE_DIR}" run build:web
  fi
  if [[ ! -f "${PROTOTYPE_DIR}/packages/server/dist/server.mjs" ]]; then
    npm --prefix "${PROTOTYPE_DIR}" run build:server
  fi
  cp "${PROTOTYPE_DIR}/packages/server/dist/server.mjs" "${EMBED_DIR}/packages/server/dist/server.mjs"
  rsync -a --exclude '.DS_Store' "${PROTOTYPE_DIR}/packages/web-chat/dist/" "${EMBED_DIR}/packages/web-chat/dist/"
  if [[ -d "${PROTOTYPE_DIR}/vendor/sop-md" ]]; then
    rsync -a --exclude '__pycache__' --exclude '*.pyc' --exclude '.DS_Store' \
      "${PROTOTYPE_DIR}/vendor/sop-md/" "${EMBED_DIR}/vendor/sop-md/"
  fi
  if [[ -d "${PROTOTYPE_DIR}/vendor/agentlimb" ]]; then
    rsync -a --exclude '.DS_Store' \
      "${PROTOTYPE_DIR}/vendor/agentlimb/" "${EMBED_DIR}/vendor/agentlimb/"
  fi
  if [[ -d "${PROTOTYPE_DIR}/vendor/cua-driver" ]]; then
    rsync -a --exclude '.DS_Store' \
      "${PROTOTYPE_DIR}/vendor/cua-driver/" "${EMBED_DIR}/vendor/cua-driver/"
  fi
  if [[ -d "${PROTOTYPE_DIR}/skills" ]]; then
    rsync -a --exclude '.cache' --exclude '__pycache__' --exclude '*.pyc' --exclude '.DS_Store' \
      "${PROTOTYPE_DIR}/skills/" "${EMBED_DIR}/skills/"
  fi
  # Long-job detach launcher exposed to agents as $TEDCUB_DETACH_SCRIPT
  cp "${PROTOTYPE_DIR}/scripts/detach.mjs" "${EMBED_DIR}/scripts/detach.mjs"

  # Write lean runtime package.json & copy ONLY transitive runtime dependencies offline from local node_modules.
  # This eliminates ~320MB of dev/frontend build tools (vite, esbuild, tailwindcss, lightningcss, rollup, canvas)
  # and guarantees zero arm64-only dev Mach-O binaries inside the Universal .app bundle.
  node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const protoDir = process.argv[1];
    const embedDir = process.argv[2];
    const srcModules = path.join(protoDir, "node_modules");
    const dstModules = path.join(embedDir, "node_modules");
    const rootPkg = JSON.parse(fs.readFileSync(path.join(protoDir, "package.json"), "utf8"));
    const serverPkg = JSON.parse(fs.readFileSync(path.join(protoDir, "packages/server/package.json"), "utf8"));

    const runtimeDeps = {};
    for (const [k, v] of Object.entries(rootPkg.dependencies || {})) {
      if (!k.startsWith("@chat-sop/")) runtimeDeps[k] = v;
    }
    for (const [k, v] of Object.entries(serverPkg.dependencies || {})) {
      if (!k.startsWith("@chat-sop/")) runtimeDeps[k] = v;
    }

    const embedPkg = {
      name: "tedcub",
      version: rootPkg.version || "0.0.1",
      tedcubBuild: rootPkg.tedcubBuild || "001",
      private: true,
      type: "module",
      dependencies: runtimeDeps,
    };
    fs.writeFileSync(path.join(embedDir, "package.json"), JSON.stringify(embedPkg, null, 2) + "\n", "utf8");

    fs.mkdirSync(dstModules, { recursive: true });
    const visited = new Set();
    const queue = Object.keys(runtimeDeps);

    function enqueueFromPkgJson(pkgJsonPath) {
      if (!fs.existsSync(pkgJsonPath)) return;
      const j = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
      for (const field of ["dependencies", "optionalDependencies"]) {
        for (const dep of Object.keys(j[field] || {})) queue.push(dep);
      }
      for (const dep of Object.keys(j.peerDependencies || {})) {
        if (fs.existsSync(path.join(srcModules, dep, "package.json"))) queue.push(dep);
      }
    }

    function scanNestedNodeModules(dir) {
      const nested = path.join(dir, "node_modules");
      if (!fs.existsSync(nested)) return;
      for (const ent of fs.readdirSync(nested, { withFileTypes: true })) {
        if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
        if (ent.name.startsWith("@")) {
          const scopeDir = path.join(nested, ent.name);
          for (const sub of fs.readdirSync(scopeDir, { withFileTypes: true })) {
            if (!sub.isDirectory()) continue;
            const subDir = path.join(scopeDir, sub.name);
            enqueueFromPkgJson(path.join(subDir, "package.json"));
            scanNestedNodeModules(subDir);
          }
        } else {
          const subDir = path.join(nested, ent.name);
          enqueueFromPkgJson(path.join(subDir, "package.json"));
          scanNestedNodeModules(subDir);
        }
      }
    }

    while (queue.length > 0) {
      const pkg = queue.shift();
      if (!pkg || visited.has(pkg)) continue;
      const srcPkgDir = path.join(srcModules, pkg);
      const pkgJsonPath = path.join(srcPkgDir, "package.json");
      if (!fs.existsSync(pkgJsonPath)) continue;
      visited.add(pkg);
      const dstPkgDir = path.join(dstModules, pkg);
      fs.mkdirSync(path.dirname(dstPkgDir), { recursive: true });
      fs.cpSync(srcPkgDir, dstPkgDir, { recursive: true, dereference: true });
      enqueueFromPkgJson(pkgJsonPath);
      scanNestedNodeModules(srcPkgDir);
    }
    console.log(`[Tedcub macOS] Embedded ${visited.size} lean runtime node_modules packages.`);
  ' "${PROTOTYPE_DIR}" "${EMBED_DIR}"
else
  # Dev build: remove any stale embedded server so Tedcub.app uses the live workspace source tree
  rm -rf "${EMBED_DIR}"
fi

# npm workspaces / .bin entries can leave symlinks whose destinations live outside the bundle.
# codesign rejects those ("invalid destination for symbolic link in bundle") even for ad-hoc
# signing, and the standalone server never executes node_modules/.bin shims, so remove every
# symlink from the embedded runtime before signing. This keeps Universal DMG builds reproducible.
if [[ -d "${EMBED_DIR}" ]]; then
  while IFS= read -r -d '' link_file; do
    echo "[Tedcub macOS] Removing embedded runtime symlink: ${link_file} -> $(readlink "${link_file}" || true)"
    rm -f "${link_file}"
  done < <(find "${EMBED_DIR}" -type l -print0)
fi

# Dual-track macOS code signing:
# - Public/standalone DMG builds (TEDCUB_SIGN_MODE=developer-id, or embedded builds unless TEDCUB_ADHOC_SIGN=1)
#   use "Developer ID Application" with Hardened Runtime & timestamp so users can open cleanly after Apple notarization.
# - Local dev builds prefer "Apple Development" for stable macOS TCC memory across rebuilds (fallback to ad-hoc).
BUNDLE_ID="com.hooosberg.tedcub"
SIGN_MODE="${TEDCUB_SIGN_MODE:-}"
if [[ -z "${SIGN_MODE}" ]]; then
  if [[ "${TEDCUB_ADHOC_SIGN:-0}" == "1" ]]; then
    SIGN_MODE="adhoc"
  elif [[ "${TEDCUB_EMBED_SERVER:-0}" == "1" || "${TEDCUB_STRIP_LOCAL_PATH:-0}" == "1" ]]; then
    SIGN_MODE="developer-id"
  else
    SIGN_MODE="dev"
  fi
fi

if command -v codesign >/dev/null 2>&1; then
  SIGN_ID="${TEDCUB_SIGN_IDENTITY:-}"
  if [[ "${SIGN_MODE}" == "developer-id" ]]; then
    if [[ -z "${SIGN_ID}" ]]; then
      SIGN_ID="$(security find-identity -v -p codesigning 2>/dev/null | grep "Developer ID Application" | head -n 1 | awk '{print $2}' || true)"
    fi
    if [[ -z "${SIGN_ID}" ]]; then
      echo "[Tedcub macOS] FATAL: TEDCUB_SIGN_MODE=developer-id requested, but no 'Developer ID Application' certificate was found." >&2
      exit 1
    fi
    if [[ -d "${EMBED_DIR}/node_modules" ]]; then
      echo "[Tedcub macOS] Signing embedded Mach-O binaries inside node_modules with Developer ID + Hardened Runtime..."
      while IFS= read -r -d '' bin_file; do
        if file -b "${bin_file}" | grep -q "Mach-O"; then
          codesign --force --timestamp --options runtime --sign "${SIGN_ID}" "${bin_file}"
        fi
      done < <(find "${EMBED_DIR}/node_modules" -type f \( -name "*.node" -o -name "*.dylib" -o -name "*.so" -o -perm +111 \) -print0)
    fi
    if [[ -d "${EMBED_DIR}/vendor/cua-driver" ]]; then
      echo "[Tedcub macOS] Signing embedded cua-driver Mach-O binaries with Developer ID + Hardened Runtime..."
      while IFS= read -r -d '' bin_file; do
        if file -b "${bin_file}" | grep -q "Mach-O"; then
          codesign --force --timestamp --options runtime --sign "${SIGN_ID}" "${bin_file}"
        fi
      done < <(find "${EMBED_DIR}/vendor/cua-driver" -type f -perm +111 -print0)
    fi
    echo "[Tedcub macOS] Signing Tedcub.app with Developer ID Application (Hardened Runtime + timestamp)..."
    codesign --force --deep --timestamp --options runtime --identifier "${BUNDLE_ID}" --sign "${SIGN_ID}" "${APP_BUNDLE}"
  elif [[ "${SIGN_MODE}" == "adhoc" ]]; then
    echo "[Tedcub macOS] Signing Tedcub.app with ad-hoc signature (--sign -)..."
    codesign --force --deep --sign - --identifier "${BUNDLE_ID}" "${APP_BUNDLE}"
  else
    if [[ -z "${SIGN_ID}" ]]; then
      SIGN_ID="$(security find-identity -v -p codesigning 2>/dev/null | grep "Apple Development" | head -n 1 | awk '{print $2}' || true)"
    fi
    if [[ -n "${SIGN_ID}" ]]; then
      echo "[Tedcub macOS] Signing with Apple Development identity (stable local TCC identity)..."
      codesign --force --deep --sign "${SIGN_ID}" --identifier "${BUNDLE_ID}" --options runtime "${APP_BUNDLE}"
    else
      echo "[Tedcub macOS] No Apple Development cert found; falling back to ad-hoc signing..."
      codesign --force --deep --sign - --identifier "${BUNDLE_ID}" "${APP_BUNDLE}"
    fi
  fi
  codesign --verify --deep --strict "${APP_BUNDLE}"
fi

# Register freshly built bundle in LaunchServices so Finder/System Settings immediately recognize icon & BundleID
LSREG="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
if [[ -x "${LSREG}" ]]; then
  "${LSREG}" -f "${APP_BUNDLE}" >/dev/null 2>&1 || true
fi

echo "[Tedcub macOS] Built & verified app bundle: ${APP_BUNDLE}"
