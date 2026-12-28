export interface PickedDomElement {
  tag: string;
  id?: string;
  selector: string;
  text: string;
  htmlSnippet: string;
  rect: { x: number; y: number; w: number; h: number };
  url: string;
  title: string;
  pickedAt: number;
}

export interface ElementPickerPollResult {
  status: "picking" | "picked" | "cancelled" | "idle";
  element?: PickedDomElement;
}

/**
 * Injects an interactive live DOM element picker overlay into the target page.
 * Hover highlights the element with tag/selector/dimensions tooltip; click captures metadata
 * into `window.__tedcubElementPickerState`; Escape cancels and cleans up immediately.
 */
export const START_ELEMENT_PICKER_SCRIPT = `(function(){
  try {
    if (window.__tedcubStopElementPicker) {
      window.__tedcubStopElementPicker();
    }
    var state = { status: "picking", element: null };
    window.__tedcubElementPickerState = state;

    var box = document.createElement("div");
    box.id = "__tedcub_el_picker_box__";
    box.style.cssText = [
      "position:fixed",
      "pointer-events:none",
      "z-index:2147483646",
      "border:2px solid #4f46e5",
      "background:rgba(79,70,229,0.14)",
      "border-radius:4px",
      "box-shadow:0 0 0 1px rgba(255,255,255,0.85)",
      "transition:all 45ms ease-out",
      "display:none"
    ].join(";");

    var tip = document.createElement("div");
    tip.id = "__tedcub_el_picker_tip__";
    tip.style.cssText = [
      "position:fixed",
      "pointer-events:none",
      "z-index:2147483647",
      "background:#0f172a",
      "color:#f8fafc",
      "font:600 11px/1.35 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace",
      "padding:3px 7px",
      "border-radius:5px",
      "box-shadow:0 6px 18px rgba(15,23,42,0.35)",
      "max-width:340px",
      "white-space:nowrap",
      "overflow:hidden",
      "text-overflow:ellipsis",
      "display:none"
    ].join(";");

    document.documentElement.appendChild(box);
    document.documentElement.appendChild(tip);

    function cssEscapeSimple(s) {
      return String(s || "").replace(/([^a-zA-Z0-9_-])/g, "\\\\$1");
    }

    function buildSelector(el) {
      if (!el || el.nodeType !== 1) return "";
      if (el.id) return "#" + cssEscapeSimple(el.id);
      var parts = [];
      var cur = el;
      var depth = 0;
      while (cur && cur.nodeType === 1 && depth < 4) {
        var tag = cur.tagName.toLowerCase();
        if (cur.id) {
          parts.unshift("#" + cssEscapeSimple(cur.id));
          break;
        }
        var cls = "";
        if (typeof cur.className === "string" && cur.className.trim()) {
          var tokens = cur.className.trim().split(/\\s+/).filter(function(c){
            return c && c.length <= 32 && !/^__tedcub/.test(c);
          }).slice(0, 2);
          if (tokens.length) cls = "." + tokens.map(cssEscapeSimple).join(".");
        }
        var nth = "";
        var parent = cur.parentElement;
        if (parent) {
          var siblings = Array.prototype.filter.call(parent.children, function(ch){
            return ch.tagName === cur.tagName;
          });
          if (siblings.length > 1) {
            var idx = siblings.indexOf(cur) + 1;
            if (idx > 0) nth = ":nth-of-type(" + idx + ")";
          }
        }
        parts.unshift(tag + cls + nth);
        cur = parent;
        depth++;
      }
      return parts.join(" > ").slice(0, 180);
    }

    function cleanup() {
      document.removeEventListener("mousemove", onMove, true);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("mousedown", onBlockPointer, true);
      document.removeEventListener("keydown", onKeyDown, true);
      if (box && box.parentNode) box.parentNode.removeChild(box);
      if (tip && tip.parentNode) tip.parentNode.removeChild(tip);
      document.documentElement.style.cursor = prevCursor;
      window.__tedcubStopElementPicker = null;
    }

    var prevCursor = document.documentElement.style.cursor || "";
    document.documentElement.style.cursor = "crosshair";

    var lastEl = null;
    function updateHighlight(el) {
      if (!el || el === box || el === tip || el === document.documentElement) return;
      lastEl = el;
      var r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      box.style.display = "block";
      box.style.left = Math.round(r.left) + "px";
      box.style.top = Math.round(r.top) + "px";
      box.style.width = Math.round(r.width) + "px";
      box.style.height = Math.round(r.height) + "px";

      var tag = el.tagName.toLowerCase();
      var idPart = el.id ? "#" + el.id : "";
      var clsPart = (typeof el.className === "string" && el.className.trim())
        ? "." + el.className.trim().split(/\\s+/).slice(0, 2).join(".")
        : "";
      tip.textContent = "<" + tag + idPart + clsPart + "> · " + Math.round(r.width) + "×" + Math.round(r.height);
      tip.style.display = "block";
      var tipTop = r.top >= 28 ? r.top - 26 : Math.min(window.innerHeight - 28, r.bottom + 6);
      var tipLeft = Math.max(6, Math.min(window.innerWidth - 260, r.left));
      tip.style.left = Math.round(tipLeft) + "px";
      tip.style.top = Math.round(tipTop) + "px";
    }

    function onMove(e) {
      var target = document.elementFromPoint(e.clientX, e.clientY);
      if (target) updateHighlight(target);
    }

    function onBlockPointer(e) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }

    function onClick(e) {
      e.preventDefault();
      e.stopImmediatePropagation();
      var target = document.elementFromPoint(e.clientX, e.clientY) || lastEl || e.target;
      if (!target || target.nodeType !== 1) return;
      var r = target.getBoundingClientRect();
      var txt = (
        target.innerText ||
        target.getAttribute("aria-label") ||
        target.getAttribute("placeholder") ||
        target.getAttribute("alt") ||
        target.getAttribute("title") ||
        ""
      ).replace(/\\s+/g, " ").trim().slice(0, 160);
      var rawHtml = "";
      try {
        rawHtml = String(target.outerHTML || "").replace(/\\s+/g, " ").trim().slice(0, 240);
      } catch (_) {}
      state.status = "picked";
      state.element = {
        tag: target.tagName.toLowerCase(),
        id: target.id || undefined,
        selector: buildSelector(target),
        text: txt,
        htmlSnippet: rawHtml,
        rect: {
          x: Math.round(r.left),
          y: Math.round(r.top),
          w: Math.round(r.width),
          h: Math.round(r.height)
        },
        url: location.href,
        title: document.title || "",
        pickedAt: Date.now()
      };
      cleanup();
    }

    function onKeyDown(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        state.status = "cancelled";
        cleanup();
      }
    }

    document.addEventListener("mousemove", onMove, true);
    document.addEventListener("mousedown", onBlockPointer, true);
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.__tedcubStopElementPicker = cleanup;
    return JSON.stringify({ ok: true });
  } catch (err) {
    return JSON.stringify({ ok: false, error: String(err && err.message ? err.message : err) });
  }
})()`;

export const POLL_ELEMENT_PICKER_SCRIPT = `(function(){
  var st = window.__tedcubElementPickerState;
  if (!st) return JSON.stringify({ status: "idle" });
  return JSON.stringify(st);
})()`;

export const STOP_ELEMENT_PICKER_SCRIPT = `(function(){
  try {
    if (window.__tedcubStopElementPicker) {
      window.__tedcubStopElementPicker();
    }
    window.__tedcubElementPickerState = { status: "idle", element: null };
  } catch (_) {}
  return "ok";
})()`;

export function parseElementPickerPollResult(raw: unknown): ElementPickerPollResult {
  const str =
    typeof raw === "string"
      ? raw
      : raw && typeof raw === "object" && typeof (raw as { result?: unknown }).result === "string"
        ? (raw as { result: string }).result
        : "";
  if (!str.trim()) return { status: "idle" };
  try {
    const parsed = JSON.parse(str) as Partial<ElementPickerPollResult>;
    if (parsed.status === "picked" && parsed.element && typeof parsed.element.tag === "string") {
      return { status: "picked", element: parsed.element };
    }
    if (parsed.status === "picking" || parsed.status === "cancelled") {
      return { status: parsed.status };
    }
  } catch {
    // ignore malformed poll payload
  }
  return { status: "idle" };
}

export function formatPickedElementForChat(
  element: PickedDomElement,
  comment: string,
  isEn: boolean,
): string {
  const trimmedComment = comment.trim();
  const titlePart = element.title ? `${element.title} (${element.url})` : element.url;
  const dims = `${element.rect.w}×${element.rect.h} @(${element.rect.x}, ${element.rect.y})`;
  const lines: string[] = [];

  if (isEn) {
    lines.push(`Selected Webpage Element — ${titlePart}`);
    lines.push(`- Element: \`<${element.tag}>\` · Selector: \`${element.selector || element.tag}\``);
    lines.push(`- Geometry: ${dims}`);
    if (element.text) {
      lines.push(`- Text: "${element.text}"`);
    }
    if (element.htmlSnippet) {
      lines.push(`- HTML: \`${element.htmlSnippet}\``);
    }
    if (trimmedComment) {
      lines.push("");
      lines.push(`Comment: ${trimmedComment}`);
    }
  } else {
    lines.push(`【网页选中元素】${titlePart}`);
    lines.push(`- 元素：\`<${element.tag}>\` · 选择器：\`${element.selector || element.tag}\``);
    lines.push(`- 位置与尺寸：${dims}`);
    if (element.text) {
      lines.push(`- 元素文本："${element.text}"`);
    }
    if (element.htmlSnippet) {
      lines.push(`- HTML 片段：\`${element.htmlSnippet}\``);
    }
    if (trimmedComment) {
      lines.push("");
      lines.push(`我的评论/要求：${trimmedComment}`);
    }
  }

  return lines.join("\n");
}
