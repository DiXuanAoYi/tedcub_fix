/**
 * Self-contained page-side scripts injected via native `browserExecScript` for 100x Browser capabilities:
 * - DOM-to-Markdown exporter (QW-B2)
 * - Bilingual immersive paragraph collector & injector (NS-B1)
 * - Video Picture-in-Picture trigger & subtitle/chapter extractor (NS-B1)
 * - Visual SOP Live Recorder & Step Replayer (NS-B6)
 */

/** Extract readable Markdown + title + URL from the active page. */
export const PAGE_EXPORT_MARKDOWN_SCRIPT = `(function(){
  try {
    var root = document.querySelector('article, main, [role="main"]') || document.body;
    var lines = ['# ' + (document.title || location.href), '', '> Source: ' + location.href, ''];
    var nodes = root.querySelectorAll('h1,h2,h3,h4,p,pre,li,blockquote');
    var seen = new Set();
    for (var i = 0; i < nodes.length && lines.length < 400; i++) {
      var el = nodes[i];
      if (el.closest('nav,footer,aside,script,style,.ad,.ads')) continue;
      var txt = (el.innerText || '').trim();
      if (!txt || txt.length < 2 || seen.has(txt)) continue;
      seen.add(txt);
      var tag = el.tagName.toLowerCase();
      if (tag === 'h1') lines.push('# ' + txt, '');
      else if (tag === 'h2') lines.push('## ' + txt, '');
      else if (tag === 'h3') lines.push('### ' + txt, '');
      else if (tag === 'h4') lines.push('#### ' + txt, '');
      else if (tag === 'li') lines.push('- ' + txt);
      else if (tag === 'blockquote') lines.push('> ' + txt.replace(/\\n/g, '\\n> '), '');
      else if (tag === 'pre') lines.push('\`\`\`\\n' + txt + '\\n\`\`\`', '');
      else lines.push(txt, '');
    }
    return { ok: true, title: document.title || '', url: location.href, markdown: lines.join('\\n').slice(0, 120000) };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
})()`;

/** Collect up to 24 readable paragraphs/headings for bilingual translation (marks them with data-tc-tr-id). */
export const COLLECT_TRANSLATE_SEGMENTS_SCRIPT = `(function(){
  try {
    var existing = document.querySelectorAll('.tedcub-bilingual-tr');
    if (existing.length > 0) {
      existing.forEach(function(n){ n.remove(); });
      return { ok: true, cleared: true, segments: [] };
    }
    var root = document.querySelector('article, main, [role="main"]') || document.body;
    var els = root.querySelectorAll('h1,h2,h3,p,li,blockquote');
    var segs = [];
    var idx = 0;
    for (var i = 0; i < els.length && segs.length < 24; i++) {
      var el = els[i];
      if (el.closest('nav,footer,script,style,pre,code')) continue;
      var txt = (el.innerText || '').replace(/\\s+/g, ' ').trim();
      if (txt.length < 18 || txt.length > 1000) continue;
      var id = 'tc-tr-' + (idx++);
      el.setAttribute('data-tc-tr-id', id);
      segs.push({ id: id, text: txt });
    }
    return { ok: true, cleared: false, segments: segs };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
})()`;

export function buildInjectTranslationsScript(pairs: Array<{ id: string; text: string }>): string {
  return `(function(){
    try {
      var pairs = ${JSON.stringify(pairs)};
      var count = 0;
      for (var i = 0; i < pairs.length; i++) {
        var item = pairs[i];
        var el = document.querySelector('[data-tc-tr-id="' + item.id + '"]');
        if (!el || !item.text) continue;
        var block = document.createElement('div');
        block.className = 'tedcub-bilingual-tr';
        block.textContent = item.text;
        block.style.cssText = 'margin-top:4px;margin-bottom:6px;padding:4px 8px;border-left:2px solid #3b82f6;background:rgba(59,130,246,0.08);font-size:0.92em;line-height:1.55;border-radius:4px;';
        el.insertAdjacentElement('afterend', block);
        count++;
      }
      return { ok: true, injected: count };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  })()`;
}

/** Trigger Picture-in-Picture on active video + extract text tracks / timestamps. */
export const VIDEO_PIP_AND_SUBTITLES_SCRIPT = `(function(){
  try {
    var videos = Array.from(document.querySelectorAll('video'));
    if (videos.length === 0) return { ok: false, error: '当前页面未检测到 HTML5 视频元素' };
    videos.sort(function(a, b) {
      var aScore = (!a.paused ? 1000000 : 0) + (a.clientWidth * a.clientHeight);
      var bScore = (!b.paused ? 1000000 : 0) + (b.clientWidth * b.clientHeight);
      return bScore - aScore;
    });
    var v = videos[0];
    var pipTriggered = false;
    if (document.pictureInPictureEnabled && typeof v.requestPictureInPicture === 'function') {
      if (document.pictureInPictureElement === v) {
        document.exitPictureInPicture().catch(function(){});
      } else {
        v.requestPictureInPicture().catch(function(){});
        pipTriggered = true;
      }
    }
    var cues = [];
    try {
      for (var i = 0; i < v.textTracks.length; i++) {
        var track = v.textTracks[i];
        if (track && track.cues) {
          for (var j = 0; j < track.cues.length && cues.length < 40; j++) {
            var c = track.cues[j];
            cues.push({ start: Math.round(c.startTime), text: String(c.text || '').replace(/<[^>]+>/g, '').trim() });
          }
        }
      }
    } catch (e) {}
    return {
      ok: true,
      pipTriggered: pipTriggered,
      currentTime: Math.round(v.currentTime || 0),
      duration: Math.round(v.duration || 0),
      playbackRate: v.playbackRate || 1,
      cues: cues
    };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
})()`;

/** Start live visual SOP recorder on page, capturing clicks & inputs into window.__tedcubRecordedSteps. */
export const START_SOP_RECORDER_SCRIPT = `(function(){
  try {
    window.__tedcubRecordedSteps = window.__tedcubRecordedSteps || [];
    if (window.__tedcubRecorderActive) return { ok: true, count: window.__tedcubRecordedSteps.length };
    window.__tedcubRecorderActive = true;
    function bestSelector(el) {
      if (!el || !el.tagName) return '';
      if (el.id) return '#' + CSS.escape(el.id);
      var tid = el.getAttribute('data-testid') || el.getAttribute('name');
      if (tid) return el.tagName.toLowerCase() + '[data-testid="' + tid.replace(/"/g,'\\"') + '"]';
      var aria = el.getAttribute('aria-label');
      if (aria) return el.tagName.toLowerCase() + '[aria-label="' + aria.replace(/"/g,'\\"') + '"]';
      var cls = (typeof el.className === 'string' ? el.className.trim().split(/\\s+/).slice(0,2).join('.') : '');
      return el.tagName.toLowerCase() + (cls ? '.' + cls : '');
    }
    window.__tedcubRecClick = function(ev) {
      if (!window.__tedcubRecorderActive) return;
      var el = ev.target && ev.target.closest ? ev.target.closest('a,button,input,select,textarea,[role="button"]') || ev.target : ev.target;
      if (!el) return;
      window.__tedcubRecordedSteps.push({
        type: 'click',
        selector: bestSelector(el),
        text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 80),
        url: location.href,
        ts: Date.now()
      });
    };
    window.__tedcubRecChange = function(ev) {
      if (!window.__tedcubRecorderActive) return;
      var el = ev.target;
      if (!el || !('value' in el)) return;
      if (el.type === 'password') return;
      window.__tedcubRecordedSteps.push({
        type: 'input',
        selector: bestSelector(el),
        value: String(el.value || '').slice(0, 200),
        url: location.href,
        ts: Date.now()
      });
    };
    window.addEventListener('click', window.__tedcubRecClick, true);
    window.addEventListener('change', window.__tedcubRecChange, true);
    return { ok: true, count: window.__tedcubRecordedSteps.length };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
})()`;

export const STOP_SOP_RECORDER_SCRIPT = `(function(){
  try {
    window.__tedcubRecorderActive = false;
    if (window.__tedcubRecClick) window.removeEventListener('click', window.__tedcubRecClick, true);
    if (window.__tedcubRecChange) window.removeEventListener('change', window.__tedcubRecChange, true);
    var steps = Array.isArray(window.__tedcubRecordedSteps) ? window.__tedcubRecordedSteps.slice() : [];
    return { ok: true, steps: steps };
  } catch (e) {
    return { ok: false, error: String(e), steps: [] };
  }
})()`;

export function buildReplaySopStepScript(step: { type: string; selector: string; value?: string; text?: string }): string {
  return `(function(){
    try {
      var sel = ${JSON.stringify(step.selector || "")};
      var el = sel ? document.querySelector(sel) : null;
      if (!el && ${JSON.stringify(step.text || "")}) {
        var needle = ${JSON.stringify((step.text || "").toLowerCase())};
        var all = document.querySelectorAll('a,button,[role="button"],input,textarea');
        for (var i = 0; i < all.length; i++) {
          if ((all[i].innerText || '').toLowerCase().indexOf(needle) >= 0) { el = all[i]; break; }
        }
      }
      if (!el) return { ok: false, error: 'Element not found: ' + sel };
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (${JSON.stringify(step.type)} === 'input') {
        el.focus();
        el.value = ${JSON.stringify(step.value || "")};
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        el.click();
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  })()`;
}
