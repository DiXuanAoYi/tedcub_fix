#!/usr/bin/env python3
"""Generate a clean Apple wallpaper backdrop (JPG) for desktop stage captures.

Source wallpapers remain untouched inside /System/Library/Desktop Pictures/.
Usage:
  stage_wallpaper.py --name Sonoma --width 2880 --height 1800 --crop-top 0.35 --flip --out /tmp/wp.jpg
"""
import argparse
import os
import subprocess
import tempfile
from PIL import Image


def main() -> None:
    parser = argparse.ArgumentParser(description="Build clean stage wallpaper from macOS Desktop Pictures.")
    parser.add_argument("--name", default="Sonoma", help="Wallpaper name in /System/Library/Desktop Pictures (without .heic)")
    parser.add_argument("--src", default=None, help="Explicit source image path (overrides --name)")
    parser.add_argument("--width", type=int, default=2880)
    parser.add_argument("--height", type=int, default=1800)
    parser.add_argument("--crop-top", type=float, default=0.30, help="Vertical crop offset ratio (0.0 - 1.0)")
    parser.add_argument("--flip", action="store_true", help="Flip top-bottom (useful when Liquid Glass sits near bottom)")
    parser.add_argument("--out", required=True, help="Output JPEG path")
    args = parser.parse_args()

    src_path = args.src or f"/System/Library/Desktop Pictures/{args.name}.heic"
    if not os.path.exists(src_path):
        raise FileNotFoundError(f"Wallpaper not found: {src_path}")

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_jpg = os.path.join(tmpdir, "decoded.jpg")
        subprocess.run(
            ["sips", "-s", "format", "jpeg", "-Z", str(max(args.width, 3200)), src_path, "--out", tmp_jpg],
            check=True,
            capture_output=True,
        )
        im = Image.open(tmp_jpg).convert("RGB")
        w, h = im.size
        target_ratio = args.width / args.height
        crop_h = min(h, int(round(w / target_ratio)))
        crop_w = min(w, int(round(crop_h * target_ratio)))
        top = max(0, min(h - crop_h, int((h - crop_h) * args.crop_top)))
        left = max(0, (w - crop_w) // 2)
        out = im.crop((left, top, left + crop_w, top + crop_h)).resize((args.width, args.height), Image.LANCZOS)
        if args.flip:
            out = out.transpose(Image.FLIP_TOP_BOTTOM)
        os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
        out.save(args.out, quality=94)
        print(f"Saved wallpaper ({args.width}x{args.height}) -> {args.out}")


if __name__ == "__main__":
    main()
