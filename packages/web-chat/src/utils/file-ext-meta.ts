/**
 * Shared extension → { color, 2-letter badge } mapping.
 * Used by the right-pane File Tree rows AND by inline file-reference chips in chat bubbles,
 * so both surfaces show identical badges (TS / TX / CS / MJ / HT / …) for the same file.
 */
export interface FileExtMeta {
  color: string;
  label: string;
}

const EXT_META_MAP: Record<string, [string, string]> = {
  ts: ["#3b82f6", "TS"],
  tsx: ["#0ea5e9", "TX"],
  js: ["#f59e0b", "JS"],
  jsx: ["#f59e0b", "JS"],
  mjs: ["#f59e0b", "MJ"],
  cjs: ["#f59e0b", "CJ"],
  md: ["#64748b", "MD"],
  json: ["#a16207", "{}"],
  css: ["#8b5cf6", "CS"],
  scss: ["#8b5cf6", "SC"],
  html: ["#ef4444", "HT"],
  htm: ["#ef4444", "HT"],
  png: ["#ec4899", "PN"],
  jpg: ["#ec4899", "JPG"],
  jpeg: ["#ec4899", "JPG"],
  gif: ["#ec4899", "GF"],
  webp: ["#ec4899", "WP"],
  avif: ["#ec4899", "AV"],
  svg: ["#f97316", "SV"],
  mp4: ["#7c3aed", "MP4"],
  mov: ["#7c3aed", "VID"],
  webm: ["#7c3aed", "VID"],
  m4v: ["#7c3aed", "VID"],
  mkv: ["#7c3aed", "VID"],
  avi: ["#7c3aed", "VID"],
  ogv: ["#7c3aed", "VID"],
  mp3: ["#06b6d4", "MP3"],
  wav: ["#06b6d4", "WAV"],
  m4a: ["#06b6d4", "M4A"],
  pdf: ["#dc2626", "PDF"],
  py: ["#22c55e", "PY"],
  yml: ["#0f766e", "YM"],
  yaml: ["#0f766e", "YM"],
};

export function getFileExtMeta(nameOrPath: string): FileExtMeta {
  const clean = String(nameOrPath || "").replace(/\\/g, "/").split(/[?#]/)[0];
  const base = clean.split("/").pop() || clean;
  const m = /\.([a-z0-9]+)$/i.exec(base);
  const ext = m ? m[1].toLowerCase() : "";
  const hit = EXT_META_MAP[ext];
  return hit
    ? { color: hit[0], label: hit[1] }
    : { color: "#94a3b8", label: ext ? ext.slice(0, 2).toUpperCase() : "·" };
}
