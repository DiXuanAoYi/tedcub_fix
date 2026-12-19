#!/usr/bin/env bash
# Universal desktop stage capture with guaranteed trap cleanup.
# Compiles Swift helpers on first use into scripts/.cache/ and restores any
# previously running production app when done.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
CACHE="$HERE/.cache"
mkdir -p "$CACHE"

APP=""
BUNDLE=""
OWNER=""
BACKDROP=""
SCENE=""
SCENE_RECT="140,115,1080,680"
SCENE_TITLE=" "
SCENE_APPEARANCE="light"
OUT_PREFIX=""
WAIT_SEC="3.5"
DELIVERY_SIZE="1600x1000"
PILL_INSET="14"
MENUBAR_PT="32"
RESTART_PROD=""
BACKDROP_LEVEL="2"
SCENE_LEVEL="3"
THIRD_PARTY=0
HIDE_OTHERS=0
APP_ARGS=()

while [[ $# -gt 0 ]]; do
  case "$1" in
    --app) APP="$2"; shift 2 ;;
    --bundle) BUNDLE="$2"; shift 2 ;;
    --owner) OWNER="$2"; shift 2 ;;
    --backdrop|--wallpaper) BACKDROP="$2"; shift 2 ;;
    --backdrop-level) BACKDROP_LEVEL="$2"; shift 2 ;;
    --scene) SCENE="$2"; shift 2 ;;
    --scene-rect) SCENE_RECT="$2"; shift 2 ;;
    --scene-title) SCENE_TITLE="$2"; shift 2 ;;
    --scene-appearance) SCENE_APPEARANCE="$2"; shift 2 ;;
    --scene-level) SCENE_LEVEL="$2"; shift 2 ;;
    --third-party) THIRD_PARTY=1; BACKDROP_LEVEL="-1"; SCENE_LEVEL="0"; shift ;;
    --hide-others) HIDE_OTHERS=1; shift ;;
    --out) OUT_PREFIX="$2"; shift 2 ;;
    --wait) WAIT_SEC="$2"; shift 2 ;;
    --delivery-size) DELIVERY_SIZE="$2"; shift 2 ;;
    --pill-inset) PILL_INSET="$2"; shift 2 ;;
    --menubar-pt) MENUBAR_PT="$2"; shift 2 ;;
    --restart-prod) RESTART_PROD="$2"; shift 2 ;;
    --) shift; APP_ARGS=("$@"); break ;;
    *) echo "Unknown flag: $1" >&2; exit 2 ;;
  esac
done

if [[ -z "$APP" || -z "$OUT_PREFIX" ]]; then
  echo "Usage: stage_capture.sh --app <App.app> --out <prefix> [--owner Name] [--backdrop img|#hex] [--scene html] [-- ...app_args]" >&2
  exit 2
fi

compile_if_needed() {
  local name="$1"
  local src="$HERE/${name}.swift"
  local bin="$CACHE/${name}"
  if [[ ! -x "$bin" || "$src" -nt "$bin" ]]; then
    swiftc -O "$src" -o "$bin"
  fi
}

compile_if_needed stage_backdrop
compile_if_needed stage_scenewin
compile_if_needed stage_winlist

OUT_DIR="$(dirname "$OUT_PREFIX")"
mkdir -p "$OUT_DIR"

PROD_WAS_RUNNING=0
if [[ -n "$RESTART_PROD" ]] && pgrep -f "$RESTART_PROD/Contents/MacOS/" >/dev/null 2>&1; then
  PROD_WAS_RUNNING=1
  pkill -f "$RESTART_PROD/Contents/MacOS/" >/dev/null 2>&1 || true
  sleep 1
fi

BACKDROP_PID=""
SCENE_PID=""

cleanup() {
  [[ -n "$SCENE_PID" ]] && kill "$SCENE_PID" >/dev/null 2>&1 || true
  [[ -n "$BACKDROP_PID" ]] && kill "$BACKDROP_PID" >/dev/null 2>&1 || true
  pkill -x stage_scenewin >/dev/null 2>&1 || true
  pkill -x stage_backdrop >/dev/null 2>&1 || true
  if [[ -n "$APP_ARGS_LAUNCHED" ]]; then
    pkill -f "$APP/Contents/MacOS/" >/dev/null 2>&1 || true
  fi
  if [[ "$PROD_WAS_RUNNING" -eq 1 && -n "$RESTART_PROD" ]]; then
    sleep 0.8
    open -a "$RESTART_PROD" >/dev/null 2>&1 || true
  fi
}
APP_ARGS_LAUNCHED=""
trap cleanup EXIT INT TERM

if [[ "$HIDE_OTHERS" -eq 1 ]]; then
  osascript -e 'tell application "System Events" to set visible of every process whose background only is false and name is not "Finder" to false' >/dev/null 2>&1 || true
fi

if [[ -n "$BACKDROP" ]]; then
  "$CACHE/stage_backdrop" "$BACKDROP" "$BACKDROP_LEVEL" >/dev/null 2>&1 &
  BACKDROP_PID=$!
fi

if [[ -n "$SCENE" ]]; then
  IFS=',' read -r SX SY SW SH <<< "$SCENE_RECT"
  "$CACHE/stage_scenewin" "$SCENE" "$SX" "$SY" "$SW" "$SH" "$SCENE_TITLE" "$SCENE_APPEARANCE" "$SCENE_LEVEL" >/dev/null 2>&1 &
  SCENE_PID=$!
fi

if [[ ${#APP_ARGS[@]} -gt 0 ]]; then
  APP_ARGS_LAUNCHED="1"
  open -n -a "$APP" --args "${APP_ARGS[@]}"
else
  open -a "$APP"
fi

if [[ "$THIRD_PARTY" -eq 1 && -n "$OWNER" ]]; then
  sleep 0.6
  osascript -e "tell application \"$OWNER\" to activate" >/dev/null 2>&1 || true
fi

sleep "$WAIT_SEC"

OWNER_ARG="${OWNER:-}"
"$CACHE/stage_winlist" "$OWNER_ARG" > "${OUT_PREFIX}-windows.txt"
if ! screencapture -x "${OUT_PREFIX}-raw.png" 2>/dev/null; then
  if command -v cua-driver >/dev/null 2>&1; then
    cua-driver call get_desktop_state "{\"max_image_dimension\":0,\"screenshot_out_file\":\"${OUT_PREFIX}-raw.png\"}" >/dev/null
  else
    echo "screencapture failed and cua-driver is unavailable" >&2
    exit 1
  fi
fi

while IFS=$'\t' read -r wid wowner wtitle wlayer wbounds wscale wpid; do
  [[ -z "$wid" ]] && continue
  wh="${wbounds##*x}"
  if [[ "$wlayer" == "layer=0" || ( "$wh" =~ ^[0-9]+$ && "$wh" -gt 130 ) ]]; then
    if ! screencapture -x -l "$wid" "${OUT_PREFIX}-win-${wid}.png" 2>/dev/null; then
      pid_num="${wpid#pid=}"
      if [[ -n "$pid_num" ]] && command -v cua-driver >/dev/null 2>&1; then
        cua-driver call get_window_state "{\"pid\":${pid_num},\"window_id\":${wid},\"include_accessibility_tree\":false,\"max_image_dimension\":0,\"screenshot_out_file\":\"${OUT_PREFIX}-win-${wid}.png\"}" >/dev/null 2>&1 || true
      fi
    fi
  fi
done < "${OUT_PREFIX}-windows.txt"

CLEAN_ARGS=(clean --raw "${OUT_PREFIX}-raw.png" --windows "${OUT_PREFIX}-windows.txt" --out-prefix "$OUT_PREFIX" --delivery-size "$DELIVERY_SIZE" --pill-inset "$PILL_INSET" --menubar-pt "$MENUBAR_PT")
if [[ -n "$BACKDROP" ]]; then
  CLEAN_ARGS+=(--backdrop "$BACKDROP")
fi
python3 "$HERE/stage_clean.py" "${CLEAN_ARGS[@]}"
rm -f "${OUT_PREFIX}-raw.png"
echo "Stage capture complete: ${OUT_PREFIX}-scene.png"
