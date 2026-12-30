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

/** Collect up to 50 readable paragraphs/headings for bilingual translation (marks them with data-tc-tr-id). */
export const COLLECT_TRANSLATE_SEGMENTS_SCRIPT = `(function(){
  try {
    var existing = document.querySelectorAll('.tedcub-bilingual-tr');
    var replaced = document.querySelectorAll('[data-tc-orig-text]');
    if (existing.length > 0 || replaced.length > 0) {
      existing.forEach(function(n){ n.remove(); });
      replaced.forEach(function(n){
        var orig = n.getAttribute('data-tc-orig-text');
        if (orig !== null) n.textContent = orig;
        n.removeAttribute('data-tc-orig-text');
        n.removeAttribute('data-tc-tr-replaced');
      });
      document.querySelectorAll('[data-tc-tr-id]').forEach(function(n){ n.removeAttribute('data-tc-tr-id'); });
      return { ok: true, cleared: true, segments: [] };
    }

    function collectFrom(root) {
      var selector = 'h1,h2,h3,h4,p,li,blockquote,figcaption,dt,dd,td,th,[data-testid="tweetText"],.titleline > a,[slot="text-body"]';
      var els = Array.from(root.querySelectorAll(selector));
      var selected = [];
      var seen = new Set();
      for (var i = 0; i < els.length && selected.length < 50; i++) {
        var el = els[i];
        if (el.closest('nav,footer,script,style,noscript,pre,code,svg,button,input,textarea,select,.tedcub-bilingual-tr')) continue;
        if (el.offsetParent === null && el.tagName !== 'BODY') continue;
        // Skip container if it has nested block elements already in our selector
        if (el.querySelector('p,h1,h2,h3,h4,blockquote,li')) continue;
        var txt = (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
        if (txt.length < 8 || txt.length > 1200) continue;
        // Skip pure numbers/symbols/URLs
        if (!/[A-Za-z\\u4e00-\\u9fff\\u3040-\\u30ff\\uac00-\\ud7af]{2,}/.test(txt)) continue;
        if (seen.has(txt)) continue;
        seen.add(txt);
        selected.push({ el: el, text: txt });
      }
      return selected;
    }

    var primaryRoot = document.querySelector('article, main, [role="main"]');
    var found = primaryRoot ? collectFrom(primaryRoot) : [];
    if (found.length < 5 && document.body) {
      found = collectFrom(document.body);
    }

    var segs = [];
    for (var j = 0; j < found.length; j++) {
      var id = 'tc-tr-' + j;
      found[j].el.setAttribute('data-tc-tr-id', id);
      segs.push({ id: id, text: found[j].text });
    }
    return { ok: true, cleared: false, segments: segs };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
})()`;

export function buildInjectTranslationsScript(
  pairs: Array<{ id: string; text: string }>,
  options?: { mode?: "bilingual" | "replace"; style?: "card" | "underline" | "subtle" },
): string {
  const mode = options?.mode === "replace" ? "replace" : "bilingual";
  const style =
    options?.style === "underline" || options?.style === "subtle" ? options.style : "card";
  return `(function(){
    try {
      var pairs = ${JSON.stringify(pairs)};
      var mode = ${JSON.stringify(mode)};
      var styleKind = ${JSON.stringify(style)};
      var count = 0;
      var blockCss = styleKind === 'underline'
        ? 'margin-top:4px;margin-bottom:8px;padding:2px 0 4px;border-bottom:1.5px dashed rgba(59,130,246,0.55);font-size:0.94em;line-height:1.6;color:inherit;opacity:0.92;'
        : styleKind === 'subtle'
          ? 'margin-top:3px;margin-bottom:6px;padding:2px 6px;font-size:0.92em;line-height:1.55;color:inherit;opacity:0.78;'
          : 'margin-top:5px;margin-bottom:8px;padding:6px 10px;border-left:3px solid #3b82f6;background:rgba(59,130,246,0.10);color:inherit;font-size:0.93em;line-height:1.6;border-radius:6px;';
      for (var i = 0; i < pairs.length; i++) {
        var item = pairs[i];
        var el = document.querySelector('[data-tc-tr-id="' + item.id + '"]');
        if (!el || !item.text) continue;
        if (mode === 'replace') {
          if (!el.hasAttribute('data-tc-orig-text')) {
            el.setAttribute('data-tc-orig-text', el.textContent || '');
          }
          el.textContent = item.text;
          el.setAttribute('data-tc-tr-replaced', '1');
        } else {
          var next = el.nextElementSibling;
          if (next && next.classList && next.classList.contains('tedcub-bilingual-tr')) {
            next.textContent = item.text;
          } else {
            var block = document.createElement('div');
            block.className = 'tedcub-bilingual-tr';
            block.textContent = item.text;
            block.style.cssText = blockCss;
            el.insertAdjacentElement('afterend', block);
          }
        }
        count++;
      }
      return { ok: true, injected: count, mode: mode };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  })()`;
}

/**
 * Trigger Picture-in-Picture (with instant floating mini-player + real-gesture Native OS PiP button)
 * and extract HTML5 textTracks, <track> URLs, and YouTube captionTracks.
 */
export const VIDEO_PIP_AND_SUBTITLES_SCRIPT = `(function(){
  try {
    function collectVideos(doc, out, depth) {
      if (!doc || depth > 4) return;
      try {
        var list = doc.querySelectorAll('video');
        for (var i = 0; i < list.length; i++) out.push(list[i]);
        // Search open Shadow DOMs
        var all = doc.querySelectorAll('*');
        for (var j = 0; j < all.length && out.length < 30; j++) {
          if (all[j].shadowRoot) {
            var sv = all[j].shadowRoot.querySelectorAll('video');
            for (var k = 0; k < sv.length; k++) out.push(sv[k]);
          }
        }
        // Search same-origin iframes
        var frames = doc.querySelectorAll('iframe');
        for (var f = 0; f < frames.length; f++) {
          try {
            if (frames[f].contentDocument) collectVideos(frames[f].contentDocument, out, depth + 1);
          } catch (_) {}
        }
      } catch (_) {}
    }

    var videos = [];
    collectVideos(document, videos, 0);
    if (videos.length === 0) {
      return { ok: false, error: '当前页面未检测到 HTML5 视频元素（若视频位于跨域 iframe 中请直接在新标签打开视频页）' };
    }

    videos.sort(function(a, b) {
      var aScore = (!a.paused ? 2000000 : 0) + (a.readyState > 0 ? 500000 : 0) + (a.clientWidth * a.clientHeight);
      var bScore = (!b.paused ? 2000000 : 0) + (b.readyState > 0 ? 500000 : 0) + (b.clientWidth * b.clientHeight);
      return bScore - aScore;
    });
    var v = videos[0];
    try {
      v.disablePictureInPicture = false;
      v.removeAttribute('disablepictureinpicture');
    } catch (_) {}

    // Helper: restore in-page floating PiP if active
    function restoreFloatingPip() {
      var hud = document.getElementById('__tedcub_pip_hud__');
      if (hud) hud.remove();
      var prev = window.__tedcubPipVideo;
      if (prev && prev.el) {
        prev.el.style.cssText = prev.origCss || '';
        prev.el.removeAttribute('data-tc-pip-active');
      }
      window.__tedcubPipVideo = null;
    }

    var pipMode = 'none';
    if (document.pictureInPictureElement) {
      try { document.exitPictureInPicture().catch(function(){}); } catch (_) {}
      pipMode = 'exited';
    } else if (window.__tedcubPipVideo && window.__tedcubPipVideo.el) {
      restoreFloatingPip();
      pipMode = 'exited';
    } else {
      // Activate reliable in-page floating PiP immediately (works without user-gesture restriction)
      // AND provide a real DOM button inside the HUD that triggers true OS-level Chromium PiP on click!
      var origCss = v.style.cssText || '';
      window.__tedcubPipVideo = { el: v, origCss: origCss };
      v.setAttribute('data-tc-pip-active', '1');
      var w = 400;
      var h = 225;
      var right = 18;
      var bottom = 52;
      v.style.cssText = 'position:fixed!important;right:' + right + 'px!important;bottom:' + bottom + 'px!important;left:auto!important;top:auto!important;width:' + w + 'px!important;height:' + h + 'px!important;z-index:2147483645!important;background:#000!important;border-radius:12px!important;box-shadow:0 16px 48px rgba(0,0,0,0.65)!important;border:1px solid rgba(255,255,255,0.22)!important;object-fit:contain!important;display:block!important;visibility:visible!important;opacity:1!important;';

      var hud = document.createElement('div');
      hud.id = '__tedcub_pip_hud__';
      hud.style.cssText = 'position:fixed;right:' + right + 'px;bottom:14px;width:' + w + 'px;height:32px;z-index:2147483646;display:flex;align-items:center;justify-content:space-between;gap:4px;padding:0 8px;border-radius:10px;background:rgba(15,17,24,0.92);color:#f1f5f9;border:1px solid rgba(255,255,255,0.18);box-shadow:0 8px 24px rgba(0,0,0,0.45);font:500 11.5px/1 system-ui,-apple-system,sans-serif;user-select:none;cursor:grab;backdrop-filter:blur(10px);box-sizing:border-box;';

      function mkBtn(label, title, onClick) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.title = title;
        b.style.cssText = 'border:0;background:rgba(255,255,255,0.1);color:#f8fafc;padding:4px 7px;border-radius:6px;cursor:pointer;font-size:11px;font-weight:600;line-height:1;white-space:nowrap;';
        b.onmouseenter = function(){ b.style.background = 'rgba(255,255,255,0.22)'; };
        b.onmouseleave = function(){ b.style.background = 'rgba(255,255,255,0.1)'; };
        b.onclick = function(ev){ ev.stopPropagation(); onClick(b); };
        return b;
      }

      var leftGrp = document.createElement('div');
      leftGrp.style.cssText = 'display:flex;align-items:center;gap:4px;';
      var playBtn = mkBtn(v.paused ? '▶' : '⏸', '播放/暂停', function(b){
        if (v.paused) { v.play().catch(function(){}); b.textContent = '⏸'; }
        else { v.pause(); b.textContent = '▶'; }
      });
      var backBtn = mkBtn('-10s', '后退 10 秒', function(){ v.currentTime = Math.max(0, (v.currentTime || 0) - 10); });
      var fwdBtn = mkBtn('+10s', '前进 10 秒', function(){ v.currentTime = (v.currentTime || 0) + 10; });
      var rates = [1, 1.25, 1.5, 2, 0.75];
      var speedBtn = mkBtn((v.playbackRate || 1) + 'x', '切换倍速', function(b){
        var cur = v.playbackRate || 1;
        var nextIdx = (rates.indexOf(cur) + 1) % rates.length;
        v.playbackRate = rates[nextIdx];
        b.textContent = rates[nextIdx] + 'x';
      });
      leftGrp.appendChild(playBtn);
      leftGrp.appendChild(backBtn);
      leftGrp.appendChild(fwdBtn);
      leftGrp.appendChild(speedBtn);

      var rightGrp = document.createElement('div');
      rightGrp.style.cssText = 'display:flex;align-items:center;gap:4px;';
      if (document.pictureInPictureEnabled && typeof v.requestPictureInPicture === 'function') {
        var osPipBtn = mkBtn('系统画中画 ↗', '弹出系统级独立悬浮窗（可在所有应用上方置顶）', function(){
          restoreFloatingPip();
          v.requestPictureInPicture().catch(function(){});
        });
        osPipBtn.style.background = 'rgba(59,130,246,0.85)';
        rightGrp.appendChild(osPipBtn);
      }
      var closeBtn = mkBtn('✕', '还原视频', function(){ restoreFloatingPip(); });
      rightGrp.appendChild(closeBtn);

      hud.appendChild(leftGrp);
      hud.appendChild(rightGrp);
      (document.body || document.documentElement).appendChild(hud);

      // Drag support
      var dragging = false, sx = 0, sy = 0, startRight = right, startBottom = bottom;
      hud.onmousedown = function(ev) {
        if (ev.target && ev.target.tagName === 'BUTTON') return;
        dragging = true;
        sx = ev.clientX;
        sy = ev.clientY;
        startRight = parseInt(hud.style.right || '18', 10) || 18;
        startBottom = parseInt(hud.style.bottom || '14', 10) || 14;
        hud.style.cursor = 'grabbing';
      };
      var onMove = function(ev) {
        if (!dragging) return;
        var nr = Math.max(8, Math.min(window.innerWidth - w - 8, startRight - (ev.clientX - sx)));
        var nb = Math.max(8, Math.min(window.innerHeight - h - 48, startBottom - (ev.clientY - sy)));
        hud.style.right = nr + 'px';
        hud.style.bottom = nb + 'px';
        v.style.setProperty('right', nr + 'px', 'important');
        v.style.setProperty('bottom', (nb + 38) + 'px', 'important');
      };
      var onUp = function() {
        if (!dragging) return;
        dragging = false;
        hud.style.cursor = 'grab';
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
      pipMode = 'floating';
    }

    // Extract subtitles from 1) textTracks, 2) <track src>, 3) YouTube ytInitialPlayerResponse, 4) live caption DOM
    var cues = [];
    var trackUrls = [];
    try {
      for (var i = 0; i < v.textTracks.length; i++) {
        var track = v.textTracks[i];
        if (!track) continue;
        try {
          if (track.mode === 'disabled') track.mode = 'hidden';
        } catch (_) {}
        if (track.cues && track.cues.length > 0) {
          for (var j = 0; j < track.cues.length && cues.length < 300; j++) {
            var c = track.cues[j];
            var txt = String(c.text || '').replace(/<[^>]+>/g, '').replace(/\\s+/g, ' ').trim();
            if (txt) cues.push({ start: Math.round(c.startTime || 0), end: Math.round(c.endTime || 0), text: txt });
          }
        }
      }
    } catch (_) {}

    try {
      var trackEls = v.querySelectorAll('track[src]');
      for (var t = 0; t < trackEls.length; t++) {
        var src = trackEls[t].getAttribute('src');
        if (src) {
          var abs = new URL(src, location.href).href;
          trackUrls.push({
            label: trackEls[t].getAttribute('label') || trackEls[t].getAttribute('srclang') || ('Track ' + (t + 1)),
            lang: trackEls[t].getAttribute('srclang') || '',
            url: abs
          });
        }
      }
    } catch (_) {}

    // YouTube caption tracks extraction
    try {
      var ytResp = window.ytInitialPlayerResponse;
      var ytTracks = ytResp && ytResp.captions && ytResp.captions.playerCaptionsTracklistRenderer && ytResp.captions.playerCaptionsTracklistRenderer.captionTracks;
      if (Array.isArray(ytTracks)) {
        for (var y = 0; y < ytTracks.length; y++) {
          var yt = ytTracks[y];
          if (yt && yt.baseUrl) {
            var lbl = (yt.name && (yt.name.simpleText || (Array.isArray(yt.name.runs) ? yt.name.runs.map(function(r){ return r.text; }).join('') : ''))) || yt.languageCode || ('YouTube ' + (y + 1));
            var baseUrl = String(yt.baseUrl);
            if (baseUrl.indexOf('fmt=') < 0) baseUrl += '&fmt=json3';
            trackUrls.push({
              label: lbl,
              lang: String(yt.languageCode || ''),
              url: baseUrl
            });
          }
        }
      }
    } catch (_) {}

    // Live visible caption DOM fallback
    if (cues.length === 0) {
      try {
        var liveNodes = document.querySelectorAll('.ytp-caption-segment, .bpx-player-subtitle-panel-text, .vjs-text-track-cue, [class*="subtitle-text"]');
        var liveText = Array.from(liveNodes).map(function(n){ return (n.innerText || '').trim(); }).filter(Boolean).join(' ');
        if (liveText) {
          cues.push({ start: Math.round(v.currentTime || 0), text: liveText });
        }
      } catch (_) {}
    }

    return {
      ok: true,
      pipTriggered: pipMode !== 'none',
      pipMode: pipMode,
      title: document.title || '',
      currentTime: Math.round(v.currentTime || 0),
      duration: Math.round(v.duration || 0),
      playbackRate: v.playbackRate || 1,
      paused: Boolean(v.paused),
      cues: cues,
      trackUrls: trackUrls
    };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
})()`;

/** Seek active HTML5 video to a specific timestamp in seconds. */
export function buildVideoSeekScript(seconds: number): string {
  const target = Math.max(0, Number(seconds) || 0);
  return `(function(){
    try {
      var v = (window.__tedcubPipVideo && window.__tedcubPipVideo.el) || document.querySelector('video');
      if (!v) return { ok: false };
      v.currentTime = ${target};
      return { ok: true, currentTime: Math.round(v.currentTime || 0) };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  })()`;
}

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

/** Control HTML5 video playback (toggle play/pause or set playbackRate). */
export function buildVideoControlScript(action: "toggle" | "rate", rate = 1): string {
  return `(function(){
    try {
      var videos = Array.from(document.querySelectorAll('video'));
      if (videos.length === 0) return { ok: false, error: '当前页面未检测到 HTML5 视频' };
      videos.sort(function(a, b) {
        var aScore = (!a.paused ? 1000000 : 0) + (a.clientWidth * a.clientHeight);
        var bScore = (!b.paused ? 1000000 : 0) + (b.clientWidth * b.clientHeight);
        return bScore - aScore;
      });
      var v = videos[0];
      if (${JSON.stringify(action)} === 'toggle') {
        if (v.paused) v.play().catch(function(){});
        else v.pause();
      } else {
        v.playbackRate = Math.max(0.25, Math.min(4, ${Number(rate) || 1}));
      }
      return { ok: true, paused: v.paused, playbackRate: v.playbackRate, currentTime: Math.round(v.currentTime || 0) };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  })()`;
}

/** Read normalized vertical scroll ratio (0..1) for split-view sync scrolling (QW-5). */
export const GET_SCROLL_RATIO_SCRIPT = `(function(){
  try {
    var doc = document.documentElement;
    var body = document.body;
    var maxScroll = Math.max(1, (doc ? doc.scrollHeight : 0) - window.innerHeight, (body ? body.scrollHeight : 0) - window.innerHeight);
    var y = window.scrollY || (doc ? doc.scrollTop : 0) || 0;
    return { ok: true, y: y, ratio: Math.max(0, Math.min(1, y / maxScroll)) };
  } catch (e) {
    return { ok: false, ratio: 0 };
  }
})()`;

export function buildSetScrollRatioScript(ratio: number): string {
  const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
  return `(function(){
    try {
      var doc = document.documentElement;
      var body = document.body;
      var maxScroll = Math.max(0, (doc ? doc.scrollHeight : 0) - window.innerHeight, (body ? body.scrollHeight : 0) - window.innerHeight);
      window.scrollTo({ top: Math.round(maxScroll * ${clamped}), behavior: 'auto' });
      return { ok: true };
    } catch (e) {
      return { ok: false };
    }
  })()`;
}

/**
 * SE-4: Inject a lightweight floating AI Selection Bar when the user highlights text in-page.
 * Actions are queued on window.__tedcubPendingSelectionAction for safe polling by the host
 * without relaxing IsWebMessageEnabled = false security isolation.
 */
export const INSTALL_SELECTION_AI_BAR_SCRIPT = `(function(){
  try {
    if (window.__tedcubSelectionBarInstalled) return { ok: true, alreadyInstalled: true };
    window.__tedcubSelectionBarInstalled = true;
    window.__tedcubPendingSelectionAction = null;

    var bar = document.createElement('div');
    bar.id = '__tedcub_sel_ai_bar__';
    bar.style.cssText = 'position:fixed;z-index:2147483647;display:none;align-items:center;gap:4px;padding:4px 6px;border-radius:10px;background:rgba(17,17,22,0.94);color:#f5f5f7;border:1px solid rgba(255,255,255,0.14);box-shadow:0 8px 24px rgba(0,0,0,0.36);font:500 12px/1 system-ui,-apple-system,sans-serif;backdrop-filter:blur(10px);';

    var actions = [
      { id: 'explain', label: '解释' },
      { id: 'translate', label: '翻译' },
      { id: 'summarize', label: '提炼' },
      { id: 'chat', label: '发给 AI' },
      { id: 'archive', label: '剪藏' }
    ];

    actions.forEach(function(act) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = act.label;
      btn.style.cssText = 'border:0;background:transparent;color:#f5f5f7;padding:4px 8px;border-radius:6px;cursor:pointer;font-size:11.5px;font-weight:500;white-space:nowrap;';
      btn.onmouseenter = function(){ btn.style.background = 'rgba(255,255,255,0.14)'; };
      btn.onmouseleave = function(){ btn.style.background = 'transparent'; };
      btn.onmousedown = function(ev){
        ev.preventDefault();
        ev.stopPropagation();
        var sel = String(window.getSelection ? window.getSelection().toString() : '').trim();
        if (sel) {
          window.__tedcubPendingSelectionAction = {
            action: act.id,
            text: sel.slice(0, 4000),
            url: location.href,
            title: document.title || '',
            ts: Date.now()
          };
        }
        bar.style.display = 'none';
      };
      bar.appendChild(btn);
    });

    (document.body || document.documentElement).appendChild(bar);

    var hideBar = function(){ bar.style.display = 'none'; };
    document.addEventListener('mouseup', function(ev) {
      setTimeout(function() {
        try {
          if (bar.contains(ev.target)) return;
          var selObj = window.getSelection ? window.getSelection() : null;
          var text = selObj ? String(selObj.toString() || '').trim() : '';
          if (text.length < 2 || !selObj || selObj.rangeCount === 0) {
            hideBar();
            return;
          }
          var rect = selObj.getRangeAt(0).getBoundingClientRect();
          if (!rect || (rect.width === 0 && rect.height === 0)) {
            hideBar();
            return;
          }
          var left = Math.max(8, Math.min(window.innerWidth - 280, rect.left + rect.width / 2 - 120));
          var top = rect.top > 48 ? rect.top - 40 : Math.min(window.innerHeight - 44, rect.bottom + 8);
          bar.style.left = Math.round(left) + 'px';
          bar.style.top = Math.round(top) + 'px';
          bar.style.display = 'flex';
        } catch (_) {
          hideBar();
        }
      }, 20);
    }, true);

    document.addEventListener('scroll', hideBar, true);
    document.addEventListener('keydown', function(ev){ if (ev.key === 'Escape') hideBar(); }, true);
    return { ok: true, installed: true };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
})()`;

export const CONSUME_SELECTION_AI_ACTION_SCRIPT = `(function(){
  var pending = window.__tedcubPendingSelectionAction || null;
  if (pending) window.__tedcubPendingSelectionAction = null;
  return pending;
})()`;

/** NS-5: Privacy & fingerprint leak audit inside the active browser tab. */
export const PRIVACY_LEAK_AUDIT_SCRIPT = `(function(){
  try {
    var hasWebRtc = typeof window.RTCPeerConnection === 'function';
    var tz = '';
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) {}
    var langs = Array.isArray(navigator.languages) ? navigator.languages.slice(0, 4) : [navigator.language || ''];
    var cookieCount = document.cookie ? document.cookie.split(';').filter(Boolean).length : 0;
    var canvasHash = '';
    try {
      var c = document.createElement('canvas');
      c.width = 160; c.height = 32;
      var ctx = c.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0a84ff';
        ctx.fillRect(0, 0, 160, 32);
        ctx.fillStyle = '#ffffff';
        ctx.font = '14px sans-serif';
        ctx.fillText('tedcub-audit', 8, 20);
        var d = c.toDataURL();
        var h = 0;
        for (var i = 0; i < d.length; i++) h = ((h << 5) - h + d.charCodeAt(i)) | 0;
        canvasHash = (h >>> 0).toString(16);
      }
    } catch (_) {}
    return {
      ok: true,
      url: location.href,
      userAgent: navigator.userAgent,
      platform: navigator.platform || '',
      timezone: tz,
      languages: langs,
      hardwareConcurrency: navigator.hardwareConcurrency || 0,
      webdriver: Boolean(navigator.webdriver),
      hasWebRtc: hasWebRtc,
      cookieCount: cookieCount,
      canvasHash: canvasHash
    };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
})()`;
