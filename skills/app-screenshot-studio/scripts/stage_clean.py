#!/usr/bin/env python3
"""Post-process staged macOS screenshots and build single-image contact sheets.

Subcommands:
  clean          Patch system menu bar, resize 1600x1000 delivery copy, extract floating pill/HUD RGBA assets.
  annotate       Overlay crisp macOS cursor, click ripple rings, highlight rect, and numbered step badges for tutorials.
  contact-sheet  Combine multiple PNGs into a single labeled contact_sheet.png + preview.html.
"""
import argparse
import glob
import html
import json
import math
import os
import re
from PIL import Image, ImageDraw, ImageFilter, ImageFont


def _parse_windows(wtxt_path: str):
    wins = []
    if not wtxt_path or not os.path.exists(wtxt_path):
        return wins
    with open(wtxt_path, "r", encoding="utf-8") as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) < 5:
                continue
            m = re.match(r"(-?\d+),(-?\d+)\s+(\d+)x(\d+)", parts[4])
            if not m:
                continue
            scale = 2.0
            if len(parts) >= 6 and parts[5].startswith("scale="):
                try:
                    scale = float(parts[5].split("=", 1)[1])
                except ValueError:
                    scale = 2.0
            wins.append({
                "id": int(parts[0]),
                "owner": parts[1],
                "title": parts[2],
                "layer": parts[3],
                "x": int(m.group(1)),
                "y": int(m.group(2)),
                "w": int(m.group(3)),
                "h": int(m.group(4)),
                "scale": scale,
            })
    return wins


def _load_backdrop(backdrop_arg: str, size: tuple[int, int]) -> Image.Image:
    clean_hex = backdrop_arg.strip().lstrip("#")
    if len(clean_hex) == 6 and all(c in "0123456789abcdefABCDEF" for c in clean_hex):
        rgb = tuple(int(clean_hex[i:i+2], 16) for i in (0, 2, 4))
        return Image.new("RGB", size, rgb)
    return Image.open(backdrop_arg).convert("RGB").resize(size, Image.LANCZOS)


def cmd_clean(args: argparse.Namespace) -> None:
    sc = Image.open(args.raw).convert("RGB")
    wins = _parse_windows(args.windows)
    scale = wins[0]["scale"] if wins else args.scale

    if args.backdrop:
        bp = _load_backdrop(args.backdrop, sc.size)
        bar_px = int(round(args.menubar_pt * scale))
        if bar_px > 0:
            sc.paste(bp.crop((0, 0, sc.width, min(bar_px, sc.height))), (0, 0))

    out_prefix = args.out_prefix
    os.makedirs(os.path.dirname(os.path.abspath(out_prefix)), exist_ok=True)
    full_path = f"{out_prefix}-scene.png"
    sc.save(full_path, optimize=True)
    print(f"Saved clean scene ({sc.width}x{sc.height}) -> {full_path}")

    if args.delivery_size:
        dw, dh = map(int, args.delivery_size.lower().split("x"))
        # Center-crop to target aspect ratio if needed, then resize cleanly
        src_ratio = sc.width / sc.height
        tgt_ratio = dw / dh
        cropped = sc
        if abs(src_ratio - tgt_ratio) > 0.01:
            if src_ratio > tgt_ratio:
                new_w = int(round(sc.height * tgt_ratio))
                left = (sc.width - new_w) // 2
                cropped = sc.crop((left, 0, left + new_w, sc.height))
            else:
                new_h = int(round(sc.width / tgt_ratio))
                top = (sc.height - new_h) // 2
                cropped = sc.crop((0, top, sc.width, top + new_h))
        dlv = cropped.resize((dw, dh), Image.LANCZOS)
        dlv_path = f"{out_prefix}-{dw}x{dh}.png"
        dlv.save(dlv_path, optimize=True)
        print(f"Saved delivery scene ({dw}x{dh}) -> {dlv_path}")

    # Extract floating HUD / pill windows with clean capsule alpha mask
    for win in wins:
        is_pill = (win["w"] > 120 and win["h"] <= args.pill_max_height_pt and win["layer"] != "layer=0")
        if is_pill:
            inset = args.pill_inset_pt
            px = max(0, int(round((win["x"] + inset) * scale)))
            py = max(0, int(round((win["y"] + inset) * scale)))
            pw = max(1, int(round((win["w"] - inset * 2) * scale)))
            ph = max(1, int(round((win["h"] - inset * 2) * scale)))
            if px + pw <= sc.width and py + ph <= sc.height:
                pill = sc.crop((px, py, px + pw, py + ph)).convert("RGBA")
                mask = Image.new("L", (pw, ph), 0)
                ImageDraw.Draw(mask).rounded_rectangle((0, 0, pw - 1, ph - 1), radius=ph // 2, fill=255)
                pill.putalpha(mask)
                pill_path = f"{out_prefix}-pill-{win['id']}.png"
                pill.save(pill_path)
                print(f"Extracted transparent pill ({pw}x{ph}) -> {pill_path}")


def _load_ui_font(size: int) -> ImageFont.ImageFont:
    candidates = [
        "/System/Library/Fonts/PingFang.ttc",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/SFNS.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ]
    for path in candidates:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                continue
    return ImageFont.load_default()


def _parse_hex_rgb(hex_color: str) -> tuple[int, int, int]:
    clean = hex_color.strip().lstrip("#")
    if len(clean) == 6:
        try:
            return tuple(int(clean[i:i+2], 16) for i in (0, 2, 4))  # type: ignore[return-value]
        except ValueError:
            pass
    return (37, 99, 235)


def _parse_step_spec(raw: str, default_index: int) -> dict:
    # Supports "x,y[:label[:caption]]" or "rect=x,y,w,h[:label[:caption]]"
    parts = raw.split(":", 2)
    geom = parts[0].strip()
    label = parts[1].strip() if len(parts) >= 2 and parts[1].strip() else str(default_index)
    caption = parts[2].strip() if len(parts) >= 3 else ""
    if geom.startswith("rect="):
        rx, ry, rw, rh = [float(v) for v in geom[5:].split(",")]
        return {
            "x": rx + rw / 2.0,
            "y": ry + rh / 2.0,
            "rect": [rx, ry, rw, rh],
            "label": label,
            "caption": caption,
        }
    cx, cy = [float(v) for v in geom.split(",")]
    return {"x": cx, "y": cy, "label": label, "caption": caption}


def _draw_macos_cursor(canvas: Image.Image, tip_x: float, tip_y: float, scale: float) -> None:
    """Draw a sharp macOS-style black pointer arrow with white outline and soft shadow."""
    # Classic macOS arrow polygon in logical points (tip at 0,0)
    pts_pt = [
        (0.0, 0.0),
        (0.0, 21.5),
        (5.2, 16.6),
        (9.2, 24.8),
        (12.2, 23.4),
        (8.3, 15.2),
        (15.2, 15.2),
    ]
    pts = [(tip_x + px * scale, tip_y + py * scale) for px, py in pts_pt]

    # Soft shadow layer
    shadow = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    sdraw = ImageDraw.Draw(shadow)
    s_pts = [(x + 1.5 * scale, y + 2.5 * scale) for x, y in pts]
    sdraw.polygon(s_pts, fill=(0, 0, 0, 105))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=max(1.5, 2.2 * scale)))
    canvas.alpha_composite(shadow)

    overlay = Image.new("RGBA", canvas.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    # White outer stroke via thick polygon + rounded outline
    outline_w = max(2, int(round(2.4 * scale)))
    for dx in (-outline_w, 0, outline_w):
        for dy in (-outline_w, 0, outline_w):
            if dx == 0 and dy == 0:
                continue
            draw.polygon([(x + dx, y + dy) for x, y in pts], fill=(255, 255, 255, 245))
    draw.polygon(pts, fill=(18, 20, 26, 255))
    canvas.alpha_composite(overlay)


def cmd_annotate(args: argparse.Namespace) -> None:
    base = Image.open(args.image).convert("RGBA")
    mult = 1.0 if args.coord_space == "pixels" else float(args.scale)
    accent = _parse_hex_rgb(args.accent)

    steps: list[dict] = []
    if args.steps_json:
        with open(args.steps_json, "r", encoding="utf-8") as f:
            raw_steps = json.load(f)
        if isinstance(raw_steps, dict) and "steps" in raw_steps:
            raw_steps = raw_steps["steps"]
        for idx, item in enumerate(raw_steps, start=1):
            if not isinstance(item, dict):
                continue
            if "x" not in item or "y" not in item:
                rect = item.get("rect")
                if isinstance(rect, (list, tuple)) and len(rect) == 4:
                    item = {
                        **item,
                        "x": float(rect[0]) + float(rect[2]) / 2.0,
                        "y": float(rect[1]) + float(rect[3]) / 2.0,
                    }
                else:
                    continue
            steps.append({
                "x": float(item["x"]),
                "y": float(item["y"]),
                "rect": item.get("rect"),
                "label": str(item.get("label") or idx),
                "caption": str(item.get("caption") or ""),
            })
    for idx, raw_s in enumerate(args.step or [], start=len(steps) + 1):
        steps.append(_parse_step_spec(raw_s, idx))

    if not steps:
        raise SystemExit("annotate requires --steps-json or at least one --step")

    cursor_idx = len(steps) - 1
    if args.cursor_step is not None and args.cursor_step != "last":
        if args.cursor_step == "none":
            cursor_idx = -1
        else:
            cursor_idx = max(0, min(len(steps) - 1, int(args.cursor_step) - 1))

    overlay = Image.new("RGBA", base.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    ui_scale = max(1.0, base.width / 1440.0)
    badge_font = _load_ui_font(max(13, int(round(14 * ui_scale))))
    cap_font = _load_ui_font(max(13, int(round(13.5 * ui_scale))))

    for idx, st in enumerate(steps):
        cx = st["x"] * mult
        cy = st["y"] * mult
        is_active = (idx == cursor_idx)

        # Optional target rectangle highlight
        rect = st.get("rect")
        if isinstance(rect, (list, tuple)) and len(rect) == 4:
            rx, ry, rw, rh = [float(v) * mult for v in rect]
            pad = 4.0 * ui_scale
            box = (rx - pad, ry - pad, rx + rw + pad, ry + rh + pad)
            draw.rounded_rectangle(
                box,
                radius=int(round(10 * ui_scale)),
                fill=(*accent, 34 if is_active else 18),
                outline=(*accent, 230 if is_active else 150),
                width=max(2, int(round(2.5 * ui_scale))),
            )

        # Click ripple rings on active step (or subtle ring on others)
        if is_active:
            for r_pt, alpha, lw in [(26, 75, 2.2), (16, 150, 2.5), (7, 210, 2.2)]:
                r_px = r_pt * ui_scale
                draw.ellipse(
                    (cx - r_px, cy - r_px, cx + r_px, cy + r_px),
                    outline=(*accent, alpha),
                    width=max(2, int(round(lw * ui_scale))),
                )
            draw.ellipse(
                (cx - 3.5 * ui_scale, cy - 3.5 * ui_scale, cx + 3.5 * ui_scale, cy + 3.5 * ui_scale),
                fill=(*accent, 235),
            )

        # Numbered step badge
        badge_r = 13 * ui_scale
        bx = cx - 20 * ui_scale
        by = cy - 22 * ui_scale
        bx = max(badge_r + 6, min(base.width - badge_r - 6, bx))
        by = max(badge_r + 6, min(base.height - badge_r - 6, by))
        draw.ellipse(
            (bx - badge_r - 2, by - badge_r - 2, bx + badge_r + 2, by + badge_r + 2),
            fill=(255, 255, 255, 245),
        )
        draw.ellipse(
            (bx - badge_r, by - badge_r, bx + badge_r, by + badge_r),
            fill=(*accent, 255) if is_active else (30, 41, 59, 240),
        )
        lbl = st["label"]
        tb = draw.textbbox((0, 0), lbl, font=badge_font)
        tw, th = tb[2] - tb[0], tb[3] - tb[1]
        draw.text((bx - tw / 2 - tb[0], by - th / 2 - tb[1]), lbl, fill=(255, 255, 255, 255), font=badge_font)

        # Optional caption pill next to badge
        caption = st.get("caption", "")
        if caption:
            cb = draw.textbbox((0, 0), caption, font=cap_font)
            cw, ch = cb[2] - cb[0], cb[3] - cb[1]
            px_pad = 10 * ui_scale
            py_pad = 6 * ui_scale
            pill_w = cw + px_pad * 2
            pill_h = ch + py_pad * 2
            px = bx + badge_r + 8 * ui_scale
            if px + pill_w > base.width - 12:
                px = max(12, bx - badge_r - 8 * ui_scale - pill_w)
            py = max(12, min(base.height - pill_h - 12, by - pill_h / 2))
            draw.rounded_rectangle(
                (px, py, px + pill_w, py + pill_h),
                radius=int(round(pill_h / 2)),
                fill=(15, 23, 42, 228),
                outline=(255, 255, 255, 190),
                width=max(1, int(round(1.5 * ui_scale))),
            )
            draw.text(
                (px + px_pad - cb[0], py + py_pad - cb[1]),
                caption,
                fill=(248, 250, 252, 255),
                font=cap_font,
            )

    base.alpha_composite(overlay)

    if 0 <= cursor_idx < len(steps):
        active = steps[cursor_idx]
        _draw_macos_cursor(base, active["x"] * mult, active["y"] * mult, ui_scale * 1.15)

    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    base.convert("RGB").save(args.out, optimize=True)
    print(f"Saved annotated tutorial image ({len(steps)} step(s)) -> {args.out}")


def cmd_contact_sheet(args: argparse.Namespace) -> None:
    files = sorted(
        p for p in glob.glob(os.path.join(args.input_dir, "*.png"))
        if os.path.basename(p) != os.path.basename(args.out_image)
        and not os.path.basename(p).endswith("-raw.png")
    )
    if not files:
        raise SystemExit(f"No PNGs found in {args.input_dir}")

    cols = args.cols
    rows = math.ceil(len(files) / cols)
    cell_w, cell_h = 520, 340
    pad, label_h = 20, 32
    sheet_w = cols * cell_w + (cols + 1) * pad
    sheet_h = rows * (cell_h + label_h) + (rows + 1) * pad
    sheet = Image.new("RGB", (sheet_w, sheet_h), (22, 24, 30))
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default()

    html_cards = []
    for idx, fpath in enumerate(files):
        r, c = divmod(idx, cols)
        x0 = pad + c * (cell_w + pad)
        y0 = pad + r * (cell_h + label_h + pad)
        im = Image.open(fpath)
        orig_w, orig_h = im.size
        kb = os.path.getsize(fpath) / 1024.0
        thumb = im.convert("RGBA")
        thumb.thumbnail((cell_w, cell_h), Image.LANCZOS)
        bg = Image.new("RGBA", (cell_w, cell_h), (34, 37, 46, 255))
        tx = (cell_w - thumb.width) // 2
        ty = (cell_h - thumb.height) // 2
        bg.alpha_composite(thumb, (tx, ty))
        sheet.paste(bg.convert("RGB"), (x0, y0))
        name = os.path.basename(fpath)
        label = f"{name}  [{orig_w}x{orig_h} · {kb:.0f} KB]"
        draw.text((x0 + 4, y0 + cell_h + 8), label, fill=(230, 234, 242), font=font)
        html_cards.append(
            f'<div class="card"><img src="{html.escape(name)}" alt="{html.escape(name)}">'
            f'<div class="meta">{html.escape(label)}</div></div>'
        )

    os.makedirs(os.path.dirname(os.path.abspath(args.out_image)), exist_ok=True)
    sheet.save(args.out_image, optimize=True)
    print(f"Saved contact sheet ({len(files)} images) -> {args.out_image}")

    if args.out_html:
        doc = f"""<!doctype html><html><head><meta charset="utf-8"><title>App Screenshot Studio Review</title>
<style>body{{margin:0;padding:24px;background:#14161c;color:#e8ecf5;font:13px/1.4 -apple-system,sans-serif}}
.grid{{display:grid;grid-template-columns:repeat(auto-fill,minmax(420px,1fr));gap:18px}}
.card{{background:#1e212b;border:1px solid #2e3342;border-radius:12px;padding:12px}}
.card img{{width:100%;height:auto;border-radius:8px;background:#111}}
.meta{{margin-top:8px;color:#aeb7ca;font-family:ui-monospace,monospace;font-size:12px}}</style></head>
<body><h2>App Screenshot Studio · Batch Review ({len(files)} assets)</h2><div class="grid">{''.join(html_cards)}</div></body></html>"""
        with open(args.out_html, "w", encoding="utf-8") as f:
            f.write(doc)
        print(f"Saved HTML review board -> {args.out_html}")


def main() -> None:
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_clean = sub.add_parser("clean")
    p_clean.add_argument("--raw", required=True)
    p_clean.add_argument("--windows", default="")
    p_clean.add_argument("--backdrop", default="")
    p_clean.add_argument("--out-prefix", required=True)
    p_clean.add_argument("--scale", type=float, default=2.0)
    p_clean.add_argument("--menubar-pt", type=float, default=32.0)
    p_clean.add_argument("--delivery-size", default="1600x1000")
    p_clean.add_argument("--pill-max-height-pt", type=int, default=130)
    p_clean.add_argument("--pill-inset-pt", type=int, default=14)
    p_clean.set_defaults(func=cmd_clean)

    p_ann = sub.add_parser("annotate")
    p_ann.add_argument("--image", required=True)
    p_ann.add_argument("--out", required=True)
    p_ann.add_argument("--steps-json", default="")
    p_ann.add_argument("--step", action="append", default=[], help="x,y[:label[:caption]] or rect=x,y,w,h[:label[:caption]]")
    p_ann.add_argument("--scale", type=float, default=2.0)
    p_ann.add_argument("--coord-space", choices=["points", "pixels"], default="points")
    p_ann.add_argument("--accent", default="#2563EB")
    p_ann.add_argument("--cursor-step", default="last", help="1-based step index, 'last', or 'none'")
    p_ann.set_defaults(func=cmd_annotate)

    p_cs = sub.add_parser("contact-sheet")
    p_cs.add_argument("--input-dir", required=True)
    p_cs.add_argument("--out-image", required=True)
    p_cs.add_argument("--out-html", default="")
    p_cs.add_argument("--cols", type=int, default=3)
    p_cs.set_defaults(func=cmd_contact_sheet)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
