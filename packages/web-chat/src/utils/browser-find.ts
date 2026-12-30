/**
 * Enhanced In-Page Find engine (QW-2):
 * Highlights all matches via safe DOM <mark data-tedcub-find="1"> wrapping,
 * supports case sensitivity, regex mode, accurate match counting (e.g. 3 / 24),
 * and clean restoration without mutating page scripts or inputs.
 */

export interface BrowserFindOptions {
  query: string;
  caseSensitive?: boolean;
  regex?: boolean;
  direction?: "next" | "prev" | "stay";
}

export interface BrowserFindResult {
  total: number;
  activeIndex: number;
  error?: string;
}

export function buildEnhancedFindScript(opts: BrowserFindOptions): string {
  const payload = JSON.stringify({
    query: String(opts.query || ""),
    caseSensitive: Boolean(opts.caseSensitive),
    regex: Boolean(opts.regex),
    direction: opts.direction || "next",
  });

  return `(() => {
    const cfg = ${payload};
    const MARK_ATTR = "data-tedcub-find";
    const STYLE_ID = "__tedcub_find_style__";

    const ensureStyle = () => {
      if (document.getElementById(STYLE_ID)) return;
      const st = document.createElement("style");
      st.id = STYLE_ID;
      st.textContent = [
        'mark[' + MARK_ATTR + '="1"]{background:#fde047;color:#111827;border-radius:2px;padding:0 1px;box-shadow:0 0 0 1px rgba(234,179,8,.45);}',
        'mark[' + MARK_ATTR + '="1"][data-tedcub-find-active="1"]{background:#f97316;color:#ffffff;box-shadow:0 0 0 2px rgba(249,115,22,.55);}',
      ].join("");
      (document.head || document.documentElement).appendChild(st);
    };

    const clearMarks = () => {
      const marks = document.querySelectorAll('mark[' + MARK_ATTR + '="1"]');
      for (let i = 0; i < marks.length; i++) {
        const m = marks[i];
        const parent = m.parentNode;
        if (!parent) continue;
        parent.replaceChild(document.createTextNode(m.textContent || ""), m);
        parent.normalize();
      }
      window.__tedcubFindState = null;
    };

    if (!cfg.query) {
      clearMarks();
      return { total: 0, activeIndex: 0 };
    }

    ensureStyle();

    const stateKey = JSON.stringify([cfg.query, cfg.caseSensitive, cfg.regex]);
    const prev = window.__tedcubFindState;

    const activate = (idx) => {
      const marks = Array.from(document.querySelectorAll('mark[' + MARK_ATTR + '="1"]'));
      if (marks.length === 0) return { total: 0, activeIndex: 0 };
      const wrapped = ((idx % marks.length) + marks.length) % marks.length;
      for (let i = 0; i < marks.length; i++) {
        if (i === wrapped) marks[i].setAttribute("data-tedcub-find-active", "1");
        else marks[i].removeAttribute("data-tedcub-find-active");
      }
      try {
        marks[wrapped].scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
      } catch (_) {}
      window.__tedcubFindState = { key: stateKey, index: wrapped, total: marks.length };
      return { total: marks.length, activeIndex: wrapped + 1 };
    };

    if (prev && prev.key === stateKey && document.querySelectorAll('mark[' + MARK_ATTR + '="1"]').length > 0) {
      const step = cfg.direction === "prev" ? -1 : cfg.direction === "stay" ? 0 : 1;
      return activate(prev.index + step);
    }

    clearMarks();

    let re;
    try {
      const flags = cfg.caseSensitive ? "g" : "gi";
      const src = cfg.regex ? cfg.query : cfg.query.replace(/[.*+?^$()|[\\]\\\\]/g, "\\\\$&");
      re = new RegExp(src, flags);
    } catch (err) {
      return { total: 0, activeIndex: 0, error: String(err && err.message ? err.message : err) };
    }

    const SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, INPUT: 1, SELECT: 1, SVG: 1 };
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    let node;
    while ((node = walker.nextNode())) {
      const p = node.parentElement;
      if (!p || SKIP_TAGS[p.tagName] || p.isContentEditable) continue;
      if (!node.nodeValue || !node.nodeValue.trim()) continue;
      textNodes.push(node);
      if (textNodes.length >= 4000) break;
    }

    let matchCount = 0;
    const MAX_MATCHES = 400;
    for (let i = 0; i < textNodes.length && matchCount < MAX_MATCHES; i++) {
      const tn = textNodes[i];
      const text = tn.nodeValue || "";
      re.lastIndex = 0;
      let m;
      let lastEnd = 0;
      let frag = null;
      while ((m = re.exec(text)) && matchCount < MAX_MATCHES) {
        if (!m[0]) {
          re.lastIndex += 1;
          continue;
        }
        if (!frag) frag = document.createDocumentFragment();
        if (m.index > lastEnd) {
          frag.appendChild(document.createTextNode(text.slice(lastEnd, m.index)));
        }
        const mark = document.createElement("mark");
        mark.setAttribute(MARK_ATTR, "1");
        mark.textContent = m[0];
        frag.appendChild(mark);
        lastEnd = m.index + m[0].length;
        matchCount += 1;
      }
      if (frag) {
        if (lastEnd < text.length) {
          frag.appendChild(document.createTextNode(text.slice(lastEnd)));
        }
        tn.parentNode && tn.parentNode.replaceChild(frag, tn);
      }
    }

    if (matchCount === 0) {
      return { total: 0, activeIndex: 0 };
    }
    return activate(cfg.direction === "prev" ? matchCount - 1 : 0);
  })()`;
}

export function buildClearEnhancedFindScript(): string {
  return buildEnhancedFindScript({ query: "" });
}
