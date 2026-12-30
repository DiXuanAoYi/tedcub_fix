using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace TedcubWindowsShell
{
    internal sealed partial class TedcubMainForm
    {
        private void DisposePooledExtensionPopup(PooledExtensionPopup slot)
        {
            if (slot == null) return;
            try
            {
                if (slot.Controller != null)
                {
                    try { slot.Controller.IsVisible = false; } catch { }
                    try { slot.Controller.Close(); } catch { }
                    slot.Controller = null;
                }
                if (slot.Form != null && !slot.Form.IsDisposed)
                {
                    try { slot.Form.Close(); } catch { }
                    try { slot.Form.Dispose(); } catch { }
                }
                slot.Form = null;
                slot.Ready = false;
            }
            catch { }
        }

        private void DisposeAllExtensionPopups()
        {
            _extPopupPinned = false;
            _extPopupController = null;
            _extPopupForm = null;
            _extPopupCurrentUrl = "";
            _activeExtPopup = null;
            for (int i = 0; i < _extPopupPool.Count; i++)
            {
                DisposePooledExtensionPopup(_extPopupPool[i]);
            }
            _extPopupPool.Clear();
        }

        private void CloseExtensionPopup()
        {
            try
            {
                _extPopupPinned = false;
                PooledExtensionPopup active = _activeExtPopup;
                _activeExtPopup = null;
                _extPopupController = null;
                _extPopupForm = null;
                _extPopupCurrentUrl = "";

                if (active != null)
                {
                    active.LastUsedTicks = DateTime.UtcNow.Ticks;
                    if (active.Ready && active.Form != null && !active.Form.IsDisposed && active.Controller != null)
                    {
                        try { active.Controller.IsVisible = false; } catch { }
                        try { active.Form.Hide(); } catch { }
                        if (!_extPopupPool.Contains(active))
                        {
                            _extPopupPool.Add(active);
                        }
                        while (_extPopupPool.Count > MaxWarmExtPopups)
                        {
                            PooledExtensionPopup oldest = _extPopupPool[0];
                            for (int i = 1; i < _extPopupPool.Count; i++)
                            {
                                if (_extPopupPool[i].LastUsedTicks < oldest.LastUsedTicks)
                                {
                                    oldest = _extPopupPool[i];
                                }
                            }
                            _extPopupPool.Remove(oldest);
                            DisposePooledExtensionPopup(oldest);
                        }
                    }
                    else
                    {
                        _extPopupPool.Remove(active);
                        DisposePooledExtensionPopup(active);
                    }
                }
            }
            catch { }
        }

        private BrowserTabHost ResolveActiveWebPageTabHost()
        {
            BrowserTabHost activeHost = null;
            if (!string.IsNullOrWhiteSpace(_activeBrowserTabId))
            {
                _browserTabs.TryGetValue(_activeBrowserTabId, out activeHost);
            }
            if (activeHost != null)
            {
                string src = "";
                try { src = activeHost.Core != null ? (activeHost.Core.Source ?? activeHost.LastUrl ?? "") : (activeHost.LastUrl ?? ""); }
                catch { src = activeHost.LastUrl ?? ""; }
                if (!src.StartsWith("chrome-extension://", StringComparison.OrdinalIgnoreCase))
                {
                    return activeHost;
                }
            }
            BrowserTabHost fallbackHttp = null;
            foreach (BrowserTabHost th in _browserTabs.Values)
            {
                if (th == null) continue;
                string src = "";
                try { src = th.Core != null ? (th.Core.Source ?? th.LastUrl ?? "") : (th.LastUrl ?? ""); }
                catch { src = th.LastUrl ?? ""; }
                if (src.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                    src.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                {
                    fallbackHttp = th;
                    break;
                }
            }
            return fallbackHttp ?? activeHost;
        }

        private Dictionary<string, object> BuildActiveBrowserTabsSnapshot()
        {
            Dictionary<string, object> snap = new Dictionary<string, object>();
            List<Dictionary<string, object>> tabs = new List<Dictionary<string, object>>();
            BrowserTabHost activeHost = ResolveActiveWebPageTabHost();
            Dictionary<string, object> activeDict = null;
            int idx = 0;
            foreach (KeyValuePair<string, BrowserTabHost> kv in _browserTabs)
            {
                BrowserTabHost th = kv.Value;
                if (th == null) continue;
                string url = "";
                string title = "";
                try { url = th.Core != null ? (th.Core.Source ?? th.LastUrl ?? "") : (th.LastUrl ?? ""); }
                catch { url = th.LastUrl ?? ""; }
                try { title = th.Core != null ? (th.Core.DocumentTitle ?? th.LastTitle ?? "") : (th.LastTitle ?? ""); }
                catch { title = th.LastTitle ?? ""; }

                bool isAct = (activeHost != null && ReferenceEquals(th, activeHost));
                Dictionary<string, object> td = new Dictionary<string, object>();
                td["tabKey"] = th.TabId ?? "";
                td["index"] = idx;
                td["active"] = isAct;
                td["url"] = url;
                td["title"] = title;
                td["incognito"] = th.Incognito;
                tabs.Add(td);
                if (isAct) activeDict = td;
                idx++;
            }
            snap["activeTab"] = activeDict;
            snap["tabs"] = tabs;
            return snap;
        }

        private string BuildExtensionCompatShimJs(Dictionary<string, object> initialSnapshot)
        {
            string snapJson = "{}";
            try { snapJson = _json.Serialize(initialSnapshot ?? new Dictionary<string, object>()); }
            catch { snapJson = "{}"; }

            return
                "(function(){\n" +
                "  if (typeof location === 'undefined' || location.protocol !== 'chrome-extension:') return;\n" +
                "  if (window.__tedcubExtCompatInstalled) return;\n" +
                "  window.__tedcubExtCompatInstalled = true;\n" +
                "  var hostSnapshot = " + snapJson + ";\n" +
                "  var pendingRpc = Object.create(null);\n" +
                "  var rpcSeq = 1;\n" +
                "  var hasWebViewMsg = !!(window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function');\n" +
                "  if (hasWebViewMsg) {\n" +
                "    window.chrome.webview.addEventListener('message', function(ev) {\n" +
                "      try {\n" +
                "        var d = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;\n" +
                "        if (!d || typeof d !== 'object') return;\n" +
                "        if (d.__tedcubExtStatePush && d.snapshot) {\n" +
                "          hostSnapshot = d.snapshot;\n" +
                "          return;\n" +
                "        }\n" +
                "        if (d.__tedcubExtBridgeResp && d.reqId && pendingRpc[d.reqId]) {\n" +
                "          var h = pendingRpc[d.reqId];\n" +
                "          delete pendingRpc[d.reqId];\n" +
                "          clearTimeout(h.timer);\n" +
                "          if (d.ok) h.resolve(d.data);\n" +
                "          else h.reject(new Error(d.error || 'Tedcub host bridge error'));\n" +
                "        }\n" +
                "      } catch (e) {}\n" +
                "    });\n" +
                "  }\n" +
                "  function tedcubRpc(op, payload, timeoutMs) {\n" +
                "    if (!hasWebViewMsg) return Promise.reject(new Error('No WebView2 bridge'));\n" +
                "    return new Promise(function(resolve, reject) {\n" +
                "      var id = 'rpc_' + (rpcSeq++) + '_' + Date.now();\n" +
                "      var timer = setTimeout(function() {\n" +
                "        if (pendingRpc[id]) { delete pendingRpc[id]; reject(new Error('Bridge timeout')); }\n" +
                "      }, timeoutMs || 4000);\n" +
                "      pendingRpc[id] = { resolve: resolve, reject: reject, timer: timer };\n" +
                "      try {\n" +
                "        window.chrome.webview.postMessage(JSON.stringify({ __tedcubExtBridge: true, reqId: id, op: op, payload: payload || {} }));\n" +
                "      } catch (err) {\n" +
                "        clearTimeout(timer);\n" +
                "        delete pendingRpc[id];\n" +
                "        reject(err);\n" +
                "      }\n" +
                "    });\n" +
                "  }\n" +
                "  function normUrl(u) {\n" +
                "    if (!u || typeof u !== 'string') return '';\n" +
                "    try { var p = new URL(u); p.hash = ''; return p.href.replace(/\\/$/, ''); } catch (e) { return u.split('#')[0].replace(/\\/$/, ''); }\n" +
                "  }\n" +
                "  function callNative(fn, ctx, args) {\n" +
                "    return new Promise(function(resolve, reject) {\n" +
                "      if (typeof fn !== 'function') return reject(new Error('Native API unavailable'));\n" +
                "      var settled = false;\n" +
                "      function done(err, val) { if (settled) return; settled = true; if (err) reject(err); else resolve(val); }\n" +
                "      try {\n" +
                "        var ret = fn.apply(ctx, args.concat([function(res) {\n" +
                "          var le = window.chrome && window.chrome.runtime && window.chrome.runtime.lastError;\n" +
                "          if (le) done(new Error(le.message || String(le)));\n" +
                "          else done(null, res);\n" +
                "        }]));\n" +
                "        if (ret && typeof ret.then === 'function') {\n" +
                "          ret.then(function(v) { done(null, v); }, function(e) { done(e); });\n" +
                "        }\n" +
                "      } catch (e) {\n" +
                "        try {\n" +
                "          var p = fn.apply(ctx, args);\n" +
                "          if (p && typeof p.then === 'function') p.then(function(v) { done(null, v); }, function(err) { done(err); });\n" +
                "          else done(null, p);\n" +
                "        } catch (e2) { done(e2); }\n" +
                "      }\n" +
                "    });\n" +
                "  }\n" +
                "  function wrapReturn(promise, cb) {\n" +
                "    if (typeof cb === 'function') {\n" +
                "      promise.then(function(v) { try { cb(v); } catch (e) {} }, function() { try { cb(undefined); } catch (e) {} });\n" +
                "      return undefined;\n" +
                "    }\n" +
                "    return promise;\n" +
                "  }\n" +
                "  function getLatestSnapshot() {\n" +
                "    return tedcubRpc('tabs.getState', {}, 300).then(function(s) {\n" +
                "      if (s && typeof s === 'object') hostSnapshot = s;\n" +
                "      return hostSnapshot;\n" +
                "    }).catch(function() { return hostSnapshot; });\n" +
                "  }\n" +
                "  function isSelfExtTab(t) {\n" +
                "    if (!t || !t.url) return false;\n" +
                "    return normUrl(t.url) === normUrl(location.href);\n" +
                "  }\n" +
                "  function synthesizeTab(ht, idx) {\n" +
                "    return {\n" +
                "      id: 900000 + (typeof ht.index === 'number' ? ht.index : idx),\n" +
                "      windowId: 1,\n" +
                "      index: typeof ht.index === 'number' ? ht.index : idx,\n" +
                "      active: !!ht.active,\n" +
                "      highlighted: !!ht.active,\n" +
                "      selected: !!ht.active,\n" +
                "      pinned: false,\n" +
                "      incognito: !!ht.incognito,\n" +
                "      status: 'complete',\n" +
                "      url: ht.url || '',\n" +
                "      title: ht.title || ht.url || ''\n" +
                "    };\n" +
                "  }\n" +
                "  function patchApiRoot(apiRoot) {\n" +
                "    if (!apiRoot || typeof apiRoot !== 'object') return;\n" +
                "    var tabs = apiRoot.tabs;\n" +
                "    if (tabs && typeof tabs === 'object' && !tabs.__tedcubPatched) {\n" +
                "      var origQuery = typeof tabs.query === 'function' ? tabs.query.bind(tabs) : null;\n" +
                "      var origCreate = typeof tabs.create === 'function' ? tabs.create.bind(tabs) : null;\n" +
                "      var origUpdate = typeof tabs.update === 'function' ? tabs.update.bind(tabs) : null;\n" +
                "      var origCapture = typeof tabs.captureVisibleTab === 'function' ? tabs.captureVisibleTab.bind(tabs) : null;\n" +
                "      function patchedQuery(queryInfo, cb) {\n" +
                "        var q = (queryInfo && typeof queryInfo === 'object') ? queryInfo : {};\n" +
                "        var wantsActive = !!q.active;\n" +
                "        var wantsCurWin = !!q.currentWindow || !!q.lastFocusedWindow;\n" +
                "        var hasUrlFilter = typeof q.url === 'string' || Array.isArray(q.url);\n" +
                "        var p = Promise.all([\n" +
                "          getLatestSnapshot(),\n" +
                "          origQuery ? callNative(origQuery, tabs, [hasUrlFilter ? { url: q.url } : {}]).catch(function() { return []; }) : Promise.resolve([])\n" +
                "        ]).then(function(pair) {\n" +
                "          var snap = pair[0] || {};\n" +
                "          var nativeList = Array.isArray(pair[1]) ? pair[1] : [];\n" +
                "          var activeHostTab = snap.activeTab || null;\n" +
                "          var activeNorm = activeHostTab && activeHostTab.url ? normUrl(activeHostTab.url) : '';\n" +
                "          var nonSelfNative = nativeList.filter(function(t) { return !isSelfExtTab(t); });\n" +
                "          if (hasUrlFilter) {\n" +
                "            return nativeList;\n" +
                "          }\n" +
                "          if (wantsActive) {\n" +
                "            var matched = null;\n" +
                "            if (activeNorm) {\n" +
                "              for (var i = 0; i < nonSelfNative.length; i++) {\n" +
                "                if (normUrl(nonSelfNative[i].url) === activeNorm) { matched = nonSelfNative[i]; break; }\n" +
                "              }\n" +
                "            }\n" +
                "            if (!matched && activeHostTab && activeHostTab.url) {\n" +
                "              try {\n" +
                "                var au = new URL(activeHostTab.url);\n" +
                "                for (var j = 0; j < nonSelfNative.length; j++) {\n" +
                "                  try {\n" +
                "                    var nu = new URL(nonSelfNative[j].url || '');\n" +
                "                    if (nu.origin === au.origin && nu.pathname === au.pathname) { matched = nonSelfNative[j]; break; }\n" +
                "                  } catch (e) {}\n" +
                "                }\n" +
                "              } catch (e) {}\n" +
                "            }\n" +
                "            if (!matched) {\n" +
                "              for (var k = 0; k < nonSelfNative.length; k++) {\n" +
                "                if (/^https?:/i.test(nonSelfNative[k].url || '')) { matched = nonSelfNative[k]; break; }\n" +
                "              }\n" +
                "            }\n" +
                "            if (matched) {\n" +
                "              var cloned = Object.assign({}, matched, { active: true, highlighted: true });\n" +
                "              if (activeHostTab && activeHostTab.title && !cloned.title) cloned.title = activeHostTab.title;\n" +
                "              return [cloned];\n" +
                "            }\n" +
                "            if (activeHostTab && activeHostTab.url) {\n" +
                "              return [synthesizeTab(activeHostTab, 0)];\n" +
                "            }\n" +
                "            return nonSelfNative.length ? [Object.assign({}, nonSelfNative[0], { active: true })] : nativeList;\n" +
                "          }\n" +
                "          if (wantsCurWin || Object.keys(q).length === 0) {\n" +
                "            var base = nonSelfNative.length ? nonSelfNative : (Array.isArray(snap.tabs) ? snap.tabs.map(synthesizeTab) : nativeList);\n" +
                "            return base.map(function(t) {\n" +
                "              var isAct = activeNorm ? (normUrl(t.url) === activeNorm) : !!t.active;\n" +
                "              return Object.assign({}, t, { active: isAct });\n" +
                "            });\n" +
                "          }\n" +
                "          return origQuery ? callNative(origQuery, tabs, [q]).catch(function() { return nonSelfNative; }) : nonSelfNative;\n" +
                "        });\n" +
                "        return wrapReturn(p, cb);\n" +
                "      }\n" +
                "      function patchedCreate(createProps, cb) {\n" +
                "        var props = (createProps && typeof createProps === 'object') ? createProps : {};\n" +
                "        var targetUrl = typeof props.url === 'string' ? props.url : '';\n" +
                "        var p = tedcubRpc('tabs.create', {\n" +
                "          url: targetUrl,\n" +
                "          active: props.active !== false,\n" +
                "          index: typeof props.index === 'number' ? props.index : -1\n" +
                "        }, 4000).then(function(res) {\n" +
                "          return (res && typeof res === 'object') ? res : { id: Date.now() % 1000000, windowId: 1, url: targetUrl, active: props.active !== false };\n" +
                "        }).catch(function() {\n" +
                "          if (origCreate) return callNative(origCreate, tabs, [props]);\n" +
                "          if (targetUrl) window.open(targetUrl, '_blank');\n" +
                "          return { id: Date.now() % 1000000, windowId: 1, url: targetUrl, active: true };\n" +
                "        });\n" +
                "        return wrapReturn(p, cb);\n" +
                "      }\n" +
                "      function patchedUpdate(tabId, updateProps, cb) {\n" +
                "        if (typeof tabId === 'object' && tabId !== null) { cb = updateProps; updateProps = tabId; tabId = undefined; }\n" +
                "        var props = (updateProps && typeof updateProps === 'object') ? updateProps : {};\n" +
                "        var p = tedcubRpc('tabs.update', { tabId: typeof tabId === 'number' ? tabId : -1, url: props.url || '', active: props.active === true }, 3000)\n" +
                "          .catch(function() {\n" +
                "            return origUpdate ? callNative(origUpdate, tabs, typeof tabId === 'number' ? [tabId, props] : [props]) : { id: tabId || 1, url: props.url || '', active: !!props.active };\n" +
                "          });\n" +
                "        return wrapReturn(p, cb);\n" +
                "      }\n" +
                "      function patchedRemove(tabIds, cb) {\n" +
                "        var ids = Array.isArray(tabIds) ? tabIds : [tabIds];\n" +
                "        var p = tedcubRpc('tabs.remove', { tabIds: ids, urls: [] }, 3000).catch(function() {\n" +
                "          return origRemove ? callNative(origRemove, tabs, [tabIds]) : undefined;\n" +
                "        });\n" +
                "        return wrapReturn(p, cb);\n" +
                "      }\n" +
                "      var origRemove = typeof tabs.remove === 'function' ? tabs.remove.bind(tabs) : null;\n" +
                "      function patchedCapture(windowId, options, cb) {\n" +
                "        if (typeof windowId === 'function') { cb = windowId; windowId = undefined; options = undefined; }\n" +
                "        else if (typeof options === 'function') { cb = options; options = (typeof windowId === 'object' ? windowId : undefined); windowId = (typeof windowId === 'number' ? windowId : undefined); }\n" +
                "        var nativeArgs = [];\n" +
                "        if (typeof windowId === 'number') nativeArgs.push(windowId);\n" +
                "        if (options && typeof options === 'object') nativeArgs.push(options);\n" +
                "        var p = (origCapture ? callNative(origCapture, tabs, nativeArgs) : Promise.reject(new Error('no capture')))\n" +
                "          .catch(function() {\n" +
                "            return tedcubRpc('tabs.captureVisibleTab', {}, 8000).then(function(res) {\n" +
                "              if (res && typeof res.dataUrl === 'string' && res.dataUrl) return res.dataUrl;\n" +
                "              throw new Error('Capture failed');\n" +
                "            });\n" +
                "          });\n" +
                "        return wrapReturn(p, cb);\n" +
                "      }\n" +
                "      function overrideProp(obj, key, val) {\n" +
                "        try { obj[key] = val; if (obj[key] === val) return true; } catch (e) {}\n" +
                "        try { Object.defineProperty(obj, key, { value: val, configurable: true, writable: true }); return true; } catch (e) {}\n" +
                "        return false;\n" +
                "      }\n" +
                "      var okQ = overrideProp(tabs, 'query', patchedQuery);\n" +
                "      overrideProp(tabs, 'create', patchedCreate);\n" +
                "      overrideProp(tabs, 'update', patchedUpdate);\n" +
                "      overrideProp(tabs, 'remove', patchedRemove);\n" +
                "      overrideProp(tabs, 'captureVisibleTab', patchedCapture);\n" +
                "      try { tabs.__tedcubPatched = true; } catch (e) {}\n" +
                "      if (!okQ && typeof Proxy === 'function') {\n" +
                "        try {\n" +
                "          var proxyTabs = new Proxy(tabs, {\n" +
                "            get: function(target, prop) {\n" +
                "              if (prop === 'query') return patchedQuery;\n" +
                "              if (prop === 'create') return patchedCreate;\n" +
                "              if (prop === 'update') return patchedUpdate;\n" +
                "              if (prop === 'remove') return patchedRemove;\n" +
                "              if (prop === 'captureVisibleTab') return patchedCapture;\n" +
                "              var v = target[prop];\n" +
                "              return typeof v === 'function' ? v.bind(target) : v;\n" +
                "            }\n" +
                "          });\n" +
                "          Object.defineProperty(apiRoot, 'tabs', { value: proxyTabs, configurable: true, writable: true });\n" +
                "        } catch (e) {}\n" +
                "      }\n" +
                "    }\n" +
                "    if (apiRoot.downloads && typeof apiRoot.downloads === 'object' && !apiRoot.downloads.__tedcubPatched) {\n" +
                "      var dl = apiRoot.downloads;\n" +
                "      var origDl = typeof dl.download === 'function' ? dl.download.bind(dl) : null;\n" +
                "      function patchedDl(opts, cb) {\n" +
                "        var o = (opts && typeof opts === 'object') ? opts : {};\n" +
                "        var u = typeof o.url === 'string' ? o.url : '';\n" +
                "        var isData = /^data:/i.test(u);\n" +
                "        var p = (!isData && origDl ? callNative(origDl, dl, [o]) : Promise.reject(new Error('bridge')))\n" +
                "          .catch(function() {\n" +
                "            return tedcubRpc('downloads.download', { url: u, filename: o.filename || '', conflictAction: o.conflictAction || 'uniquify' }, 15000)\n" +
                "              .then(function(r) { return (r && typeof r.downloadId === 'number') ? r.downloadId : (Date.now() % 1000000); });\n" +
                "          });\n" +
                "        return wrapReturn(p, cb);\n" +
                "      }\n" +
                "      try { dl.download = patchedDl; } catch (e) {\n" +
                "        try { Object.defineProperty(dl, 'download', { value: patchedDl, configurable: true, writable: true }); } catch (e2) {}\n" +
                "      }\n" +
                "      try { dl.__tedcubPatched = true; } catch (e) {}\n" +
                "    }\n" +
                "    if (apiRoot.windows && typeof apiRoot.windows === 'object' && !apiRoot.windows.__tedcubPatched) {\n" +
                "      var wins = apiRoot.windows;\n" +
                "      var origWinCreate = typeof wins.create === 'function' ? wins.create.bind(wins) : null;\n" +
                "      function patchedWinCreate(d, cb) {\n" +
                "        var o = (d && typeof d === 'object') ? d : {};\n" +
                "        var urls = Array.isArray(o.url) ? o.url : (typeof o.url === 'string' && o.url ? [o.url] : []);\n" +
                "        var p = tedcubRpc('windows.create', { urls: urls, type: o.type || 'normal', width: o.width || 420, height: o.height || 560, focused: o.focused !== false }, 4000)\n" +
                "          .catch(function() { return origWinCreate ? callNative(origWinCreate, wins, [o]) : { id: 1, tabs: [] }; });\n" +
                "        return wrapReturn(p, cb);\n" +
                "      }\n" +
                "      try { wins.create = patchedWinCreate; } catch (e) {\n" +
                "        try { Object.defineProperty(wins, 'create', { value: patchedWinCreate, configurable: true, writable: true }); } catch (e2) {}\n" +
                "      }\n" +
                "      try { wins.__tedcubPatched = true; } catch (e) {}\n" +
                "    }\n" +
                "    var perms = apiRoot.permissions;\n" +
                "    if (perms && typeof perms === 'object' && !perms.__tedcubPatched) {\n" +
                "      var origReq = typeof perms.request === 'function' ? perms.request.bind(perms) : null;\n" +
                "      var origContains = typeof perms.contains === 'function' ? perms.contains.bind(perms) : null;\n" +
                "      function patchedPermRequest(req, cb) {\n" +
                "        var p = (origReq ? callNative(origReq, perms, [req]).catch(function() { return false; }) : Promise.resolve(false))\n" +
                "          .then(function(ok) {\n" +
                "            if (ok) return true;\n" +
                "            if (origContains) return callNative(origContains, perms, [req]).catch(function() { return false; });\n" +
                "            return false;\n" +
                "          });\n" +
                "        return wrapReturn(p, cb);\n" +
                "      }\n" +
                "      try { perms.request = patchedPermRequest; } catch (e) {\n" +
                "        try { Object.defineProperty(perms, 'request', { value: patchedPermRequest, configurable: true, writable: true }); } catch (e2) {}\n" +
                "      }\n" +
                "      try { perms.__tedcubPatched = true; } catch (e) {}\n" +
                "    }\n" +
                "    if (apiRoot.sidePanel && typeof apiRoot.sidePanel === 'object' && !apiRoot.sidePanel.__tedcubPatched) {\n" +
                "      var sp = apiRoot.sidePanel;\n" +
                "      var origSpOpen = typeof sp.open === 'function' ? sp.open.bind(sp) : null;\n" +
                "      function patchedSpOpen(opts, cb) {\n" +
                "        var p = tedcubRpc('sidePanel.open', opts || {}, 3000).catch(function() {\n" +
                "          return origSpOpen ? callNative(origSpOpen, sp, [opts || {}]) : undefined;\n" +
                "        });\n" +
                "        return wrapReturn(p, cb);\n" +
                "      }\n" +
                "      try { sp.open = patchedSpOpen; } catch (e) {\n" +
                "        try { Object.defineProperty(sp, 'open', { value: patchedSpOpen, configurable: true, writable: true }); } catch (e2) {}\n" +
                "      }\n" +
                "      try { sp.__tedcubPatched = true; } catch (e) {}\n" +
                "    }\n" +
                "  }\n" +
                "  if (window.chrome) patchApiRoot(window.chrome);\n" +
                "  if (window.browser) patchApiRoot(window.browser);\n" +
                "})();\n";
        }

        private void PushActiveTabSnapshotToExtensionPopup()
        {
            try
            {
                Dictionary<string, object> payload = new Dictionary<string, object>();
                payload["__tedcubExtStatePush"] = true;
                payload["snapshot"] = BuildActiveBrowserTabsSnapshot();
                string json = _json.Serialize(payload);

                if (_extPopupController != null && _extPopupController.CoreWebView2 != null)
                {
                    string src = _extPopupController.CoreWebView2.Source ?? "";
                    if (src.StartsWith("chrome-extension://", StringComparison.OrdinalIgnoreCase) ||
                        src.StartsWith("extension://", StringComparison.OrdinalIgnoreCase))
                    {
                        try { _extPopupController.CoreWebView2.PostWebMessageAsJson(json); } catch { }
                    }
                }
                foreach (BrowserTabHost th in _browserTabs.Values)
                {
                    if (th == null || th.Core == null) continue;
                    string src = "";
                    try { src = th.Core.Source ?? th.LastUrl ?? ""; } catch { src = th.LastUrl ?? ""; }
                    if (src.StartsWith("chrome-extension://", StringComparison.OrdinalIgnoreCase) ||
                        src.StartsWith("extension://", StringComparison.OrdinalIgnoreCase))
                    {
                        try { th.Core.PostWebMessageAsJson(json); } catch { }
                    }
                }
            }
            catch { }
        }

        private static string NormalizeTabMatchUrl(string url)
        {
            if (string.IsNullOrWhiteSpace(url)) return "";
            string s = url.Trim();
            int hashIdx = s.IndexOf('#');
            if (hashIdx >= 0) s = s.Substring(0, hashIdx);
            return s.TrimEnd('/');
        }

        private BrowserTabHost FindBrowserTabHostByUrlOrIndex(string matchUrl, int tabId)
        {
            string normMatch = NormalizeTabMatchUrl(matchUrl);
            if (!string.IsNullOrEmpty(normMatch))
            {
                foreach (BrowserTabHost th in _browserTabs.Values)
                {
                    if (th == null) continue;
                    string u = "";
                    try { u = th.Core != null ? (th.Core.Source ?? th.LastUrl ?? "") : (th.LastUrl ?? ""); } catch { u = th.LastUrl ?? ""; }
                    if (string.Equals(NormalizeTabMatchUrl(u), normMatch, StringComparison.OrdinalIgnoreCase))
                    {
                        return th;
                    }
                }
            }
            if (tabId >= 900000)
            {
                int targetIdx = tabId - 900000;
                int i = 0;
                foreach (BrowserTabHost th in _browserTabs.Values)
                {
                    if (th == null) continue;
                    if (i == targetIdx) return th;
                    i++;
                }
            }
            return null;
        }

        private async Task<object> ExecuteExtensionBridgeOpAsync(string op, Dictionary<string, object> payload)
        {
            if (payload == null) payload = new Dictionary<string, object>();
            if (op == "tabs.getState")
            {
                return BuildActiveBrowserTabsSnapshot();
            }
            if (op == "tabs.create")
            {
                string targetUrl = GetStringArg(payload, "url");
                bool active = GetBoolArg(payload, "active", true);
                if (!string.IsNullOrWhiteSpace(targetUrl))
                {
                    if (IsSafeCustomProtocolUrl(targetUrl))
                    {
                        TryLaunchCustomProtocolUrl(targetUrl);
                    }
                    else if (IsAllowedBrowserUrl(targetUrl))
                    {
                        Dictionary<string, object> nt = new Dictionary<string, object>();
                        nt["type"] = "new-tab";
                        nt["tabId"] = _activeBrowserTabId ?? "";
                        nt["url"] = targetUrl.Trim();
                        nt["fromCtrlClick"] = !active;
                        EmitBrowserEvent(nt);
                    }
                }
                Dictionary<string, object> created = new Dictionary<string, object>();
                created["id"] = Environment.TickCount & 0x0FFFFFFF;
                created["windowId"] = 1;
                created["url"] = targetUrl;
                created["active"] = active;
                return created;
            }
            if (op == "tabs.update")
            {
                int tabId = (int)GetDoubleArg(payload, "tabId", -1);
                string matchUrl = GetStringArg(payload, "matchUrl");
                string targetUrl = GetStringArg(payload, "url");
                bool active = GetBoolArg(payload, "active", false);
                BrowserTabHost targetHost = FindBrowserTabHostByUrlOrIndex(matchUrl, tabId) ?? ResolveActiveWebPageTabHost();
                if (targetHost != null)
                {
                    if (active)
                    {
                        Dictionary<string, object> focusEv = new Dictionary<string, object>();
                        focusEv["type"] = "focus-tab";
                        focusEv["tabId"] = targetHost.TabId;
                        EmitBrowserEvent(focusEv);
                    }
                    if (!string.IsNullOrWhiteSpace(targetUrl) && IsAllowedBrowserUrl(targetUrl) && targetHost.Core != null)
                    {
                        try { targetHost.Core.Navigate(targetUrl.Trim()); } catch { }
                    }
                }
                Dictionary<string, object> updated = new Dictionary<string, object>();
                updated["id"] = tabId > 0 ? tabId : 1;
                updated["url"] = !string.IsNullOrWhiteSpace(targetUrl) ? targetUrl : matchUrl;
                updated["active"] = active;
                return updated;
            }
            if (op == "tabs.remove")
            {
                List<string> closeTabIds = new List<string>();
                object urlsObj;
                if (payload.TryGetValue("urls", out urlsObj))
                {
                    IEnumerable urlsEnum = urlsObj as IEnumerable;
                    if (urlsEnum != null && !(urlsObj is string))
                    {
                        foreach (object item in urlsEnum)
                        {
                            string u = item != null ? item.ToString() : "";
                            BrowserTabHost th = FindBrowserTabHostByUrlOrIndex(u, -1);
                            if (th != null && !closeTabIds.Contains(th.TabId))
                            {
                                closeTabIds.Add(th.TabId);
                            }
                        }
                    }
                }
                object idsObj;
                if (closeTabIds.Count == 0 && payload.TryGetValue("tabIds", out idsObj))
                {
                    IEnumerable idsEnum = idsObj as IEnumerable;
                    if (idsEnum != null && !(idsObj is string))
                    {
                        foreach (object item in idsEnum)
                        {
                            int tid = -1;
                            try { tid = Convert.ToInt32(item); } catch { }
                            BrowserTabHost th = FindBrowserTabHostByUrlOrIndex("", tid);
                            if (th != null && !closeTabIds.Contains(th.TabId))
                            {
                                closeTabIds.Add(th.TabId);
                            }
                        }
                    }
                }
                foreach (string cid in closeTabIds)
                {
                    Dictionary<string, object> closeEv = new Dictionary<string, object>();
                    closeEv["type"] = "close-tab";
                    closeEv["tabId"] = cid;
                    EmitBrowserEvent(closeEv);
                }
                return true;
            }
            if (op == "tabs.captureVisibleTab")
            {
                BrowserTabHost activeHost = ResolveActiveWebPageTabHost();
                if (activeHost == null || activeHost.Core == null)
                {
                    throw new InvalidOperationException("No active browser tab available for capture");
                }
                string fmt = GetStringArg(payload, "format");
                bool isJpeg = string.Equals(fmt, "jpeg", StringComparison.OrdinalIgnoreCase) ||
                              string.Equals(fmt, "jpg", StringComparison.OrdinalIgnoreCase);
                CoreWebView2CapturePreviewImageFormat imgFmt = isJpeg
                    ? CoreWebView2CapturePreviewImageFormat.Jpeg
                    : CoreWebView2CapturePreviewImageFormat.Png;
                using (MemoryStream ms = new MemoryStream())
                {
                    await activeHost.Core.CapturePreviewAsync(imgFmt, ms);
                    string b64 = Convert.ToBase64String(ms.ToArray());
                    Dictionary<string, object> cap = new Dictionary<string, object>();
                    cap["dataUrl"] = (isJpeg ? "data:image/jpeg;base64," : "data:image/png;base64,") + b64;
                    return cap;
                }
            }
            if (op == "windows.create")
            {
                string winType = GetStringArg(payload, "type");
                int width = (int)GetDoubleArg(payload, "width", 420);
                int height = (int)GetDoubleArg(payload, "height", 560);
                List<string> urls = new List<string>();
                object urlsObj;
                if (payload.TryGetValue("urls", out urlsObj))
                {
                    IEnumerable urlsEnum = urlsObj as IEnumerable;
                    if (urlsEnum != null && !(urlsObj is string))
                    {
                        foreach (object item in urlsEnum)
                        {
                            string u = item != null ? item.ToString().Trim() : "";
                            if (!string.IsNullOrEmpty(u)) urls.Add(u);
                        }
                    }
                }
                List<Dictionary<string, object>> tabsList = new List<Dictionary<string, object>>();
                if (string.Equals(winType, "popup", StringComparison.OrdinalIgnoreCase) && urls.Count == 1 && IsAllowedBrowserUrl(urls[0]))
                {
                    HandleBrowserOpenExtensionPopupAsync(-1, urls[0], "扩展弹窗", -1, -1, width, height, true);
                    Dictionary<string, object> td = new Dictionary<string, object>();
                    td["id"] = Environment.TickCount & 0x0FFFFFFF;
                    td["windowId"] = 2;
                    td["url"] = urls[0];
                    td["active"] = true;
                    tabsList.Add(td);
                }
                else
                {
                    foreach (string u in urls)
                    {
                        if (IsSafeCustomProtocolUrl(u))
                        {
                            TryLaunchCustomProtocolUrl(u);
                        }
                        else if (IsAllowedBrowserUrl(u))
                        {
                            Dictionary<string, object> nt = new Dictionary<string, object>();
                            nt["type"] = "new-tab";
                            nt["tabId"] = _activeBrowserTabId ?? "";
                            nt["url"] = u;
                            nt["fromCtrlClick"] = false;
                            EmitBrowserEvent(nt);
                            Dictionary<string, object> td = new Dictionary<string, object>();
                            td["id"] = Environment.TickCount & 0x0FFFFFFF;
                            td["windowId"] = 1;
                            td["url"] = u;
                            td["active"] = true;
                            tabsList.Add(td);
                        }
                    }
                }
                Dictionary<string, object> winRes = new Dictionary<string, object>();
                winRes["id"] = 1;
                winRes["tabs"] = tabsList;
                return winRes;
            }
            if (op == "downloads.download")
            {
                string dlUrl = GetStringArg(payload, "url");
                string reqFileName = GetStringArg(payload, "filename");
                if (string.IsNullOrWhiteSpace(dlUrl))
                {
                    throw new InvalidOperationException("Download URL is empty");
                }
                string dlDir = !string.IsNullOrWhiteSpace(_browserDownloadDefaultDir) && Directory.Exists(_browserDownloadDefaultDir)
                    ? _browserDownloadDefaultDir
                    : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
                if (!Directory.Exists(dlDir)) Directory.CreateDirectory(dlDir);

                byte[] fileBytes = null;
                string inferredExt = ".bin";
                if (dlUrl.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
                {
                    int commaIdx = dlUrl.IndexOf(',');
                    if (commaIdx < 0) throw new InvalidOperationException("Invalid data URL");
                    string header = dlUrl.Substring(5, commaIdx - 5);
                    string body = dlUrl.Substring(commaIdx + 1);
                    if (header.IndexOf("image/png", StringComparison.OrdinalIgnoreCase) >= 0) inferredExt = ".png";
                    else if (header.IndexOf("image/jpeg", StringComparison.OrdinalIgnoreCase) >= 0) inferredExt = ".jpg";
                    else if (header.IndexOf("image/webp", StringComparison.OrdinalIgnoreCase) >= 0) inferredExt = ".webp";
                    else if (header.IndexOf("text/markdown", StringComparison.OrdinalIgnoreCase) >= 0) inferredExt = ".md";
                    else if (header.IndexOf("text/plain", StringComparison.OrdinalIgnoreCase) >= 0) inferredExt = ".txt";
                    else if (header.IndexOf("application/json", StringComparison.OrdinalIgnoreCase) >= 0) inferredExt = ".json";
                    else if (header.IndexOf("application/zip", StringComparison.OrdinalIgnoreCase) >= 0) inferredExt = ".zip";
                    if (header.IndexOf(";base64", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        fileBytes = Convert.FromBase64String(body);
                    }
                    else
                    {
                        fileBytes = Encoding.UTF8.GetBytes(Uri.UnescapeDataString(body));
                    }
                }
                else if (dlUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                         dlUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                {
                    using (HttpClient hc = new HttpClient())
                    {
                        hc.Timeout = TimeSpan.FromSeconds(45);
                        fileBytes = await hc.GetByteArrayAsync(dlUrl);
                    }
                    try
                    {
                        Uri u = new Uri(dlUrl);
                        string seg = Path.GetFileName(u.AbsolutePath);
                        if (string.IsNullOrWhiteSpace(reqFileName) && !string.IsNullOrWhiteSpace(seg))
                        {
                            reqFileName = seg;
                        }
                    }
                    catch { }
                }
                else
                {
                    throw new InvalidOperationException("Unsupported download URL scheme");
                }

                string leafName = string.IsNullOrWhiteSpace(reqFileName)
                    ? ("tedcub-download-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + inferredExt)
                    : Path.GetFileName(reqFileName.Replace('/', '\\'));
                if (string.IsNullOrWhiteSpace(Path.GetExtension(leafName))) leafName += inferredExt;
                string destPath = BuildUniqueDownloadPath(dlDir, leafName);
                File.WriteAllBytes(destPath, fileBytes);

                long nowMs = NowUnixMs();
                string entryId = "extdl-" + Guid.NewGuid().ToString("N").Substring(0, 10);
                BrowserDownloadEntry entry = new BrowserDownloadEntry();
                entry.Id = entryId;
                entry.TabId = _activeBrowserTabId ?? "";
                entry.Url = dlUrl.StartsWith("data:", StringComparison.OrdinalIgnoreCase) ? ("data-download://" + Path.GetFileName(destPath)) : dlUrl;
                entry.FileName = Path.GetFileName(destPath);
                entry.SavePath = destPath;
                entry.State = "completed";
                entry.BytesReceived = fileBytes.LongLength;
                entry.TotalBytes = fileBytes.LongLength;
                entry.StartedAt = nowMs;
                entry.CompletedAt = nowMs;
                _browserDownloads[entryId] = entry;
                _browserDownloadOrder.Insert(0, entryId);
                if (_browserDownloadOrder.Count > MaxBrowserDownloads)
                {
                    string oldest = _browserDownloadOrder[_browserDownloadOrder.Count - 1];
                    _browserDownloadOrder.RemoveAt(_browserDownloadOrder.Count - 1);
                    _browserDownloads.Remove(oldest);
                }
                Dictionary<string, object> dlEv = new Dictionary<string, object>();
                dlEv["type"] = "download";
                dlEv["tabId"] = entry.TabId;
                dlEv["download"] = SerializeBrowserDownload(entry);
                EmitBrowserEvent(dlEv);

                Dictionary<string, object> dlRes = new Dictionary<string, object>();
                dlRes["downloadId"] = Environment.TickCount & 0x0FFFFFFF;
                dlRes["path"] = destPath;
                return dlRes;
            }
            if (op == "notifications.create")
            {
                string title = GetStringArg(payload, "title");
                string message = GetStringArg(payload, "message");
                Dictionary<string, object> nf = new Dictionary<string, object>();
                nf["type"] = "ext-notify";
                nf["title"] = title;
                nf["message"] = message;
                EmitBrowserEvent(nf);
                return true;
            }
            if (op == "sidePanel.open")
            {
                _extPopupPinned = true;
                return true;
            }
            throw new InvalidOperationException("Unsupported extension bridge op: " + op);
        }

    }
}
