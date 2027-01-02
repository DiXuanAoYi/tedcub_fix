import React, { useContext, useEffect, useMemo, useState } from "react";
import ReactMarkdown, { defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy, ExternalLink, FileImage } from "lucide-react";
import { ensureHighlightLanguage, highlightCodeSync } from "../utils/lazy-highlight";
import { getDocRehypePluginsSync, loadDocRehypePlugins } from "../utils/lazy-doc-rehype";
import { isLikelyLocalFilePath, normalizeArtifactPath } from "../plugins/artifact-extractor";
import {
  inferCodeBlockFilename,
  registerVirtualCodeArtifact,
} from "../utils/code-artifact-store";
import {
  InlineArtifactImage,
  InlineFileLink,
  isImageFilePath,
  resolveImageSrcSet,
  resolveInlineImageUrl,
  resolveRelativeLocalPath,
  rewriteBareLocalPathsForDisplay,
} from "../utils/file-link";
import { splitStreamTokens } from "../utils/streaming-motion";
import {
  FileRefChip,
  FileRefsContext,
  buildFileRefs,
  linkifyMarkdownFileRefs,
  parseFileRef,
  parseFileRefHref,
} from "../utils/file-refs";

const InTableContext = React.createContext(false);
const InLinkContext = React.createContext(false);

function safeMarkdownUrlTransform(url: string): string {
  const trimmed = (url || "").trim();
  if (
    trimmed.startsWith("file://") ||
    trimmed.startsWith("fileref://") ||
    trimmed.startsWith("/api/uploads/") ||
    trimmed.startsWith("/api/artifacts/raw") ||
    trimmed.startsWith("~/") ||
    /^[a-zA-Z]:(?:\\|\/(?!\/))/.test(trimmed)
  ) {
    return trimmed;
  }
  if (
    trimmed.startsWith("/") &&
    !trimmed.startsWith("//") &&
    isLikelyLocalFilePath(trimmed)
  ) {
    return trimmed;
  }
  return defaultUrlTransform(trimmed);
}

function hasImageDescendant(node: React.ReactNode): boolean {
  if (!node) return false;
  if (Array.isArray(node)) return node.some(hasImageDescendant);
  if (React.isValidElement<{ children?: React.ReactNode; src?: string }>(node)) {
    if (
      node.type === "img" ||
      node.type === InlineArtifactImage ||
      node.type === MarkdownImage ||
      node.type === DocumentImage ||
      typeof node.props.src === "string"
    ) {
      return true;
    }
    return hasImageDescendant(node.props.children);
  }
  return false;
}

function extractNodePlainText(node: React.ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractNodePlainText).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractNodePlainText(node.props.children);
  }
  return "";
}

const SHORT_INLINE_SHELL_LANGS = new Set(["sh", "bash", "zsh", "shell", "powershell", "ps1", "cmd", "console"]);

function CodeBlock({
  className,
  children,
  softWrap = false,
  onOpenArtifact,
}: {
  className?: string;
  children?: React.ReactNode;
  softWrap?: boolean;
  onOpenArtifact?: (path: string, label?: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const [inlineExpanded, setInlineExpanded] = useState(false);
  const [hlVersion, setHlVersion] = useState(0);
  const langMatch = /language-([\w-]+)/.exec(className || "");
  const language = langMatch?.[1] || "";
  const plainCode = extractNodePlainText(children);
  const lineCount = plainCode ? plainCode.replace(/\n$/, "").split(/\r?\n/).length : 0;

  const highlightedHtml = useMemo(
    () => (language ? highlightCodeSync(plainCode, language) : null),
    [plainCode, language, hlVersion],
  );

  useEffect(() => {
    if (!language || highlightedHtml !== null) return;
    let cancelled = false;
    void ensureHighlightLanguage(language).then((loaded) => {
      if (loaded && !cancelled) {
        setHlVersion((v) => v + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [language, highlightedHtml]);

  const collapsePref =
    typeof window !== "undefined"
      ? window.localStorage.getItem("tedcub_code_collapse_mode") || "auto"
      : "auto";
  const isDetailedCodeFile =
    Boolean(onOpenArtifact) &&
    collapsePref !== "never" &&
    (collapsePref === "always"
      ? lineCount >= 2
      : lineCount >= 6 ||
        (!SHORT_INLINE_SHELL_LANGS.has(language.toLowerCase()) &&
          (lineCount >= 4 || plainCode.length >= 220)));

  const inferredFilename = inferCodeBlockFilename(plainCode, language);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(plainCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard denial
    }
  };

  const handleOpenInRightPane = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!onOpenArtifact) return;
    const entry = registerVirtualCodeArtifact(plainCode, language, inferredFilename);
    onOpenArtifact(entry.virtualPath, entry.filename);
  };

  const langLower = language.toLowerCase();
  const isHtmlBlock =
    langLower === "html" ||
    langLower === "htm" ||
    (langLower === "" && /^\s*(?:<!doctype html|<html\b)/i.test(plainCode));
  const isSvgBlock =
    langLower === "svg" ||
    (langLower === "xml" && /<svg[\s>]/i.test(plainCode)) ||
    /^\s*<svg[\s>]/i.test(plainCode);

  // Inline HTML / SVG Live Preview Card right inside chat replies (with toggleable Source + Right-Pane sync)
  if ((isHtmlBlock || isSvgBlock) && plainCode.trim().length > 20 && !inlineExpanded) {
    const visualFilename = isSvgBlock
      ? inferredFilename.endsWith(".svg")
        ? inferredFilename
        : "illustration.svg"
      : inferredFilename.endsWith(".html") || inferredFilename.endsWith(".htm")
        ? inferredFilename
        : "preview.html";
    const handleOpenVisual = (e: React.MouseEvent) => {
      e.stopPropagation();
      if (!onOpenArtifact) return;
      const entry = registerVirtualCodeArtifact(plainCode, isSvgBlock ? "svg" : "html", visualFilename);
      onOpenArtifact(entry.virtualPath, entry.filename);
    };
    const svgDataUri = isSvgBlock
      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(plainCode)}`
      : "";
    return (
      <div className="my-2.5 overflow-hidden rounded-xl border border-slate-200/90 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 bg-slate-50/90 px-3 py-1.5 text-[11px]">
          <button
            type="button"
            onClick={handleOpenVisual}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            title="点击在右侧栏放大预览并查看源码"
          >
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold uppercase text-white ${
                isSvgBlock ? "bg-violet-600" : "bg-orange-600"
              }`}
            >
              {isSvgBlock ? "SVG" : "HTML"}
            </span>
            <span className="truncate font-mono font-semibold text-slate-900">{visualFilename}</span>
            <span className="shrink-0 text-[10px] text-slate-400">· 实时预览</span>
          </button>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setInlineExpanded(true);
              }}
              className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] font-medium text-slate-600 hover:bg-slate-100"
            >
              源码
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] text-slate-600 hover:bg-slate-100"
            >
              {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
              <span>{copied ? "已复制" : "复制"}</span>
            </button>
            {onOpenArtifact && (
              <button
                type="button"
                onClick={handleOpenVisual}
                className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10.5px] font-semibold text-blue-700 hover:bg-blue-100"
              >
                右侧栏打开 →
              </button>
            )}
          </div>
        </div>
        {isSvgBlock ? (
          <div
            onClick={handleOpenVisual}
            className="flex max-h-[260px] cursor-pointer items-center justify-center overflow-hidden bg-slate-50/40 p-3"
          >
            <img
              src={svgDataUri}
              alt={visualFilename}
              className="max-h-[236px] max-w-full object-contain"
            />
          </div>
        ) : (
          <div className="relative h-[240px] w-full overflow-hidden bg-white">
            <iframe
              title={visualFilename}
              srcDoc={plainCode}
              sandbox="allow-scripts allow-forms"
              className="h-full w-full border-0 bg-white"
            />
          </div>
        )}
      </div>
    );
  }

  if (isDetailedCodeFile && !inlineExpanded) {
    return (
      <div className="my-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/90 bg-slate-50/90 px-3 py-2 text-slate-800 transition hover:border-slate-300 hover:bg-white">
        <button
          type="button"
          onClick={handleOpenInRightPane}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          title="点击在右侧栏查看完整代码"
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-slate-900/90 font-mono text-[10px] font-semibold uppercase text-white">
            {(language || "code").slice(0, 3)}
          </span>
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] font-medium text-slate-900">
            {inferredFilename}
          </span>
          <span className="shrink-0 rounded-md bg-slate-200/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
            {lineCount} 行
          </span>
          <span className="shrink-0 text-[11px] font-medium text-blue-600">
            右侧栏查看 →
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-slate-500 transition hover:bg-slate-100 hover:text-slate-800"
          >
            {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? "已复制" : "复制"}</span>
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setInlineExpanded(true);
            }}
            className="rounded-md px-1.5 py-0.5 text-[11px] text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            title="在对话内临时展开"
          >
            展开
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="my-2.5 max-w-full min-w-0 overflow-hidden rounded-xl border border-slate-200/80 bg-slate-50/90 text-slate-800">
      <div className="flex items-center justify-between border-b border-slate-200/70 bg-slate-100/70 px-3 py-1.5 text-[11px] text-slate-500">
        <span className="truncate font-mono uppercase tracking-wide">{language || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-slate-500 transition hover:bg-white hover:text-slate-800"
        >
          {copied ? <Check className="h-3 w-3 text-emerald-600" /> : <Copy className="h-3 w-3" />}
          <span>{copied ? "已复制" : "复制"}</span>
        </button>
      </div>
      <pre
        className={`max-w-full p-3 text-xs leading-relaxed ${
          softWrap
            ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere] overflow-x-hidden"
            : "overflow-x-auto"
        }`}
      >
        {highlightedHtml !== null ? (
          <code
            className={`hljs ${className || ""} ${
              softWrap ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]" : ""
            }`}
            dangerouslySetInnerHTML={{ __html: highlightedHtml }}
          />
        ) : (
          <code
            className={`${className || ""} ${
              softWrap ? "whitespace-pre-wrap break-words [overflow-wrap:anywhere]" : ""
            }`}
          >
            {children}
          </code>
        )}
      </pre>
    </div>
  );
}

const FADE_SKIP_TAGS = new Set(["pre", "code", "a", "svg", "math", "script", "style"]);

interface HastNodeLike {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: HastNodeLike[];
}

const STREAM_FADE_TAIL_CHARS = 32;

/**
 * Rehype plugin used strictly while streaming: keeps prefix text as plain nodes
 * and only splits the trailing ~32 chars into soft-fading inline spans,
 * preventing O(N) animated DOM span churn inside long streaming paragraphs.
 */
function rehypeStreamTokenFade() {
  return (tree: HastNodeLike) => {
    let totalChars = 0;
    const countChars = (node: HastNodeLike) => {
      if (!node.children || node.children.length === 0) return;
      if (node.type === "element" && node.tagName && FADE_SKIP_TAGS.has(node.tagName)) return;
      for (const child of node.children) {
        if (child.type === "text" && typeof child.value === "string") {
          totalChars += child.value.length;
        } else {
          countChars(child);
        }
      }
    };
    countChars(tree);

    const tailCutoff = Math.max(0, totalChars - STREAM_FADE_TAIL_CHARS);
    let cursor = 0;

    const visit = (node: HastNodeLike) => {
      if (!node.children || node.children.length === 0) return;
      if (node.type === "element" && node.tagName && FADE_SKIP_TAGS.has(node.tagName)) {
        return;
      }

      const nextChildren: HastNodeLike[] = [];
      let changed = false;

      for (const child of node.children) {
        if (child.type === "text" && typeof child.value === "string") {
          const start = cursor;
          const end = start + child.value.length;
          cursor = end;

          if (end <= tailCutoff || !child.value.trim()) {
            nextChildren.push(child);
            continue;
          }

          changed = true;
          const localCut = Math.max(0, tailCutoff - start);
          if (localCut > 0) {
            nextChildren.push({ type: "text", value: child.value.slice(0, localCut) });
          }
          for (const token of splitStreamTokens(child.value.slice(localCut))) {
            if (!token.trim()) {
              nextChildren.push({ type: "text", value: token });
            } else {
              nextChildren.push({
                type: "element",
                tagName: "span",
                properties: { className: ["stream-token-fade"] },
                children: [{ type: "text", value: token }],
              });
            }
          }
        } else {
          visit(child);
          nextChildren.push(child);
        }
      }

      if (changed) {
        node.children = nextChildren;
      }
    };

    visit(tree);
  };
}

/**
 * Splits streaming markdown on blank-line block boundaries outside fenced code blocks,
 * keeping loose lists and blockquotes intact so completed blocks stay memoized (O(1) per frame).
 */
export function splitStreamingMarkdownBlocks(markdown: string): string[] {
  if (!markdown) return [];
  if (/^\[[^\]]+\]:\s/m.test(markdown)) return [markdown];

  const lines = markdown.split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let sawBlankSinceContent = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        if (sawBlankSinceContent && current.length > 0) {
          blocks.push(current.join("\n"));
          current = [];
          sawBlankSinceContent = false;
        }
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
        inFence = false;
      }
      current.push(line);
      continue;
    }

    if (inFence) {
      current.push(line);
      continue;
    }

    if (line.trim() === "") {
      if (current.length > 0) {
        sawBlankSinceContent = true;
      }
      continue;
    }

    if (sawBlankSinceContent && current.length > 0) {
      const isContinuation = /^ {0,3}(?:[-*+]|\d+[.)]|>)\s/.test(line);
      if (!isContinuation) {
        blocks.push(current.join("\n"));
        current = [];
      } else {
        current.push("");
      }
      sawBlankSinceContent = false;
    }

    current.push(line);
  }

  if (current.length > 0) {
    blocks.push(current.join("\n"));
  }

  return blocks.length > 0 ? blocks : [markdown];
}

const STATIC_REHYPE_PLUGINS = [] as never;

interface MdastNodeLike {
  type: string;
  value?: string;
  children?: MdastNodeLike[];
}

const CJK_BOLD_FALLBACK_RE = /\*\*([^\s*\n](?:[^*\n]*?[^\s*\n])?)\*\*/g;
const MDAST_SKIP_TYPES = new Set(["code", "inlineCode", "html", "strong"]);

/**
 * CommonMark refuses to parse `**...**` when flanked by CJK text + full-width punctuation
 * (e.g. `**「阅读原文」**已真实键入`, `轮**“YouTube”**`). This lightweight MDAST pass upgrades
 * leftover unparsed `**...**` inside text nodes without injecting zero-width chars or raw HTML.
 */
function remarkCjkBoldFallback() {
  return (tree: MdastNodeLike) => {
    const visit = (node: MdastNodeLike) => {
      if (!node.children || node.children.length === 0) return;
      if (MDAST_SKIP_TYPES.has(node.type)) return;

      const nextChildren: MdastNodeLike[] = [];
      let changed = false;

      for (const child of node.children) {
        if (child.type === "text" && typeof child.value === "string" && child.value.includes("**")) {
          CJK_BOLD_FALLBACK_RE.lastIndex = 0;
          let lastIdx = 0;
          let match: RegExpExecArray | null;
          let matchedInNode = false;

          while ((match = CJK_BOLD_FALLBACK_RE.exec(child.value)) !== null) {
            matchedInNode = true;
            changed = true;
            if (match.index > lastIdx) {
              nextChildren.push({ type: "text", value: child.value.slice(lastIdx, match.index) });
            }
            nextChildren.push({
              type: "strong",
              children: [{ type: "text", value: match[1] }],
            });
            lastIdx = match.index + match[0].length;
          }

          if (matchedInNode) {
            if (lastIdx < child.value.length) {
              nextChildren.push({ type: "text", value: child.value.slice(lastIdx) });
            }
            continue;
          }
        }
        visit(child);
        nextChildren.push(child);
      }

      if (changed) {
        node.children = nextChildren;
      }
    };

    visit(tree);
  };
}

/**
 * Preserves single `\n` line breaks inside user chat bubbles (like `whitespace-pre-wrap`)
 * while still supporting full GFM Markdown blocks, headings, lists, and code fences.
 */
function remarkPreserveLineBreaks() {
  return (tree: MdastNodeLike) => {
    const visit = (node: MdastNodeLike) => {
      if (!node.children || node.children.length === 0) return;
      if (node.type === "code" || node.type === "inlineCode" || node.type === "html") return;

      const nextChildren: MdastNodeLike[] = [];
      let changed = false;

      for (const child of node.children) {
        if (child.type === "text" && typeof child.value === "string" && child.value.includes("\n")) {
          const parts = child.value.split("\n");
          changed = true;
          parts.forEach((part, idx) => {
            if (part.length > 0) {
              nextChildren.push({ type: "text", value: part });
            }
            if (idx < parts.length - 1) {
              nextChildren.push({ type: "break" });
            }
          });
          continue;
        }
        visit(child);
        nextChildren.push(child);
      }

      if (changed) {
        node.children = nextChildren;
      }
    };

    visit(tree);
  };
}

const DEFAULT_REMARK_PLUGINS = [remarkGfm, remarkCjkBoldFallback] as never;
const PRESERVE_BREAKS_REMARK_PLUGINS = [
  remarkGfm,
  remarkCjkBoldFallback,
  remarkPreserveLineBreaks,
] as never;
const STREAMING_REHYPE_PLUGINS = [rehypeStreamTokenFade] as never;

function MarkdownTableCell({
  children,
  ...props
}: React.ComponentPropsWithoutRef<"td">) {
  const plain = extractNodePlainText(children).trim();
  const isProseCell =
    plain.length >= 22 &&
    /\s|[\u4e00-\u9fff]/.test(plain) &&
    !/^(https?:\/\/|file:\/\/|\/Users\/|~\/)/i.test(plain);

  return (
    <td
      {...props}
      className={`${props.className || ""} ${isProseCell ? "chat-table-cell-prose" : ""}`.trim()}
    >
      {children}
    </td>
  );
}

function MarkdownCode({
  className,
  children,
  softWrap,
  onDark,
  onOpenArtifact,
  ...props
}: React.ComponentPropsWithoutRef<"code"> & {
  softWrap: boolean;
  onDark: boolean;
  onOpenArtifact?: (path: string, label?: string) => void;
}) {
  const inTable = useContext(InTableContext);
  const fileRefs = useContext(FileRefsContext);
  const rawStr = String(children).trim();
  const isBlock = Boolean(className) || String(children).includes("\n");
  if (!isBlock) {
    // Inline code that is exactly a known file of this reply (e.g. `Foo.tsx:132`) → clickable chip
    if (fileRefs) {
      const parsed = parseFileRef(rawStr);
      const abs = parsed ? fileRefs.byName.get(parsed.base.toLowerCase()) : null;
      if (parsed && abs) {
        return (
          <FileRefChip
            absPath={abs}
            shownPath={parsed.rawPath}
            line={parsed.line}
            showDir={parsed.hasDir}
            roundPaths={fileRefs.roundPaths}
            onOpenArtifact={onOpenArtifact}
          />
        );
      }
    }
    if (isLikelyLocalFilePath(rawStr)) {
      if (isImageFilePath(rawStr)) {
        return (
          <InlineArtifactImage
            targetPath={rawStr}
            inTable={inTable}
            onDark={onDark}
            onOpenArtifact={onOpenArtifact}
          />
        );
      }
      if (onOpenArtifact) {
        return (
          <InlineFileLink
            targetPath={rawStr}
            onDark={onDark}
            onOpenArtifact={onOpenArtifact}
          />
        );
      }
    }
    return (
      <code
        className={`inline-code ${
          inTable
            ? rawStr.length <= 24
              ? "whitespace-nowrap"
              : "break-words"
            : "break-words [overflow-wrap:anywhere]"
        }`}
        {...props}
      >
        {children}
      </code>
    );
  }
  return (
    <CodeBlock className={className} softWrap={softWrap} onOpenArtifact={onOpenArtifact}>
      {children}
    </CodeBlock>
  );
}

function DocumentImage({
  src,
  alt,
  width,
  height,
  className,
  onOpenArtifact,
}: {
  src: string;
  alt?: string;
  width?: string | number;
  height?: string | number;
  className?: string;
  onOpenArtifact?: (path: string, label?: string) => void;
}) {
  const inLink = useContext(InLinkContext);
  const [loadError, setLoadError] = useState(false);
  const resolvedSrc = resolveInlineImageUrl(src);
  const isExternal =
    /^(https?:|data:image\/|blob:)/i.test(src) ||
    /^(https?:|data:image\/|blob:)/i.test(resolvedSrc);
  const normLocal = isExternal ? "" : normalizeArtifactPath(src);

  if (!resolvedSrc) return null;

  if (loadError) {
    if (!isExternal && normLocal && onOpenArtifact && !inLink) {
      return (
        <InlineFileLink
          targetPath={normLocal}
          label={alt || undefined}
          onOpenArtifact={onOpenArtifact}
        />
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs text-slate-500">
        <FileImage className="h-3.5 w-3.5 shrink-0 opacity-75" />
        <span>{alt || src}</span>
      </span>
    );
  }

  const canOpen = Boolean(!inLink && !isExternal && normLocal && onOpenArtifact);

  return (
    <img
      src={resolvedSrc}
      alt={alt || ""}
      width={width}
      height={height}
      loading="lazy"
      decoding="async"
      onError={() => setLoadError(true)}
      onClick={
        canOpen
          ? (e) => {
              e.stopPropagation();
              onOpenArtifact!(normLocal, alt || undefined);
            }
          : undefined
      }
      className={`${className || ""} ${canOpen ? "cursor-pointer" : ""}`.trim() || undefined}
    />
  );
}

function MarkdownLink({
  href,
  children,
  baseDir,
  onDark,
  onOpenArtifact,
}: {
  href?: string;
  children?: React.ReactNode;
  baseDir?: string;
  onDark: boolean;
  onOpenArtifact?: (path: string, label?: string) => void;
}) {
  const inTable = useContext(InTableContext);
  const fileRefs = useContext(FileRefsContext);
  const labelText = extractNodePlainText(children).trim();
  const containsImage = hasImageDescendant(children);
  const rawHref = (href || "").trim();
  // Auto-linkified file mention from prose (`Foo.tsx:132` → fileref://locate?…) → chip
  if (fileRefs) {
    const refHit = parseFileRefHref(rawHref);
    if (refHit) {
      return (
        <FileRefChip
          absPath={refHit.absPath}
          shownPath={refHit.shownPath}
          line={refHit.line}
          showDir={refHit.showDir}
          roundPaths={fileRefs.roundPaths}
          onOpenArtifact={onOpenArtifact}
        />
      );
    }
  }
  const resolvedHref = rawHref ? resolveRelativeLocalPath(rawHref, baseDir) : "";
  const isRelativeLocalFromDoc = Boolean(
    baseDir &&
      rawHref &&
      !rawHref.startsWith("#") &&
      !rawHref.startsWith("//") &&
      !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rawHref) &&
      resolvedHref.startsWith("/"),
  );

  if (!containsImage) {
    const localHref =
      resolvedHref && (isLikelyLocalFilePath(resolvedHref) || isRelativeLocalFromDoc)
        ? resolvedHref.split("#")[0]
        : "";
    const localLabel = !localHref && isLikelyLocalFilePath(labelText) ? labelText : "";
    const localTarget = localHref || localLabel;

    if (localTarget) {
      if (isImageFilePath(localTarget)) {
        return (
          <InlineArtifactImage
            targetPath={localTarget}
            label={localHref ? labelText : undefined}
            inTable={inTable}
            onDark={onDark}
            onOpenArtifact={onOpenArtifact}
          />
        );
      }
      if (onOpenArtifact) {
        return (
          <InlineFileLink
            targetPath={localTarget}
            label={localHref ? labelText : undefined}
            onDark={onDark}
            onOpenArtifact={onOpenArtifact}
          />
        );
      }
    }
  }

  const isHashOnly = rawHref.startsWith("#");
  const isLocalImageLink = Boolean(
    containsImage &&
      onOpenArtifact &&
      resolvedHref &&
      (isLikelyLocalFilePath(resolvedHref) ||
        isRelativeLocalFromDoc ||
        (/^https?:\/\//i.test(resolvedHref) && isImageFilePath(resolvedHref)) ||
        /^data:image\//i.test(resolvedHref)),
  );

  const sanitizedExternalHref = (() => {
    const raw = resolvedHref || href || "";
    try {
      const u = new URL(raw);
      if (u.hostname.includes("google.com") && u.pathname === "/url") {
        const q = u.searchParams.get("q") || u.searchParams.get("url");
        if (q && /^https?:\/\//i.test(q)) return q;
      }
    } catch {
      // ignore
    }
    return raw;
  })();
  const isHttpExternal = /^https?:\/\//i.test(sanitizedExternalHref) && !isLocalImageLink;

  const isDirectLocalPathFallback = Boolean(
    onOpenArtifact &&
      resolvedHref &&
      (resolvedHref.startsWith("file://") ||
        /^[a-zA-Z]:(?:\\|\/(?!\/))/.test(resolvedHref) ||
        resolvedHref.startsWith("~/")),
  );

  return (
    <InLinkContext.Provider value={true}>
      <a
        href={sanitizedExternalHref}
        target={isHashOnly || isLocalImageLink || isHttpExternal || isDirectLocalPathFallback ? undefined : "_blank"}
        rel={isHashOnly || isLocalImageLink || isDirectLocalPathFallback ? undefined : "noopener noreferrer"}
        onClick={(e) => {
          if (isDirectLocalPathFallback && onOpenArtifact) {
            e.preventDefault();
            e.stopPropagation();
            onOpenArtifact(normalizeArtifactPath(resolvedHref), labelText || undefined);
            return;
          }
          if (isHttpExternal && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            window.dispatchEvent(
              new CustomEvent("tedcub:open-builtin-browser", {
                detail: { url: sanitizedExternalHref },
              }),
            );
            return;
          }
          if (isLocalImageLink && onOpenArtifact) {
            e.preventDefault();
            e.stopPropagation();
            onOpenArtifact(resolvedHref, labelText || undefined);
          }
        }}
        className={
          containsImage
            ? "inline-block align-middle no-underline transition hover:opacity-90"
            : `inline-flex max-w-full items-center gap-0.5 break-all font-medium underline underline-offset-[3px] transition ${
                onDark
                  ? "text-sky-300 decoration-sky-400/50 hover:text-sky-200"
                  : "text-blue-600 decoration-blue-300/80 hover:text-blue-800"
              }`
        }
      >
        <span>{children}</span>
        {!containsImage && resolvedHref && /^https?:\/\//i.test(resolvedHref) && (
          <ExternalLink className="ml-0.5 inline h-3 w-3 shrink-0 opacity-70" />
        )}
      </a>
    </InLinkContext.Provider>
  );
}

function MarkdownImage({
  src,
  alt,
  width,
  height,
  className,
  allowHtml,
  baseDir,
  onDark,
  onOpenArtifact,
}: {
  src?: string;
  alt?: string;
  width?: string | number;
  height?: string | number;
  className?: string;
  allowHtml: boolean;
  baseDir?: string;
  onDark: boolean;
  onOpenArtifact?: (path: string, label?: string) => void;
}) {
  const inTable = useContext(InTableContext);
  const inLink = useContext(InLinkContext);
  if (!src) return null;
  const resolvedSrc = resolveRelativeLocalPath(src, baseDir);

  if (allowHtml) {
    return (
      <DocumentImage
        src={resolvedSrc}
        alt={alt}
        width={width}
        height={height}
        className={className}
        onOpenArtifact={onOpenArtifact}
      />
    );
  }

  if (inLink) {
    return (
      <span className="inline-flex h-20 min-w-[64px] max-w-[140px] items-center justify-center overflow-hidden rounded-lg border border-slate-200/85 bg-slate-100/70 align-middle shadow-2xs">
        <img
          src={resolveInlineImageUrl(resolvedSrc)}
          alt={alt || ""}
          loading="lazy"
          decoding="async"
          className="block h-full w-auto max-w-full object-contain"
        />
      </span>
    );
  }

  return (
    <InlineArtifactImage
      targetPath={resolvedSrc}
      alt={alt}
      inTable={inTable}
      onDark={onDark}
      onOpenArtifact={onOpenArtifact}
    />
  );
}

const MarkdownSegment = React.memo(function MarkdownSegment({
  text,
  streaming,
  softWrap,
  allowHtml,
  docRehypePlugins,
  preserveLineBreaks,
  baseDir,
  onDark,
  onOpenArtifact,
}: {
  text: string;
  streaming: boolean;
  softWrap: boolean;
  allowHtml: boolean;
  docRehypePlugins: unknown[] | null;
  preserveLineBreaks: boolean;
  baseDir?: string;
  onDark: boolean;
  onOpenArtifact?: (path: string, label?: string) => void;
}) {
  const fileRefs = useContext(FileRefsContext);
  const preparedText = useMemo(() => {
    const rewritten = onOpenArtifact ? rewriteBareLocalPathsForDisplay(text) : text;
    return fileRefs ? linkifyMarkdownFileRefs(rewritten, fileRefs) : rewritten;
  }, [text, Boolean(onOpenArtifact), fileRefs]);

  const components = useMemo(
    () => ({
      pre({ children }: { children?: React.ReactNode }) {
        return <>{children}</>;
      },
      table({ children }: { children?: React.ReactNode }) {
        return (
          <div className="chat-table-scroll my-2.5 max-w-full overflow-x-auto rounded-xl border border-slate-200/85 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <InTableContext.Provider value={true}>
              <table>{children}</table>
            </InTableContext.Provider>
          </div>
        );
      },
      td(props: React.ComponentPropsWithoutRef<"td">) {
        return <MarkdownTableCell {...props} />;
      },
      code(props: React.ComponentPropsWithoutRef<"code">) {
        return (
          <MarkdownCode
            {...props}
            softWrap={softWrap}
            onDark={onDark}
            onOpenArtifact={onOpenArtifact}
          />
        );
      },
      a({ href, children }: { href?: string; children?: React.ReactNode }) {
        return (
          <MarkdownLink
            href={href}
            baseDir={baseDir}
            onDark={onDark}
            onOpenArtifact={onOpenArtifact}
          >
            {children}
          </MarkdownLink>
        );
      },
      img({
        src,
        alt,
        width,
        height,
        className,
      }: React.ComponentPropsWithoutRef<"img">) {
        return (
          <MarkdownImage
            src={src}
            alt={alt}
            width={width}
            height={height}
            className={className}
            allowHtml={allowHtml}
            baseDir={baseDir}
            onDark={onDark}
            onOpenArtifact={onOpenArtifact}
          />
        );
      },
      source({ srcSet, ...props }: React.ComponentPropsWithoutRef<"source">) {
        const resolved = srcSet ? resolveImageSrcSet(srcSet, baseDir) : srcSet;
        return <source {...props} srcSet={resolved} />;
      },
    }),
    [softWrap, allowHtml, baseDir, onDark, onOpenArtifact],
  );

  const rehypePlugins = streaming
    ? STREAMING_REHYPE_PLUGINS
    : allowHtml && docRehypePlugins
      ? (docRehypePlugins as never)
      : STATIC_REHYPE_PLUGINS;

  return (
    <ReactMarkdown
      remarkPlugins={preserveLineBreaks ? PRESERVE_BREAKS_REMARK_PLUGINS : DEFAULT_REMARK_PLUGINS}
      rehypePlugins={rehypePlugins}
      urlTransform={safeMarkdownUrlTransform}
      components={components}
    >
      {preparedText}
    </ReactMarkdown>
  );
});

export const MarkdownRenderer = React.memo(function MarkdownRenderer({
  text,
  streaming = false,
  softWrap = false,
  allowHtml = false,
  preserveLineBreaks = false,
  baseDir,
  onDark = false,
  onOpenArtifact,
  fileRefPaths,
}: {
  text: string;
  streaming?: boolean;
  softWrap?: boolean;
  allowHtml?: boolean;
  preserveLineBreaks?: boolean;
  baseDir?: string;
  onDark?: boolean;
  onOpenArtifact?: (path: string, label?: string) => void;
  /** Files touched by this reply (absolute paths) — enables inline `path:line` file-reference chips */
  fileRefPaths?: string[];
}) {
  const fileRefs = useMemo(() => buildFileRefs(fileRefPaths), [fileRefPaths]);
  const [docRehypePlugins, setDocRehypePlugins] = useState<unknown[] | null>(() =>
    allowHtml ? getDocRehypePluginsSync() : null,
  );

  useEffect(() => {
    if (!allowHtml) return;
    const sync = getDocRehypePluginsSync();
    if (sync) {
      if (docRehypePlugins !== sync) setDocRehypePlugins(sync);
      return;
    }
    let cancelled = false;
    void loadDocRehypePlugins()
      .then((plugins) => {
        if (!cancelled) setDocRehypePlugins(plugins);
      })
      .catch(() => {
        // Fallback safely to non-HTML static markdown rendering
      });
    return () => {
      cancelled = true;
    };
  }, [allowHtml, docRehypePlugins]);

  // Split into stable top-level blocks BOTH while streaming and when committed so:
  // 1. Each SSE token only re-transforms & re-parses the single tail block (O(1) per token instead of O(N²));
  // 2. Completed blocks keep identical keys `sb_${idx}` & `streaming={false}` across completion (zero re-parse freeze).
  const blocks = useMemo(() => splitStreamingMarkdownBlocks(text), [text]);
  const lastBlockIdx = blocks.length - 1;

  return (
    <FileRefsContext.Provider value={fileRefs}>
      <div
        className={`chat-markdown ${allowHtml ? "chat-markdown--doc" : ""} min-w-0 max-w-full ${
          onDark ? "chat-markdown--on-dark" : ""
        } ${softWrap ? "break-words [overflow-wrap:anywhere]" : ""}`}
      >
        {blocks.map((blockText, idx) => (
          <MarkdownSegment
            key={`sb_${idx}`}
            text={blockText}
            streaming={streaming && idx === lastBlockIdx}
            softWrap={softWrap}
            allowHtml={allowHtml}
            docRehypePlugins={allowHtml ? docRehypePlugins : null}
            preserveLineBreaks={preserveLineBreaks}
            baseDir={baseDir}
            onDark={onDark}
            onOpenArtifact={onOpenArtifact}
          />
        ))}
        {streaming && <span className="chat-typing-cursor" aria-hidden="true" />}
      </div>
    </FileRefsContext.Provider>
  );
});
