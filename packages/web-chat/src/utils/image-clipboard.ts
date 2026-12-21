import type { CSSProperties } from "react";

export type ImageBackdropMode = "white" | "checker" | "dark";

export function nextImageBackdrop(cur: ImageBackdropMode): ImageBackdropMode {
  if (cur === "white") return "checker";
  if (cur === "checker") return "dark";
  return "white";
}

export function getImageBackdropStyle(mode: ImageBackdropMode): CSSProperties {
  if (mode === "checker") {
    return {
      backgroundColor: "#ffffff",
      backgroundImage:
        "linear-gradient(45deg, #dbe2ea 25%, transparent 25%), linear-gradient(-45deg, #dbe2ea 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #dbe2ea 75%), linear-gradient(-45deg, transparent 75%, #dbe2ea 75%)",
      backgroundSize: "16px 16px",
      backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
    };
  }
  if (mode === "dark") {
    return {
      backgroundColor: "#0f172a",
    };
  }
  return { backgroundColor: "#ffffff" };
}

export function getImageBackdropLabel(mode: ImageBackdropMode, isEn: boolean): string {
  if (mode === "checker") return isEn ? "Backdrop: Checkerboard" : "背景：透明棋盘格";
  if (mode === "dark") return isEn ? "Backdrop: Dark" : "背景：深色底";
  return isEn ? "Backdrop: White" : "背景：纯白底";
}

async function rasterizeToPngBlob(src: string, svgSource?: string | null): Promise<Blob> {
  let effectiveSrc = src;
  let revokeUrl: string | null = null;
  if (svgSource) {
    const svgBlob = new Blob([svgSource], { type: "image/svg+xml;charset=utf-8" });
    effectiveSrc = URL.createObjectURL(svgBlob);
    revokeUrl = effectiveSrc;
  }

  try {
    const img = new Image();
    img.crossOrigin = "anonymous";
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Image decode failed"));
      img.src = effectiveSrc;
    });
    const w = Math.max(1, img.naturalWidth || 1024);
    const h = Math.max(1, img.naturalHeight || 1024);
    const maxDim = 4096;
    const scale = Math.max(w, h) > maxDim ? maxDim / Math.max(w, h) : 1;
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.drawImage(img, 0, 0, cw, ch);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!blob) throw new Error("PNG export failed");
    return blob;
  } finally {
    if (revokeUrl) URL.revokeObjectURL(revokeUrl);
  }
}

/**
 * Copy a raster or SVG image to the system clipboard as `image/png`.
 * Falls back cleanly to copying the SVG markup or returning `false` on restricted origins.
 */
export async function copyImageToClipboard(opts: {
  src: string;
  isSvg?: boolean;
  svgSource?: string | null;
}): Promise<"image" | "svg-text" | "failed"> {
  if (typeof navigator === "undefined" || !navigator.clipboard) {
    return "failed";
  }

  const canWriteItem = typeof ClipboardItem !== "undefined" && typeof navigator.clipboard.write === "function";
  if (canWriteItem) {
    try {
      let pngBlob: Blob | null = null;
      if (!opts.isSvg && opts.src) {
        try {
          const res = await fetch(opts.src);
          if (res.ok) {
            const rawBlob = await res.blob();
            if (rawBlob.type === "image/png") {
              pngBlob = rawBlob;
            }
          }
        } catch {
          // fall through to canvas rasterization
        }
      }
      if (!pngBlob) {
        pngBlob = await rasterizeToPngBlob(opts.src, opts.isSvg ? opts.svgSource : undefined);
      }
      await navigator.clipboard.write([
        new ClipboardItem({ "image/png": pngBlob }),
      ]);
      return "image";
    } catch {
      // fall through for SVG text copy or failure
    }
  }

  if (opts.isSvg && opts.svgSource) {
    try {
      await navigator.clipboard.writeText(opts.svgSource);
      return "svg-text";
    } catch {
      return "failed";
    }
  }

  return "failed";
}
