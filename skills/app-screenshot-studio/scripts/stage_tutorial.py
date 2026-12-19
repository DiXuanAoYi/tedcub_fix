#!/usr/bin/env python3
"""Interactive software tutorial walkthrough & cursor-driven capture runner.

Combines clean stage backdrop/scene windows with cua-driver's animated cursor,
AX element_token resolution, ScreenCaptureKit video recording, and annotated
step-by-step tutorial screenshots (pointer + click ripple + numbered badges).
"""
import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import time
from pathlib import Path


class CuaMcpClient:
    """Minimal persistent stdio JSON-RPC client for `cua-driver mcp`."""

    def __init__(self, binary: str = "cua-driver") -> None:
        self.proc = subprocess.Popen(
            [binary, "mcp"],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            bufsize=1,
        )
        self._req_id = 0
        self._init()

    def _send(self, payload: dict) -> None:
        assert self.proc.stdin is not None
        self.proc.stdin.write(json.dumps(payload, ensure_ascii=False) + "\n")
        self.proc.stdin.flush()

    def _recv(self, expected_id: int) -> dict:
        assert self.proc.stdout is not None
        while True:
            line = self.proc.stdout.readline()
            if not line:
                err = self.proc.stderr.read() if self.proc.stderr else ""
                raise RuntimeError(f"cua-driver mcp exited unexpectedly: {err.strip()}")
            line = line.strip()
            if not line:
                continue
            msg = json.loads(line)
            if msg.get("id") == expected_id:
                if "error" in msg:
                    raise RuntimeError(f"MCP error: {msg['error']}")
                return msg.get("result", {})

    def _init(self) -> None:
        self._req_id += 1
        self._send({
            "jsonrpc": "2.0",
            "id": self._req_id,
            "method": "initialize",
            "params": {
                "protocolVersion": "2024-11-05",
                "capabilities": {},
                "clientInfo": {"name": "app-screenshot-studio", "version": "1.0"},
            },
        })
        self._recv(self._req_id)
        self._send({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def call(self, tool_name: str, arguments: dict) -> dict:
        self._req_id += 1
        rid = self._req_id
        self._send({
            "jsonrpc": "2.0",
            "id": rid,
            "method": "tools/call",
            "params": {"name": tool_name, "arguments": arguments},
        })
        res = self._recv(rid)
        if res.get("structuredContent") is not None:
            return res["structuredContent"]
        for item in res.get("content", []):
            txt = item.get("text")
            if isinstance(txt, str) and txt.strip().startswith("{"):
                try:
                    return json.loads(txt)
                except json.JSONDecodeError:
                    pass
        return res

    def close(self) -> None:
        try:
            if self.proc.stdin:
                self.proc.stdin.close()
            self.proc.wait(timeout=3)
        except Exception:
            try:
                self.proc.terminate()
            except Exception:
                pass


def compile_if_needed(scripts_dir: Path, name: str) -> Path:
    cache = scripts_dir / ".cache"
    cache.mkdir(parents=True, exist_ok=True)
    src = scripts_dir / f"{name}.swift"
    bin_path = cache / name
    if not bin_path.exists() or src.stat().st_mtime > bin_path.stat().st_mtime:
        subprocess.run(["swiftc", "-O", str(src), "-o", str(bin_path)], check=True)
    return bin_path


def capture_screen_png(mcp: CuaMcpClient, out_png: Path) -> None:
    res = subprocess.run(["screencapture", "-x", str(out_png)], capture_output=True)
    if res.returncode != 0 or not out_png.exists():
        mcp.call(
            "get_desktop_state",
            {"max_image_dimension": 0, "screenshot_out_file": str(out_png)},
        )


def pick_target_window(mcp: CuaMcpClient, owner: str) -> dict | None:
    res = mcp.call("list_windows", {"app": owner, "on_screen_only": True})
    wins = [w for w in res.get("windows", []) if w.get("kind") != "window_sharing_indicator"]
    if not wins:
        return None
    wins.sort(key=lambda w: (w.get("layer", 99), -(w.get("bounds", {}).get("width", 0) * w.get("bounds", {}).get("height", 0))))
    return wins[0]


def resolve_element(
    mcp: CuaMcpClient,
    pid: int,
    window_id: int,
    query: str,
    role: str | None = None,
    match_index: int = 0,
) -> dict | None:
    res = mcp.call(
        "get_window_state",
        {
            "pid": pid,
            "window_id": window_id,
            "query": query,
            "tree_format": "elements",
            "include_screenshot": False,
            "max_elements": 120,
        },
    )
    elems = res.get("elements", [])
    q_low = query.lower()
    matches = []
    for el in elems:
        hay = " ".join(str(el.get(k) or "") for k in ("label", "title", "value", "role")).lower()
        if q_low in hay:
            if role and str(el.get("role") or "").lower() != role.lower():
                continue
            if el.get("frame"):
                matches.append(el)
    if not matches:
        matches = [el for el in elems if el.get("frame") and el.get("depth", 0) > 0]
    if not matches:
        return None
    idx = max(0, min(len(matches) - 1, match_index))
    return matches[idx]


def parse_backing_scale(win_txt: Path, default: float = 2.0) -> float:
    """Read NSScreen backingScaleFactor emitted by `stage_winlist` (e.g. `scale=2.0` or `scale=1.0`)."""
    try:
        for line in win_txt.read_text(encoding="utf-8").splitlines():
            for part in line.split("\t"):
                if part.startswith("scale="):
                    val = float(part.split("=", 1)[1])
                    if val > 0:
                        return val
    except Exception:
        pass
    return default


def main() -> None:
    parser = argparse.ArgumentParser(description="Interactive cursor-driven tutorial capture & video recorder.")
    parser.add_argument("--app", required=True, help="Target .app path or bundle name")
    parser.add_argument("--owner", required=True, help="Target process/window owner name (e.g. WorkBuddy, Tedcub)")
    parser.add_argument("--steps", required=True, help="Path to tutorial steps JSON file")
    parser.add_argument("--out-dir", required=True, help="Output directory")
    parser.add_argument("--mode", choices=["steps", "video", "both"], default="both")
    parser.add_argument("--backdrop", default="", help="Wallpaper image path or #RRGGBB")
    parser.add_argument("--scene", default="", help="Optional clean HTML background scene path")
    parser.add_argument("--scene-rect", default="140,115,1080,680")
    parser.add_argument("--scene-appearance", default="light")
    parser.add_argument("--third-party", action="store_true", help="Keep backdrop below normal layer-0 apps (e.g. WorkBuddy)")
    parser.add_argument("--hide-others", action="store_true", help="Hide unrelated GUI apps during capture")
    parser.add_argument("--cursor-style", default="signature_arc")
    parser.add_argument("--delivery-size", default="1600x1000")
    parser.add_argument("--accent", default="#2563EB")
    parser.add_argument("--wait-launch", type=float, default=3.0)
    parser.add_argument("--fast-forward", action="store_true", help="Pass --fast-forward to cua-driver recording render")
    parser.add_argument("app_args", nargs="*")
    args = parser.parse_args()

    if not shutil.which("cua-driver"):
        raise SystemExit("cua-driver binary not found on PATH; install cua-driver to run interactive tutorials.")

    with open(args.steps, "r", encoding="utf-8") as f:
        raw_cfg = json.load(f)
    steps = raw_cfg["steps"] if isinstance(raw_cfg, dict) else raw_cfg
    if not isinstance(steps, list) or not steps:
        raise SystemExit("No steps found in --steps JSON")

    scripts_dir = Path(__file__).resolve().parent
    backdrop_bin = compile_if_needed(scripts_dir, "stage_backdrop")
    scenewin_bin = compile_if_needed(scripts_dir, "stage_scenewin")
    winlist_bin = compile_if_needed(scripts_dir, "stage_winlist")
    clean_py = scripts_dir / "stage_clean.py"

    out_dir = Path(args.out_dir).resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    session_name = f"tut-{os.getpid()}"

    backdrop_proc = None
    scenewin_proc = None
    mcp = CuaMcpClient()
    recording_active = False

    try:
        if args.hide_others:
            subprocess.run(
                [
                    "osascript",
                    "-e",
                    'tell application "System Events" to set visible of every process whose background only is false and name is not "Finder" to false',
                ],
                capture_output=True,
            )

        backdrop_level = "-1" if args.third_party else "2"
        scene_level = "0" if args.third_party else "3"

        if args.backdrop:
            backdrop_proc = subprocess.Popen(
                [str(backdrop_bin), args.backdrop, backdrop_level],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        if args.scene:
            sx, sy, sw, sh = [s.strip() for s in args.scene_rect.split(",")]
            scenewin_proc = subprocess.Popen(
                [str(scenewin_bin), args.scene, sx, sy, sw, sh, " ", args.scene_appearance, scene_level],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

        if args.app_args:
            subprocess.run(["open", "-n", "-a", args.app, "--args", *args.app_args], check=True)
        else:
            subprocess.run(["open", "-a", args.app], check=True)

        time.sleep(args.wait_launch)
        if args.third_party:
            subprocess.run(["osascript", "-e", f'tell application "{args.owner}" to activate'], capture_output=True)
            time.sleep(0.5)

        mcp.call("start_session", {"session": session_name})
        mcp.call("set_agent_cursor_enabled", {"enabled": True, "session": session_name})
        mcp.call(
            "set_agent_cursor_motion",
            {
                "session": session_name,
                "style": args.cursor_style,
                "timing": "steady",
                "effects": {"trail": "on", "glow": "on", "ripple": "on", "squish": "on"},
                "dwell_after_click_ms": 280,
            },
        )

        win = pick_target_window(mcp, args.owner)
        if not win:
            raise RuntimeError(f"Could not find an on-screen window for owner '{args.owner}'")
        pid = int(win["pid"])
        wid = int(win["window_id"])

        traj_dir = out_dir / "trajectory"
        if args.mode in ("video", "both"):
            if traj_dir.exists():
                shutil.rmtree(traj_dir)
            rec_res = mcp.call(
                "start_recording",
                {
                    "output_dir": str(traj_dir),
                    "record_video": True,
                    "include_accessibility_tree": False,
                    "session": session_name,
                },
            )
            recording_active = bool(rec_res.get("recording", True))

        # Capture clean initial stage shot
        win_txt = out_dir / "windows.txt"
        with open(win_txt, "w", encoding="utf-8") as wf:
            subprocess.run([str(winlist_bin), args.owner], stdout=wf, check=True)
        backing_scale = parse_backing_scale(win_txt, default=2.0)

        for idx, step in enumerate(steps, start=1):
            action = str(step.get("action") or "click")
            caption = str(step.get("caption") or "")
            label = str(step.get("label") or idx)
            wait_after = float(step.get("wait_after", 0.7))
            delivery_mode = str(step.get("delivery_mode") or ("foreground" if args.third_party else "background"))

            if action == "wait":
                time.sleep(float(step.get("seconds", wait_after)))
                continue

            if action == "hotkey":
                mcp.call(
                    "hotkey",
                    {
                        "target": {"kind": "window", "pid": pid, "window_id": wid},
                        "keys": step["keys"],
                        "delivery_mode": delivery_mode,
                        "session": session_name,
                    },
                )
                time.sleep(wait_after)
                continue

            # Refresh target window in case modal/sheet opened
            latest_win = pick_target_window(mcp, args.owner)
            if latest_win:
                pid = int(latest_win["pid"])
                wid = int(latest_win["window_id"])

            elem = None
            cx = step.get("x")
            cy = step.get("y")
            rect = step.get("rect")
            if step.get("query"):
                elem = resolve_element(
                    mcp,
                    pid,
                    wid,
                    str(step["query"]),
                    role=step.get("role"),
                    match_index=int(step.get("match_index", 0)),
                )
                if elem and elem.get("frame"):
                    f = elem["frame"]
                    rect = [float(f["x"]), float(f["y"]), float(f["w"]), float(f["h"])]
                    cx = float(f["x"]) + float(f["w"]) / 2.0
                    cy = float(f["y"]) + float(f["h"]) / 2.0

            if cx is None or cy is None:
                raise RuntimeError(f"Step {idx} ({caption or step.get('query')}) could not resolve target coordinates")

            cx_f = float(cx)
            cy_f = float(cy)

            # Capture static pre-click tutorial card (cursor + ripple + badge on the exact UI before transition)
            if args.mode in ("steps", "both"):
                prefix = out_dir / f"step-{idx:02d}"
                raw_png = out_dir / f"step-{idx:02d}-raw.png"
                capture_screen_png(mcp, raw_png)
                clean_cmd = [
                    sys.executable,
                    str(clean_py),
                    "clean",
                    "--raw",
                    str(raw_png),
                    "--windows",
                    str(win_txt),
                    "--out-prefix",
                    str(prefix),
                    "--delivery-size",
                    args.delivery_size,
                ]
                if args.backdrop:
                    clean_cmd.extend(["--backdrop", args.backdrop])
                subprocess.run(clean_cmd, check=True)
                raw_png.unlink(missing_ok=True)

                step_spec_path = out_dir / f"step-{idx:02d}.json"
                step_payload = [{
                    "x": cx_f,
                    "y": cy_f,
                    **({"rect": rect} if rect else {}),
                    "label": label,
                    "caption": caption,
                }]
                step_spec_path.write_text(json.dumps(step_payload, ensure_ascii=False, indent=2), encoding="utf-8")
                subprocess.run(
                    [
                        sys.executable,
                        str(clean_py),
                        "annotate",
                        "--image",
                        str(out_dir / f"step-{idx:02d}-scene.png"),
                        "--out",
                        str(out_dir / f"step-{idx:02d}-annotated.png"),
                        "--steps-json",
                        str(step_spec_path),
                        "--accent",
                        args.accent,
                    ],
                    check=True,
                )

            # Move animated cursor & perform action
            mcp.call("move_cursor", {"x": cx_f, "y": cy_f, "session": session_name})
            if action == "move":
                time.sleep(wait_after)
                continue

            if elem and elem.get("element_token") and action in ("click", "double_click", "right_click"):
                if action == "click":
                    mcp.call(
                        "click",
                        {
                            "element_token": elem["element_token"],
                            "delivery_mode": delivery_mode,
                            "session": session_name,
                        },
                    )
                else:
                    tool = "double_click" if action == "double_click" else "right_click"
                    mcp.call(
                        tool,
                        {
                            "element_token": elem["element_token"],
                            "delivery_mode": delivery_mode,
                            "session": session_name,
                        },
                    )
            else:
                # Desktop-coordinate fallback when no AX element_token exists
                bounds = (latest_win or win).get("bounds", {"x": 0, "y": 0})
                rel_x = (cx_f - float(bounds.get("x", 0))) * backing_scale
                rel_y = (cy_f - float(bounds.get("y", 0))) * backing_scale
                tool = "double_click" if action == "double_click" else "right_click" if action == "right_click" else "click"
                mcp.call(
                    tool,
                    {
                        "target": {"kind": "window", "pid": pid, "window_id": wid},
                        "x": rel_x,
                        "y": rel_y,
                        "delivery_mode": delivery_mode,
                        "session": session_name,
                    },
                )

            if action == "type" and step.get("text"):
                mcp.call(
                    "type_text",
                    {
                        "target": {"kind": "window", "pid": pid, "window_id": wid},
                        "text": str(step["text"]),
                        "delivery_mode": delivery_mode,
                        "session": session_name,
                    },
                )

            time.sleep(wait_after)

        if recording_active:
            stop_res = mcp.call("stop_recording", {})
            recording_active = False
            print("Recording stopped:", json.dumps(stop_res, ensure_ascii=False))
            if traj_dir.exists() and (traj_dir / "recording.mp4").exists():
                render_cmd = ["cua-driver", "recording", "render", str(traj_dir), str(out_dir / "tutorial.mp4")]
                if args.fast_forward:
                    render_cmd.append("--fast-forward")
                subprocess.run(render_cmd, check=False)

        if args.mode in ("steps", "both"):
            subprocess.run(
                [
                    sys.executable,
                    str(clean_py),
                    "contact-sheet",
                    "--input-dir",
                    str(out_dir),
                    "--out-image",
                    str(out_dir / "tutorial_contact_sheet.png"),
                    "--out-html",
                    str(out_dir / "tutorial_preview.html"),
                ],
                check=True,
            )

    finally:
        if recording_active:
            try:
                mcp.call("stop_recording", {})
            except Exception:
                pass
        try:
            mcp.call("end_session", {"session": session_name})
        except Exception:
            pass
        mcp.close()
        for proc in (scenewin_proc, backdrop_proc):
            if proc is not None:
                try:
                    proc.send_signal(signal.SIGTERM)
                    proc.wait(timeout=2)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass


if __name__ == "__main__":
    main()
