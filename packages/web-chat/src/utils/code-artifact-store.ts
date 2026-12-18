export interface VirtualCodeArtifact {
  id: string;
  virtualPath: string;
  filename: string;
  language: string;
  content: string;
  lineCount: number;
  createdAt: number;
}

const store = new Map<string, VirtualCodeArtifact>();

const LANG_EXT_MAP: Record<string, string> = {
  ts: "ts",
  typescript: "ts",
  tsx: "tsx",
  js: "js",
  javascript: "js",
  jsx: "jsx",
  py: "py",
  python: "py",
  html: "html",
  htm: "html",
  css: "css",
  scss: "scss",
  json: "json",
  md: "md",
  markdown: "md",
  sh: "sh",
  bash: "sh",
  zsh: "sh",
  ps1: "ps1",
  powershell: "ps1",
  sql: "sql",
  yaml: "yml",
  yml: "yml",
  toml: "toml",
  xml: "xml",
  svg: "svg",
  go: "go",
  rs: "rs",
  rust: "rs",
  java: "java",
  kt: "kt",
  swift: "swift",
  cs: "cs",
  csharp: "cs",
  cpp: "cpp",
  c: "c",
  vue: "vue",
  svelte: "svelte",
  dockerfile: "Dockerfile",
};

function simpleHash(str: string): string {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function inferCodeBlockFilename(code: string, language: string): string {
  const firstLines = code.split(/\r?\n/).slice(0, 3);
  const pathPatterns = [
    /(?:\/\/|#|\/\*|<!--|--)\s*(?:file(?:name)?\s*[:=]\s*)?([\w./\\-]+\.[A-Za-z0-9]{1,10})\b/i,
    /^\s*(?:file(?:name)?\s*[:=]\s*)([\w./\\-]+\.[A-Za-z0-9]{1,10})\b/i,
  ];
  for (const line of firstLines) {
    for (const re of pathPatterns) {
      const m = line.match(re);
      if (m?.[1]) {
        const base = m[1].replace(/\\/g, "/").split("/").pop() || m[1];
        if (base.length <= 64) return base;
      }
    }
  }
  const cleanLang = (language || "").toLowerCase().trim();
  const ext = LANG_EXT_MAP[cleanLang] || (cleanLang && /^[a-z0-9]{1,8}$/.test(cleanLang) ? cleanLang : "txt");
  if (ext === "Dockerfile") return "Dockerfile";
  return `code.${ext}`;
}

export function registerVirtualCodeArtifact(
  content: string,
  language: string,
  explicitFilename?: string,
): VirtualCodeArtifact {
  const filename = explicitFilename?.trim() || inferCodeBlockFilename(content, language);
  const id = simpleHash(`${filename}:${language}:${content.length}:${content.slice(0, 200)}:${content.slice(-120)}`);
  const virtualPath = `code-preview://${id}/${encodeURIComponent(filename)}`;
  const existing = store.get(virtualPath);
  if (existing) {
    existing.content = content;
    existing.lineCount = content.split(/\r?\n/).length;
    return existing;
  }
  const entry: VirtualCodeArtifact = {
    id,
    virtualPath,
    filename,
    language: language || "text",
    content,
    lineCount: content.split(/\r?\n/).length,
    createdAt: Date.now(),
  };
  store.set(virtualPath, entry);
  if (store.size > 200) {
    const oldestKey = store.keys().next().value;
    if (oldestKey) store.delete(oldestKey);
  }
  return entry;
}

export function getVirtualCodeArtifact(virtualPath: string): VirtualCodeArtifact | null {
  return store.get(virtualPath.trim()) ?? null;
}

export function isVirtualCodeArtifactPath(targetPath: string): boolean {
  return /^code-preview:\/\//i.test(targetPath.trim());
}
