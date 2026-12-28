import fs from "node:fs";
import path from "node:path";

export interface UserscriptMetadata {
  name: string;
  namespace: string;
  version: string;
  description: string;
  matches: string[];
  excludes: string[];
  runAt: "document-start" | "document-end" | "document-idle";
  grants: string[];
}

export interface BrowserUserscriptRecord {
  id: string;
  enabled: boolean;
  builtin?: boolean;
  code: string;
  meta: UserscriptMetadata;
  updatedAt: number;
}

export function parseUserscriptMetadata(code: string): UserscriptMetadata {
  const meta: UserscriptMetadata = {
    name: "Untitled Userscript",
    namespace: "tedcub.userscript",
    version: "1.0.0",
    description: "",
    matches: [],
    excludes: [],
    runAt: "document-idle",
    grants: [],
  };
  const blockMatch = code.match(/\/\/\s*==UserScript==([\s\S]*?)\/\/\s*==\/UserScript==/i);
  if (!blockMatch) return meta;
  const lines = blockMatch[1].split(/\r?\n/);
  for (const line of lines) {
    const m = line.match(/^\s*\/\/\s*@([a-zA-Z0-9_-]+)\s+(.*?)\s*$/);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const val = m[2].trim();
    if (!val) continue;
    switch (key) {
      case "name":
        meta.name = val;
        break;
      case "namespace":
        meta.namespace = val;
        break;
      case "version":
        meta.version = val;
        break;
      case "description":
        meta.description = val;
        break;
      case "match":
      case "include":
        meta.matches.push(val);
        break;
      case "exclude":
        meta.excludes.push(val);
        break;
      case "run-at":
        if (val === "document-start" || val === "document-end" || val === "document-idle") {
          meta.runAt = val;
        }
        break;
      case "grant":
        meta.grants.push(val);
        break;
    }
  }
  if (meta.matches.length === 0) {
    meta.matches.push("*://*/*");
  }
  return meta;
}

/** Convert a Tampermonkey/WebExtension `@match` or `@include` glob pattern to RegExp. */
export function matchPatternToRegExp(pattern: string): RegExp {
  const trimmed = pattern.trim();
  if (trimmed === "<all_urls>" || trimmed === "*" || trimmed === "*://*/*") {
    return /^https?:\/\/.+$/i;
  }
  if (trimmed.startsWith("/") && trimmed.endsWith("/") && trimmed.length > 2) {
    try {
      return new RegExp(trimmed.slice(1, -1), "i");
    } catch {
      // fall through to glob
    }
  }
  const escaped = trimmed
    .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\\\*/g, "*")
    .replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i");
}

export function doesUserscriptMatchUrl(meta: UserscriptMetadata, url: string): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  for (const ex of meta.excludes) {
    if (matchPatternToRegExp(ex).test(url)) return false;
  }
  for (const inc of meta.matches) {
    if (matchPatternToRegExp(inc).test(url)) return true;
  }
  return false;
}

export function buildUserscriptRuntimePayload(script: BrowserUserscriptRecord): string {
  const storagePrefix = `tedcub_gm_${script.id.replace(/[^a-zA-Z0-9_-]/g, "_")}_`;
  const infoJson = JSON.stringify({
    script: {
      name: script.meta.name,
      version: script.meta.version,
      namespace: script.meta.namespace,
      description: script.meta.description,
    },
    scriptHandler: "Tedcub Userscripts",
    version: "1.0.0",
  });
  return `(function(){try{
const __prefix=${JSON.stringify(storagePrefix)};
const GM_info=${infoJson};
function GM_addStyle(css){var s=document.createElement('style');s.setAttribute('data-tedcub-us',${JSON.stringify(script.id)});s.textContent=String(css||'');(document.head||document.documentElement).appendChild(s);return s;}
function GM_getValue(k,def){try{var v=localStorage.getItem(__prefix+k);return v===null?def:JSON.parse(v);}catch(e){return def;}}
function GM_setValue(k,v){try{localStorage.setItem(__prefix+k,JSON.stringify(v));}catch(e){}}
function GM_deleteValue(k){try{localStorage.removeItem(__prefix+k);}catch(e){}}
const GM={info:GM_info,addStyle:GM_addStyle,getValue:async(k,d)=>GM_getValue(k,d),setValue:async(k,v)=>GM_setValue(k,v),deleteValue:async(k)=>GM_deleteValue(k)};
${script.code}
}catch(e){console.warn('[Tedcub Userscript error]',${JSON.stringify(script.meta.name)},e);}})();`;
}

const BUILTIN_STARTER_SCRIPTS: Array<{ id: string; enabled: boolean; code: string }> = [
  {
    id: "builtin-unlock-copy",
    enabled: false,
    code: `// ==UserScript==
// @name         解除网页复制与选中限制
// @namespace    tedcub.builtin
// @version      1.0.0
// @description  允许在限制复制/右键的文档站点自由选中文字与复制
// @match        *://*/*
// @grant        GM_addStyle
// ==/UserScript==
GM_addStyle('* { user-select: text !important; -webkit-user-select: text !important; }');
['copy','cut','selectstart','contextmenu'].forEach(ev => {
  window.addEventListener(ev, e => e.stopPropagation(), true);
});`,
  },
  {
    id: "builtin-video-speed",
    enabled: false,
    code: `// ==UserScript==
// @name         视频倍速快捷键 ([ / ] / \\)
// @namespace    tedcub.builtin
// @version      1.0.0
// @description  按 [ 减速、] 加速、\\ 重置 1.0x，支持主流 HTML5 视频站
// @match        *://*/*
// @grant        none
// ==/UserScript==
window.addEventListener('keydown', function(e) {
  if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  var v = document.querySelector('video');
  if (!v) return;
  if (e.key === ']') v.playbackRate = Math.min(4, +(v.playbackRate + 0.25).toFixed(2));
  else if (e.key === '[') v.playbackRate = Math.max(0.25, +(v.playbackRate - 0.25).toFixed(2));
  else if (e.key === '\\\\') v.playbackRate = 1.0;
});`,
  },
  {
    id: "builtin-github-wide",
    enabled: false,
    code: `// ==UserScript==
// @name         GitHub 宽屏代码阅读增强
// @namespace    tedcub.builtin
// @version      1.0.0
// @description  放宽 GitHub 仓库与 PR Diff 区域宽度，提升代码审查可读性
// @match        https://github.com/*
// @grant        GM_addStyle
// ==/UserScript==
GM_addStyle('.container-xl, .container-lg { max-width: 96vw !important; }');`,
  },
  {
    id: "builtin-eye-care-dim",
    enabled: false,
    code: `// ==UserScript==
// @name         护眼柔和阅读滤镜
// @namespace    tedcub.builtin
// @version      1.0.0
// @description  为刺眼的纯白页面增加柔和护眼暖色微调
// @match        *://*/*
// @grant        GM_addStyle
// ==/UserScript==
GM_addStyle('html { filter: sepia(0.08) contrast(0.97); }');`,
  },
];

export class BrowserUserscriptsStore {
  private readonly filePath: string;
  private scripts: BrowserUserscriptRecord[];

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, "browser-userscripts.json");
    this.scripts = this.load();
  }

  private load(): BrowserUserscriptRecord[] {
    let loaded: BrowserUserscriptRecord[] = [];
    try {
      if (fs.existsSync(this.filePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
        if (Array.isArray(parsed)) {
          loaded = parsed
            .filter((s): s is BrowserUserscriptRecord => Boolean(s) && typeof s.id === "string" && typeof s.code === "string")
            .map((s) => ({
              ...s,
              meta: parseUserscriptMetadata(s.code),
            }));
        }
      }
    } catch {
      loaded = [];
    }
    const existingIds = new Set(loaded.map((s) => s.id));
    for (const starter of BUILTIN_STARTER_SCRIPTS) {
      if (!existingIds.has(starter.id)) {
        loaded.push({
          id: starter.id,
          enabled: starter.enabled,
          builtin: true,
          code: starter.code,
          meta: parseUserscriptMetadata(starter.code),
          updatedAt: Date.now(),
        });
      }
    }
    return loaded;
  }

  private save(): void {
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.scripts, null, 2), "utf8");
    } catch {
      // ignore fs errors
    }
  }

  list(): BrowserUserscriptRecord[] {
    return this.scripts.map((s) => ({ ...s, meta: { ...s.meta, matches: [...s.meta.matches], excludes: [...s.meta.excludes], grants: [...s.meta.grants] } }));
  }

  upsert(input: { id?: string; code: string; enabled?: boolean }): BrowserUserscriptRecord {
    const code = String(input.code || "").trim();
    if (!code) throw new Error("Userscript code cannot be empty");
    const meta = parseUserscriptMetadata(code);
    const id = input.id?.trim() || `us-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const idx = this.scripts.findIndex((s) => s.id === id);
    const record: BrowserUserscriptRecord = {
      id,
      enabled: typeof input.enabled === "boolean" ? input.enabled : idx >= 0 ? this.scripts[idx].enabled : true,
      builtin: idx >= 0 ? this.scripts[idx].builtin : false,
      code,
      meta,
      updatedAt: Date.now(),
    };
    if (idx >= 0) {
      this.scripts[idx] = record;
    } else {
      this.scripts.unshift(record);
    }
    this.save();
    return record;
  }

  setEnabled(id: string, enabled: boolean): BrowserUserscriptRecord | null {
    const idx = this.scripts.findIndex((s) => s.id === id);
    if (idx < 0) return null;
    this.scripts[idx] = { ...this.scripts[idx], enabled, updatedAt: Date.now() };
    this.save();
    return this.scripts[idx];
  }

  remove(id: string): boolean {
    const before = this.scripts.length;
    this.scripts = this.scripts.filter((s) => s.id !== id || s.builtin);
    const removed = this.scripts.length < before;
    if (removed) this.save();
    return removed;
  }

  getMatchingPayloads(url: string): Array<{ id: string; name: string; runAt: string; payload: string }> {
    return this.scripts
      .filter((s) => s.enabled && doesUserscriptMatchUrl(s.meta, url))
      .map((s) => ({
        id: s.id,
        name: s.meta.name,
        runAt: s.meta.runAt,
        payload: buildUserscriptRuntimePayload(s),
      }));
  }
}
