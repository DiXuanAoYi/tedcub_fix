using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Http;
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
    internal static class NativeMethods
    {
        [DllImport("user32.dll")]
        internal static extern bool SetProcessDPIAware();

        [DllImport("user32.dll")]
        internal static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        internal static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        internal static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);

        [DllImport("user32.dll")]
        internal static extern bool UnregisterHotKey(IntPtr hWnd, int id);

        [DllImport("shcore.dll")]
        internal static extern int SetProcessDpiAwareness(int awareness);

        [DllImport("user32.dll", SetLastError = true)]
        internal static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        internal const uint SWP_NOZORDER = 0x0004;
        internal const uint SWP_NOACTIVATE = 0x0010;
        internal const uint SWP_NOCOPYBITS = 0x0100;
        internal const uint SWP_DEFERERASE = 0x2000;

        [DllImport("user32.dll")]
        internal static extern uint GetDpiForWindow(IntPtr hwnd);

        [DllImport("user32.dll")]
        internal static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

        [DllImport("shcore.dll")]
        internal static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);

        internal static uint GetWindowDpi(IntPtr hwnd)
        {
            if (hwnd != IntPtr.Zero)
            {
                try
                {
                    uint dpi = GetDpiForWindow(hwnd);
                    if (dpi >= 48 && dpi <= 960) return dpi;
                }
                catch { }
                try
                {
                    // MONITOR_DEFAULTTONEAREST = 2, MDT_EFFECTIVE_DPI = 0
                    IntPtr hMon = MonitorFromWindow(hwnd, 2);
                    if (hMon != IntPtr.Zero)
                    {
                        uint dx, dy;
                        if (GetDpiForMonitor(hMon, 0, out dx, out dy) == 0 && dx >= 48 && dx <= 960)
                        {
                            return dx;
                        }
                    }
                }
                catch { }
            }
            return 0;
        }

        [DllImport("dwmapi.dll")]
        internal static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
        internal static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

        [DllImport("kernel32.dll")]
        internal static extern bool SetInformationJobObject(IntPtr hJob, int infoType, IntPtr lpJobObjectInfo, uint cbJobObjectInfoLength);

        [DllImport("kernel32.dll")]
        internal static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [DllImport("kernel32.dll")]
        internal static extern bool CloseHandle(IntPtr hObject);

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        internal static IntPtr CreateKillOnCloseJob()
        {
            IntPtr hJob = CreateJobObject(IntPtr.Zero, null);
            if (hJob == IntPtr.Zero) return IntPtr.Zero;
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(length);
            try
            {
                Marshal.StructureToPtr(info, ptr, false);
                // JobObjectExtendedLimitInformation = 9
                if (!SetInformationJobObject(hJob, 9, ptr, (uint)length))
                {
                    CloseHandle(hJob);
                    return IntPtr.Zero;
                }
            }
            finally
            {
                Marshal.FreeHGlobal(ptr);
            }
            return hJob;
        }

        internal const int DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1 = 19;
        internal const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

        internal static void EnableDpiAwareness()
        {
            try
            {
                // PROCESS_PER_MONITOR_DPI_AWARE = 2
                SetProcessDpiAwareness(2);
            }
            catch
            {
                try { SetProcessDPIAware(); } catch { }
            }
        }

        internal static void ApplyTitlebarTheme(IntPtr hwnd, bool dark)
        {
            if (hwnd == IntPtr.Zero) return;
            int val = dark ? 1 : 0;
            try
            {
                if (DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref val, sizeof(int)) != 0)
                {
                    DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE_BEFORE_20H1, ref val, sizeof(int));
                }
            }
            catch
            {
                // Older Windows versions ignore DWM dark titlebar
            }
        }
    }

    internal sealed class TedcubMainForm : Form
    {
        private static readonly string[] ImageExtensions = new string[]
        {
            "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "heic", "heif", "tiff", "tif"
        };

        private readonly int _port;
        private readonly string _appVersion;
        private readonly string _appBuild;
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private readonly HttpClient _http = new HttpClient();
        private sealed class NativeBrowserHostPanel : Panel
        {
            public NativeBrowserHostPanel()
            {
                SetStyle(ControlStyles.Opaque | ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint, true);
                DoubleBuffered = false;
                TabStop = false;
            }

            protected override void OnPaintBackground(PaintEventArgs e)
            {
                // Intentionally skipped when visible: child WebView2 covers 100% of this host HWND.
                // Prevents background erase flicker and GDI contention during window resize drags.
            }
        }

        private readonly WebView2 _webView = new WebView2();
        private readonly NativeBrowserHostPanel _browserHostPanel = new NativeBrowserHostPanel();
        private readonly NativeBrowserHostPanel _browserSecondaryHostPanel = new NativeBrowserHostPanel();

        private sealed class BrowserTabHost
        {
            public string TabId;
            public bool Incognito;
            public string ProfileId = "";
            public string ProxyServer = "";
            public CoreWebView2Controller Controller;
            public CoreWebView2 Core;
            public NativeBrowserHostPanel HostPanel;
            public bool IsLoading;
            public bool LastVisible;
            public bool IsMuted;
            public double ZoomFactor = 1.0;
            public Rectangle LastBoundsPx = Rectangle.Empty;
            public string LastUrl = "";
            public string LastTitle = "";
            public string SleepLevel = "awake"; // "awake" | "light"
            public double SavedScrollY = 0;
            public readonly object LogLock = new object();
            public readonly List<Dictionary<string, object>> NetworkLogs = new List<Dictionary<string, object>>();
        }

        private sealed class BrowserPaneSyncSlot
        {
            public string PaneId = "primary";
            public string TabId = "";
            public double CssX;
            public double CssY;
            public double CssW;
            public double CssH;
            public double AnchorCssX;
            public double AnchorCssY;
            public double AnchorCssW;
            public double AnchorCssH;
            public Rectangle BoundsPx = Rectangle.Empty;
        }

        private sealed class BrowserSleepingTab
        {
            public string TabId;
            public bool Incognito;
            public string ProfileId = "";
            public string ProxyServer = "";
            public string Url = "";
            public string Title = "";
            public double ScrollY = 0;
        }

        private sealed class BrowserDownloadEntry
        {
            public string Id = "";
            public string TabId = "";
            public string Url = "";
            public string FileName = "";
            public string SavePath = "";
            public string PendingPath = "";
            public string MimeType = "";
            public string State = "in_progress";
            public long BytesReceived = 0;
            public long TotalBytes = -1;
            public bool CanResume = false;
            public bool IsDangerous = false;
            public string DangerReason = "";
            public string Error = "";
            public long StartedAt = 0;
            public long CompletedAt = 0;
            public bool Incognito = false;
            public CoreWebView2DownloadOperation Operation;
            public CancellationTokenSource DirectCts;
            public int LastEmitTick = 0;
        }

        private static readonly HashSet<string> DangerousDownloadExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".exe", ".msi", ".bat", ".cmd", ".ps1", ".vbs", ".vbe", ".js", ".jse",
            ".wsf", ".wsh", ".scr", ".com", ".pif", ".cpl", ".hta", ".jar", ".reg",
            ".dmg", ".pkg", ".app", ".deb", ".rpm", ".appimage", ".run", ".bin", ".sh", ".apk"
        };

        private sealed class BrowserExtensionMeta
        {
            public string Id = "";
            public string InstallPath = "";
            public string Source = "";
            public string StoreId = "";
            public string Version = "";
            public string Description = "";
            public string HomepageUrl = "";
        }

        private readonly Dictionary<string, BrowserExtensionMeta> _browserExtensionMeta = new Dictionary<string, BrowserExtensionMeta>(StringComparer.OrdinalIgnoreCase);
        private CoreWebView2Controller _extensionProfileHolderController;

        private const int MaxBrowserNetworkLogs = 120;
        private const int MaxBrowserDownloads = 200;
        private readonly Dictionary<string, BrowserDownloadEntry> _browserDownloads = new Dictionary<string, BrowserDownloadEntry>(StringComparer.Ordinal);
        private readonly List<string> _browserDownloadOrder = new List<string>();
        private string _browserDownloadDefaultDir = "";
        private bool _browserDownloadAskWhereToSave = false;
        private const string BrowserConsoleHookScript = @"(function(){
if (window.__tedcubLogHookInstalled) return;
window.__tedcubLogHookInstalled = true;
var buf = [];
function push(level, args) {
  try {
    var msg = Array.prototype.map.call(args, function(a){
      if (typeof a === 'string') return a;
      try { return JSON.stringify(a); } catch(_) { return String(a); }
    }).join(' ');
    buf.push({ level: level, message: msg.slice(0, 1200), ts: Date.now() });
    if (buf.length > 100) buf.shift();
  } catch(_) {}
}
['error','warn'].forEach(function(lv){
  var orig = console[lv];
  if (typeof orig === 'function') {
    console[lv] = function(){ push(lv, arguments); return orig.apply(this, arguments); };
  }
});
window.addEventListener('error', function(e){
  push('error', [e.message || 'Uncaught error', e.filename ? (e.filename + ':' + e.lineno) : '']);
});
window.addEventListener('unhandledrejection', function(e){
  push('error', ['UnhandledPromiseRejection', e.reason && e.reason.message ? e.reason.message : String(e.reason || '')]);
});
window.__tedcubLastCtrlClick = null;
var __origOpen = window.open;
function __tcResolveHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  var s = raw.trim();
  if (!s || s === '#' || /^javascript:/i.test(s) || /^mailto:/i.test(s) || /^tel:/i.test(s) || /^data:/i.test(s) || /^blob:/i.test(s)) return '';
  try {
    var u = new URL(s, location.href);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    if (u.hash && u.origin === location.origin && u.pathname === location.pathname && u.search === location.search) return '';
    return u.href;
  } catch(_) { return ''; }
}
function __tcHrefFromEl(el) {
  if (!el || el.nodeType !== 1) return '';
  var tag = (el.tagName || '').toUpperCase();
  if (tag === 'A' || tag === 'AREA') {
    var raw = el.getAttribute && el.getAttribute('href');
    if (raw) {
      var u = __tcResolveHttpUrl(raw);
      if (u) return u;
    }
    if (typeof el.href === 'string') {
      var u2 = __tcResolveHttpUrl(el.href);
      if (u2) return u2;
    } else if (el.href && typeof el.href.baseVal === 'string') {
      var u3 = __tcResolveHttpUrl(el.href.baseVal);
      if (u3) return u3;
    }
  }
  if (el.getAttribute) {
    var attrs = ['data-href', 'data-url', 'data-link', 'data-target-url', 'xlink:href'];
    for (var i = 0; i < attrs.length; i++) {
      var v = el.getAttribute(attrs[i]);
      if (v) {
        var u4 = __tcResolveHttpUrl(v);
        if (u4) return u4;
      }
    }
  }
  return '';
}
function __tcIsNonLinkControl(el) {
  if (!el || el.nodeType !== 1) return false;
  var tag = (el.tagName || '').toUpperCase();
  if (tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'OPTION') return true;
  if (el.isContentEditable) return true;
  var role = el.getAttribute && (el.getAttribute('role') || '').toLowerCase();
  if (role === 'button' || role === 'menuitem' || role === 'checkbox' || role === 'switch' || role === 'slider') return true;
  return false;
}
function __tcFindLinkInCard(card) {
  if (!card || card.nodeType !== 1) return '';
  try {
    var r = card.getBoundingClientRect ? card.getBoundingClientRect() : null;
    if (r && window.innerWidth > 0 && window.innerHeight > 0 && (r.width * r.height) > (window.innerWidth * window.innerHeight * 0.65)) return '';
    var roots = [card];
    if (card.shadowRoot) roots.push(card.shadowRoot);
    for (var ri = 0; ri < roots.length; ri++) {
      var links = roots[ri].querySelectorAll ? roots[ri].querySelectorAll('a[href]') : [];
      for (var li = 0; li < links.length && li < 12; li++) {
        var u = __tcHrefFromEl(links[li]);
        if (u) return u;
      }
    }
  } catch(_) {}
  return '';
}
function __tcExtractEventLinkUrl(e) {
  var path = typeof e.composedPath === 'function' ? e.composedPath() : [];
  if (!path || !path.length) {
    var cur = e.target;
    while (cur) { path.push(cur); cur = cur.parentNode || cur.host; }
  }
  var hitControlBeforeLink = false;
  for (var i = 0; i < path.length; i++) {
    var node = path[i];
    if (!node || node.nodeType !== 1) continue;
    var direct = __tcHrefFromEl(node);
    if (direct) return direct;
    if (__tcIsNonLinkControl(node)) { hitControlBeforeLink = true; break; }
  }
  if (hitControlBeforeLink) return '';
  if (typeof e.clientX === 'number' && typeof e.clientY === 'number' && typeof document.elementsFromPoint === 'function') {
    try {
      var stacked = document.elementsFromPoint(e.clientX, e.clientY) || [];
      for (var si = 0; si < stacked.length && si < 16; si++) {
        var su = __tcHrefFromEl(stacked[si]);
        if (su) return su;
        var sa = stacked[si] && stacked[si].closest ? stacked[si].closest('a[href]') : null;
        if (sa) {
          var sau = __tcHrefFromEl(sa);
          if (sau) return sau;
        }
      }
    } catch(_) {}
  }
  var cardSel = '[data-video-id],[data-vkey],.videoBox,.phimage,.videoblock,.pcVideoListItem,ytd-reel-item-renderer,ytm-shorts-lockup-view-model,ytm-shorts-lockup-view-model-v2,ytd-rich-item-renderer,ytd-compact-video-renderer,ytd-video-renderer,[role=""link""]';
  for (var ci = 0; ci < path.length && ci < 10; ci++) {
    var cn = path[ci];
    if (!cn || cn.nodeType !== 1) continue;
    var ctag = (cn.tagName || '').toUpperCase();
    if (ctag === 'BODY' || ctag === 'HTML') break;
    try {
      if (typeof cn.matches === 'function' && cn.matches(cardSel)) {
        var cu = __tcFindLinkInCard(cn);
        if (cu) return cu;
      }
    } catch(_) {}
  }
  return '';
}
['pointerdown','mousedown'].forEach(function(evName){
  window.addEventListener(evName, function(e){
    try {
      if (!(e.ctrlKey || e.metaKey || e.button === 1)) return;
      var href = __tcExtractEventLinkUrl(e);
      window.__tedcubLastCtrlClick = { ts: Date.now(), href: href };
    } catch(_) {}
  }, true);
});
function __tcHandleBgOpenClick(e) {
  try {
    var isCtrlPrimary = e.type === 'click' && (e.ctrlKey || e.metaKey) && !e.altKey && e.button === 0;
    var isMiddleClick = e.type === 'auxclick' && e.button === 1;
    if (!isCtrlPrimary && !isMiddleClick) return;
    var href = __tcExtractEventLinkUrl(e);
    window.__tedcubLastCtrlClick = { ts: Date.now(), href: href };
    if (!href) return;
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    if (typeof __origOpen === 'function') {
      __origOpen.call(window, href, '_blank', 'noopener');
    } else {
      window.open(href, '_blank', 'noopener');
    }
  } catch(_) {}
}
window.addEventListener('click', __tcHandleBgOpenClick, true);
window.addEventListener('auxclick', __tcHandleBgOpenClick, true);
Object.defineProperty(window, '__tedcubGetLogs', {
  value: function(clear){ var out = buf.slice(); if (clear) buf.length = 0; return out; },
  configurable: true, enumerable: false, writable: false
});
})();";
        private const string BrowserDomRuntimeScript = @"(function(){if(window.__tedcubDom&&window.__tedcubDom.v===1)return{ok:true,v:1};function __tcGetHlTarget(e){if(!e||!e.getBoundingClientRect)return null;var r=e.getBoundingClientRect();if(r.width>=2&&r.height>=2)return e;try{var d=e.ownerDocument||document,l=e.id&&d.querySelector('label[for=""'+e.id.replace(/""/g,'\\""')+'""]');if(l){var lr=l.getBoundingClientRect();if(lr.width>=2&&lr.height>=2)return l}var w=e.closest&&e.closest('label');if(w){var wr=w.getBoundingClientRect();if(wr.width>=2&&wr.height>=2)return w}if(e.parentElement){var pr=e.parentElement.getBoundingClientRect();if(pr.width>=2&&pr.height>=2)return e.parentElement}}catch(_){}return e};function __tcTopRect(e){var t=__tcGetHlTarget(e);if(!t||!t.getBoundingClientRect)return null;var r=t.getBoundingClientRect(),L=r.left,T=r.top,w=t.ownerDocument&&t.ownerDocument.defaultView,h=0;while(w&&w!==window&&h++<8){try{var f=w.frameElement;if(!f)break;var fr=f.getBoundingClientRect();L+=fr.left+(f.clientLeft||0);T+=fr.top+(f.clientTop||0);w=w.parent}catch(_){break}}return{left:L,top:T,width:Math.max(r.width,14),height:Math.max(r.height,14)}};function __tedcubHighlight(e,lbl,c){try{if(!document.body)return;var r=__tcTopRect(e);if(!r)return;var s=c||'#4f46e5',o=document.getElementById('__tedcub_ai_hl__');if(!o){o=document.createElement('div');o.id='__tedcub_ai_hl__';o.setAttribute('aria-hidden','true');o.style.cssText='position:fixed;pointer-events:none;z-index:2147483647;border-radius:6px;box-sizing:border-box;transition:opacity .24s ease-out,transform .14s ease-out;opacity:0;';var b=document.createElement('span');b.id='__tedcub_ai_hl_badge__';b.style.cssText='position:absolute;top:-20px;left:-2px;padding:1px 6px;border-radius:4px;font:600 10px/16px system-ui,-apple-system,sans-serif;color:#fff;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,.22);';o.appendChild(b);document.body.appendChild(o)}var bg=document.getElementById('__tedcub_ai_hl_badge__'),p=3,bl=Math.max(0,r.left-p),bt=Math.max(0,r.top-p);o.style.left=bl+'px';o.style.top=bt+'px';o.style.width=(r.width+p*2)+'px';o.style.height=(r.height+p*2)+'px';o.style.border='2px solid '+s;o.style.boxShadow='0 0 0 3px '+s+'33';o.style.background=s+'14';if(bg){bg.textContent=lbl||'AI';bg.style.background=s;bg.style.top=bt<22?'calc(100% + 4px)':'-20px'}if(window.__tedcubHlTimer)clearTimeout(window.__tedcubHlTimer);if(window.__tedcubHlFadeTimer)clearTimeout(window.__tedcubHlFadeTimer);o.style.opacity='1';o.style.transform='scale(1.015)';setTimeout(function(){if(o)o.style.transform='scale(1)'},90);window.__tedcubHlFadeTimer=setTimeout(function(){var n=document.getElementById('__tedcub_ai_hl__');if(n)n.style.opacity='0'},650);window.__tedcubHlTimer=setTimeout(function(){var n=document.getElementById('__tedcub_ai_hl__');if(n&&n.parentNode)n.parentNode.removeChild(n)},950)}catch(_){}};function __tcQueryDeep(sel,root,d){if(!root||d>5)return null;try{var f=root.querySelector?root.querySelector(sel):null;if(f)return f}catch(_){return null}var ns;try{ns=root.querySelectorAll?root.querySelectorAll('*'):[]}catch(_){ns=[]}for(var i=0;i<ns.length;i++){var n=ns[i];if(n.shadowRoot){var sh=__tcQueryDeep(sel,n.shadowRoot,d+1);if(sh)return sh}if(n.tagName==='IFRAME'){try{var id=n.contentDocument;if(id){var fh=__tcQueryDeep(sel,id,d+1);if(fh)return fh}}catch(_){}}}return null};function __tcPointDeep(x,y){var d=document,cx=x,cy=y,e=null;for(var h=0;h<6;h++){e=d.elementFromPoint(cx,cy);if(!e)break;if(e.shadowRoot&&typeof e.shadowRoot.elementFromPoint==='function'){var inn=e.shadowRoot.elementFromPoint(cx,cy);if(inn&&inn!==e){e=inn;continue}}if(e.tagName==='IFRAME'){try{var id=e.contentDocument;if(id){var fr=e.getBoundingClientRect();cx-=fr.left+(e.clientLeft||0);cy-=fr.top+(e.clientTop||0);d=id;continue}}catch(_){}}break}return e};function __tcCheckHighRiskUrl(){var u=String((typeof location!=='undefined'&&location&&location.href)||'');if(!u)return null;if(new RegExp(""(?:captcha|recaptcha|hcaptcha|turnstile|arkoselabs|cdn-cgi\\/challenge|verify-human)"",'i').test(u))return{reason:'captcha',url:u,message:'检测到人机验证/验证码页面，已自动交由人工处理，绝不模拟轨迹绕过。'};if(new RegExp(""(?:^|\\/|_|-)(?:2fa|mfa|totp|otp|two-factor|second-factor|verify-device|security-check)(?:\\/|\\?|$|_|-)"",'i').test(u))return{reason:'2fa',url:u,message:'检测到二次验证 (2FA/MFA) 边界，已自动交由人工完成验证。'};if(new RegExp(""(?:checkout|payment|billing|cashier|pay\\.stripe\\.com|checkout\\.stripe\\.com|paypal\\.com\\/checkout|alipay|wxpay)"",'i').test(u))return{reason:'payment',url:u,message:'检测到支付/结算高风控页面，已自动交由人工确认与操作。'};if(new RegExp(""(?:^|\\/|\\.)(?:login|signin|sign-in|log-in|oauth2?|authorize|sso|auth)(?:\\/|\\?|$|\\.)|accounts\\.google\\.com|login\\.microsoftonline\\.com|github\\.com\\/login"",'i').test(u))return{reason:'login',url:u,message:'检测到账号登录/OAuth 授权页面，已自动交由人工在真实浏览器中完成登录。'};return null};function __tcResolveTarget(c){var e=null;if(typeof c.ref==='number'){e=(window.__tedcubRefs&&window.__tedcubRefs[c.ref])||null;if(!e)return{err:'找不到 ref='+c.ref+' 对应'+(c.noun||'元素')+'，请先重新调用 extract_content。'}}else if(c.sel){e=__tcQueryDeep(c.sel,document,0);if(!e)return{err:'找不到选择器: '+c.sel}}else if(c.xy&&typeof c.x==='number'&&typeof c.y==='number'){e=__tcPointDeep(c.x,c.y);if(!e)return{err:'坐标 ('+c.x+', '+c.y+') 处无元素。'}}else if(c.fb==='active'){e=document.activeElement;if(!e)return{err:'无可用输入目标。'}}else if(c.fb==='activeOrBody'){e=document.activeElement||document.body;if(!e)return{err:'无可用按键目标。'}}else if(c.fb==='file'){e=__tcQueryDeep('input[type=""file""]',document,0);if(!e)return{err:'页面未找到 <input type=""file""> 文件上传控件。'}}else{return{err:c.req||'缺少目标定位参数。'}}return{el:e}};var __impactRe=new RegExp(""(?:^|[\\s\""'[\\]=._:-])(?:submit|publish|send|post|delete|remove|destroy|confirm|pay|purchase|checkout|place[-_\\s]?order|transfer)(?:$|[\\s\""'[\\]=._:-])|(?:发送|发布|提交|删除|注销|确认支付|立即支付|下单|转账|付款)"",'i');function __u(){return String((typeof location!=='undefined'&&location&&location.href)||'')}function __g(){var h=__tcCheckHighRiskUrl();return h?{ok:false,blockedBoundary:h.reason,url:h.url,message:h.message}:null}function __lbl(e){return(e.innerText||(e.getAttribute&&e.getAttribute('aria-label'))||e.tagName).replace(/\s+/g,' ').trim().slice(0,60)}var api={v:1,hl:__tedcubHighlight,qd:__tcQueryDeep,pd:__tcPointDeep,hr:__tcCheckHighRiskUrl,rt:__tcResolveTarget,click:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,xy:true,x:o.x,y:o.y,req:'click 需要提供 ref、selector 或 x+y。'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;if(o.semiAuto){var t=(el.getAttribute&&(el.getAttribute('type')||'')).toLowerCase();var probe=[el.innerText||'',(el.getAttribute&&el.getAttribute('aria-label'))||'',(el.getAttribute&&el.getAttribute('title'))||'',(el.getAttribute&&el.getAttribute('name'))||'',(el.getAttribute&&el.getAttribute('data-testid'))||'',typeof el.value==='string'?el.value:'',(el.tagName==='BUTTON'||el.tagName==='INPUT')&&t==='submit'?'submit':''].join(' ').replace(/\s+/g,' ').trim();if(probe&&__impactRe.test(probe)){try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI 建议点击 · 请人工确认','#d97706');var dl=__lbl(el);return{ok:true,draftBlocked:true,label:dl,url:__u(),message:'检测到高影响交互目标（'+dl+'），半自动共驾已高亮目标元素，请人工确认后点击。'}}}try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI · 点击','#4f46e5');try{el.click()}catch(e){return{ok:false,message:'点击异常: '+(e.message||e)}}return{ok:true,url:__u(),message:'已点击 <'+el.tagName.toLowerCase()+'> '+__lbl(el)}},hlOnly:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,xy:true,x:o.x,y:o.y,req:'高亮目标需要提供 ref、selector 或 x+y。'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,o.badge||'AI 建议点击 · 请人工确认','#d97706');return{ok:true,message:'已高亮待确认 <'+el.tagName.toLowerCase()+'> '+__lbl(el)}},type:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,noun:'输入框',fb:'active'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,o.badge||'AI · 输入',o.badge?'#d97706':'#0ea5e9');try{el.focus()}catch(_){}var text=String(o.text==null?'':o.text);if('value' in el){var win=(el.ownerDocument&&el.ownerDocument.defaultView)||window;var proto=el.tagName==='TEXTAREA'?win.HTMLTextAreaElement.prototype:win.HTMLInputElement.prototype;var setter=Object.getOwnPropertyDescriptor(proto,'value')?.set;if(setter)setter.call(el,text);else el.value=text;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))}else if(el.isContentEditable){var doc=el.ownerDocument||document;doc.execCommand('selectAll',false,null);doc.execCommand('insertText',false,text)}else{return{ok:false,message:'目标元素不支持文本输入: <'+el.tagName.toLowerCase()+'>'}}if(o.submit){el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));el.dispatchEvent(new KeyboardEvent('keypress',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));el.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));if(el.form&&typeof el.form.requestSubmit==='function'){try{el.form.requestSubmit()}catch(_){}}}return{ok:true,message:'已输入 '+text.length+' 字符'+(o.submit?' 并提交':'')}},hover:function(o){var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,xy:true,x:o.x,y:o.y,req:'hover 需要提供 ref、selector 或 x+y。'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI · 悬停','#8b5cf6');var r=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2,win=(el.ownerDocument&&el.ownerDocument.defaultView)||window,mo={bubbles:true,cancelable:true,view:win,clientX:cx,clientY:cy};try{if(typeof win.PointerEvent==='function'){el.dispatchEvent(new win.PointerEvent('pointerover',mo));el.dispatchEvent(new win.PointerEvent('pointerenter',Object.assign({},mo,{bubbles:false})));el.dispatchEvent(new win.PointerEvent('pointermove',mo))}el.dispatchEvent(new win.MouseEvent('mouseover',mo));el.dispatchEvent(new win.MouseEvent('mouseenter',Object.assign({},mo,{bubbles:false})));el.dispatchEvent(new win.MouseEvent('mousemove',mo))}catch(e){return{ok:false,message:'悬停事件异常: '+(e.message||e)}}return{ok:true,message:'已悬停 <'+el.tagName.toLowerCase()+'> '+__lbl(el)}},sel:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,noun:'下拉框',req:'select_option 需要提供 ref 或 selector。'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;if(el.tagName!=='SELECT')return{ok:false,message:'目标元素不是 <select> 下拉框（实际为 <'+el.tagName.toLowerCase()+'>）。自定义下拉组件请改用 click。'};var optsList=Array.from(el.options||[]);if(optsList.length===0)return{ok:false,message:'下拉框没有可选项。'};var targetOpt=null;if(typeof o.index==='number'){if(o.index>=0&&o.index<optsList.length)targetOpt=optsList[o.index]}else{var want=String(o.value==null?'':o.value).trim(),wl=want.toLowerCase();targetOpt=optsList.find(function(x){return x.value===want})||optsList.find(function(x){return(x.text||'').trim()===want})||optsList.find(function(x){return x.value.toLowerCase()===wl||(x.text||'').trim().toLowerCase()===wl})||null}if(!targetOpt)return{ok:false,message:'未找到匹配选项，可选前几项：'+optsList.slice(0,12).map(function(x){return(x.text||x.value).trim()}).join(' / ')};try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI · 选择','#059669');var win=(el.ownerDocument&&el.ownerDocument.defaultView)||window,setter=Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype,'value')?.set;if(setter)setter.call(el,targetOpt.value);else el.value=targetOpt.value;targetOpt.selected=true;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return{ok:true,message:'已选择：'+(targetOpt.text||targetOpt.value).trim()+' (value='+targetOpt.value+')'}},key:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,fb:'activeOrBody'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;if(typeof o.ref==='number'||o.sel){try{el.focus()}catch(_){}}var rawSpec=String(o.key||''),parts=rawSpec.split('+').map(function(s){return s.trim()}).filter(Boolean),ctrlKey=false,altKey=false,shiftKey=false,metaKey=false,mainKey=parts.length?parts[parts.length-1]:rawSpec;for(var i=0;i<parts.length-1;i++){var m=parts[i].toLowerCase();if(m==='ctrl'||m==='control')ctrlKey=true;else if(m==='alt'||m==='option')altKey=true;else if(m==='shift')shiftKey=true;else if(m==='meta'||m==='cmd'||m==='command'||m==='win')metaKey=true}var km={enter:['Enter','Enter',13],escape:['Escape','Escape',27],esc:['Escape','Escape',27],tab:['Tab','Tab',9],space:[' ','Space',32],backspace:['Backspace','Backspace',8],delete:['Delete','Delete',46],arrowdown:['ArrowDown','ArrowDown',40],arrowup:['ArrowUp','ArrowUp',38],arrowleft:['ArrowLeft','ArrowLeft',37],arrowright:['ArrowRight','ArrowRight',39],home:['Home','Home',36],end:['End','End',35],pageup:['PageUp','PageUp',33],pagedown:['PageDown','PageDown',34]},mp=km[mainKey.toLowerCase()],key=mp?mp[0]:mainKey,code=mp?mp[1]:(mainKey.length===1&&/[a-z]/i.test(mainKey)?'Key'+mainKey.toUpperCase():mainKey),kc=mp?mp[2]:(mainKey.length===1?mainKey.toUpperCase().charCodeAt(0):0);if(el!==document.body&&el!==document.documentElement)__tedcubHighlight(el,'AI · 按键 '+rawSpec,'#d97706');var win=(el.ownerDocument&&el.ownerDocument.defaultView)||window,ei={key:key,code:code,keyCode:kc,which:kc,ctrlKey:ctrlKey,altKey:altKey,shiftKey:shiftKey,metaKey:metaKey,bubbles:true,cancelable:true},nc=el.dispatchEvent(new win.KeyboardEvent('keydown',ei));if(key==='Enter'||(key.length===1&&!ctrlKey&&!altKey&&!metaKey))el.dispatchEvent(new win.KeyboardEvent('keypress',ei));el.dispatchEvent(new win.KeyboardEvent('keyup',ei));if(nc&&key==='Enter'&&!ctrlKey&&!altKey&&!metaKey&&el.tagName==='INPUT'&&el.form&&typeof el.form.requestSubmit==='function'){try{el.form.requestSubmit()}catch(_){}}return{ok:true,message:'已在 <'+el.tagName.toLowerCase()+'> 按下 '+rawSpec}},upload:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,noun:'文件输入框',fb:'file'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;if(el.tagName==='LABEL'){var doc=el.ownerDocument||document,tid=el.getAttribute('for'),lnk=tid?doc.getElementById(tid):el.querySelector('input[type=""file""]');if(lnk)el=lnk}if(el.tagName!=='INPUT'||(el.getAttribute('type')||'').toLowerCase()!=='file')return{ok:false,message:'目标元素不是 <input type=""file"">（实际为 <'+el.tagName.toLowerCase()+'>）。'};var payload=o.files||[],dt=new DataTransfer();for(var i=0;i<payload.length;i++){var f=payload[i],bin=atob(f.base64),bytes=new Uint8Array(bin.length);for(var j=0;j<bin.length;j++)bytes[j]=bin.charCodeAt(j);dt.items.add(new File([bytes],f.name,{type:f.mimeType||'application/octet-stream'}))}__tedcubHighlight(el,'AI · 上传','#0d9488');el.files=dt.files;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return{ok:true,message:'已向文件输入框注入 '+payload.length+' 个文件：'+payload.map(function(x){return x.name}).join(', ')}}};Object.defineProperty(window,'__tedcubDom',{value:api,configurable:true,enumerable:false,writable:true});return{ok:true,v:1}})()";

        private CoreWebView2Environment _browserEnv;
        private readonly Dictionary<string, CoreWebView2Environment> _browserEnvsByProfile =
            new Dictionary<string, CoreWebView2Environment>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, BrowserTabHost> _browserTabs = new Dictionary<string, BrowserTabHost>(StringComparer.Ordinal);
        private readonly Dictionary<string, BrowserSleepingTab> _sleepingBrowserTabs = new Dictionary<string, BrowserSleepingTab>(StringComparer.Ordinal);
        private readonly Dictionary<string, double> _pendingBrowserScrollY = new Dictionary<string, double>(StringComparer.Ordinal);
        private readonly SemaphoreSlim _browserEnvLock = new SemaphoreSlim(1, 1);
        private CoreWebView2Profile _persistentBrowserProfile;
        private CoreWebView2Profile _incognitoBrowserProfile;
        private string _activeBrowserTabId;
        private string _lastShownBrowserTabId;
        private bool _browserVisible;
        private Rectangle _lastBrowserBoundsPx = Rectangle.Empty;
        private Rectangle _lastHostBoundsPx = Rectangle.Empty;
        private Rectangle _lastSecondaryHostBoundsPx = Rectangle.Empty;
        private readonly List<BrowserPaneSyncSlot> _browserPaneSlots = new List<BrowserPaneSyncSlot>();
        private bool _adblockEnabled = true;
        private readonly HashSet<string> _adblockDomains = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private readonly HashSet<string> _adblockAllowSites = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        private readonly Dictionary<string, Dictionary<string, string>> _sitePolicies = new Dictionary<string, Dictionary<string, string>>(StringComparer.OrdinalIgnoreCase);
        private Point _lastWindowScreenOrigin = new Point(int.MinValue, int.MinValue);
        private IntPtr _cachedMonitorHandle = IntPtr.Zero;
        private double _cachedDpiScale = 0;
        private double _cachedHostZoom = 1.0;
        private bool _hasLastBrowserCssBounds;
        private double _lastBrowserCssX;
        private double _lastBrowserCssY;
        private double _lastBrowserCssW;
        private double _lastBrowserCssH;
        private string _anchorMode = "none";
        private int _anchorClientW;
        private int _anchorClientH;
        private double _anchorCssX;
        private double _anchorCssY;
        private double _anchorCssW;
        private double _anchorCssH;
        private double _lastLoggedBrowserDpiScale = -1;

        private Process _spawnedServer;
        private IntPtr _serverJobHandle = IntPtr.Zero;
        private string _appearanceMode = "system";
        private string _lastSystemAppearance = "light";
        private bool _isClosing;

        public TedcubMainForm(string appVersion, string appBuild)
        {
            _appVersion = appVersion;
            _appBuild = appBuild;
            _port = ResolvePort();
            _http.Timeout = TimeSpan.FromMilliseconds(1500);
            _json.MaxJsonLength = 16 * 1024 * 1024;

            Text = "Tedcub";
            StartPosition = FormStartPosition.CenterScreen;
            Width = 1360;
            Height = 880;
            MinimumSize = new Size(920, 620);

            try
            {
                Icon exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (exeIcon != null)
                {
                    Icon = exeIcon;
                }
            }
            catch
            {
                // Non-fatal
            }

            _lastSystemAppearance = GetSystemAppearance();
            ApplyFormAppearance(_lastSystemAppearance);

            _webView.Dock = DockStyle.Fill;
            Controls.Add(_webView);

            _browserHostPanel.Visible = false;
            _browserHostPanel.BackColor = _lastSystemAppearance == "dark" ? Color.FromArgb(20, 22, 27) : Color.White;
            Controls.Add(_browserHostPanel);
            _browserHostPanel.BringToFront();

            _browserSecondaryHostPanel.Visible = false;
            _browserSecondaryHostPanel.BackColor = _lastSystemAppearance == "dark" ? Color.FromArgb(20, 22, 27) : Color.White;
            Controls.Add(_browserSecondaryHostPanel);
            _browserSecondaryHostPanel.BringToFront();

            Move += delegate
            {
                if (_browserVisible)
                {
                    Point curOrigin = Location;
                    if (curOrigin != _lastWindowScreenOrigin)
                    {
                        _lastWindowScreenOrigin = curOrigin;
                        NotifyActiveBrowserControllerMoved();
                    }
                    RefreshMonitorDpiIfChanged();
                }
            };
            Resize += delegate
            {
                if (_hasLastBrowserCssBounds && _browserVisible)
                {
                    RecomputeBrowserBoundsFromAnchor();
                    ApplyBrowserVisibilityAndBounds();
                }
            };
            SystemEvents.UserPreferenceChanged += OnSystemPreferenceChanged;
            Load += OnFormLoad;
            Shown += delegate
            {
                LogShell("Form Shown: hwnd=" + Handle + " visible=" + Visible + " state=" + WindowState);
                WindowState = FormWindowState.Normal;
                NativeMethods.ShowWindow(Handle, 5); // SW_SHOW
                NativeMethods.SetForegroundWindow(Handle);
                Activate();
            };
            Activated += OnFormActivated;
            FormClosing += OnFormClosing;
            InitializeSystemTray();
            CheckForUpdatesSilentlyAsync();
        }

        private NotifyIcon _trayIcon;
        private bool _forceExitFromTray = false;
        private const int HOTKEY_SUMMON_ID = 0x5443; // 'TC'
        private const int WM_HOTKEY = 0x0312;
        private const int WM_DPICHANGED = 0x02E0;

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == WM_HOTKEY && m.WParam.ToInt32() == HOTKEY_SUMMON_ID)
            {
                if (Visible && WindowState != FormWindowState.Minimized && ContainsFocus)
                {
                    Hide();
                }
                else
                {
                    RestoreFromTray();
                }
                return;
            }
            base.WndProc(ref m);
            if (m.Msg == WM_DPICHANGED)
            {
                _cachedDpiScale = 0;
                _cachedMonitorHandle = IntPtr.Zero;
                if (_hasLastBrowserCssBounds && _browserVisible)
                {
                    RecomputeBrowserBoundsFromAnchor();
                    ApplyBrowserVisibilityAndBounds();
                }
            }
        }

        private void InitializeSystemTray()
        {
            try
            {
                ContextMenuStrip menu = new ContextMenuStrip();
                menu.Items.Add("显示 Tedcub 主窗口", null, delegate { RestoreFromTray(); });
                menu.Items.Add("检查新版本更新", null, delegate { CheckForUpdatesAsync(true); });
                menu.Items.Add(new ToolStripSeparator());
                menu.Items.Add("彻底退出 Tedcub", null, delegate
                {
                    _forceExitFromTray = true;
                    Close();
                });

                _trayIcon = new NotifyIcon
                {
                    Icon = Icon ?? SystemIcons.Application,
                    Text = "Tedcub AI 工作台",
                    ContextMenuStrip = menu,
                    Visible = true
                };
                _trayIcon.DoubleClick += delegate { RestoreFromTray(); };
            }
            catch
            {
                // Ignore tray initialization error on headless sessions
            }
        }

        private void RestoreFromTray()
        {
            Show();
            WindowState = FormWindowState.Normal;
            NativeMethods.ShowWindow(Handle, 5);
            NativeMethods.SetForegroundWindow(Handle);
            Activate();
            if (_hasLastBrowserCssBounds && _browserVisible)
            {
                _lastHostBoundsPx = Rectangle.Empty;
                RecomputeBrowserBoundsFromAnchor();
                ApplyBrowserVisibilityAndBounds();
            }
        }

        private static bool IsRemoteTagNewer(string remoteTag, string localVersion)
        {
            if (string.IsNullOrWhiteSpace(remoteTag)) return false;
            int[] remoteParts = ParseSemverParts(remoteTag);
            int[] localParts = ParseSemverParts(localVersion);
            int maxLen = Math.Max(remoteParts.Length, localParts.Length);
            for (int i = 0; i < maxLen; i++)
            {
                int rv = i < remoteParts.Length ? remoteParts[i] : 0;
                int lv = i < localParts.Length ? localParts[i] : 0;
                if (rv != lv) return rv > lv;
            }
            return false;
        }

        private static int[] ParseSemverParts(string raw)
        {
            string cleaned = (raw ?? "").Trim();
            if (cleaned.StartsWith("v", StringComparison.OrdinalIgnoreCase)) cleaned = cleaned.Substring(1);
            int dashIdx = cleaned.IndexOf('-');
            if (dashIdx >= 0) cleaned = cleaned.Substring(0, dashIdx);
            string[] tokens = cleaned.Split('.');
            int[] parts = new int[tokens.Length];
            for (int i = 0; i < tokens.Length; i++)
            {
                int val;
                parts[i] = int.TryParse(tokens[i], out val) ? val : 0;
            }
            return parts;
        }

        private DialogResult ShowMessageBoxOnUiThread(string text, string caption, MessageBoxButtons buttons, MessageBoxIcon icon)
        {
            if (IsDisposed || _isClosing) return DialogResult.Cancel;
            if (InvokeRequired)
            {
                try
                {
                    return (DialogResult)Invoke(new Func<DialogResult>(() =>
                        (IsDisposed || _isClosing) ? DialogResult.Cancel : MessageBox.Show(this, text, caption, buttons, icon)));
                }
                catch
                {
                    return DialogResult.Cancel;
                }
            }
            return MessageBox.Show(this, text, caption, buttons, icon);
        }

        private void ShowTrayBalloonOnUiThread(int timeoutMs, string title, string text, ToolTipIcon icon)
        {
            if (IsDisposed || _isClosing || _trayIcon == null) return;
            Action show = () =>
            {
                if (!IsDisposed && !_isClosing && _trayIcon != null)
                {
                    try { _trayIcon.ShowBalloonTip(timeoutMs, title, text, icon); } catch { }
                }
            };
            if (InvokeRequired)
            {
                try { BeginInvoke(show); } catch { }
            }
            else
            {
                show();
            }
        }

        private async Task CheckForUpdatesSilentlyAsync()
        {
            await Task.Delay(8000);
            if (IsDisposed || _isClosing) return;
            await CheckForUpdatesAsync(false);
        }

        private static bool IsTrustedGitHubUrl(string rawUrl)
        {
            if (string.IsNullOrWhiteSpace(rawUrl)) return false;
            Uri parsed;
            if (!Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out parsed)) return false;
            if (!string.Equals(parsed.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase)) return false;
            string host = (parsed.Host ?? "").ToLowerInvariant();
            return host == "github.com"
                || host == "api.github.com"
                || host == "objects.githubusercontent.com"
                || host == "release-assets.githubusercontent.com"
                || host == "github-releases.githubusercontent.com";
        }

        private bool IsLocalAppOrigin(string rawUri)
        {
            if (string.IsNullOrWhiteSpace(rawUri)) return false;
            Uri parsed;
            if (!Uri.TryCreate(rawUri.Trim(), UriKind.Absolute, out parsed)) return false;
            if (!string.Equals(parsed.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
                && !string.Equals(parsed.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
            {
                return false;
            }
            string host = (parsed.Host ?? "").ToLowerInvariant();
            if ((host == "127.0.0.1" || host == "localhost") && parsed.Port == _port)
            {
                return true;
            }
            Uri target;
            if (Uri.TryCreate(TargetAppUrl, UriKind.Absolute, out target))
            {
                return string.Equals(parsed.Scheme, target.Scheme, StringComparison.OrdinalIgnoreCase)
                    && string.Equals(parsed.Host, target.Host, StringComparison.OrdinalIgnoreCase)
                    && parsed.Port == target.Port;
            }
            return false;
        }

        private static string ComputeFileSha256(string path)
        {
            using (var sha = SHA256.Create())
            using (var stream = File.OpenRead(path))
            {
                byte[] hash = sha.ComputeHash(stream);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                foreach (byte b in hash) sb.Append(b.ToString("x2"));
                return sb.ToString();
            }
        }

        private async Task CheckForUpdatesAsync(bool notifyIfLatest)
        {
            try
            {
                using (HttpClient client = new HttpClient())
                {
                    client.Timeout = TimeSpan.FromSeconds(8);
                    client.DefaultRequestHeaders.UserAgent.ParseAdd("Tedcub-Windows-Shell/1.0");
                    string rawApi = "https://api.github.com/repos/DiXuanAoYi/tedcub_fix/releases/latest";
                    // Default to GitHub Direct first (friendly to proxy users), then fallback to domestic mirrors
                    string[] mirrorPrefixes = new string[] {
                        "",
                        "https://ghfast.top/",
                        "https://gh-proxy.com/",
                        "https://ghproxy.net/"
                    };
                    string json = null;
                    Exception lastEx = null;
                    foreach (string prefix in mirrorPrefixes)
                    {
                        try
                        {
                            json = await client.GetStringAsync(prefix + rawApi);
                            if (!string.IsNullOrWhiteSpace(json) && json.TrimStart().StartsWith("{")) break;
                        }
                        catch (Exception exMirror)
                        {
                            lastEx = exMirror;
                        }
                    }
                    if (string.IsNullOrWhiteSpace(json)) throw (lastEx ?? new Exception("所有 GitHub 镜像源均不可用"));
                    JavaScriptSerializer serializer = new JavaScriptSerializer();
                    Dictionary<string, object> data = serializer.Deserialize<Dictionary<string, object>>(json);
                    string tag = data != null && data.ContainsKey("tag_name") ? Convert.ToString(data["tag_name"]) : "";
                    string htmlUrl = data != null && data.ContainsKey("html_url") ? Convert.ToString(data["html_url"]) : "";
                    if (!IsTrustedGitHubUrl(htmlUrl))
                    {
                        htmlUrl = "https://github.com/DiXuanAoYi/tedcub_fix/releases/latest";
                    }
                    bool hasNewer = IsRemoteTagNewer(tag, _appVersion);
                    if (!hasNewer)
                    {
                        if (notifyIfLatest)
                        {
                            ShowMessageBoxOnUiThread(
                                "当前版本 v" + _appVersion + " 已是最新版本（远端：" + (string.IsNullOrWhiteSpace(tag) ? "无" : tag) + "）。",
                                "Tedcub 更新检查",
                                MessageBoxButtons.OK,
                                MessageBoxIcon.Information
                            );
                        }
                        return;
                    }
                    string winAssetUrl = "";
                    string winAssetName = "";
                    string winSha256Url = "";
                    ArrayList assetList = data != null && data.ContainsKey("assets") ? data["assets"] as ArrayList : null;
                    if (assetList != null)
                    {
                        foreach (object item in assetList)
                        {
                            var a = item as Dictionary<string, object>;
                            if (a == null) continue;
                            string n = a.ContainsKey("name") ? Convert.ToString(a["name"]) : "";
                            string u = a.ContainsKey("browser_download_url") ? Convert.ToString(a["browser_download_url"]) : "";
                            if (!IsTrustedGitHubUrl(u)) continue;
                            string nl = n.ToLowerInvariant();
                            if (string.IsNullOrEmpty(winAssetUrl) && (nl.EndsWith(".exe") || nl.EndsWith(".msi") || (nl.Contains("win") && nl.EndsWith(".zip"))))
                            {
                                winAssetName = Path.GetFileName(n);
                                winAssetUrl = u;
                            }
                            else if (nl.EndsWith(".sha256") || nl.Contains("sha256sums"))
                            {
                                winSha256Url = u;
                            }
                        }
                    }
                    if (notifyIfLatest)
                    {
                        string prompt = !string.IsNullOrWhiteSpace(winAssetUrl)
                            ? "检测到新版本：" + tag + "（当前 v" + _appVersion + "，安装包：" + winAssetName + "）\n点击「是」下载更新包到本地目录，点击「否」取消。"
                            : "检测到新版本：" + tag + "（当前 v" + _appVersion + "）\n是否打开 GitHub 发布页查看或下载更新？";
                        DialogResult r = ShowMessageBoxOnUiThread(prompt, "Tedcub 更新检查", MessageBoxButtons.YesNo, MessageBoxIcon.Information);
                        if (r == DialogResult.Yes)
                        {
                            if (!string.IsNullOrWhiteSpace(winAssetUrl))
                            {
                                await DownloadUpdatePackageViaMirrorsAsync(winAssetUrl, winAssetName, mirrorPrefixes, winSha256Url);
                            }
                            else if (IsTrustedGitHubUrl(htmlUrl))
                            {
                                Process.Start(new ProcessStartInfo(htmlUrl) { UseShellExecute = true });
                            }
                        }
                    }
                    else
                    {
                        ShowTrayBalloonOnUiThread(4000, "Tedcub 发现新版本", "最新版本 " + tag + " 已发布（当前 v" + _appVersion + "），右键托盘可前往下载。", ToolTipIcon.Info);
                    }
                }
            }
            catch (Exception ex)
            {
                if (notifyIfLatest)
                {
                    ShowMessageBoxOnUiThread("检查更新失败：" + ex.Message, "Tedcub 更新检查", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                }
            }
        }

        private async Task DownloadUpdatePackageViaMirrorsAsync(string assetUrl, string fileName, string[] mirrorPrefixes, string sha256AssetUrl = "")
        {
            if (!IsTrustedGitHubUrl(assetUrl))
            {
                ShowMessageBoxOnUiThread("更新包下载地址不在受信任的 GitHub 域名白名单内，已拦截下载。", "Tedcub 安全拦截", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }
            string updateDir = Path.Combine(Path.GetTempPath(), "TedcubUpdate");
            Directory.CreateDirectory(updateDir);
            string safeName = Path.GetFileName(fileName ?? "");
            if (string.IsNullOrWhiteSpace(safeName) || safeName == "." || safeName == "..")
            {
                safeName = "Tedcub-Update.zip";
            }
            string destPath = Path.Combine(updateDir, safeName);
            string expectedSha256 = "";
            using (HttpClient dlClient = new HttpClient { Timeout = TimeSpan.FromMinutes(5) })
            {
                dlClient.DefaultRequestHeaders.UserAgent.ParseAdd("Tedcub-Windows-Updater/1.0");
                // Fetch expected SHA-256 checksum from GitHub direct first when published alongside release
                if (IsTrustedGitHubUrl(sha256AssetUrl))
                {
                    try
                    {
                        string sumText = await dlClient.GetStringAsync(sha256AssetUrl);
                        foreach (string line in sumText.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries))
                        {
                            string trimmed = line.Trim();
                            if (trimmed.IndexOf(safeName, StringComparison.OrdinalIgnoreCase) >= 0 || trimmed.Length == 64)
                            {
                                string token = trimmed.Split(new[] { ' ', '\t' }, StringSplitOptions.RemoveEmptyEntries)[0].ToLowerInvariant();
                                if (token.Length == 64) { expectedSha256 = token; break; }
                            }
                        }
                    }
                    catch
                    {
                        // Optional checksum asset unavailable directly; will still display computed SHA-256 to user
                    }
                }
                foreach (string prefix in mirrorPrefixes)
                {
                    try
                    {
                        using (var resp = await dlClient.GetAsync(prefix + assetUrl, HttpCompletionOption.ResponseHeadersRead))
                        {
                            if (!resp.IsSuccessStatusCode) continue;
                            using (var fs = new FileStream(destPath, FileMode.Create, FileAccess.Write, FileShare.None))
                            {
                                await resp.Content.CopyToAsync(fs);
                            }
                            if (new FileInfo(destPath).Length > 50000)
                            {
                                string actualSha256 = ComputeFileSha256(destPath);
                                if (!string.IsNullOrEmpty(expectedSha256) && !string.Equals(actualSha256, expectedSha256, StringComparison.OrdinalIgnoreCase))
                                {
                                    try { File.Delete(destPath); } catch { }
                                    LogShell("Update package SHA-256 mismatch from prefix=" + prefix + "; expected=" + expectedSha256 + " actual=" + actualSha256);
                                    continue;
                                }
                                string integrityNote = !string.IsNullOrEmpty(expectedSha256)
                                    ? "\nSHA-256 校验已通过：" + actualSha256
                                    : "\nSHA-256 指纹：" + actualSha256;
                                // Always reveal the downloaded archive/installer in Explorer rather than
                                // auto-executing unverified binaries downloaded through third-party mirrors.
                                DialogResult openDir = ShowMessageBoxOnUiThread(
                                    "更新包已下载完成：\n" + destPath + integrityNote + "\n\n为确保安全，请核对文件后手动解压或运行。是否立即打开所在文件夹？",
                                    "Tedcub 更新下载完成",
                                    MessageBoxButtons.YesNo,
                                    MessageBoxIcon.Information
                                );
                                if (openDir == DialogResult.Yes)
                                {
                                    Process.Start("explorer.exe", "/select,\"" + destPath + "\"");
                                }
                                return;
                            }
                        }
                    }
                    catch
                    {
                        // try next mirror
                    }
                }
            }
            ShowMessageBoxOnUiThread("所有镜像源均下载失败，请稍后重试或前往 GitHub 手动下载。", "Tedcub 更新失败", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }

        private static int ResolvePort()
        {
            string raw = Environment.GetEnvironmentVariable("PORT");
            int parsed;
            if (!string.IsNullOrWhiteSpace(raw) && int.TryParse(raw.Trim(), out parsed) && parsed > 0 && parsed < 65536)
            {
                return parsed;
            }
            return 3789;
        }

        private string TargetAppUrl
        {
            get
            {
                string custom = Environment.GetEnvironmentVariable("TEDCUB_APP_URL");
                if (!string.IsNullOrWhiteSpace(custom)) return custom.Trim();
                return "http://127.0.0.1:" + _port + "/";
            }
        }

        private string HealthUrl
        {
            get { return "http://127.0.0.1:" + _port + "/api/health"; }
        }

        private static string GetSystemAppearance()
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize"))
                {
                    if (key != null)
                    {
                        object val = key.GetValue("AppsUseLightTheme");
                        if (val is int && (int)val == 0)
                        {
                            return "dark";
                        }
                    }
                }
            }
            catch
            {
                // Fallback to light
            }
            return "light";
        }

        private void ApplyFormAppearance(string resolvedAppearance)
        {
            bool dark = string.Equals(resolvedAppearance, "dark", StringComparison.OrdinalIgnoreCase);
            BackColor = dark ? Color.FromArgb(20, 22, 27) : Color.FromArgb(245, 246, 248);
            if (IsHandleCreated)
            {
                NativeMethods.ApplyTitlebarTheme(Handle, dark);
            }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            try
            {
                // Global hotkey Alt + Space to summon / toggle Tedcub from anywhere
                NativeMethods.RegisterHotKey(Handle, HOTKEY_SUMMON_ID, 0x0001 /* MOD_ALT */, 0x20 /* VK_SPACE */);
            }
            catch
            {
                // Ignore if hotkey already claimed by another app
            }
            string effective = _appearanceMode == "system" ? GetSystemAppearance() : _appearanceMode;
            NativeMethods.ApplyTitlebarTheme(Handle, effective == "dark");
        }

        private void OnSystemPreferenceChanged(object sender, UserPreferenceChangedEventArgs e)
        {
            if (e.Category != UserPreferenceCategory.General) return;
            if (!IsHandleCreated || IsDisposed || _isClosing) return;
            string current = GetSystemAppearance();
            if (current == _lastSystemAppearance) return;
            _lastSystemAppearance = current;

            try
            {
                BeginInvoke(new Action(delegate
                {
                    if (IsDisposed || _isClosing) return;
                    if (_appearanceMode == "system")
                    {
                        ApplyFormAppearance(current);
                    }
                    if (_webView.CoreWebView2 != null)
                    {
                        string js = "(() => { if (document.documentElement) { document.documentElement.dataset.tedcubSystemAppearance = '" + current +
                            "'; } window.dispatchEvent(new CustomEvent('tedcub:system-appearance', { detail: { appearance: '" + current + "' } })); })();";
                        _webView.CoreWebView2.ExecuteScriptAsync(js);
                    }
                }));
            }
            catch
            {
                // Window handle may have been destroyed between check and BeginInvoke
            }
        }

        private void OnFormActivated(object sender, EventArgs e)
        {
            if (_webView.CoreWebView2 != null)
            {
                _webView.CoreWebView2.ExecuteScriptAsync("window.dispatchEvent(new CustomEvent('tedcub:window-focus'));");
            }
        }

        private static void LogShell(string line)
        {
            try
            {
                string logDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Tedcub",
                    "logs"
                );
                Directory.CreateDirectory(logDir);
                File.AppendAllText(
                    Path.Combine(logDir, "shell.log"),
                    DateTime.Now.ToString("HH:mm:ss.fff") + " " + line + Environment.NewLine,
                    Encoding.UTF8
                );
            }
            catch { }
        }

        private async void OnFormLoad(object sender, EventArgs e)
        {
            LogShell("OnFormLoad start: hwnd=" + Handle);
            try
            {
                string userDataDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Tedcub",
                    "WebView2"
                );
                Directory.CreateDirectory(userDataDir);

                CoreWebView2Environment env = await CoreWebView2Environment.CreateAsync(null, userDataDir);
                LogShell("WebView2 env created");
                await _webView.EnsureCoreWebView2Async(env);
                LogShell("WebView2 core ready");
                await ConfigureWebView2Async();
                ShowSplashScreen("正在启动 Tedcub 本地核心服务…", "Starting Tedcub local core server…");
                await EnsureCoreAndNavigateAsync();
                LogShell("EnsureCoreAndNavigateAsync done, url=" + TargetAppUrl);
            }
            catch (Exception ex)
            {
                LogShell("OnFormLoad exception: " + ex);
                MessageBox.Show(
                    "无法初始化 WebView2 运行时：\n" + ex.Message + "\n\n请确认已安装 Microsoft Edge WebView2 Runtime。",
                    "Tedcub 启动失败",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
            }
        }

        private async Task ConfigureWebView2Async()
        {
            CoreWebView2 core = _webView.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = true;
            core.Settings.AreDevToolsEnabled = Environment.GetEnvironmentVariable("TEDCUB_DEVTOOLS") == "1";
            core.Settings.IsZoomControlEnabled = true;
            core.Settings.IsWebMessageEnabled = true;

            core.NewWindowRequested += OnNewWindowRequested;
            core.WebMessageReceived += OnWebMessageReceived;
            core.NavigationCompleted += OnNavigationCompleted;
            core.DownloadStarting += delegate(object s, CoreWebView2DownloadStartingEventArgs ev)
            {
                try
                {
                    CoreWebView2DownloadOperation op = ev.DownloadOperation;
                    string uri = op != null ? (op.Uri ?? "") : "";
                    if (uri.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                        uri.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
                    {
                        AttachWebViewDownload(null, ev);
                    }
                    else
                    {
                        string suggested = "";
                        try { suggested = Path.GetFileName(ev.ResultFilePath ?? ""); } catch { }
                        if (!string.IsNullOrWhiteSpace(suggested))
                        {
                            ev.ResultFilePath = BuildUniqueDownloadPath(ResolveDefaultBrowserDownloadDir(), suggested);
                        }
                        ev.Handled = true;
                    }
                }
                catch { }
                CloseDefaultDownloadDialogSafe(core);
            };
            try
            {
                core.IsDefaultDownloadDialogOpenChanged += delegate
                {
                    CloseDefaultDownloadDialogSafe(core);
                };
            }
            catch { }
            _webView.ZoomFactorChanged += delegate
            {
                try
                {
                    double z = _webView.ZoomFactor;
                    _cachedHostZoom = z > 0.1 ? z : 1.0;
                }
                catch { }
                if (_hasLastBrowserCssBounds && _browserVisible)
                {
                    RecomputeBrowserBoundsFromAnchor();
                    ApplyBrowserVisibilityAndBounds();
                }
            };
            try
            {
                double initZoom = _webView.ZoomFactor;
                if (initZoom > 0.1) _cachedHostZoom = initZoom;
            }
            catch { }
            core.PermissionRequested += (_, permArgs) =>
            {
                if (permArgs.PermissionKind == CoreWebView2PermissionKind.Microphone && IsLocalAppOrigin(permArgs.Uri))
                {
                    permArgs.State = CoreWebView2PermissionState.Allow;
                }
            };
            try
            {
                string scriptId = await core.AddScriptToExecuteOnDocumentCreatedAsync(BuildBridgeInjectionScript());
                LogShell("WebView2 bridge preload registered: scriptId=" + scriptId);
            }
            catch (Exception ex)
            {
                LogShell("WebView2 bridge preload registration failed: " + ex);
            }
        }

        private async void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (_isClosing || _webView.CoreWebView2 == null) return;
            string currentUri = _webView.CoreWebView2.Source ?? "";
            if (string.IsNullOrEmpty(currentUri) || currentUri.StartsWith("about:", StringComparison.OrdinalIgnoreCase))
            {
                return;
            }
            if (!e.IsSuccess)
            {
                LogShell("NavigationCompleted failed: uri=" + currentUri + " status=" + e.WebErrorStatus);
                return;
            }
            try
            {
                string probe = await _webView.CoreWebView2.ExecuteScriptAsync("typeof window.TedcubNativeShell === 'object'");
                if (!string.Equals(probe, "true", StringComparison.OrdinalIgnoreCase))
                {
                    LogShell("TedcubNativeShell missing after NavigationCompleted (uri=" + currentUri + ", probe=" + probe + "); re-injecting bridge script");
                    await _webView.CoreWebView2.ExecuteScriptAsync(BuildBridgeInjectionScript());
                }
            }
            catch (Exception ex)
            {
                LogShell("NavigationCompleted bridge probe/re-inject failed: " + ex);
            }
        }

        private string BuildBridgeInjectionScript()
        {
            // The bridge script lives in shells/shared/native-bridge.js and is embedded here by
            // scripts/generate-native-bridge.mjs (GeneratedNativeBridge.cs). Only the appearance
            // placeholder is substituted at runtime.
            return GeneratedNativeBridge.BuildNativeBridgeInjectionScript(_lastSystemAppearance);
        }

        private void OnNewWindowRequested(object sender, CoreWebView2NewWindowRequestedEventArgs e)
        {
            string uri = e.Uri ?? "";
            bool isLocal = uri.StartsWith("http://127.0.0.1:", StringComparison.OrdinalIgnoreCase) ||
                           uri.StartsWith("http://localhost:", StringComparison.OrdinalIgnoreCase);
            if (!isLocal && (uri.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                             uri.StartsWith("https://", StringComparison.OrdinalIgnoreCase)))
            {
                e.Handled = true;
                try
                {
                    Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
                }
                catch
                {
                    // Ignore
                }
            }
        }

        private void ShowSplashScreen(string titleZh, string titleEn, string errorDetail = null)
        {
            bool dark = _lastSystemAppearance == "dark";
            string bg = dark ? "#14161b" : "#f5f6f8";
            string fg = dark ? "#e5e7eb" : "#111827";
            string sub = dark ? "#9ca3af" : "#6b7280";
            string errHtml = string.IsNullOrEmpty(errorDetail)
                ? ""
                : "<pre style='margin-top:16px;padding:12px 16px;border-radius:10px;background:" +
                  (dark ? "#1f2430" : "#eef0f4") + ";color:" + (dark ? "#fca5a5" : "#b91c1c") +
                  ";font-size:12px;max-width:600px;white-space:pre-wrap;text-align:left;'>" +
                  WebUtility.HtmlEncode(errorDetail) + "</pre>";

            string html = "<!doctype html><html><head><meta charset='utf-8'><style>" +
                "body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;" +
                "font-family:'Segoe UI',system-ui,sans-serif;background:" + bg + ";color:" + fg + ";}" +
                ".box{text-align:center;padding:24px;}" +
                ".dot{width:40px;height:40px;margin:0 auto 16px;border-radius:12px;background:linear-gradient(135deg,#10b981,#0ea5e9);" +
                "box-shadow:0 8px 24px rgba(14,165,233,0.28);}" +
                "h2{margin:0 0 6px;font-size:16px;font-weight:600;}" +
                "p{margin:0;font-size:13px;color:" + sub + ";}" +
                "</style></head><body><div class='box'><div class='dot'></div>" +
                "<h2>" + WebUtility.HtmlEncode(titleZh) + "</h2>" +
                "<p>" + WebUtility.HtmlEncode(titleEn) + "</p>" +
                errHtml + "</div></body></html>";

            _webView.NavigateToString(html);
        }

        private async Task EnsureCoreAndNavigateAsync()
        {
            if (await IsCoreHealthyAsync())
            {
                _webView.CoreWebView2.Navigate(TargetAppUrl);
                return;
            }

            string spawnError;
            if (!TrySpawnLocalCoreServer(out spawnError))
            {
                ShowSplashScreen(
                    "无法启动 Tedcub 本地核心服务",
                    "Failed to launch Tedcub local core server",
                    spawnError
                );
                return;
            }

            for (int i = 0; i < 60; i++)
            {
                if (_isClosing) return;
                if (await IsCoreHealthyAsync())
                {
                    _webView.CoreWebView2.Navigate(TargetAppUrl);
                    return;
                }
                if (_spawnedServer != null && _spawnedServer.HasExited)
                {
                    string logPath = GetCoreLogPath();
                    string tail = ReadFileTail(logPath, 1200);
                    ShowSplashScreen(
                        "Tedcub 核心服务提前退出 (code=" + _spawnedServer.ExitCode + ")",
                        "Tedcub core server exited unexpectedly",
                        string.IsNullOrEmpty(tail) ? ("日志路径：" + logPath) : tail
                    );
                    return;
                }
                await Task.Delay(250);
            }

            ShowSplashScreen(
                "等待 Tedcub 本地核心服务超时",
                "Timed out waiting for http://127.0.0.1:" + _port,
                "请检查日志文件：" + GetCoreLogPath()
            );
        }

        private async Task<bool> IsCoreHealthyAsync()
        {
            try
            {
                using (HttpResponseMessage resp = await _http.GetAsync(HealthUrl))
                {
                    return resp.IsSuccessStatusCode;
                }
            }
            catch
            {
                return false;
            }
        }

        private static string GetCoreLogPath()
        {
            string logDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Tedcub",
                "logs"
            );
            Directory.CreateDirectory(logDir);
            return Path.Combine(logDir, "core.log");
        }

        private static string ReadFileTail(string filePath, int maxChars)
        {
            try
            {
                if (!File.Exists(filePath)) return "";
                string text = File.ReadAllText(filePath, Encoding.UTF8);
                if (text.Length <= maxChars) return text;
                return text.Substring(text.Length - maxChars);
            }
            catch
            {
                return "";
            }
        }

        private static bool HasServerEntry(string dir)
        {
            if (string.IsNullOrEmpty(dir)) return false;
            return File.Exists(Path.Combine(dir, "packages", "server", "dist", "server.mjs")) ||
                   File.Exists(Path.Combine(dir, "packages", "server", "src", "index.ts"));
        }

        private static string FindPrototypeRoot()
        {
            string envRoot = Environment.GetEnvironmentVariable("TEDCUB_PROTOTYPE_DIR");
            if (!string.IsNullOrWhiteSpace(envRoot) && HasServerEntry(envRoot.Trim()))
            {
                return Path.GetFullPath(envRoot.Trim());
            }

            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            string[] candidates = new string[]
            {
                Path.Combine(exeDir, "app"),
                exeDir,
                Path.GetFullPath(Path.Combine(exeDir, "..")),
                Path.GetFullPath(Path.Combine(exeDir, "..", "..")),
                Path.GetFullPath(Path.Combine(exeDir, "..", "..", ".."))
            };

            foreach (string c in candidates)
            {
                if (HasServerEntry(c)) return c;
            }
            return null;
        }

        private static string FindNodeBinary()
        {
            string envNode = Environment.GetEnvironmentVariable("TEDCUB_NODE_BIN");
            if (!string.IsNullOrWhiteSpace(envNode) && File.Exists(envNode.Trim()))
            {
                return envNode.Trim();
            }

            string exeDir = AppDomain.CurrentDomain.BaseDirectory;
            string bundled = Path.Combine(exeDir, "runtime", "node.exe");
            if (File.Exists(bundled)) return bundled;

            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string rawDir in pathEnv.Split(';'))
            {
                string dir = rawDir.Trim();
                if (string.IsNullOrEmpty(dir)) continue;
                try
                {
                    string candidate = Path.Combine(dir, "node.exe");
                    if (File.Exists(candidate)) return candidate;
                }
                catch { }
            }

            string[] fallbacks = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".volta", "bin", "node.exe")
            };
            foreach (string fb in fallbacks)
            {
                if (!string.IsNullOrEmpty(fb) && File.Exists(fb)) return fb;
            }
            return null;
        }

        private bool TrySpawnLocalCoreServer(out string errorMessage)
        {
            errorMessage = null;
            string root = FindPrototypeRoot();
            if (string.IsNullOrEmpty(root))
            {
                errorMessage = "未找到 Tedcub 核心服务文件（packages\\server\\dist\\server.mjs）。请先运行 npm run build:server 与 npm run build:web。";
                return false;
            }

            string nodeBin = FindNodeBinary();
            if (string.IsNullOrEmpty(nodeBin))
            {
                errorMessage = "未检测到 Node.js 22+（node.exe）。请先安装 Node.js 22 或更高版本并确保已加入 PATH。";
                return false;
            }

            string serverDist = Path.Combine(root, "packages", "server", "dist", "server.mjs");
            string tsxCli = Path.Combine(root, "node_modules", "tsx", "dist", "cli.mjs");
            string serverSrc = Path.Combine(root, "packages", "server", "src", "index.ts");

            string args;
            if (File.Exists(serverDist))
            {
                args = "\"" + serverDist + "\"";
            }
            else if (File.Exists(tsxCli) && File.Exists(serverSrc))
            {
                args = "\"" + tsxCli + "\" \"" + serverSrc + "\"";
            }
            else
            {
                errorMessage = "未找到可用的服务入口文件。";
                return false;
            }

            string logPath = GetCoreLogPath();
            string appDataDir = Environment.GetEnvironmentVariable("TEDCUB_DATA_DIR");
            if (string.IsNullOrWhiteSpace(appDataDir))
            {
                appDataDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
                    "Tedcub",
                    "data"
                );
            }
            Directory.CreateDirectory(appDataDir);

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = nodeBin;
                psi.Arguments = args;
                psi.WorkingDirectory = root;
                psi.UseShellExecute = false;
                psi.CreateNoWindow = true;
                psi.RedirectStandardOutput = true;
                psi.RedirectStandardError = true;
                psi.StandardOutputEncoding = Encoding.UTF8;
                psi.StandardErrorEncoding = Encoding.UTF8;

                psi.EnvironmentVariables["PORT"] = _port.ToString();
                psi.EnvironmentVariables["TEDCUB_DATA_DIR"] = appDataDir;
                if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("TEDCUB_USER_DOCUMENTS_DIR")))
                {
                    string docsDir = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
                    if (!string.IsNullOrWhiteSpace(docsDir))
                    {
                        psi.EnvironmentVariables["TEDCUB_USER_DOCUMENTS_DIR"] = docsDir;
                    }
                }

                Process proc = new Process();
                proc.StartInfo = psi;
                proc.EnableRaisingEvents = true;

                object logLock = new object();
                File.WriteAllText(logPath, "[Tedcub Windows Shell] Starting core server at " + DateTime.Now.ToString("s") + Environment.NewLine, Encoding.UTF8);

                proc.OutputDataReceived += delegate(object s, DataReceivedEventArgs ev)
                {
                    if (ev.Data == null) return;
                    lock (logLock)
                    {
                        try { File.AppendAllText(logPath, ev.Data + Environment.NewLine, Encoding.UTF8); } catch { }
                    }
                };
                proc.ErrorDataReceived += delegate(object s, DataReceivedEventArgs ev)
                {
                    if (ev.Data == null) return;
                    lock (logLock)
                    {
                        try { File.AppendAllText(logPath, "[stderr] " + ev.Data + Environment.NewLine, Encoding.UTF8); } catch { }
                    }
                };

                proc.Start();
                try
                {
                    _serverJobHandle = NativeMethods.CreateKillOnCloseJob();
                    if (_serverJobHandle != IntPtr.Zero)
                    {
                        NativeMethods.AssignProcessToJobObject(_serverJobHandle, proc.Handle);
                    }
                }
                catch
                {
                    // Fallback to taskkill on FormClosing
                }
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
                _spawnedServer = proc;
                return true;
            }
            catch (Exception ex)
            {
                errorMessage = "启动 Node.js 服务失败：" + ex.Message;
                return false;
            }
        }

        private void OnWebMessageReceived(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (!IsLocalAppOrigin(e.Source))
            {
                LogShell("Blocked native bridge message from untrusted origin: " + (e.Source ?? "<empty>"));
                return;
            }
            Dictionary<string, object> msg = null;
            try
            {
                msg = _json.Deserialize<Dictionary<string, object>>(e.WebMessageAsJson);
            }
            catch
            {
                return;
            }
            if (msg == null) return;

            // Handle native file drop with WebView2 AdditionalObjects
            object typeObj;
            if (msg.TryGetValue("type", out typeObj))
            {
                string msgType = Convert.ToString(typeObj);
                if (string.Equals(msgType, "native-file-drop", StringComparison.Ordinal))
                {
                    HandleNativeFileDrop(e.AdditionalObjects);
                    return;
                }
                if (string.Equals(msgType, "bridge-error", StringComparison.Ordinal))
                {
                    object errMsgObj;
                    string errMsg = msg.TryGetValue("message", out errMsgObj) ? Convert.ToString(errMsgObj) : "unknown";
                    LogShell("WebView2 bridge script error: " + errMsg);
                    return;
                }
            }

            if (!msg.ContainsKey("id") || !msg.ContainsKey("method")) return;
            int id = Convert.ToInt32(msg["id"]);
            string method = Convert.ToString(msg["method"]) ?? "";
            Dictionary<string, object> args = msg.ContainsKey("args") && msg["args"] is Dictionary<string, object>
                ? (Dictionary<string, object>)msg["args"]
                : new Dictionary<string, object>();

            HandleBridgeInvoke(id, method, args);
        }

        private void HandleNativeFileDrop(IReadOnlyList<object> additionalObjects)
        {
            if (additionalObjects == null || additionalObjects.Count == 0) return;
            List<string> paths = new List<string>();
            foreach (object obj in additionalObjects)
            {
                CoreWebView2File file = obj as CoreWebView2File;
                if (file != null && !string.IsNullOrEmpty(file.Path))
                {
                    paths.Add(file.Path);
                }
            }
            List<Dictionary<string, object>> items = BuildLocalPathItems(paths, 12);
            if (items.Count == 0 || _webView.CoreWebView2 == null) return;

            Dictionary<string, object> payload = new Dictionary<string, object>();
            payload["items"] = items;
            string payloadJson = _json.Serialize(payload);
            _webView.CoreWebView2.ExecuteScriptAsync(
                "window.dispatchEvent(new CustomEvent('tedcub:native-file-drop', { detail: " + payloadJson + " }));"
            );
        }

        private void HandleBridgeInvoke(int id, string method, Dictionary<string, object> args)
        {
            try
            {
                switch (method)
                {
                    case "getShellInfo":
                    {
                        Dictionary<string, object> info = new Dictionary<string, object>();
                        info["platform"] = "windows";
                        info["isNativeDesktop"] = true;
                        info["framelessTitlebar"] = false;
                        info["appVersion"] = _appVersion;
                        info["appBuild"] = _appBuild;
                        info["appPath"] = Application.ExecutablePath;
                        ResolveBridge(id, true, info);
                        return;
                    }
                    case "pickDirectory":
                    {
                        string prompt = GetStringArg(args, "prompt");
                        using (FolderBrowserDialog dlg = new FolderBrowserDialog())
                        {
                            dlg.Description = string.IsNullOrEmpty(prompt) ? "选择工作目录" : prompt;
                            dlg.ShowNewFolderButton = true;
                            DialogResult res = dlg.ShowDialog(this);
                            ResolveBridge(id, true, res == DialogResult.OK ? dlg.SelectedPath : null);
                        }
                        return;
                    }
                    case "pickLocalPaths":
                    {
                        string prompt = GetStringArg(args, "prompt");
                        using (OpenFileDialog dlg = new OpenFileDialog())
                        {
                            dlg.Title = string.IsNullOrEmpty(prompt) ? "选择本地文件" : prompt;
                            dlg.Multiselect = true;
                            dlg.CheckFileExists = true;
                            dlg.Filter = "所有文件 (*.*)|*.*";
                            DialogResult res = dlg.ShowDialog(this);
                            if (res == DialogResult.OK && dlg.FileNames != null && dlg.FileNames.Length > 0)
                            {
                                ResolveBridge(id, true, BuildLocalPathItems(dlg.FileNames, 12));
                            }
                            else
                            {
                                ResolveBridge(id, true, new List<object>());
                            }
                        }
                        return;
                    }
                    case "checkOsPermissions":
                    case "requestFolderPermissions":
                    {
                        ResolveBridge(id, true, new List<object>());
                        return;
                    }
                    case "openPermissionAssistant":
                    case "guideFullDiskAccess":
                    {
                        Dictionary<string, object> res = new Dictionary<string, object>();
                        res["openedSettings"] = false;
                        res["revealedApp"] = false;
                        res["appPath"] = Application.ExecutablePath;
                        ResolveBridge(id, true, res);
                        return;
                    }
                    case "installToApplications":
                    {
                        Dictionary<string, object> res = new Dictionary<string, object>();
                        res["ok"] = false;
                        res["targetPath"] = Application.ExecutablePath;
                        res["relaunched"] = false;
                        res["error"] = "Windows 版本为绿色便携桌面程序，无需安装到 macOS 应用程序目录。";
                        ResolveBridge(id, true, res);
                        return;
                    }
                    case "openSystemPrivacy":
                    {
                        ResolveBridge(id, false, false);
                        return;
                    }
                    case "revealInFileManager":
                    {
                        string targetPath = GetStringArg(args, "targetPath");
                        bool ok = RevealPathInExplorer(targetPath);
                        ResolveBridge(id, true, ok);
                        return;
                    }
                    case "revealAppBundle":
                    {
                        bool ok = RevealPathInExplorer(Application.ExecutablePath);
                        ResolveBridge(id, true, ok);
                        return;
                    }
                    case "getSystemAppearance":
                    {
                        string current = GetSystemAppearance();
                        _lastSystemAppearance = current;
                        ResolveBridge(id, true, current);
                        return;
                    }
                    case "setAppearance":
                    {
                        string mode = GetStringArg(args, "mode");
                        if (mode != "light" && mode != "dark") mode = "system";
                        _appearanceMode = mode;
                        string resolved = mode == "system" ? GetSystemAppearance() : mode;
                        ApplyFormAppearance(resolved);
                        ResolveBridge(id, true, resolved);
                        return;
                    }
                    case "browserEnsureTab":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        string url = GetStringArg(args, "url");
                        bool incognito = GetBoolArg(args, "incognito", false);
                        string profileId = GetStringArg(args, "profileId");
                        string proxyServer = GetStringArg(args, "proxyServer");
                        HandleBrowserEnsureTabAsync(id, tabId, url, incognito, profileId, proxyServer);
                        return;
                    }
                    case "browserNavigate":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        string url = GetStringArg(args, "url");
                        bool ok = NavigateBrowserTab(tabId, url);
                        ResolveBridge(id, true, ok);
                        return;
                    }
                    case "browserAction":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        string action = GetStringArg(args, "action");
                        bool ok = PerformBrowserAction(tabId, action);
                        ResolveBridge(id, true, ok);
                        return;
                    }
                    case "browserSyncState":
                    {
                        bool visible = GetBoolArg(args, "visible", false);
                        string activeTabId = GetStringArg(args, "activeTabId");
                        string anchorMode = GetStringArg(args, "anchorMode");
                        int clientW = (int)Math.Round(GetDoubleArg(args, "clientWidth", 0));
                        int clientH = (int)Math.Round(GetDoubleArg(args, "clientHeight", 0));
                        Dictionary<string, object> bounds = args.ContainsKey("bounds") && args["bounds"] is Dictionary<string, object>
                            ? (Dictionary<string, object>)args["bounds"]
                            : null;
                        System.Collections.IEnumerable rawPanes = args.ContainsKey("panes") && args["panes"] is System.Collections.IEnumerable && !(args["panes"] is string)
                            ? (System.Collections.IEnumerable)args["panes"]
                            : null;
                        bool ok = SyncBrowserState(visible, activeTabId, bounds, anchorMode, clientW, clientH, rawPanes);
                        ResolveBridge(id, true, ok);
                        return;
                    }
                    case "browserSetVisible":
                    {
                        bool visible = GetBoolArg(args, "visible", false);
                        _browserVisible = visible;
                        ApplyBrowserVisibilityAndBounds();
                        ResolveBridge(id, true, true);
                        return;
                    }
                    case "browserCloseTab":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        HandleBrowserCloseTabAsync(id, tabId);
                        return;
                    }
                    case "browserCloseAllTabs":
                    {
                        DisposeAllBrowserTabs(true);
                        ResolveBridge(id, true, true);
                        return;
                    }
                    case "browserListCookieDomains":
                    {
                        bool incognito = GetBoolArg(args, "incognito", false);
                        HandleBrowserListCookieDomainsAsync(id, incognito);
                        return;
                    }
                    case "browserClearDomainData":
                    {
                        string domain = GetStringArg(args, "domain");
                        bool incognito = GetBoolArg(args, "incognito", false);
                        HandleBrowserClearDomainDataAsync(id, domain, incognito);
                        return;
                    }
                    case "browserClearAllData":
                    {
                        bool incognito = GetBoolArg(args, "incognito", false);
                        HandleBrowserClearAllDataAsync(id, incognito);
                        return;
                    }
                    case "browserImportCookies":
                    {
                        bool incognito = GetBoolArg(args, "incognito", false);
                        System.Collections.IEnumerable rawCookies = null;
                        if (args.ContainsKey("cookies") && args["cookies"] is System.Collections.IEnumerable && !(args["cookies"] is string))
                        {
                            rawCookies = (System.Collections.IEnumerable)args["cookies"];
                        }
                        HandleBrowserImportCookiesAsync(id, rawCookies, incognito);
                        return;
                    }
                    case "browserExportCookies":
                    {
                        string domain = GetStringArg(args, "domain");
                        bool incognito = GetBoolArg(args, "incognito", false);
                        HandleBrowserExportCookiesAsync(id, domain, incognito);
                        return;
                    }
                    case "browserExecScript":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        string script = GetStringArg(args, "script");
                        HandleBrowserExecScriptAsync(id, tabId, script);
                        return;
                    }
                    case "browserCaptureScreenshot":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        HandleBrowserCaptureScreenshotAsync(id, tabId);
                        return;
                    }
                    case "browserPrintToPdf":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        string filePath = GetStringArg(args, "filePath");
                        HandleBrowserPrintToPdfAsync(id, tabId, filePath);
                        return;
                    }
                    case "browserSetAdblockRules":
                    {
                        HandleBrowserSetAdblockRules(id, args);
                        return;
                    }
                    case "browserSetSitePolicies":
                    {
                        HandleBrowserSetSitePolicies(id, args);
                        return;
                    }
                    case "browserGetLogs":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        bool clear = GetBoolArg(args, "clear", false);
                        HandleBrowserGetLogsAsync(id, tabId, clear);
                        return;
                    }
                    case "browserListTabs":
                    {
                        HandleBrowserListTabs(id);
                        return;
                    }
                    case "browserListDownloads":
                    {
                        List<Dictionary<string, object>> items = new List<Dictionary<string, object>>();
                        foreach (string dlId in _browserDownloadOrder)
                        {
                            BrowserDownloadEntry dlEntry;
                            if (_browserDownloads.TryGetValue(dlId, out dlEntry))
                            {
                                items.Add(SerializeBrowserDownload(dlEntry));
                            }
                        }
                        ResolveBridge(id, true, items);
                        return;
                    }
                    case "browserControlDownload":
                    {
                        string dlId = GetStringArg(args, "id");
                        string dlAction = GetStringArg(args, "action");
                        bool ok = ControlBrowserDownload(dlId, dlAction);
                        ResolveBridge(id, true, ok);
                        return;
                    }
                    case "browserConfigureDownloads":
                    {
                        if (args.ContainsKey("defaultDir"))
                        {
                            string rawDir = GetStringArg(args, "defaultDir").Trim();
                            if (string.IsNullOrEmpty(rawDir))
                            {
                                _browserDownloadDefaultDir = "";
                            }
                            else
                            {
                                try
                                {
                                    string full = Path.GetFullPath(rawDir);
                                    Directory.CreateDirectory(full);
                                    _browserDownloadDefaultDir = full;
                                }
                                catch (Exception dirEx)
                                {
                                    LogShell("browserConfigureDownloads invalid dir: " + dirEx.Message);
                                }
                            }
                        }
                        if (args.ContainsKey("askWhereToSave"))
                        {
                            _browserDownloadAskWhereToSave = GetBoolArg(args, "askWhereToSave", _browserDownloadAskWhereToSave);
                        }
                        Dictionary<string, object> cfgRes = new Dictionary<string, object>();
                        cfgRes["ok"] = true;
                        cfgRes["defaultDir"] = ResolveDefaultBrowserDownloadDir();
                        cfgRes["askWhereToSave"] = _browserDownloadAskWhereToSave;
                        ResolveBridge(id, true, cfgRes);
                        return;
                    }
                    case "browserStartDownload":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        string url = GetStringArg(args, "url");
                        string fileName = GetStringArg(args, "fileName");
                        bool incognito = GetBoolArg(args, "incognito", false);
                        HandleBrowserStartDownloadAsync(id, tabId, url, fileName, incognito);
                        return;
                    }
                    case "browserSleepTab":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        string level = GetStringArg(args, "level");
                        if (level != "deep") level = "light";
                        HandleBrowserSleepTabAsync(id, tabId, level);
                        return;
                    }
                    case "browserWakeTab":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        string url = GetStringArg(args, "url");
                        double scrollY = GetDoubleArg(args, "scrollY", 0);
                        bool incognito = GetBoolArg(args, "incognito", false);
                        HandleBrowserWakeTabAsync(id, tabId, url, scrollY, incognito);
                        return;
                    }
                    case "browserSetTabMuted":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        bool muted = GetBoolArg(args, "muted", false);
                        bool ok = SetBrowserTabMuted(tabId, muted);
                        ResolveBridge(id, true, ok);
                        return;
                    }
                    case "browserSetTabZoom":
                    {
                        string tabId = GetStringArg(args, "tabId");
                        double zoomFactor = GetDoubleArg(args, "zoomFactor", 1.0);
                        bool ok = SetBrowserTabZoom(tabId, zoomFactor);
                        ResolveBridge(id, true, ok);
                        return;
                    }
                    case "browserListExtensions":
                    {
                        HandleBrowserListExtensionsAsync(id);
                        return;
                    }
                    case "browserInstallExtension":
                    {
                        string unpackedPath = GetStringArg(args, "unpackedPath");
                        string source = GetStringArg(args, "source");
                        string storeId = GetStringArg(args, "storeId");
                        HandleBrowserInstallExtensionAsync(id, unpackedPath, source, storeId);
                        return;
                    }
                    case "browserSetExtensionEnabled":
                    {
                        string extId = GetStringArg(args, "id");
                        bool enabled = GetBoolArg(args, "enabled", true);
                        HandleBrowserSetExtensionEnabledAsync(id, extId, enabled);
                        return;
                    }
                    case "browserRemoveExtension":
                    {
                        string extId = GetStringArg(args, "id");
                        HandleBrowserRemoveExtensionAsync(id, extId);
                        return;
                    }
                    default:
                    {
                        ResolveBridge(id, false, "Unsupported bridge method: " + method);
                        return;
                    }
                }
            }
            catch (Exception ex)
            {
                LogShell("Bridge invoke failed [" + method + "]: " + ex);
                ResolveBridge(id, false, ex.Message);
            }
        }

        private void ResolveBridge(int id, bool ok, object payload)
        {
            if (id <= 0) return;
            if (_webView.CoreWebView2 == null) return;
            string payloadJson = _json.Serialize(payload);
            string js = "window.__tedcubBridgeResolve(" + id + "," + (ok ? "true" : "false") + "," + payloadJson + ");";
            _webView.CoreWebView2.ExecuteScriptAsync(js);
        }

        private static string GetStringArg(Dictionary<string, object> args, string key)
        {
            object val;
            if (args != null && args.TryGetValue(key, out val) && val != null)
            {
                return Convert.ToString(val);
            }
            return "";
        }

        private static bool GetBoolArg(Dictionary<string, object> args, string key, bool fallback)
        {
            object val;
            if (args != null && args.TryGetValue(key, out val) && val != null)
            {
                if (val is bool) return (bool)val;
                bool parsed;
                if (bool.TryParse(Convert.ToString(val), out parsed)) return parsed;
            }
            return fallback;
        }

        private static double GetDoubleArg(Dictionary<string, object> args, string key, double fallback)
        {
            object val;
            if (args != null && args.TryGetValue(key, out val) && val != null)
            {
                try
                {
                    return Convert.ToDouble(val, System.Globalization.CultureInfo.InvariantCulture);
                }
                catch { }
            }
            return fallback;
        }

        private static bool IsAllowedBrowserUrl(string url)
        {
            if (string.IsNullOrWhiteSpace(url)) return false;
            Uri uri;
            if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out uri)) return false;
            return string.Equals(uri.Scheme, "http", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase);
        }

        private static string SanitizeBrowserProfileId(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return "";
            string trimmed = raw.Trim();
            if (string.Equals(trimmed, "default", StringComparison.OrdinalIgnoreCase)) return "";
            System.Text.StringBuilder sb = new System.Text.StringBuilder();
            foreach (char ch in trimmed)
            {
                if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') ||
                    (ch >= '0' && ch <= '9') || ch == '-' || ch == '_')
                {
                    sb.Append(ch);
                }
                else
                {
                    sb.Append('_');
                }
                if (sb.Length >= 64) break;
            }
            return sb.ToString();
        }

        private static bool IsSafeLoopbackProxyServer(string proxyServer)
        {
            if (string.IsNullOrWhiteSpace(proxyServer)) return false;
            string trimmed = proxyServer.Trim();
            if (trimmed.Contains("@") || trimmed.Contains(" ") || trimmed.Contains("\"")) return false;
            Uri uri;
            if (!Uri.TryCreate(trimmed, UriKind.Absolute, out uri)) return false;
            if (!string.Equals(uri.Scheme, "http", StringComparison.OrdinalIgnoreCase)) return false;
            return string.Equals(uri.Host, "127.0.0.1", StringComparison.OrdinalIgnoreCase) ||
                   string.Equals(uri.Host, "localhost", StringComparison.OrdinalIgnoreCase);
        }

        private async Task<CoreWebView2Environment> EnsureBrowserEnvironmentAsync(string profileId = null, string proxyServer = null)
        {
            string safeProfile = SanitizeBrowserProfileId(profileId);
            string safeProxy = IsSafeLoopbackProxyServer(proxyServer) ? proxyServer.Trim() : "";
            if (string.IsNullOrEmpty(safeProfile) && string.IsNullOrEmpty(safeProxy))
            {
                if (_browserEnv != null) return _browserEnv;
            }
            string cacheKey = safeProfile + "|" + safeProxy;
            await _browserEnvLock.WaitAsync();
            try
            {
                if (string.IsNullOrEmpty(safeProfile) && string.IsNullOrEmpty(safeProxy))
                {
                    if (_browserEnv != null) return _browserEnv;
                    // Strictly isolated UserDataFolder from Tedcub's own app shell WebView2.
                    string browserDataDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "Tedcub",
                        "BrowserWebView2"
                    );
                    Directory.CreateDirectory(browserDataDir);
                    bool needFallbackEnv = false;
                    try
                    {
                        CoreWebView2EnvironmentOptions options = new CoreWebView2EnvironmentOptions();
                        options.AreBrowserExtensionsEnabled = true;
                        _browserEnv = await CoreWebView2Environment.CreateAsync(null, browserDataDir, options);
                    }
                    catch (Exception optEx)
                    {
                        LogShell("CreateAsync with AreBrowserExtensionsEnabled failed, falling back: " + optEx.Message);
                        needFallbackEnv = true;
                    }
                    if (needFallbackEnv)
                    {
                        _browserEnv = await CoreWebView2Environment.CreateAsync(null, browserDataDir);
                    }
                    LogShell("Embedded browser WebView2 env created at " + browserDataDir);
                    return _browserEnv;
                }

                CoreWebView2Environment cachedEnv;
                if (_browserEnvsByProfile.TryGetValue(cacheKey, out cachedEnv) && cachedEnv != null)
                {
                    return cachedEnv;
                }

                string profileFolderName = string.IsNullOrEmpty(safeProfile) ? "proxied-default" : safeProfile;
                string profileDataDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Tedcub",
                    "BrowserWebView2",
                    "profiles",
                    profileFolderName
                );
                Directory.CreateDirectory(profileDataDir);

                CoreWebView2EnvironmentOptions profileOpts = new CoreWebView2EnvironmentOptions();
                profileOpts.AreBrowserExtensionsEnabled = true;
                if (!string.IsNullOrEmpty(safeProxy))
                {
                    profileOpts.AdditionalBrowserArguments =
                        "--proxy-server=" + safeProxy + " --proxy-bypass-list=127.0.0.1;localhost;[::1]";
                }
                CoreWebView2Environment createdEnv = await CoreWebView2Environment.CreateAsync(null, profileDataDir, profileOpts);
                _browserEnvsByProfile[cacheKey] = createdEnv;
                LogShell("Embedded browser profile WebView2 env created: profile=" + profileFolderName + " proxy=" + (string.IsNullOrEmpty(safeProxy) ? "direct" : safeProxy));
                return createdEnv;
            }
            finally
            {
                _browserEnvLock.Release();
            }
        }

        private async void HandleBrowserEnsureTabAsync(int id, string tabId, string url, bool incognito, string profileId = null, string proxyServer = null)
        {
            if (string.IsNullOrWhiteSpace(tabId) || _isClosing)
            {
                ResolveBridge(id, false, "Invalid browser tabId");
                return;
            }
            try
            {
                BrowserTabHost existing;
                if (_browserTabs.TryGetValue(tabId, out existing))
                {
                    WakeBrowserHostIfSuspended(existing);
                    if (IsAllowedBrowserUrl(url))
                    {
                        existing.Core.Navigate(url.Trim());
                    }
                    ApplyBrowserVisibilityAndBounds();
                    ResolveBridge(id, true, true);
                    return;
                }
                _sleepingBrowserTabs.Remove(tabId);

                CoreWebView2Environment env = await EnsureBrowserEnvironmentAsync(profileId, proxyServer);
                if (_isClosing)
                {
                    ResolveBridge(id, false, "Window closing");
                    return;
                }

                // Make sure the host panel HWND exists before creating the child WebView2 controller.
                if (!_browserHostPanel.IsHandleCreated)
                {
                    _browserHostPanel.CreateControl();
                }

                CoreWebView2Controller controller = null;
                bool needsFallbackController = false;
                try
                {
                    CoreWebView2ControllerOptions opts = env.CreateCoreWebView2ControllerOptions();
                    opts.IsInPrivateModeEnabled = incognito;
                    opts.ProfileName = incognito ? "tedcub-incognito" : "tedcub-browser";
                    controller = await env.CreateCoreWebView2ControllerAsync(_browserHostPanel.Handle, opts);
                }
                catch (Exception optEx)
                {
                    LogShell("CreateCoreWebView2ControllerOptions failed (incognito=" + incognito + "): " + optEx.Message);
                    if (incognito)
                    {
                        ResolveBridge(id, false, "Current WebView2 Runtime does not support InPrivate isolated profile.");
                        return;
                    }
                    needsFallbackController = true;
                }
                if (needsFallbackController)
                {
                    controller = await env.CreateCoreWebView2ControllerAsync(_browserHostPanel.Handle);
                }

                if (_isClosing)
                {
                    try { controller.Close(); } catch { }
                    ResolveBridge(id, false, "Window closing");
                    return;
                }

                CoreWebView2 core = controller.CoreWebView2;
                core.Settings.IsStatusBarEnabled = false;
                core.Settings.AreDefaultContextMenusEnabled = true;
                core.Settings.AreDevToolsEnabled = true;
                core.Settings.IsZoomControlEnabled = true;
                // Security isolation: third-party pages in the built-in browser never get native bridge access.
                core.Settings.IsWebMessageEnabled = false;
                try { await core.AddScriptToExecuteOnDocumentCreatedAsync(BrowserConsoleHookScript); } catch { }
                try { await core.AddScriptToExecuteOnDocumentCreatedAsync(BrowserDomRuntimeScript); } catch { }

                try
                {
                    if (incognito) _incognitoBrowserProfile = core.Profile;
                    else _persistentBrowserProfile = core.Profile;
                }
                catch { }

                BrowserTabHost tabHost = new BrowserTabHost();
                tabHost.TabId = tabId;
                tabHost.Incognito = incognito;
                tabHost.ProfileId = profileId ?? "";
                tabHost.ProxyServer = proxyServer ?? "";
                tabHost.Controller = controller;
                tabHost.Core = core;
                tabHost.HostPanel = _browserHostPanel;

                controller.GotFocus += delegate
                {
                    Dictionary<string, object> focusDetail = new Dictionary<string, object>();
                    focusDetail["type"] = "focus";
                    focusDetail["tabId"] = tabHost.TabId;
                    EmitBrowserEvent(focusDetail);
                };

                controller.AcceleratorKeyPressed += delegate(object s, CoreWebView2AcceleratorKeyPressedEventArgs ev)
                {
                    try
                    {
                        if (ev.KeyEventKind != CoreWebView2KeyEventKind.KeyDown &&
                            ev.KeyEventKind != CoreWebView2KeyEventKind.SystemKeyDown)
                        {
                            return;
                        }
                        bool ctrl = (Control.ModifierKeys & Keys.Control) != 0;
                        bool shift = (Control.ModifierKeys & Keys.Shift) != 0;
                        bool alt = (Control.ModifierKeys & Keys.Alt) != 0;
                        if (!ctrl || alt) return;
                        uint vk = ev.VirtualKey;
                        if (shift && vk == 0x54)
                        {
                            ev.Handled = true;
                            Dictionary<string, object> reopenDetail = new Dictionary<string, object>();
                            reopenDetail["type"] = "reopen-closed-tab";
                            reopenDetail["tabId"] = tabHost.TabId;
                            EmitBrowserEvent(reopenDetail);
                            return;
                        }
                        string delta = null;
                        if (vk == 0xBB || vk == 0x6B) delta = "in";
                        else if (vk == 0xBD || vk == 0x6D) delta = "out";
                        else if (vk == 0x30 || vk == 0x60) delta = "reset";
                        if (delta != null)
                        {
                            ev.Handled = true;
                            Dictionary<string, object> zoomDetail = new Dictionary<string, object>();
                            zoomDetail["type"] = "zoom-shortcut";
                            zoomDetail["tabId"] = tabHost.TabId;
                            zoomDetail["delta"] = delta;
                            EmitBrowserEvent(zoomDetail);
                        }
                    }
                    catch { }
                };

                core.NavigationStarting += delegate(object s, CoreWebView2NavigationStartingEventArgs ev)
                {
                    tabHost.IsLoading = true;
                    if (!string.IsNullOrEmpty(ev.Uri)) tabHost.LastUrl = ev.Uri;
                    EmitBrowserStateEvent(tabHost);
                };
                core.NavigationCompleted += delegate(object s, CoreWebView2NavigationCompletedEventArgs ev)
                {
                    tabHost.IsLoading = false;
                    EmitBrowserStateEvent(tabHost);
                    if (ev.IsSuccess)
                    {
                        double restoreY;
                        if (_pendingBrowserScrollY.TryGetValue(tabHost.TabId, out restoreY))
                        {
                            _pendingBrowserScrollY.Remove(tabHost.TabId);
                            if (restoreY > 0)
                            {
                                try
                                {
                                    string yStr = Math.Floor(restoreY).ToString(System.Globalization.CultureInfo.InvariantCulture);
                                    tabHost.Core.ExecuteScriptAsync("try{window.scrollTo(0," + yStr + ");}catch(_){}");
                                }
                                catch { }
                            }
                        }
                    }
                    if (!ev.IsSuccess &&
                        ev.WebErrorStatus != CoreWebView2WebErrorStatus.OperationCanceled &&
                        ev.WebErrorStatus != CoreWebView2WebErrorStatus.ConnectionAborted)
                    {
                        Dictionary<string, object> errDetail = new Dictionary<string, object>();
                        errDetail["type"] = "error";
                        errDetail["tabId"] = tabHost.TabId;
                        errDetail["url"] = tabHost.Core.Source ?? tabHost.LastUrl ?? "";
                        errDetail["error"] = ev.WebErrorStatus.ToString();
                        EmitBrowserEvent(errDetail);
                    }
                };
                core.SourceChanged += delegate
                {
                    tabHost.LastUrl = tabHost.Core.Source ?? "";
                    EmitBrowserStateEvent(tabHost);
                };
                core.DocumentTitleChanged += delegate
                {
                    tabHost.LastTitle = tabHost.Core.DocumentTitle ?? "";
                    EmitBrowserStateEvent(tabHost);
                };
                core.HistoryChanged += delegate
                {
                    EmitBrowserStateEvent(tabHost);
                };
                core.WebResourceResponseReceived += delegate(object s, CoreWebView2WebResourceResponseReceivedEventArgs ev)
                {
                    try
                    {
                        int status = ev.Response != null ? ev.Response.StatusCode : 0;
                        string reqUrl = ev.Request != null ? (ev.Request.Uri ?? "") : "";
                        string method = ev.Request != null ? (ev.Request.Method ?? "GET") : "GET";
                        if (status >= 400 && !string.IsNullOrEmpty(reqUrl))
                        {
                            Dictionary<string, object> entry = new Dictionary<string, object>();
                            entry["method"] = method;
                            entry["status"] = status;
                            entry["url"] = reqUrl.Length > 300 ? reqUrl.Substring(0, 300) : reqUrl;
                            entry["reason"] = ev.Response != null ? (ev.Response.ReasonPhrase ?? "") : "";
                            entry["ts"] = (long)Math.Floor((DateTime.UtcNow - UnixEpochUtc).TotalMilliseconds);
                            lock (tabHost.LogLock)
                            {
                                tabHost.NetworkLogs.Add(entry);
                                if (tabHost.NetworkLogs.Count > MaxBrowserNetworkLogs)
                                {
                                    tabHost.NetworkLogs.RemoveAt(0);
                                }
                            }
                        }
                    }
                    catch { }
                };
                core.NewWindowRequested += delegate(object s, CoreWebView2NewWindowRequestedEventArgs ev)
                {
                    string target = ev.Uri ?? "";
                    if (IsAllowedBrowserUrl(target))
                    {
                        ev.Handled = true;
                        bool ctrlDown = (Control.ModifierKeys & Keys.Control) != 0 || (Control.MouseButtons & MouseButtons.Middle) != 0;
                        if (ctrlDown)
                        {
                            Dictionary<string, object> nt = new Dictionary<string, object>();
                            nt["type"] = "new-tab";
                            nt["tabId"] = tabHost.TabId;
                            nt["url"] = target;
                            nt["fromCtrlClick"] = true;
                            EmitBrowserEvent(nt);
                        }
                        else
                        {
                            CoreWebView2Deferral deferral = null;
                            try { deferral = ev.GetDeferral(); } catch { }
                            HandleBrowserNewWindowWithCtrlCheckAsync(tabHost, target, deferral);
                        }
                    }
                    else
                    {
                        ev.Handled = true;
                    }
                };
                core.DownloadStarting += delegate(object s, CoreWebView2DownloadStartingEventArgs ev)
                {
                    try
                    {
                        AttachWebViewDownload(tabHost, ev);
                    }
                    catch (Exception dlEx)
                    {
                        LogShell("DownloadStarting handler error: " + dlEx.Message);
                    }
                    CloseDefaultDownloadDialogSafe(core);
                };
                try
                {
                    core.IsDefaultDownloadDialogOpenChanged += delegate
                    {
                        CloseDefaultDownloadDialogSafe(core);
                    };
                }
                catch { }
                // QW-B1: Audio playing indicator event
                try
                {
                    core.IsDocumentPlayingAudioChanged += delegate
                    {
                        try
                        {
                            Dictionary<string, object> audioDetail = new Dictionary<string, object>();
                            audioDetail["type"] = "audio";
                            audioDetail["tabId"] = tabHost.TabId;
                            audioDetail["playing"] = core.IsDocumentPlayingAudio;
                            EmitBrowserEvent(audioDetail);
                        }
                        catch { }
                    };
                }
                catch { }
                // SE-B4: WebView process crash self-healing
                try
                {
                    core.ProcessFailed += delegate(object s, CoreWebView2ProcessFailedEventArgs ev)
                    {
                        try
                        {
                            Dictionary<string, object> crashDetail = new Dictionary<string, object>();
                            crashDetail["type"] = "crashed";
                            crashDetail["tabId"] = tabHost.TabId;
                            crashDetail["crashKind"] = ev.ProcessFailedKind.ToString();
                            EmitBrowserEvent(crashDetail);
                            if (ev.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited ||
                                ev.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
                            {
                                try { core.Reload(); } catch { }
                            }
                        }
                        catch { }
                    };
                }
                catch { }
                // QW-B4: Per-domain permission policies
                try
                {
                    core.PermissionRequested += delegate(object s, CoreWebView2PermissionRequestedEventArgs ev)
                    {
                        try
                        {
                            string permDomain = ExtractHostSafe(ev.Uri);
                            if (string.IsNullOrEmpty(permDomain)) return;
                            Dictionary<string, string> pol;
                            if (!_sitePolicies.TryGetValue(permDomain, out pol) || pol == null) return;
                            string permKey = MapPermissionKindKey(ev.PermissionKind);
                            if (string.IsNullOrEmpty(permKey)) return;
                            string decision;
                            if (pol.TryGetValue(permKey, out decision))
                            {
                                if (string.Equals(decision, "allow", StringComparison.OrdinalIgnoreCase))
                                {
                                    ev.State = CoreWebView2PermissionState.Allow;
                                }
                                else if (string.Equals(decision, "deny", StringComparison.OrdinalIgnoreCase))
                                {
                                    ev.State = CoreWebView2PermissionState.Deny;
                                }
                            }
                        }
                        catch { }
                    };
                }
                catch { }
                // SE-B2: Native ad & tracker blocking via WebResourceRequested
                try
                {
                    core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
                    core.WebResourceRequested += delegate(object s, CoreWebView2WebResourceRequestedEventArgs ev)
                    {
                        try
                        {
                            if (!_adblockEnabled || _adblockDomains.Count == 0) return;
                            string reqUri = ev.Request != null ? (ev.Request.Uri ?? "") : "";
                            string reqHost = ExtractHostSafe(reqUri);
                            if (string.IsNullOrEmpty(reqHost) || reqHost == "localhost" || reqHost == "127.0.0.1") return;
                            string pageHost = ExtractHostSafe(tabHost.LastUrl ?? "");
                            if (!string.IsNullOrEmpty(pageHost) && HostMatchesHashSet(pageHost, _adblockAllowSites)) return;
                            if (HostMatchesHashSet(reqHost, _adblockDomains))
                            {
                                ev.Response = core.Environment.CreateWebResourceResponse(null, 204, "No Content", "");
                                Dictionary<string, object> abDetail = new Dictionary<string, object>();
                                abDetail["type"] = "adblock";
                                abDetail["tabId"] = tabHost.TabId;
                                abDetail["domain"] = reqHost;
                                EmitBrowserEvent(abDetail);
                            }
                        }
                        catch { }
                    };
                }
                catch { }
                core.ContextMenuRequested += delegate(object s, CoreWebView2ContextMenuRequestedEventArgs ev)
                {
                    try
                    {
                        if (ev.ContextMenuTarget == null || !ev.ContextMenuTarget.HasSelection) return;
                        string selected = ev.ContextMenuTarget.SelectionText ?? "";
                        if (string.IsNullOrWhiteSpace(selected)) return;
                        if (selected.Length > 4000) selected = selected.Substring(0, 4000);
                        string capturedText = selected;
                        string capturedUrl = "";
                        string capturedTitle = "";
                        try { capturedUrl = tabHost.Core.Source ?? tabHost.LastUrl ?? ""; } catch { capturedUrl = tabHost.LastUrl ?? ""; }
                        try { capturedTitle = tabHost.Core.DocumentTitle ?? tabHost.LastTitle ?? ""; } catch { capturedTitle = tabHost.LastTitle ?? ""; }

                        CoreWebView2ContextMenuItem citeItem = core.Environment.CreateContextMenuItem(
                            "将选中文字发给搭档",
                            null,
                            CoreWebView2ContextMenuItemKind.Command
                        );
                        citeItem.CustomItemSelected += delegate
                        {
                            Dictionary<string, object> citeDetail = new Dictionary<string, object>();
                            citeDetail["type"] = "cite-selection";
                            citeDetail["tabId"] = tabHost.TabId;
                            citeDetail["url"] = capturedUrl;
                            citeDetail["title"] = capturedTitle;
                            citeDetail["selectionText"] = capturedText;
                            EmitBrowserEvent(citeDetail);
                        };
                        CoreWebView2ContextMenuItem sepItem = core.Environment.CreateContextMenuItem(
                            "",
                            null,
                            CoreWebView2ContextMenuItemKind.Separator
                        );
                        ev.MenuItems.Insert(0, sepItem);
                        ev.MenuItems.Insert(0, citeItem);
                    }
                    catch { }
                };

                BrowserTabHost raceExisting;
                if (_browserTabs.TryGetValue(tabId, out raceExisting))
                {
                    try { controller.Close(); } catch { }
                    WakeBrowserHostIfSuspended(raceExisting);
                    if (IsAllowedBrowserUrl(url))
                    {
                        try { raceExisting.Core.Navigate(url.Trim()); } catch { }
                    }
                    ApplyBrowserVisibilityAndBounds();
                    ResolveBridge(id, true, true);
                    return;
                }

                _browserTabs[tabId] = tabHost;
                if (IsAllowedBrowserUrl(url))
                {
                    tabHost.LastUrl = url.Trim();
                    core.Navigate(url.Trim());
                }
                ApplyBrowserVisibilityAndBounds();
                ResolveBridge(id, true, true);
            }
            catch (Exception ex)
            {
                LogShell("browserEnsureTab failed: " + ex);
                ResolveBridge(id, false, ex.Message);
            }
        }

        private bool NavigateBrowserTab(string tabId, string url)
        {
            BrowserTabHost host;
            if (string.IsNullOrWhiteSpace(tabId) || !_browserTabs.TryGetValue(tabId, out host)) return false;
            if (!IsAllowedBrowserUrl(url)) return false;
            try
            {
                WakeBrowserHostIfSuspended(host);
                host.LastUrl = url.Trim();
                host.Core.Navigate(url.Trim());
                return true;
            }
            catch (Exception ex)
            {
                LogShell("browserNavigate failed: " + ex.Message);
                return false;
            }
        }

        private bool PerformBrowserAction(string tabId, string action)
        {
            BrowserTabHost host;
            if (string.IsNullOrWhiteSpace(tabId) || !_browserTabs.TryGetValue(tabId, out host)) return false;
            try
            {
                switch (action)
                {
                    case "back":
                        if (host.Core.CanGoBack) host.Core.GoBack();
                        return true;
                    case "forward":
                        if (host.Core.CanGoForward) host.Core.GoForward();
                        return true;
                    case "reload":
                        host.Core.Reload();
                        return true;
                    case "stop":
                        host.Core.Stop();
                        return true;
                    case "devtools":
                        host.Core.OpenDevToolsWindow();
                        return true;
                    default:
                        return false;
                }
            }
            catch (Exception ex)
            {
                LogShell("browserAction failed [" + action + "]: " + ex.Message);
                return false;
            }
        }

        private double GetWindowDpiScale()
        {
            if (_cachedDpiScale > 0.1) return _cachedDpiScale;
            try
            {
                _cachedMonitorHandle = NativeMethods.MonitorFromWindow(Handle, 2);
            }
            catch { _cachedMonitorHandle = IntPtr.Zero; }

            uint winDpi = NativeMethods.GetWindowDpi(Handle);
            if (winDpi >= 48 && winDpi <= 960)
            {
                _cachedDpiScale = winDpi / 96.0;
                return _cachedDpiScale;
            }
            try
            {
                using (Graphics g = CreateGraphics())
                {
                    if (g.DpiX >= 48 && g.DpiX <= 960)
                    {
                        _cachedDpiScale = g.DpiX / 96.0;
                        return _cachedDpiScale;
                    }
                }
            }
            catch { }
            double fallback = DeviceDpi / 96.0;
            _cachedDpiScale = fallback > 0.1 ? fallback : 1.0;
            return _cachedDpiScale;
        }

        private void RefreshMonitorDpiIfChanged()
        {
            try
            {
                IntPtr hMon = NativeMethods.MonitorFromWindow(Handle, 2);
                if (hMon != IntPtr.Zero && hMon != _cachedMonitorHandle)
                {
                    _cachedMonitorHandle = hMon;
                    _cachedDpiScale = 0;
                    if (_hasLastBrowserCssBounds && _browserVisible)
                    {
                        RecomputeBrowserBoundsFromAnchor();
                        ApplyBrowserVisibilityAndBounds();
                    }
                }
            }
            catch { }
        }

        private double GetCompositeScale()
        {
            double dpiScale = GetWindowDpiScale();
            double zoom = _cachedHostZoom > 0.1 ? _cachedHostZoom : 1.0;
            return dpiScale * zoom;
        }

        private void RecomputeBrowserBoundsFromAnchor()
        {
            if (!_hasLastBrowserCssBounds) return;
            double scale = GetCompositeScale();
            double cssX = _lastBrowserCssX;
            double cssY = _lastBrowserCssY;
            double cssW = _lastBrowserCssW;
            double cssH = _lastBrowserCssH;

            if (_anchorClientW > 0 && _anchorClientH > 0)
            {
                double dwCss = (ClientSize.Width - _anchorClientW) / scale;
                double dhCss = (ClientSize.Height - _anchorClientH) / scale;
                if (string.Equals(_anchorMode, "expanded", StringComparison.Ordinal))
                {
                    cssX = _anchorCssX;
                    cssY = _anchorCssY;
                    cssW = Math.Max(0, _anchorCssW + dwCss);
                    cssH = Math.Max(0, _anchorCssH + dhCss);
                }
                else if (string.Equals(_anchorMode, "docked-right", StringComparison.Ordinal))
                {
                    cssX = Math.Max(0, _anchorCssX + dwCss);
                    cssY = _anchorCssY;
                    cssW = _anchorCssW;
                    cssH = Math.Max(0, _anchorCssH + dhCss);
                }
            }

            _lastBrowserCssX = cssX;
            _lastBrowserCssY = cssY;
            _lastBrowserCssW = cssW;
            _lastBrowserCssH = cssH;

            if (_browserPaneSlots.Count > 0 && _anchorClientW > 0 && _anchorClientH > 0)
            {
                double dwCss = (ClientSize.Width - _anchorClientW) / scale;
                double dhCss = (ClientSize.Height - _anchorClientH) / scale;
                double baseW = _anchorCssW > 1 ? _anchorCssW : 1;
                double baseH = _anchorCssH > 1 ? _anchorCssH : 1;
                double nextTotalW = Math.Max(0, _anchorCssW + dwCss);
                double nextTotalH = Math.Max(0, _anchorCssH + dhCss);
                for (int i = 0; i < _browserPaneSlots.Count; i++)
                {
                    BrowserPaneSyncSlot slot = _browserPaneSlots[i];
                    double relY = (slot.AnchorCssY - _anchorCssY) / baseH;
                    double relH = slot.AnchorCssH / baseH;
                    if (string.Equals(_anchorMode, "expanded", StringComparison.Ordinal))
                    {
                        double relX = (slot.AnchorCssX - _anchorCssX) / baseW;
                        double relW = slot.AnchorCssW / baseW;
                        slot.CssX = _anchorCssX + relX * nextTotalW;
                        slot.CssY = _anchorCssY + relY * nextTotalH;
                        slot.CssW = Math.Max(0, relW * nextTotalW);
                        slot.CssH = Math.Max(0, relH * nextTotalH);
                    }
                    else if (string.Equals(_anchorMode, "docked-right", StringComparison.Ordinal))
                    {
                        slot.CssX = Math.Max(0, slot.AnchorCssX + dwCss);
                        slot.CssY = _anchorCssY + relY * nextTotalH;
                        slot.CssW = slot.AnchorCssW;
                        slot.CssH = Math.Max(0, relH * nextTotalH);
                    }
                }
            }

            RecomputeBrowserBoundsPx(scale);
        }

        private NativeBrowserHostPanel GetHostPanelForPane(string paneId)
        {
            return string.Equals(paneId, "secondary", StringComparison.OrdinalIgnoreCase)
                ? _browserSecondaryHostPanel
                : _browserHostPanel;
        }

        private Rectangle ComputeScaledBrowserRectPx(double cssX, double cssY, double cssW, double cssH, double scale)
        {
            int px = (int)Math.Round(cssX * scale);
            int py = (int)Math.Round(cssY * scale);
            int pw = Math.Max(0, (int)Math.Round(cssW * scale));
            int ph = Math.Max(0, (int)Math.Round(cssH * scale));

            if (px < 0) { pw += px; px = 0; }
            if (py < 0) { ph += py; py = 0; }
            int maxW = Math.Max(0, ClientSize.Width - px);
            int maxH = Math.Max(0, ClientSize.Height - py);
            if (pw > maxW) pw = maxW;
            if (ph > maxH) ph = maxH;
            return new Rectangle(px, py, pw, ph);
        }

        private void RecomputeBrowserBoundsPx(double scale)
        {
            if (_browserPaneSlots.Count > 0)
            {
                for (int i = 0; i < _browserPaneSlots.Count; i++)
                {
                    BrowserPaneSyncSlot slot = _browserPaneSlots[i];
                    slot.BoundsPx = ComputeScaledBrowserRectPx(slot.CssX, slot.CssY, slot.CssW, slot.CssH, scale);
                }
            }
            if (!_hasLastBrowserCssBounds) return;
            _lastBrowserBoundsPx = ComputeScaledBrowserRectPx(_lastBrowserCssX, _lastBrowserCssY, _lastBrowserCssW, _lastBrowserCssH, scale);

            if (Math.Abs(_lastLoggedBrowserDpiScale - scale) > 0.001 && _lastBrowserBoundsPx.Width > 8 && _lastBrowserBoundsPx.Height > 8)
            {
                _lastLoggedBrowserDpiScale = scale;
                LogShell(
                    "Browser overlay DPI scale=" + scale.ToString("0.###") +
                    " (winDpi=" + GetWindowDpiScale().ToString("0.###") +
                    " zoom=" + _cachedHostZoom.ToString("0.###") +
                    " deviceDpi=" + DeviceDpi +
                    ") bounds=" + _lastBrowserBoundsPx.ToString() +
                    " client=" + ClientSize.ToString()
                );
            }
        }

        private bool SyncBrowserState(bool visible, string activeTabId, Dictionary<string, object> bounds, string anchorMode, int clientW, int clientH, System.Collections.IEnumerable rawPanes)
        {
            _browserVisible = visible;
            _activeBrowserTabId = string.IsNullOrWhiteSpace(activeTabId) ? null : activeTabId;

            _browserPaneSlots.Clear();
            if (rawPanes != null)
            {
                foreach (object item in rawPanes)
                {
                    if (_browserPaneSlots.Count >= 2) break;
                    Dictionary<string, object> paneMap = item as Dictionary<string, object>;
                    if (paneMap == null) continue;
                    string paneId = GetStringArg(paneMap, "paneId");
                    string tabId = GetStringArg(paneMap, "tabId");
                    Dictionary<string, object> paneBounds = paneMap.ContainsKey("bounds") && paneMap["bounds"] is Dictionary<string, object>
                        ? (Dictionary<string, object>)paneMap["bounds"]
                        : null;
                    if (string.IsNullOrWhiteSpace(tabId) || paneBounds == null) continue;
                    BrowserPaneSyncSlot slot = new BrowserPaneSyncSlot();
                    slot.PaneId = string.Equals(paneId, "secondary", StringComparison.OrdinalIgnoreCase) ? "secondary" : "primary";
                    slot.TabId = tabId;
                    slot.CssX = GetDoubleArg(paneBounds, "x", 0);
                    slot.CssY = GetDoubleArg(paneBounds, "y", 0);
                    slot.CssW = GetDoubleArg(paneBounds, "width", 0);
                    slot.CssH = GetDoubleArg(paneBounds, "height", 0);
                    slot.AnchorCssX = slot.CssX;
                    slot.AnchorCssY = slot.CssY;
                    slot.AnchorCssW = slot.CssW;
                    slot.AnchorCssH = slot.CssH;
                    _browserPaneSlots.Add(slot);
                }
            }

            if (bounds != null)
            {
                double x = GetDoubleArg(bounds, "x", 0);
                double y = GetDoubleArg(bounds, "y", 0);
                double w = GetDoubleArg(bounds, "width", 0);
                double h = GetDoubleArg(bounds, "height", 0);
                _lastBrowserCssX = x;
                _lastBrowserCssY = y;
                _lastBrowserCssW = w;
                _lastBrowserCssH = h;
                _hasLastBrowserCssBounds = true;

                // Record synchronous anchor baseline for zero-roundtrip WM_SIZE tracking.
                _anchorMode = string.IsNullOrWhiteSpace(anchorMode) ? "none" : anchorMode;
                _anchorCssX = x;
                _anchorCssY = y;
                _anchorCssW = w;
                _anchorCssH = h;
                _anchorClientW = ClientSize.Width > 0 ? ClientSize.Width : clientW;
                _anchorClientH = ClientSize.Height > 0 ? ClientSize.Height : clientH;
            }

            RecomputeBrowserBoundsPx(GetCompositeScale());
            ApplyBrowserVisibilityAndBounds();
            return true;
        }

        private void PositionHostPanel(NativeBrowserHostPanel panel, Rectangle boundsPx, ref Rectangle lastBoundsPx)
        {
            bool wasHostHidden = !panel.Visible;
            if (wasHostHidden || lastBoundsPx != boundsPx)
            {
                lastBoundsPx = boundsPx;
                if (panel.IsHandleCreated)
                {
                    uint swpFlags = NativeMethods.SWP_NOACTIVATE | NativeMethods.SWP_NOCOPYBITS | NativeMethods.SWP_DEFERERASE;
                    if (!wasHostHidden)
                    {
                        swpFlags |= NativeMethods.SWP_NOZORDER;
                    }
                    NativeMethods.SetWindowPos(
                        panel.Handle,
                        IntPtr.Zero,
                        boundsPx.X,
                        boundsPx.Y,
                        boundsPx.Width,
                        boundsPx.Height,
                        swpFlags
                    );
                }
                else
                {
                    panel.SetBounds(boundsPx.X, boundsPx.Y, boundsPx.Width, boundsPx.Height);
                }
            }
            if (wasHostHidden)
            {
                panel.Visible = true;
                panel.BringToFront();
            }
        }

        private void ApplyBrowserVisibilityAndBounds()
        {
            if (_browserPaneSlots.Count > 0)
            {
                bool canShowWindow = _browserVisible && Visible && WindowState != FormWindowState.Minimized;
                HashSet<string> shownTabs = new HashSet<string>(StringComparer.Ordinal);
                bool primaryUsed = false;
                bool secondaryUsed = false;

                if (canShowWindow)
                {
                    for (int i = 0; i < _browserPaneSlots.Count; i++)
                    {
                        BrowserPaneSyncSlot slot = _browserPaneSlots[i];
                        BrowserTabHost slotHost;
                        if (slot.BoundsPx.Width > 8 && slot.BoundsPx.Height > 8 &&
                            _browserTabs.TryGetValue(slot.TabId, out slotHost))
                        {
                            shownTabs.Add(slot.TabId);
                        }
                    }
                }

                foreach (BrowserTabHost th in _browserTabs.Values)
                {
                    if (!shownTabs.Contains(th.TabId) && th.LastVisible)
                    {
                        try { th.Controller.IsVisible = false; } catch { }
                        th.LastVisible = false;
                    }
                }

                if (canShowWindow)
                {
                    for (int i = 0; i < _browserPaneSlots.Count; i++)
                    {
                        BrowserPaneSyncSlot slot = _browserPaneSlots[i];
                        BrowserTabHost slotHost;
                        if (slot.BoundsPx.Width <= 8 || slot.BoundsPx.Height <= 8 ||
                            !_browserTabs.TryGetValue(slot.TabId, out slotHost))
                        {
                            continue;
                        }
                        NativeBrowserHostPanel panel = GetHostPanelForPane(slot.PaneId);
                        if (!panel.IsHandleCreated)
                        {
                            panel.CreateControl();
                        }
                        bool wasPanelHidden = !panel.Visible;
                        if (panel == _browserSecondaryHostPanel)
                        {
                            secondaryUsed = true;
                            PositionHostPanel(panel, slot.BoundsPx, ref _lastSecondaryHostBoundsPx);
                        }
                        else
                        {
                            primaryUsed = true;
                            PositionHostPanel(panel, slot.BoundsPx, ref _lastHostBoundsPx);
                        }
                        Rectangle childBounds = new Rectangle(0, 0, slot.BoundsPx.Width, slot.BoundsPx.Height);
                        try
                        {
                            if (slotHost.HostPanel != panel)
                            {
                                slotHost.Controller.ParentWindow = panel.Handle;
                                slotHost.HostPanel = panel;
                                slotHost.LastBoundsPx = Rectangle.Empty;
                            }
                            WakeBrowserHostIfSuspended(slotHost);
                            if (slotHost.LastBoundsPx != childBounds)
                            {
                                slotHost.LastBoundsPx = childBounds;
                                slotHost.Controller.Bounds = childBounds;
                            }
                            if (wasPanelHidden || !slotHost.LastVisible)
                            {
                                slotHost.LastVisible = true;
                                slotHost.Controller.IsVisible = true;
                                _lastWindowScreenOrigin = Location;
                                slotHost.Controller.NotifyParentWindowPositionChanged();
                            }
                        }
                        catch { }
                    }
                }

                if (!primaryUsed && _browserHostPanel.Visible)
                {
                    _browserHostPanel.Visible = false;
                }
                if (!secondaryUsed && _browserSecondaryHostPanel.Visible)
                {
                    _browserSecondaryHostPanel.Visible = false;
                }
                _lastShownBrowserTabId = shownTabs.Count > 0 ? _activeBrowserTabId : null;
                return;
            }

            if (_browserSecondaryHostPanel.Visible)
            {
                _browserSecondaryHostPanel.Visible = false;
            }

            BrowserTabHost activeHost = null;
            bool hasActive = !string.IsNullOrEmpty(_activeBrowserTabId) &&
                             _browserTabs.TryGetValue(_activeBrowserTabId, out activeHost);
            bool shouldShow = _browserVisible &&
                              hasActive &&
                              _lastBrowserBoundsPx.Width > 8 &&
                              _lastBrowserBoundsPx.Height > 8 &&
                              Visible &&
                              WindowState != FormWindowState.Minimized;

            if (!shouldShow)
            {
                foreach (BrowserTabHost th in _browserTabs.Values)
                {
                    if (th.LastVisible)
                    {
                        try { th.Controller.IsVisible = false; } catch { }
                        th.LastVisible = false;
                    }
                }
                _lastShownBrowserTabId = null;
                if (_browserHostPanel.Visible)
                {
                    _browserHostPanel.Visible = false;
                }
                return;
            }

            // Hide any other previously shown tabs (including leftovers from split mode).
            foreach (BrowserTabHost th in _browserTabs.Values)
            {
                if (!string.Equals(th.TabId, _activeBrowserTabId, StringComparison.Ordinal) && th.LastVisible)
                {
                    try { th.Controller.IsVisible = false; } catch { }
                    th.LastVisible = false;
                }
            }

            bool wasHostHidden = !_browserHostPanel.Visible;
            if (!_browserHostPanel.IsHandleCreated)
            {
                _browserHostPanel.CreateControl();
            }
            PositionHostPanel(_browserHostPanel, _lastBrowserBoundsPx, ref _lastHostBoundsPx);

            Rectangle singleChildBounds = new Rectangle(0, 0, _lastBrowserBoundsPx.Width, _lastBrowserBoundsPx.Height);
            try
            {
                if (activeHost.HostPanel != _browserHostPanel)
                {
                    activeHost.Controller.ParentWindow = _browserHostPanel.Handle;
                    activeHost.HostPanel = _browserHostPanel;
                    activeHost.LastBoundsPx = Rectangle.Empty;
                }
                WakeBrowserHostIfSuspended(activeHost);
                if (activeHost.LastBoundsPx != singleChildBounds)
                {
                    activeHost.LastBoundsPx = singleChildBounds;
                    activeHost.Controller.Bounds = singleChildBounds;
                }
                if (wasHostHidden || !activeHost.LastVisible)
                {
                    activeHost.LastVisible = true;
                    activeHost.Controller.IsVisible = true;
                    _lastWindowScreenOrigin = Location;
                    activeHost.Controller.NotifyParentWindowPositionChanged();
                }
                _lastShownBrowserTabId = _activeBrowserTabId;
            }
            catch { }
        }

        private void NotifyActiveBrowserControllerMoved()
        {
            foreach (BrowserTabHost th in _browserTabs.Values)
            {
                if (th.LastVisible)
                {
                    try { th.Controller.NotifyParentWindowPositionChanged(); } catch { }
                }
            }
        }

        private async void HandleBrowserCloseTabAsync(int id, string tabId)
        {
            try
            {
                BrowserTabHost host;
                if (!string.IsNullOrEmpty(tabId))
                {
                    _sleepingBrowserTabs.Remove(tabId);
                    _pendingBrowserScrollY.Remove(tabId);
                }
                if (!string.IsNullOrEmpty(tabId) && _browserTabs.TryGetValue(tabId, out host))
                {
                    _browserTabs.Remove(tabId);
                    bool wasIncognito = host.Incognito;
                    try { host.Controller.IsVisible = false; } catch { }
                    try { host.Controller.Close(); } catch { }
                    if (string.Equals(_activeBrowserTabId, tabId, StringComparison.Ordinal))
                    {
                        _activeBrowserTabId = null;
                    }
                    if (string.Equals(_lastShownBrowserTabId, tabId, StringComparison.Ordinal))
                    {
                        _lastShownBrowserTabId = null;
                    }
                    // When the last incognito tab closes, wipe all ephemeral incognito data cleanly.
                    if (wasIncognito && !HasAnyIncognitoTab() && _incognitoBrowserProfile != null)
                    {
                        try
                        {
                            _incognitoBrowserProfile.CookieManager.DeleteAllCookies();
                            await _incognitoBrowserProfile.ClearBrowsingDataAsync(
                                CoreWebView2BrowsingDataKinds.Cookies |
                                CoreWebView2BrowsingDataKinds.AllDomStorage |
                                CoreWebView2BrowsingDataKinds.DiskCache |
                                CoreWebView2BrowsingDataKinds.CacheStorage
                            );
                        }
                        catch { }
                        _incognitoBrowserProfile = null;
                    }
                    ApplyBrowserVisibilityAndBounds();
                }
                ResolveBridge(id, true, true);
            }
            catch (Exception ex)
            {
                ResolveBridge(id, false, ex.Message);
            }
        }

        private bool HasAnyIncognitoTab()
        {
            foreach (BrowserTabHost th in _browserTabs.Values)
            {
                if (th.Incognito) return true;
            }
            foreach (BrowserSleepingTab st in _sleepingBrowserTabs.Values)
            {
                if (st.Incognito) return true;
            }
            return false;
        }

        private void WakeBrowserHostIfSuspended(BrowserTabHost host)
        {
            if (host == null || host.Core == null) return;
            if (!string.Equals(host.SleepLevel, "light", StringComparison.Ordinal)) return;
            try
            {
                host.Core.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal;
            }
            catch { }
            try
            {
                host.Core.Resume();
            }
            catch { }
            host.SleepLevel = "awake";
        }

        private async void HandleBrowserSleepTabAsync(int id, string tabId, string level)
        {
            if (string.IsNullOrWhiteSpace(tabId))
            {
                Dictionary<string, object> bad = new Dictionary<string, object>();
                bad["ok"] = false;
                ResolveBridge(id, true, bad);
                return;
            }
            if (string.Equals(tabId, _activeBrowserTabId, StringComparison.Ordinal))
            {
                Dictionary<string, object> activeErr = new Dictionary<string, object>();
                activeErr["ok"] = false;
                ResolveBridge(id, true, activeErr);
                return;
            }
            BrowserSleepingTab existingSnap;
            if (_sleepingBrowserTabs.TryGetValue(tabId, out existingSnap))
            {
                Dictionary<string, object> already = new Dictionary<string, object>();
                already["ok"] = true;
                already["level"] = "deep";
                already["scrollY"] = existingSnap.ScrollY;
                ResolveBridge(id, true, already);
                return;
            }
            BrowserTabHost host;
            if (!_browserTabs.TryGetValue(tabId, out host) || host.Core == null)
            {
                Dictionary<string, object> missing = new Dictionary<string, object>();
                missing["ok"] = false;
                ResolveBridge(id, true, missing);
                return;
            }

            double scrollY = host.SavedScrollY;
            try
            {
                string rawY = await host.Core.ExecuteScriptAsync("Number(window.scrollY || 0)");
                double parsedY;
                if (!string.IsNullOrWhiteSpace(rawY) &&
                    double.TryParse(rawY.Trim().Trim('"'), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out parsedY) &&
                    parsedY >= 0)
                {
                    scrollY = parsedY;
                }
            }
            catch { }

            // Re-check after awaiting ExecuteScriptAsync: user may have re-focused this tab mid-flight.
            if (string.Equals(tabId, _activeBrowserTabId, StringComparison.Ordinal))
            {
                WakeBrowserHostIfSuspended(host);
                ApplyBrowserVisibilityAndBounds();
                Dictionary<string, object> refocusedErr = new Dictionary<string, object>();
                refocusedErr["ok"] = false;
                ResolveBridge(id, true, refocusedErr);
                return;
            }
            BrowserTabHost currentHost;
            if (!_browserTabs.TryGetValue(tabId, out currentHost) || !ReferenceEquals(currentHost, host))
            {
                Dictionary<string, object> staleErr = new Dictionary<string, object>();
                staleErr["ok"] = false;
                ResolveBridge(id, true, staleErr);
                return;
            }

            string currentUrl = host.LastUrl ?? "";
            string currentTitle = host.LastTitle ?? "";
            try { currentUrl = host.Core.Source ?? currentUrl; } catch { }
            try { currentTitle = host.Core.DocumentTitle ?? currentTitle; } catch { }
            host.LastUrl = currentUrl;
            host.LastTitle = currentTitle;
            host.SavedScrollY = scrollY;

            try { host.Controller.IsVisible = false; } catch { }
            host.LastVisible = false;
            if (string.Equals(_lastShownBrowserTabId, tabId, StringComparison.Ordinal))
            {
                _lastShownBrowserTabId = null;
            }

            if (string.Equals(level, "deep", StringComparison.Ordinal))
            {
                _browserTabs.Remove(tabId);
                try { host.Controller.Close(); } catch { }
                BrowserSleepingTab snap = new BrowserSleepingTab();
                snap.TabId = tabId;
                snap.Incognito = host.Incognito;
                snap.ProfileId = host.ProfileId ?? "";
                snap.ProxyServer = host.ProxyServer ?? "";
                snap.Url = currentUrl;
                snap.Title = currentTitle;
                snap.ScrollY = scrollY;
                _sleepingBrowserTabs[tabId] = snap;

                Dictionary<string, object> resDeep = new Dictionary<string, object>();
                resDeep["ok"] = true;
                resDeep["level"] = "deep";
                resDeep["scrollY"] = scrollY;
                ResolveBridge(id, true, resDeep);
                return;
            }

            // Light sleep: lower memory target + TrySuspendAsync (keeps DOM & scroll state for instant resume)
            try
            {
                host.Core.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low;
            }
            catch { }
            try
            {
                await host.Core.TrySuspendAsync();
            }
            catch (Exception ex)
            {
                LogShell("TrySuspendAsync failed [" + tabId + "]: " + ex.Message);
            }
            // Re-check after awaiting TrySuspendAsync: user may have re-focused or closed this tab mid-flight.
            BrowserTabHost afterSuspendHost;
            if (!_browserTabs.TryGetValue(tabId, out afterSuspendHost) || !ReferenceEquals(afterSuspendHost, host))
            {
                Dictionary<string, object> staleAfterErr = new Dictionary<string, object>();
                staleAfterErr["ok"] = false;
                ResolveBridge(id, true, staleAfterErr);
                return;
            }
            if (string.Equals(tabId, _activeBrowserTabId, StringComparison.Ordinal))
            {
                try { host.Core.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Normal; } catch { }
                try { host.Core.Resume(); } catch { }
                host.SleepLevel = "awake";
                ApplyBrowserVisibilityAndBounds();
                Dictionary<string, object> refocusedAfterErr = new Dictionary<string, object>();
                refocusedAfterErr["ok"] = false;
                ResolveBridge(id, true, refocusedAfterErr);
                return;
            }
            host.SleepLevel = "light";

            Dictionary<string, object> resLight = new Dictionary<string, object>();
            resLight["ok"] = true;
            resLight["level"] = "light";
            resLight["scrollY"] = scrollY;
            ResolveBridge(id, true, resLight);
        }

        private void HandleBrowserWakeTabAsync(int id, string tabId, string url, double scrollY, bool incognito)
        {
            if (string.IsNullOrWhiteSpace(tabId))
            {
                Dictionary<string, object> bad = new Dictionary<string, object>();
                bad["ok"] = false;
                ResolveBridge(id, true, bad);
                return;
            }
            BrowserTabHost host;
            if (_browserTabs.TryGetValue(tabId, out host) && host.Core != null)
            {
                bool wasLight = string.Equals(host.SleepLevel, "light", StringComparison.Ordinal);
                WakeBrowserHostIfSuspended(host);
                if (string.Equals(tabId, _activeBrowserTabId, StringComparison.Ordinal))
                {
                    ApplyBrowserVisibilityAndBounds();
                }
                Dictionary<string, object> okRes = new Dictionary<string, object>();
                okRes["ok"] = true;
                okRes["restoredFrom"] = wasLight ? "suspended" : "active";
                ResolveBridge(id, true, okRes);
                return;
            }

            BrowserSleepingTab snap;
            string targetUrl = url;
            double restoreY = scrollY;
            bool targetIncognito = incognito;
            string targetProfileId = null;
            string targetProxyServer = null;
            if (_sleepingBrowserTabs.TryGetValue(tabId, out snap))
            {
                _sleepingBrowserTabs.Remove(tabId);
                if (string.IsNullOrWhiteSpace(targetUrl)) targetUrl = snap.Url;
                if (restoreY <= 0) restoreY = snap.ScrollY;
                targetIncognito = snap.Incognito;
                targetProfileId = snap.ProfileId;
                targetProxyServer = snap.ProxyServer;
            }
            if (restoreY > 0)
            {
                _pendingBrowserScrollY[tabId] = restoreY;
            }
            if (!IsAllowedBrowserUrl(targetUrl))
            {
                Dictionary<string, object> resNoUrl = new Dictionary<string, object>();
                resNoUrl["ok"] = false;
                ResolveBridge(id, true, resNoUrl);
                return;
            }

            // Recreate WebView2 controller preserving isolated profileId & proxyServer (never leak direct host IP)
            HandleBrowserEnsureTabAsync(-1, tabId, targetUrl, targetIncognito, targetProfileId, targetProxyServer);
            Dictionary<string, object> resRecreated = new Dictionary<string, object>();
            resRecreated["ok"] = true;
            resRecreated["restoredFrom"] = "recreated";
            ResolveBridge(id, true, resRecreated);
        }

        private void DisposeAllBrowserTabs(bool wipeIncognito)
        {
            _browserVisible = false;
            _activeBrowserTabId = null;
            _lastShownBrowserTabId = null;
            _lastHostBoundsPx = Rectangle.Empty;
            _lastSecondaryHostBoundsPx = Rectangle.Empty;
            _browserPaneSlots.Clear();
            _hasLastBrowserCssBounds = false;
            _anchorMode = "none";
            _anchorClientW = 0;
            _anchorClientH = 0;
            List<BrowserTabHost> all = new List<BrowserTabHost>(_browserTabs.Values);
            _browserTabs.Clear();
            _sleepingBrowserTabs.Clear();
            _pendingBrowserScrollY.Clear();
            foreach (BrowserTabHost th in all)
            {
                try { th.Controller.IsVisible = false; } catch { }
                try { th.Controller.Close(); } catch { }
            }
            if (_extensionProfileHolderController != null)
            {
                try { _extensionProfileHolderController.IsVisible = false; } catch { }
                try { _extensionProfileHolderController.Close(); } catch { }
                _extensionProfileHolderController = null;
            }
            if (wipeIncognito && _incognitoBrowserProfile != null)
            {
                try { _incognitoBrowserProfile.CookieManager.DeleteAllCookies(); } catch { }
                _incognitoBrowserProfile = null;
            }
            try { _browserHostPanel.Visible = false; } catch { }
            try { _browserSecondaryHostPanel.Visible = false; } catch { }
        }

        private async void HandleBrowserListCookieDomainsAsync(int id, bool incognito)
        {
            try
            {
                CoreWebView2Profile profile = incognito ? _incognitoBrowserProfile : _persistentBrowserProfile;
                if (profile == null)
                {
                    ResolveBridge(id, true, new List<object>());
                    return;
                }
                IReadOnlyList<CoreWebView2Cookie> cookies = await profile.CookieManager.GetCookiesAsync("");
                Dictionary<string, int> counts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
                Dictionary<string, bool> sessionFlags = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
                foreach (CoreWebView2Cookie c in cookies)
                {
                    string domain = (c.Domain ?? "").Trim().TrimStart('.').ToLowerInvariant();
                    if (string.IsNullOrEmpty(domain)) continue;
                    int prev;
                    counts.TryGetValue(domain, out prev);
                    counts[domain] = prev + 1;
                    bool prevSess;
                    sessionFlags.TryGetValue(domain, out prevSess);
                    sessionFlags[domain] = prevSess || c.IsSession;
                }
                List<Dictionary<string, object>> result = new List<Dictionary<string, object>>();
                foreach (KeyValuePair<string, int> kv in counts)
                {
                    Dictionary<string, object> item = new Dictionary<string, object>();
                    item["domain"] = kv.Key;
                    item["cookieCount"] = kv.Value;
                    item["hasSessionCookie"] = sessionFlags[kv.Key];
                    result.Add(item);
                }
                result.Sort(delegate(Dictionary<string, object> a, Dictionary<string, object> b)
                {
                    int ca = Convert.ToInt32(a["cookieCount"]);
                    int cb = Convert.ToInt32(b["cookieCount"]);
                    if (ca != cb) return cb.CompareTo(ca);
                    return string.Compare(Convert.ToString(a["domain"]), Convert.ToString(b["domain"]), StringComparison.OrdinalIgnoreCase);
                });
                ResolveBridge(id, true, result);
            }
            catch (Exception ex)
            {
                LogShell("browserListCookieDomains failed: " + ex.Message);
                ResolveBridge(id, false, ex.Message);
            }
        }

        private async void HandleBrowserClearDomainDataAsync(int id, string rawDomain, bool incognito)
        {
            try
            {
                string target = (rawDomain ?? "").Trim().TrimStart('.').ToLowerInvariant();
                if (string.IsNullOrEmpty(target))
                {
                    ResolveBridge(id, true, 0);
                    return;
                }
                CoreWebView2Profile profile = incognito ? _incognitoBrowserProfile : _persistentBrowserProfile;
                int deleted = 0;
                if (profile != null)
                {
                    IReadOnlyList<CoreWebView2Cookie> cookies = await profile.CookieManager.GetCookiesAsync("");
                    foreach (CoreWebView2Cookie c in cookies)
                    {
                        string cd = (c.Domain ?? "").Trim().TrimStart('.').ToLowerInvariant();
                        if (string.Equals(cd, target, StringComparison.OrdinalIgnoreCase) ||
                            cd.EndsWith("." + target, StringComparison.OrdinalIgnoreCase))
                        {
                            profile.CookieManager.DeleteCookie(c);
                            deleted++;
                        }
                    }
                }
                foreach (BrowserTabHost th in _browserTabs.Values)
                {
                    if (th.Incognito != incognito) continue;
                    Uri tabUri;
                    if (Uri.TryCreate(th.Core.Source ?? "", UriKind.Absolute, out tabUri))
                    {
                        string host = tabUri.Host.ToLowerInvariant();
                        if (string.Equals(host, target, StringComparison.OrdinalIgnoreCase) ||
                            host.EndsWith("." + target, StringComparison.OrdinalIgnoreCase))
                        {
                            try { await th.Core.ExecuteScriptAsync("try{localStorage.clear();sessionStorage.clear();}catch(e){}"); } catch { }
                        }
                    }
                }
                ResolveBridge(id, true, deleted);
            }
            catch (Exception ex)
            {
                LogShell("browserClearDomainData failed: " + ex.Message);
                ResolveBridge(id, false, ex.Message);
            }
        }

        private static readonly DateTime UnixEpochUtc = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc);
        private const double MaxCookieUnixSeconds = 253370764800.0; // 9999-01-01T00:00:00Z

        private async void HandleBrowserClearAllDataAsync(int id, bool incognito)
        {
            try
            {
                CoreWebView2Profile profile = incognito ? _incognitoBrowserProfile : _persistentBrowserProfile;
                if (profile != null)
                {
                    profile.CookieManager.DeleteAllCookies();
                    await profile.ClearBrowsingDataAsync(
                        CoreWebView2BrowsingDataKinds.Cookies |
                        CoreWebView2BrowsingDataKinds.AllDomStorage |
                        CoreWebView2BrowsingDataKinds.DiskCache |
                        CoreWebView2BrowsingDataKinds.CacheStorage
                    );
                }
                ResolveBridge(id, true, true);
            }
            catch (Exception ex)
            {
                LogShell("browserClearAllData failed: " + ex.Message);
                ResolveBridge(id, false, ex.Message);
            }
        }

        private void HandleBrowserImportCookiesAsync(int id, System.Collections.IEnumerable rawCookies, bool incognito)
        {
            int imported = 0;
            int failed = 0;
            List<string> errors = new List<string>();
            try
            {
                CoreWebView2Profile profile = incognito ? _incognitoBrowserProfile : _persistentBrowserProfile;
                if (profile == null)
                {
                    Dictionary<string, object> noProfile = new Dictionary<string, object>();
                    noProfile["imported"] = 0;
                    noProfile["failed"] = 0;
                    errors.Add(incognito ? "No active incognito browser session." : "No active browser profile yet.");
                    noProfile["errors"] = errors;
                    ResolveBridge(id, true, noProfile);
                    return;
                }

                if (rawCookies != null)
                {
                    foreach (object rawObj in rawCookies)
                    {
                        Dictionary<string, object> item = rawObj as Dictionary<string, object>;
                        if (item == null)
                        {
                            failed++;
                            continue;
                        }
                        string name = GetStringArg(item, "name").Trim();
                        string value = item.ContainsKey("value") && item["value"] != null ? Convert.ToString(item["value"]) : "";
                        string domain = GetStringArg(item, "domain").Trim();
                        string path = GetStringArg(item, "path").Trim();
                        if (string.IsNullOrEmpty(path)) path = "/";
                        if (!path.StartsWith("/")) path = "/" + path;

                        if (string.IsNullOrEmpty(name) || string.IsNullOrEmpty(domain))
                        {
                            failed++;
                            if (errors.Count < 8) errors.Add("Missing name or domain");
                            continue;
                        }

                        bool hostOnly = GetBoolArg(item, "hostOnly", !domain.StartsWith("."));
                        string cleanHost = domain.TrimStart('.').ToLowerInvariant();
                        if (string.IsNullOrEmpty(cleanHost))
                        {
                            failed++;
                            if (errors.Count < 8) errors.Add("Invalid domain: " + domain);
                            continue;
                        }

                        bool secure = GetBoolArg(item, "secure", false);
                        bool httpOnly = GetBoolArg(item, "httpOnly", false);
                        string sameSiteStr = GetStringArg(item, "sameSite").Trim().ToLowerInvariant();

                        if (name.StartsWith("__Secure-", StringComparison.Ordinal))
                        {
                            secure = true;
                        }
                        if (name.StartsWith("__Host-", StringComparison.Ordinal))
                        {
                            secure = true;
                            path = "/";
                            hostOnly = true;
                        }

                        string cookieDomain = hostOnly ? cleanHost : ("." + cleanHost);
                        // CoreWebView2CookieSameSiteKind has no Unspecified value; default omitted to Lax (not None)
                        // so non-Secure cookies are never dropped by Chromium's SameSite=None+Secure rule.
                        CoreWebView2CookieSameSiteKind sameSite = CoreWebView2CookieSameSiteKind.Lax;
                        if (sameSiteStr == "none" || sameSiteStr == "norestriction")
                        {
                            sameSite = CoreWebView2CookieSameSiteKind.None;
                            secure = true;
                        }
                        else if (sameSiteStr == "strict")
                        {
                            sameSite = CoreWebView2CookieSameSiteKind.Strict;
                        }

                        try
                        {
                            CoreWebView2Cookie cookie = profile.CookieManager.CreateCookie(name, value, cookieDomain, path);
                            cookie.IsHttpOnly = httpOnly;
                            cookie.IsSecure = secure;
                            cookie.SameSite = sameSite;

                            bool isSession = GetBoolArg(item, "isSession", false);
                            bool hasExpires = item.ContainsKey("expires") && item["expires"] != null;
                            if (!isSession && hasExpires)
                            {
                                double expSec = GetDoubleArg(item, "expires", 0);
                                if (!double.IsNaN(expSec) && !double.IsInfinity(expSec) && expSec > 0)
                                {
                                    double clamped = Math.Min(Math.Max(expSec, 1.0), MaxCookieUnixSeconds);
                                    cookie.Expires = UnixEpochUtc.AddSeconds(clamped);
                                }
                            }
                            profile.CookieManager.AddOrUpdateCookie(cookie);
                            imported++;
                        }
                        catch (Exception itemEx)
                        {
                            failed++;
                            if (errors.Count < 8)
                            {
                                errors.Add(name + "@" + cookieDomain + ": " + itemEx.Message);
                            }
                        }
                    }
                }

                Dictionary<string, object> summary = new Dictionary<string, object>();
                summary["imported"] = imported;
                summary["failed"] = failed;
                if (errors.Count > 0) summary["errors"] = errors;
                ResolveBridge(id, true, summary);
            }
            catch (Exception ex)
            {
                LogShell("browserImportCookies failed: " + ex.Message);
                ResolveBridge(id, false, ex.Message);
            }
        }

        private async void HandleBrowserExportCookiesAsync(int id, string rawDomain, bool incognito)
        {
            try
            {
                CoreWebView2Profile profile = incognito ? _incognitoBrowserProfile : _persistentBrowserProfile;
                if (profile == null)
                {
                    ResolveBridge(id, true, new List<object>());
                    return;
                }
                string filter = (rawDomain ?? "").Trim().TrimStart('.').ToLowerInvariant();
                IReadOnlyList<CoreWebView2Cookie> cookies = await profile.CookieManager.GetCookiesAsync("");
                List<Dictionary<string, object>> result = new List<Dictionary<string, object>>();
                foreach (CoreWebView2Cookie c in cookies)
                {
                    string rawCd = (c.Domain ?? "").Trim();
                    string cleanCd = rawCd.TrimStart('.').ToLowerInvariant();
                    if (!string.IsNullOrEmpty(filter))
                    {
                        if (!string.Equals(cleanCd, filter, StringComparison.OrdinalIgnoreCase) &&
                            !cleanCd.EndsWith("." + filter, StringComparison.OrdinalIgnoreCase))
                        {
                            continue;
                        }
                    }
                    Dictionary<string, object> row = new Dictionary<string, object>();
                    row["name"] = c.Name ?? "";
                    row["value"] = c.Value ?? "";
                    row["domain"] = rawCd;
                    row["path"] = string.IsNullOrEmpty(c.Path) ? "/" : c.Path;
                    row["hostOnly"] = !rawCd.StartsWith(".");
                    row["secure"] = c.IsSecure;
                    row["httpOnly"] = c.IsHttpOnly;
                    row["isSession"] = c.IsSession;
                    if (c.IsSession)
                    {
                        row["expires"] = null;
                    }
                    else
                    {
                        DateTime utc = c.Expires.Kind == DateTimeKind.Utc ? c.Expires : c.Expires.ToUniversalTime();
                        double expUnix = (utc - UnixEpochUtc).TotalSeconds;
                        row["expires"] = expUnix > 0 ? (object)Math.Floor(expUnix) : null;
                    }
                    if (c.SameSite == CoreWebView2CookieSameSiteKind.None) row["sameSite"] = "none";
                    else if (c.SameSite == CoreWebView2CookieSameSiteKind.Strict) row["sameSite"] = "strict";
                    else row["sameSite"] = "lax";
                    result.Add(row);
                }
                ResolveBridge(id, true, result);
            }
            catch (Exception ex)
            {
                LogShell("browserExportCookies failed: " + ex.Message);
                ResolveBridge(id, false, ex.Message);
            }
        }

        private BrowserTabHost ResolveBrowserTabForAgent(string tabId)
        {
            BrowserTabHost host = null;
            if (!string.IsNullOrWhiteSpace(tabId) && _browserTabs.TryGetValue(tabId, out host))
            {
                return host;
            }
            if (!string.IsNullOrWhiteSpace(_activeBrowserTabId) && _browserTabs.TryGetValue(_activeBrowserTabId, out host))
            {
                return host;
            }
            foreach (KeyValuePair<string, BrowserTabHost> kv in _browserTabs)
            {
                return kv.Value;
            }
            return null;
        }

        private void HandleBrowserListTabs(int id)
        {
            List<Dictionary<string, object>> list = new List<Dictionary<string, object>>();
            foreach (KeyValuePair<string, BrowserTabHost> kv in _browserTabs)
            {
                BrowserTabHost h = kv.Value;
                if (h == null || h.Core == null) continue;
                Dictionary<string, object> row = new Dictionary<string, object>();
                row["tabId"] = h.TabId;
                row["incognito"] = h.Incognito;
                row["isActive"] = string.Equals(h.TabId, _activeBrowserTabId, StringComparison.Ordinal);
                try { row["url"] = h.Core.Source ?? h.LastUrl ?? ""; } catch { row["url"] = h.LastUrl ?? ""; }
                try { row["title"] = h.Core.DocumentTitle ?? h.LastTitle ?? ""; } catch { row["title"] = h.LastTitle ?? ""; }
                try { row["canGoBack"] = h.Core.CanGoBack; } catch { row["canGoBack"] = false; }
                try { row["canGoForward"] = h.Core.CanGoForward; } catch { row["canGoForward"] = false; }
                row["isLoading"] = h.IsLoading;
                row["muted"] = h.IsMuted;
                row["zoomFactor"] = h.ZoomFactor;
                row["sleepLevel"] = string.IsNullOrEmpty(h.SleepLevel) ? "awake" : h.SleepLevel;
                row["scrollY"] = h.SavedScrollY;
                list.Add(row);
            }
            foreach (KeyValuePair<string, BrowserSleepingTab> kv in _sleepingBrowserTabs)
            {
                BrowserSleepingTab st = kv.Value;
                if (st == null) continue;
                Dictionary<string, object> row = new Dictionary<string, object>();
                row["tabId"] = st.TabId;
                row["incognito"] = st.Incognito;
                row["isActive"] = false;
                row["url"] = st.Url ?? "";
                row["title"] = st.Title ?? "";
                row["canGoBack"] = false;
                row["canGoForward"] = false;
                row["isLoading"] = false;
                row["sleepLevel"] = "deep";
                row["scrollY"] = st.ScrollY;
                list.Add(row);
            }
            ResolveBridge(id, true, list);
        }

        private async void HandleBrowserExecScriptAsync(int id, string tabId, string script)
        {
            BrowserTabHost host = ResolveBrowserTabForAgent(tabId);
            if (host == null || host.Core == null)
            {
                ResolveBridge(id, false, "No built-in browser tab is available");
                return;
            }
            if (string.IsNullOrWhiteSpace(script))
            {
                ResolveBridge(id, false, "Script is empty");
                return;
            }
            try
            {
                string rawJson = await host.Core.ExecuteScriptAsync(script);
                object parsed = rawJson;
                try
                {
                    if (!string.IsNullOrEmpty(rawJson) && rawJson != "null")
                    {
                        parsed = _json.DeserializeObject(rawJson);
                    }
                    else if (rawJson == "null")
                    {
                        parsed = null;
                    }
                }
                catch
                {
                    parsed = rawJson;
                }
                Dictionary<string, object> res = new Dictionary<string, object>();
                res["ok"] = true;
                res["tabId"] = host.TabId;
                try { res["url"] = host.Core.Source ?? host.LastUrl ?? ""; } catch { res["url"] = host.LastUrl ?? ""; }
                try { res["title"] = host.Core.DocumentTitle ?? host.LastTitle ?? ""; } catch { res["title"] = host.LastTitle ?? ""; }
                res["result"] = parsed;
                ResolveBridge(id, true, res);
            }
            catch (Exception ex)
            {
                LogShell("browserExecScript failed: " + ex.Message);
                ResolveBridge(id, false, ex.Message);
            }
        }

        private async void HandleBrowserCaptureScreenshotAsync(int id, string tabId)
        {
            BrowserTabHost host = ResolveBrowserTabForAgent(tabId);
            if (host == null || host.Core == null)
            {
                ResolveBridge(id, false, "No built-in browser tab is available");
                return;
            }
            try
            {
                using (MemoryStream ms = new MemoryStream())
                {
                    await host.Core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, ms);
                    byte[] bytes = ms.ToArray();
                    string base64 = Convert.ToBase64String(bytes);
                    Dictionary<string, object> res = new Dictionary<string, object>();
                    res["ok"] = true;
                    res["tabId"] = host.TabId;
                    try { res["url"] = host.Core.Source ?? host.LastUrl ?? ""; } catch { res["url"] = host.LastUrl ?? ""; }
                    try { res["title"] = host.Core.DocumentTitle ?? host.LastTitle ?? ""; } catch { res["title"] = host.LastTitle ?? ""; }
                    res["mimeType"] = "image/png";
                    res["dataUrl"] = "data:image/png;base64," + base64;
                    res["byteLength"] = bytes.Length;
                    ResolveBridge(id, true, res);
                }
            }
            catch (Exception ex)
            {
                LogShell("browserCaptureScreenshot failed: " + ex.Message);
                ResolveBridge(id, false, ex.Message);
            }
        }

        private async void HandleBrowserGetLogsAsync(int id, string tabId, bool clear)
        {
            BrowserTabHost host = ResolveBrowserTabForAgent(tabId);
            if (host == null || host.Core == null)
            {
                ResolveBridge(id, false, "No built-in browser tab is available");
                return;
            }
            try
            {
                object consoleLogs = new object[0];
                try
                {
                    string js = "typeof window.__tedcubGetLogs === 'function' ? window.__tedcubGetLogs(" + (clear ? "true" : "false") + ") : []";
                    string raw = await host.Core.ExecuteScriptAsync(js);
                    if (!string.IsNullOrEmpty(raw) && raw != "null")
                    {
                        consoleLogs = _json.DeserializeObject(raw);
                    }
                }
                catch { }

                List<Dictionary<string, object>> netCopy;
                lock (host.LogLock)
                {
                    netCopy = new List<Dictionary<string, object>>(host.NetworkLogs);
                    if (clear) host.NetworkLogs.Clear();
                }

                Dictionary<string, object> res = new Dictionary<string, object>();
                res["ok"] = true;
                res["tabId"] = host.TabId;
                try { res["url"] = host.Core.Source ?? host.LastUrl ?? ""; } catch { res["url"] = host.LastUrl ?? ""; }
                try { res["title"] = host.Core.DocumentTitle ?? host.LastTitle ?? ""; } catch { res["title"] = host.LastTitle ?? ""; }
                res["console"] = consoleLogs;
                res["network"] = netCopy;
                ResolveBridge(id, true, res);
            }
            catch (Exception ex)
            {
                LogShell("browserGetLogs failed: " + ex.Message);
                ResolveBridge(id, false, ex.Message);
            }
        }

        private void EmitBrowserStateEvent(BrowserTabHost tabHost)
        {
            if (tabHost == null || tabHost.Core == null) return;
            Dictionary<string, object> detail = new Dictionary<string, object>();
            detail["type"] = "state";
            detail["tabId"] = tabHost.TabId;
            try { detail["url"] = tabHost.Core.Source ?? tabHost.LastUrl ?? ""; } catch { detail["url"] = tabHost.LastUrl ?? ""; }
            try { detail["title"] = tabHost.Core.DocumentTitle ?? tabHost.LastTitle ?? ""; } catch { detail["title"] = tabHost.LastTitle ?? ""; }
            try { detail["canGoBack"] = tabHost.Core.CanGoBack; } catch { detail["canGoBack"] = false; }
            try { detail["canGoForward"] = tabHost.Core.CanGoForward; } catch { detail["canGoForward"] = false; }
            detail["isLoading"] = tabHost.IsLoading;
            EmitBrowserEvent(detail);
        }

        private string ResolveDefaultBrowserDownloadDir()
        {
            if (!string.IsNullOrWhiteSpace(_browserDownloadDefaultDir))
            {
                try
                {
                    Directory.CreateDirectory(_browserDownloadDefaultDir);
                    return _browserDownloadDefaultDir;
                }
                catch { }
            }
            string userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            string downloads = string.IsNullOrEmpty(userProfile)
                ? Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments)
                : Path.Combine(userProfile, "Downloads");
            try { Directory.CreateDirectory(downloads); } catch { }
            return downloads;
        }

        private static string SanitizeDownloadFileName(string rawName)
        {
            string name = (rawName ?? "").Trim();
            try
            {
                if (!string.IsNullOrEmpty(name)) name = Path.GetFileName(name);
            }
            catch { }
            char[] invalid = Path.GetInvalidFileNameChars();
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < name.Length; i++)
            {
                char ch = name[i];
                if (Array.IndexOf(invalid, ch) >= 0) sb.Append('_');
                else sb.Append(ch);
            }
            string cleaned = sb.ToString().Trim().TrimEnd('.');
            if (string.IsNullOrEmpty(cleaned) || cleaned == "." || cleaned == "..")
            {
                cleaned = "download";
            }
            if (cleaned.Length > 180)
            {
                string ext = Path.GetExtension(cleaned);
                if (ext.Length > 20) ext = ext.Substring(0, 20);
                string stem = cleaned.Substring(0, Math.Max(1, 180 - ext.Length));
                cleaned = stem + ext;
            }
            return cleaned;
        }

        private static string BuildUniqueDownloadPath(string dir, string suggestedName)
        {
            string safeName = SanitizeDownloadFileName(suggestedName);
            string candidate = Path.Combine(dir, safeName);
            if (!File.Exists(candidate)) return candidate;
            string stem = Path.GetFileNameWithoutExtension(safeName);
            string ext = Path.GetExtension(safeName);
            for (int idx = 1; idx <= 999; idx++)
            {
                string alt = Path.Combine(dir, stem + " (" + idx + ")" + ext);
                if (!File.Exists(alt)) return alt;
            }
            return Path.Combine(dir, stem + " (" + Guid.NewGuid().ToString("N").Substring(0, 6) + ")" + ext);
        }

        private static long NowUnixMs()
        {
            return (long)Math.Floor((DateTime.UtcNow - UnixEpochUtc).TotalMilliseconds);
        }

        private static bool IsDangerousDownloadExtension(string fileNameOrPath)
        {
            if (string.IsNullOrWhiteSpace(fileNameOrPath)) return false;
            try
            {
                string ext = Path.GetExtension(fileNameOrPath.Trim());
                return !string.IsNullOrEmpty(ext) && DangerousDownloadExtensions.Contains(ext);
            }
            catch
            {
                return false;
            }
        }

        private Dictionary<string, object> SerializeBrowserDownload(BrowserDownloadEntry entry)
        {
            Dictionary<string, object> map = new Dictionary<string, object>();
            map["id"] = entry.Id;
            map["tabId"] = entry.TabId ?? "";
            map["url"] = entry.Url ?? "";
            map["fileName"] = entry.FileName ?? "download";
            map["savePath"] = entry.SavePath ?? "";
            map["mimeType"] = entry.MimeType ?? "";
            map["state"] = entry.State ?? "in_progress";
            map["bytesReceived"] = entry.BytesReceived;
            map["totalBytes"] = entry.TotalBytes;
            map["canResume"] = entry.CanResume;
            if (entry.IsDangerous) map["isDangerous"] = true;
            if (!string.IsNullOrEmpty(entry.DangerReason)) map["dangerReason"] = entry.DangerReason;
            if (!string.IsNullOrEmpty(entry.Error)) map["error"] = entry.Error;
            map["startedAt"] = entry.StartedAt;
            if (entry.CompletedAt > 0) map["completedAt"] = entry.CompletedAt;
            map["incognito"] = entry.Incognito;
            return map;
        }

        private void RegisterBrowserDownload(BrowserDownloadEntry entry)
        {
            _browserDownloads[entry.Id] = entry;
            _browserDownloadOrder.Remove(entry.Id);
            _browserDownloadOrder.Insert(0, entry.Id);
            while (_browserDownloadOrder.Count > MaxBrowserDownloads)
            {
                string oldestId = _browserDownloadOrder[_browserDownloadOrder.Count - 1];
                BrowserDownloadEntry oldest;
                if (_browserDownloads.TryGetValue(oldestId, out oldest) &&
                    (oldest.State == "in_progress" || oldest.State == "paused"))
                {
                    break;
                }
                _browserDownloadOrder.RemoveAt(_browserDownloadOrder.Count - 1);
                _browserDownloads.Remove(oldestId);
            }
        }

        private void EmitBrowserDownloadEvent(BrowserDownloadEntry entry, bool force)
        {
            if (entry == null) return;
            int nowTick = Environment.TickCount;
            if (!force && unchecked(nowTick - entry.LastEmitTick) < 180) return;
            entry.LastEmitTick = nowTick;

            Dictionary<string, object> detail = new Dictionary<string, object>();
            detail["type"] = "download";
            detail["tabId"] = entry.TabId ?? "";
            detail["download"] = SerializeBrowserDownload(entry);
            EmitBrowserEvent(detail);
        }

        private static void CloseDefaultDownloadDialogSafe(CoreWebView2 core)
        {
            if (core == null) return;
            try
            {
                if (core.IsDefaultDownloadDialogOpen)
                {
                    core.CloseDefaultDownloadDialog();
                }
            }
            catch { }
        }

        private void AttachWebViewDownload(BrowserTabHost tabHost, CoreWebView2DownloadStartingEventArgs ev)
        {
            try { ev.Handled = true; } catch { }
            if (tabHost != null && tabHost.Core != null) CloseDefaultDownloadDialogSafe(tabHost.Core);
            CoreWebView2DownloadOperation op = ev.DownloadOperation;
            if (op == null) return;
            string suggested = "";
            try { suggested = Path.GetFileName(ev.ResultFilePath ?? ""); } catch { }
            if (string.IsNullOrWhiteSpace(suggested))
            {
                try
                {
                    Uri u;
                    if (Uri.TryCreate(op.Uri ?? "", UriKind.Absolute, out u))
                    {
                        suggested = Path.GetFileName(Uri.UnescapeDataString(u.AbsolutePath));
                    }
                }
                catch { }
            }
            if (string.IsNullOrWhiteSpace(suggested)) suggested = "download";

            string defaultDir = ResolveDefaultBrowserDownloadDir();
            string targetPath = BuildUniqueDownloadPath(defaultDir, suggested);
            if (_browserDownloadAskWhereToSave)
            {
                CoreWebView2Deferral deferral = null;
                try { deferral = ev.GetDeferral(); } catch { }
                if (deferral != null)
                {
                    BeginInvoke((Action)delegate
                    {
                        try
                        {
                            using (SaveFileDialog dlg = new SaveFileDialog())
                            {
                                dlg.Title = "保存下载文件";
                                dlg.InitialDirectory = defaultDir;
                                dlg.FileName = SanitizeDownloadFileName(suggested);
                                dlg.RestoreDirectory = true;
                                DialogResult dr = dlg.ShowDialog(this);
                                if (dr != DialogResult.OK || string.IsNullOrWhiteSpace(dlg.FileName))
                                {
                                    ev.Cancel = true;
                                    ev.Handled = true;
                                    return;
                                }
                                targetPath = dlg.FileName;
                            }
                            FinalizeAttachWebViewDownload(tabHost, ev, op, targetPath);
                        }
                        catch (Exception ex)
                        {
                            LogShell("AskWhereToSave download dialog failed: " + ex.Message);
                            try { ev.Cancel = true; ev.Handled = true; } catch { }
                        }
                        finally
                        {
                            try { deferral.Complete(); } catch { }
                        }
                    });
                    return;
                }
                using (SaveFileDialog dlg = new SaveFileDialog())
                {
                    dlg.Title = "保存下载文件";
                    dlg.InitialDirectory = defaultDir;
                    dlg.FileName = SanitizeDownloadFileName(suggested);
                    dlg.RestoreDirectory = true;
                    DialogResult dr = dlg.ShowDialog(this);
                    if (dr != DialogResult.OK || string.IsNullOrWhiteSpace(dlg.FileName))
                    {
                        ev.Cancel = true;
                        ev.Handled = true;
                        return;
                    }
                    targetPath = dlg.FileName;
                }
            }

            FinalizeAttachWebViewDownload(tabHost, ev, op, targetPath);
        }

        private void FinalizeAttachWebViewDownload(BrowserTabHost tabHost, CoreWebView2DownloadStartingEventArgs ev, CoreWebView2DownloadOperation op, string targetPath)
        {
            string fileName = Path.GetFileName(targetPath);
            bool isRiskExt = IsDangerousDownloadExtension(fileName);
            string pendingPath = isRiskExt ? (targetPath + ".tedcub-pending") : "";

            ev.ResultFilePath = isRiskExt ? pendingPath : targetPath;
            ev.Handled = true;

            BrowserDownloadEntry entry = new BrowserDownloadEntry();
            entry.Id = "dl_" + Guid.NewGuid().ToString("N").Substring(0, 12);
            entry.TabId = tabHost != null ? (tabHost.TabId ?? "") : "";
            entry.Url = op.Uri ?? "";
            entry.SavePath = targetPath;
            entry.PendingPath = pendingPath;
            entry.FileName = fileName;
            entry.IsDangerous = isRiskExt;
            entry.DangerReason = isRiskExt ? "risk_extension" : "";
            try { entry.MimeType = op.MimeType ?? ""; } catch { }
            try { entry.TotalBytes = op.TotalBytesToReceive.HasValue ? (long)op.TotalBytesToReceive.Value : -1; } catch { entry.TotalBytes = -1; }
            try { entry.BytesReceived = op.BytesReceived; } catch { entry.BytesReceived = 0; }
            entry.State = "in_progress";
            entry.CanResume = false;
            entry.StartedAt = NowUnixMs();
            entry.Incognito = tabHost != null && tabHost.Incognito;
            entry.Operation = op;

            RegisterBrowserDownload(entry);
            EmitBrowserDownloadEvent(entry, true);

            op.BytesReceivedChanged += delegate
            {
                try
                {
                    entry.BytesReceived = op.BytesReceived;
                    entry.TotalBytes = op.TotalBytesToReceive.HasValue ? (long)op.TotalBytesToReceive.Value : -1;
                    entry.CanResume = op.CanResume;
                }
                catch { }
                EmitBrowserDownloadEvent(entry, false);
            };

            op.StateChanged += delegate
            {
                try
                {
                    entry.BytesReceived = op.BytesReceived;
                    entry.TotalBytes = op.TotalBytesToReceive.HasValue ? (long)op.TotalBytesToReceive.Value : -1;
                    entry.CanResume = op.CanResume;
                    if (op.State == CoreWebView2DownloadState.InProgress)
                    {
                        entry.State = "in_progress";
                        entry.Error = "";
                    }
                    else if (op.State == CoreWebView2DownloadState.Completed)
                    {
                        if (entry.TotalBytes > 0 && entry.BytesReceived < entry.TotalBytes)
                        {
                            entry.BytesReceived = entry.TotalBytes;
                        }
                        if (entry.IsDangerous || (!string.IsNullOrEmpty(entry.PendingPath) && File.Exists(entry.PendingPath)))
                        {
                            entry.State = "pending_confirm";
                            entry.Error = "";
                            entry.CanResume = false;
                            if (string.IsNullOrEmpty(entry.DangerReason)) entry.DangerReason = "risk_extension";
                        }
                        else
                        {
                            entry.State = "completed";
                            entry.Error = "";
                            entry.CanResume = false;
                            entry.CompletedAt = NowUnixMs();
                        }
                    }
                    else
                    {
                        CoreWebView2DownloadInterruptReason reason = op.InterruptReason;
                        if (reason == CoreWebView2DownloadInterruptReason.UserPaused)
                        {
                            entry.State = "paused";
                            entry.Error = "";
                        }
                        else if (reason == CoreWebView2DownloadInterruptReason.UserCanceled)
                        {
                            entry.State = "cancelled";
                            entry.Error = "";
                            entry.CanResume = false;
                            entry.CompletedAt = NowUnixMs();
                            if (!string.IsNullOrEmpty(entry.PendingPath) && File.Exists(entry.PendingPath))
                            {
                                try { File.Delete(entry.PendingPath); } catch { }
                            }
                        }
                        else
                        {
                            bool isSecurityInterrupt =
                                reason == CoreWebView2DownloadInterruptReason.FileMalicious ||
                                reason == CoreWebView2DownloadInterruptReason.FileSecurityCheckFailed ||
                                reason == CoreWebView2DownloadInterruptReason.FileBlockedByPolicy ||
                                reason.ToString().IndexOf("Unsafe", StringComparison.OrdinalIgnoreCase) >= 0;
                            long pendingBytes = 0;
                            if (!string.IsNullOrEmpty(entry.PendingPath) && File.Exists(entry.PendingPath))
                            {
                                try { pendingBytes = new FileInfo(entry.PendingPath).Length; } catch { }
                            }
                            long saveBytes = 0;
                            if (!string.IsNullOrEmpty(entry.SavePath) && File.Exists(entry.SavePath))
                            {
                                try { saveBytes = new FileInfo(entry.SavePath).Length; } catch { }
                            }
                            bool hasCompleteBytes = (pendingBytes > 0 && (entry.TotalBytes <= 0 || pendingBytes >= entry.TotalBytes)) ||
                                                    (saveBytes > 0 && (entry.TotalBytes <= 0 || saveBytes >= entry.TotalBytes));
                            if ((isSecurityInterrupt || entry.IsDangerous) && (hasCompleteBytes || pendingBytes > 0 || saveBytes > 0))
                            {
                                if (pendingBytes <= 0 && saveBytes > 0)
                                {
                                    string quarantinePath = entry.SavePath + ".tedcub-pending";
                                    try
                                    {
                                        if (File.Exists(quarantinePath)) File.Delete(quarantinePath);
                                        File.Move(entry.SavePath, quarantinePath);
                                        entry.PendingPath = quarantinePath;
                                    }
                                    catch { }
                                }
                                entry.IsDangerous = true;
                                if (string.IsNullOrEmpty(entry.DangerReason))
                                {
                                    entry.DangerReason = isSecurityInterrupt ? reason.ToString() : "risk_extension";
                                }
                                entry.State = "pending_confirm";
                                entry.Error = "";
                                entry.CanResume = false;
                            }
                            else
                            {
                                if (isSecurityInterrupt)
                                {
                                    entry.IsDangerous = true;
                                    entry.DangerReason = reason.ToString();
                                }
                                entry.State = "interrupted";
                                entry.Error = reason.ToString();
                                entry.CompletedAt = NowUnixMs();
                            }
                        }
                    }
                }
                catch (Exception stEx)
                {
                    entry.State = "interrupted";
                    entry.Error = stEx.Message;
                }
                EmitBrowserDownloadEvent(entry, true);
            };
        }

        private bool ControlBrowserDownload(string dlId, string action)
        {
            if (string.Equals(action, "clear", StringComparison.OrdinalIgnoreCase))
            {
                List<string> toRemove = new List<string>();
                foreach (string k in _browserDownloadOrder)
                {
                    BrowserDownloadEntry e;
                    if (_browserDownloads.TryGetValue(k, out e) &&
                        e.State != "in_progress" && e.State != "paused" && e.State != "pending_confirm")
                    {
                        toRemove.Add(k);
                    }
                }
                foreach (string k in toRemove)
                {
                    _browserDownloadOrder.Remove(k);
                    _browserDownloads.Remove(k);
                }
                return true;
            }
            if (string.Equals(action, "reveal", StringComparison.OrdinalIgnoreCase) && string.IsNullOrWhiteSpace(dlId))
            {
                string targetDir = ResolveDefaultBrowserDownloadDir();
                try
                {
                    if (!string.IsNullOrWhiteSpace(targetDir))
                    {
                        Directory.CreateDirectory(targetDir);
                        if (Directory.Exists(targetDir))
                        {
                            try
                            {
                                Process.Start(new ProcessStartInfo("explorer.exe", "\"" + targetDir + "\"") { UseShellExecute = true });
                                return true;
                            }
                            catch (Exception ex1)
                            {
                                LogShell("ControlBrowserDownload explorer.exe failed [" + targetDir + "]: " + ex1.Message);
                                Process.Start(new ProcessStartInfo { FileName = targetDir, UseShellExecute = true });
                                return true;
                            }
                        }
                    }
                    LogShell("ControlBrowserDownload open folder missing dir: " + (targetDir ?? "(null)"));
                }
                catch (Exception dirEx)
                {
                    LogShell("ControlBrowserDownload open folder failed [" + (targetDir ?? "") + "]: " + dirEx.Message);
                }
                return false;
            }
            if (string.IsNullOrWhiteSpace(dlId)) return false;
            BrowserDownloadEntry entry;
            if (!_browserDownloads.TryGetValue(dlId, out entry)) return false;

            try
            {
                switch ((action ?? "").ToLowerInvariant())
                {
                    case "pause":
                        if (entry.Operation != null && entry.State == "in_progress")
                        {
                            entry.Operation.Pause();
                            entry.State = "paused";
                            entry.CanResume = true;
                            EmitBrowserDownloadEvent(entry, true);
                            return true;
                        }
                        return false;
                    case "resume":
                        if (entry.Operation != null && entry.Operation.CanResume)
                        {
                            entry.Operation.Resume();
                            entry.State = "in_progress";
                            EmitBrowserDownloadEvent(entry, true);
                            return true;
                        }
                        return false;
                    case "cancel":
                        if (entry.Operation != null && (entry.State == "in_progress" || entry.State == "paused"))
                        {
                            entry.Operation.Cancel();
                            entry.State = "cancelled";
                            entry.CanResume = false;
                            entry.CompletedAt = NowUnixMs();
                            if (!string.IsNullOrEmpty(entry.PendingPath) && File.Exists(entry.PendingPath))
                            {
                                try { File.Delete(entry.PendingPath); } catch { }
                                entry.PendingPath = "";
                            }
                            EmitBrowserDownloadEvent(entry, true);
                            return true;
                        }
                        if (entry.DirectCts != null && !entry.DirectCts.IsCancellationRequested)
                        {
                            entry.DirectCts.Cancel();
                            return true;
                        }
                        return false;
                    case "keep":
                    {
                        string src = !string.IsNullOrEmpty(entry.PendingPath) && File.Exists(entry.PendingPath)
                            ? entry.PendingPath
                            : (File.Exists(entry.SavePath) ? entry.SavePath : "");
                        if (string.IsNullOrEmpty(src)) return false;
                        if (!string.Equals(src, entry.SavePath, StringComparison.OrdinalIgnoreCase))
                        {
                            string finalPath = entry.SavePath;
                            if (File.Exists(finalPath))
                            {
                                string dir = Path.GetDirectoryName(finalPath) ?? ResolveDefaultBrowserDownloadDir();
                                finalPath = BuildUniqueDownloadPath(dir, Path.GetFileName(finalPath));
                            }
                            File.Move(src, finalPath);
                            entry.SavePath = finalPath;
                            entry.FileName = Path.GetFileName(finalPath);
                        }
                        entry.PendingPath = "";
                        entry.State = "completed";
                        entry.Error = "";
                        entry.CanResume = false;
                        entry.CompletedAt = NowUnixMs();
                        EmitBrowserDownloadEvent(entry, true);
                        return true;
                    }
                    case "discard":
                    {
                        if (!string.IsNullOrEmpty(entry.PendingPath) && File.Exists(entry.PendingPath))
                        {
                            try { File.Delete(entry.PendingPath); } catch { }
                        }
                        if (entry.State == "pending_confirm" && !string.IsNullOrEmpty(entry.SavePath) && File.Exists(entry.SavePath))
                        {
                            try { File.Delete(entry.SavePath); } catch { }
                        }
                        entry.PendingPath = "";
                        entry.State = "cancelled";
                        entry.Error = "";
                        entry.CanResume = false;
                        entry.CompletedAt = NowUnixMs();
                        EmitBrowserDownloadEvent(entry, true);
                        return true;
                    }
                    case "open":
                        if (!string.IsNullOrWhiteSpace(entry.SavePath) && File.Exists(entry.SavePath))
                        {
                            ProcessStartInfo psi = new ProcessStartInfo();
                            psi.FileName = entry.SavePath;
                            psi.UseShellExecute = true;
                            Process.Start(psi);
                            return true;
                        }
                        return false;
                    case "reveal":
                        if (!string.IsNullOrWhiteSpace(entry.SavePath))
                        {
                            return RevealPathInExplorer(entry.SavePath);
                        }
                        return false;
                    case "remove":
                        if (entry.Operation != null && (entry.State == "in_progress" || entry.State == "paused"))
                        {
                            try { entry.Operation.Cancel(); } catch { }
                        }
                        if (entry.DirectCts != null)
                        {
                            try { entry.DirectCts.Cancel(); } catch { }
                        }
                        if (!string.IsNullOrEmpty(entry.PendingPath) && File.Exists(entry.PendingPath))
                        {
                            try { File.Delete(entry.PendingPath); } catch { }
                        }
                        _browserDownloadOrder.Remove(dlId);
                        _browserDownloads.Remove(dlId);
                        return true;
                    default:
                        return false;
                }
            }
            catch (Exception ex)
            {
                LogShell("ControlBrowserDownload failed [" + action + "]: " + ex.Message);
                return false;
            }
        }

        private async void HandleBrowserStartDownloadAsync(int id, string tabId, string url, string suggestedName, bool incognito)
        {
            if (!IsAllowedBrowserUrl(url))
            {
                Dictionary<string, object> bad = new Dictionary<string, object>();
                bad["ok"] = false;
                bad["error"] = "仅支持 http/https 下载链接";
                ResolveBridge(id, true, bad);
                return;
            }
            string cleanUrl = url.Trim();
            string name = (suggestedName ?? "").Trim();
            if (string.IsNullOrEmpty(name))
            {
                try
                {
                    Uri u = new Uri(cleanUrl);
                    name = Path.GetFileName(Uri.UnescapeDataString(u.AbsolutePath));
                }
                catch { }
            }
            if (string.IsNullOrWhiteSpace(name)) name = "download";

            string defaultDir = ResolveDefaultBrowserDownloadDir();
            string targetPath = BuildUniqueDownloadPath(defaultDir, name);
            if (_browserDownloadAskWhereToSave)
            {
                using (SaveFileDialog dlg = new SaveFileDialog())
                {
                    dlg.Title = "保存下载文件";
                    dlg.InitialDirectory = defaultDir;
                    dlg.FileName = SanitizeDownloadFileName(name);
                    dlg.RestoreDirectory = true;
                    DialogResult dr = dlg.ShowDialog(this);
                    if (dr != DialogResult.OK || string.IsNullOrWhiteSpace(dlg.FileName))
                    {
                        Dictionary<string, object> cancelled = new Dictionary<string, object>();
                        cancelled["ok"] = false;
                        cancelled["error"] = "已取消保存";
                        ResolveBridge(id, true, cancelled);
                        return;
                    }
                    targetPath = dlg.FileName;
                }
            }

            BrowserDownloadEntry entry = new BrowserDownloadEntry();
            entry.Id = "dl_" + Guid.NewGuid().ToString("N").Substring(0, 12);
            entry.TabId = tabId ?? "";
            entry.Url = cleanUrl;
            entry.SavePath = targetPath;
            entry.FileName = Path.GetFileName(targetPath);
            entry.State = "in_progress";
            entry.TotalBytes = -1;
            entry.BytesReceived = 0;
            entry.StartedAt = NowUnixMs();
            entry.Incognito = incognito;
            entry.DirectCts = new CancellationTokenSource();

            RegisterBrowserDownload(entry);
            EmitBrowserDownloadEvent(entry, true);

            Dictionary<string, object> started = new Dictionary<string, object>();
            started["ok"] = true;
            started["id"] = entry.Id;
            ResolveBridge(id, true, started);

            string tempPath = targetPath + ".tedcub-part";
            try
            {
                using (HttpClient client = new HttpClient { Timeout = Timeout.InfiniteTimeSpan })
                {
                    client.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) TedcubBrowser/1.1");
                    using (HttpResponseMessage resp = await client.GetAsync(cleanUrl, HttpCompletionOption.ResponseHeadersRead, entry.DirectCts.Token))
                    {
                        resp.EnsureSuccessStatusCode();
                        if (resp.Content.Headers.ContentType != null)
                        {
                            entry.MimeType = resp.Content.Headers.ContentType.MediaType ?? "";
                        }
                        if (resp.Content.Headers.ContentLength.HasValue)
                        {
                            entry.TotalBytes = resp.Content.Headers.ContentLength.Value;
                        }
                        // Prefer Content-Disposition filename when caller didn't explicitly supply one.
                        if (string.IsNullOrWhiteSpace(suggestedName) &&
                            resp.Content.Headers.ContentDisposition != null)
                        {
                            string cdName = resp.Content.Headers.ContentDisposition.FileNameStar;
                            if (string.IsNullOrWhiteSpace(cdName)) cdName = resp.Content.Headers.ContentDisposition.FileName;
                            if (!string.IsNullOrWhiteSpace(cdName))
                            {
                                cdName = cdName.Trim().Trim('"');
                                if (!string.IsNullOrWhiteSpace(cdName))
                                {
                                    string nextTarget = BuildUniqueDownloadPath(Path.GetDirectoryName(targetPath) ?? defaultDir, cdName);
                                    targetPath = nextTarget;
                                    tempPath = targetPath + ".tedcub-part";
                                    entry.SavePath = targetPath;
                                    entry.FileName = Path.GetFileName(targetPath);
                                }
                            }
                        }
                        EmitBrowserDownloadEvent(entry, true);

                        using (Stream input = await resp.Content.ReadAsStreamAsync())
                        using (FileStream output = new FileStream(tempPath, FileMode.Create, FileAccess.Write, FileShare.None, 81920, true))
                        {
                            byte[] buffer = new byte[81920];
                            int read;
                            while ((read = await input.ReadAsync(buffer, 0, buffer.Length, entry.DirectCts.Token)) > 0)
                            {
                                await output.WriteAsync(buffer, 0, read, entry.DirectCts.Token);
                                entry.BytesReceived += read;
                                EmitBrowserDownloadEvent(entry, false);
                            }
                            await output.FlushAsync();
                        }
                    }
                }
                bool isRiskExt = IsDangerousDownloadExtension(Path.GetFileName(targetPath));
                if (isRiskExt)
                {
                    string pendingPath = targetPath + ".tedcub-pending";
                    if (File.Exists(pendingPath)) File.Delete(pendingPath);
                    File.Move(tempPath, pendingPath);
                    entry.PendingPath = pendingPath;
                    entry.IsDangerous = true;
                    entry.DangerReason = "risk_extension";
                    entry.State = "pending_confirm";
                    entry.Error = "";
                    EmitBrowserDownloadEvent(entry, true);
                }
                else
                {
                    if (File.Exists(targetPath)) File.Delete(targetPath);
                    File.Move(tempPath, targetPath);
                    entry.State = "completed";
                    entry.Error = "";
                    entry.CompletedAt = NowUnixMs();
                    EmitBrowserDownloadEvent(entry, true);
                }
            }
            catch (OperationCanceledException)
            {
                try { if (File.Exists(tempPath)) File.Delete(tempPath); } catch { }
                entry.State = "cancelled";
                entry.Error = "";
                entry.CompletedAt = NowUnixMs();
                EmitBrowserDownloadEvent(entry, true);
            }
            catch (Exception ex)
            {
                try { if (File.Exists(tempPath)) File.Delete(tempPath); } catch { }
                entry.State = "interrupted";
                entry.Error = ex.Message;
                entry.CompletedAt = NowUnixMs();
                EmitBrowserDownloadEvent(entry, true);
            }
            finally
            {
                if (entry.DirectCts != null)
                {
                    entry.DirectCts.Dispose();
                    entry.DirectCts = null;
                }
            }
        }

        private async void HandleBrowserNewWindowWithCtrlCheckAsync(BrowserTabHost tabHost, string target, CoreWebView2Deferral deferral)
        {
            bool fromCtrl = false;
            try
            {
                if (tabHost != null && tabHost.Core != null)
                {
                    string probeJs = "(function(){ var c = window.__tedcubLastCtrlClick; if (!c || (Date.now() - c.ts) > 1500) return false; window.__tedcubLastCtrlClick = null; return true; })()";
                    Task<string> scriptTask = tabHost.Core.ExecuteScriptAsync(probeJs);
                    Task completed = await Task.WhenAny(scriptTask, Task.Delay(80));
                    if (completed == scriptTask && !scriptTask.IsFaulted && !scriptTask.IsCanceled &&
                        string.Equals(scriptTask.Result, "true", StringComparison.OrdinalIgnoreCase))
                    {
                        fromCtrl = true;
                    }
                }
            }
            catch { }
            finally
            {
                if (deferral != null)
                {
                    try { deferral.Complete(); } catch { }
                }
            }
            if (tabHost == null || _isClosing) return;
            Dictionary<string, object> nt = new Dictionary<string, object>();
            nt["type"] = "new-tab";
            nt["tabId"] = tabHost.TabId;
            nt["url"] = target;
            nt["fromCtrlClick"] = fromCtrl;
            EmitBrowserEvent(nt);
        }

        private bool SetBrowserTabMuted(string tabId, bool muted)
        {
            BrowserTabHost host;
            if (string.IsNullOrWhiteSpace(tabId) || !_browserTabs.TryGetValue(tabId, out host)) return false;
            try
            {
                host.IsMuted = muted;
                host.Core.IsMuted = muted;
                return true;
            }
            catch (Exception ex)
            {
                LogShell("SetBrowserTabMuted failed: " + ex.Message);
                return false;
            }
        }

        private bool SetBrowserTabZoom(string tabId, double zoomFactor)
        {
            BrowserTabHost host;
            if (string.IsNullOrWhiteSpace(tabId) || !_browserTabs.TryGetValue(tabId, out host)) return false;
            try
            {
                double clamped = Math.Max(0.5, Math.Min(2.0, zoomFactor));
                host.ZoomFactor = clamped;
                host.Controller.ZoomFactor = clamped;
                return true;
            }
            catch (Exception ex)
            {
                LogShell("SetBrowserTabZoom failed: " + ex.Message);
                return false;
            }
        }

        private async Task<CoreWebView2Profile> EnsurePersistentBrowserProfileAsync()
        {
            if (_persistentBrowserProfile != null) return _persistentBrowserProfile;
            foreach (BrowserTabHost th in _browserTabs.Values)
            {
                if (!th.Incognito && th.Core != null)
                {
                    try
                    {
                        _persistentBrowserProfile = th.Core.Profile;
                        if (_persistentBrowserProfile != null) return _persistentBrowserProfile;
                    }
                    catch { }
                }
            }
            CoreWebView2Environment env = await EnsureBrowserEnvironmentAsync();
            if (!_browserHostPanel.IsHandleCreated)
            {
                _browserHostPanel.CreateControl();
            }
            CoreWebView2Controller controller = null;
            bool needFallbackCtrl = false;
            try
            {
                CoreWebView2ControllerOptions opts = env.CreateCoreWebView2ControllerOptions();
                opts.IsInPrivateModeEnabled = false;
                opts.ProfileName = "tedcub-browser";
                controller = await env.CreateCoreWebView2ControllerAsync(_browserHostPanel.Handle, opts);
            }
            catch
            {
                needFallbackCtrl = true;
            }
            if (needFallbackCtrl)
            {
                controller = await env.CreateCoreWebView2ControllerAsync(_browserHostPanel.Handle);
            }
            controller.IsVisible = false;
            controller.Bounds = new Rectangle(0, 0, 0, 0);
            _extensionProfileHolderController = controller;
            _persistentBrowserProfile = controller.CoreWebView2.Profile;
            return _persistentBrowserProfile;
        }

        private Dictionary<string, object> BuildExtensionInfoDict(CoreWebView2BrowserExtension ext, BrowserExtensionMeta meta)
        {
            Dictionary<string, object> item = new Dictionary<string, object>();
            item["id"] = ext.Id ?? "";
            item["name"] = ext.Name ?? "";
            item["enabled"] = ext.IsEnabled;
            if (meta != null)
            {
                if (!string.IsNullOrEmpty(meta.Version)) item["version"] = meta.Version;
                if (!string.IsNullOrEmpty(meta.InstallPath)) item["installPath"] = meta.InstallPath;
                if (!string.IsNullOrEmpty(meta.Source)) item["source"] = meta.Source;
                if (!string.IsNullOrEmpty(meta.StoreId)) item["storeId"] = meta.StoreId;
                if (!string.IsNullOrEmpty(meta.Description)) item["description"] = meta.Description;
                if (!string.IsNullOrEmpty(meta.HomepageUrl)) item["homepageUrl"] = meta.HomepageUrl;
            }
            return item;
        }

        private BrowserExtensionMeta ReadManifestMeta(string unpackedPath, string extId, string source, string storeId)
        {
            BrowserExtensionMeta meta = new BrowserExtensionMeta();
            meta.Id = extId ?? "";
            meta.InstallPath = unpackedPath ?? "";
            meta.Source = source ?? "";
            meta.StoreId = storeId ?? "";
            try
            {
                string manifestPath = Path.Combine(unpackedPath, "manifest.json");
                if (File.Exists(manifestPath))
                {
                    string raw = File.ReadAllText(manifestPath, Encoding.UTF8);
                    Dictionary<string, object> parsed = _json.Deserialize<Dictionary<string, object>>(raw);
                    if (parsed != null)
                    {
                        meta.Version = GetStringArg(parsed, "version");
                        meta.Description = GetStringArg(parsed, "description");
                        meta.HomepageUrl = GetStringArg(parsed, "homepage_url");
                    }
                }
            }
            catch { }
            return meta;
        }

        private async void HandleBrowserListExtensionsAsync(int id)
        {
            try
            {
                CoreWebView2Profile profile = await EnsurePersistentBrowserProfileAsync();
                if (profile == null)
                {
                    ResolveBridge(id, true, new List<object>());
                    return;
                }
                IReadOnlyList<CoreWebView2BrowserExtension> exts = await profile.GetBrowserExtensionsAsync();
                List<Dictionary<string, object>> result = new List<Dictionary<string, object>>();
                foreach (CoreWebView2BrowserExtension ext in exts)
                {
                    BrowserExtensionMeta meta = null;
                    if (!string.IsNullOrEmpty(ext.Id))
                    {
                        _browserExtensionMeta.TryGetValue(ext.Id, out meta);
                    }
                    result.Add(BuildExtensionInfoDict(ext, meta));
                }
                ResolveBridge(id, true, result);
            }
            catch (Exception ex)
            {
                LogShell("HandleBrowserListExtensionsAsync failed: " + ex.Message);
                ResolveBridge(id, true, new List<object>());
            }
        }

        private async void HandleBrowserInstallExtensionAsync(int id, string unpackedPath, string source, string storeId)
        {
            Dictionary<string, object> resp = new Dictionary<string, object>();
            try
            {
                string cleanPath = (unpackedPath ?? "").Trim();
                if (string.IsNullOrEmpty(cleanPath) || !Directory.Exists(cleanPath))
                {
                    resp["ok"] = false;
                    resp["error"] = "扩展目录不存在: " + cleanPath;
                    ResolveBridge(id, true, resp);
                    return;
                }
                CoreWebView2Profile profile = await EnsurePersistentBrowserProfileAsync();
                if (profile == null)
                {
                    resp["ok"] = false;
                    resp["error"] = "WebView2 浏览器配置文件未就绪";
                    ResolveBridge(id, true, resp);
                    return;
                }
                CoreWebView2BrowserExtension ext = await profile.AddBrowserExtensionAsync(cleanPath);
                BrowserExtensionMeta meta = ReadManifestMeta(cleanPath, ext.Id, source, storeId);
                if (!string.IsNullOrEmpty(ext.Id))
                {
                    _browserExtensionMeta[ext.Id] = meta;
                }
                resp["ok"] = true;
                resp["extension"] = BuildExtensionInfoDict(ext, meta);
                ResolveBridge(id, true, resp);
            }
            catch (Exception ex)
            {
                LogShell("HandleBrowserInstallExtensionAsync failed: " + ex.Message);
                resp["ok"] = false;
                resp["error"] = ex.Message;
                ResolveBridge(id, true, resp);
            }
        }

        private async void HandleBrowserSetExtensionEnabledAsync(int id, string extId, bool enabled)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(extId))
                {
                    ResolveBridge(id, true, false);
                    return;
                }
                CoreWebView2Profile profile = await EnsurePersistentBrowserProfileAsync();
                if (profile == null)
                {
                    ResolveBridge(id, true, false);
                    return;
                }
                IReadOnlyList<CoreWebView2BrowserExtension> exts = await profile.GetBrowserExtensionsAsync();
                foreach (CoreWebView2BrowserExtension ext in exts)
                {
                    if (string.Equals(ext.Id, extId, StringComparison.OrdinalIgnoreCase))
                    {
                        await ext.EnableAsync(enabled);
                        ResolveBridge(id, true, true);
                        return;
                    }
                }
                ResolveBridge(id, true, false);
            }
            catch (Exception ex)
            {
                LogShell("HandleBrowserSetExtensionEnabledAsync failed: " + ex.Message);
                ResolveBridge(id, true, false);
            }
        }

        private async void HandleBrowserRemoveExtensionAsync(int id, string extId)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(extId))
                {
                    ResolveBridge(id, true, false);
                    return;
                }
                CoreWebView2Profile profile = await EnsurePersistentBrowserProfileAsync();
                if (profile == null)
                {
                    ResolveBridge(id, true, false);
                    return;
                }
                IReadOnlyList<CoreWebView2BrowserExtension> exts = await profile.GetBrowserExtensionsAsync();
                foreach (CoreWebView2BrowserExtension ext in exts)
                {
                    if (string.Equals(ext.Id, extId, StringComparison.OrdinalIgnoreCase))
                    {
                        await ext.RemoveAsync();
                        _browserExtensionMeta.Remove(extId);
                        ResolveBridge(id, true, true);
                        return;
                    }
                }
                ResolveBridge(id, true, false);
            }
            catch (Exception ex)
            {
                LogShell("HandleBrowserRemoveExtensionAsync failed: " + ex.Message);
                ResolveBridge(id, true, false);
            }
        }

        private void EmitBrowserEvent(Dictionary<string, object> detail)
        {
            if (_isClosing || _webView.CoreWebView2 == null) return;
            try
            {
                string json = _json.Serialize(detail);
                _webView.CoreWebView2.ExecuteScriptAsync(
                    "window.dispatchEvent(new CustomEvent('tedcub:native-browser-event', { detail: " + json + " }));"
                );
            }
            catch { }
        }

        private static string ExtractHostSafe(string rawUrl)
        {
            if (string.IsNullOrWhiteSpace(rawUrl)) return "";
            try
            {
                Uri uri;
                if (Uri.TryCreate(rawUrl.Trim(), UriKind.Absolute, out uri))
                {
                    return (uri.Host ?? "").ToLowerInvariant();
                }
            }
            catch { }
            return "";
        }

        private static bool HostMatchesHashSet(string host, HashSet<string> set)
        {
            if (string.IsNullOrEmpty(host) || set == null || set.Count == 0) return false;
            if (set.Contains(host)) return true;
            int idx = host.IndexOf('.');
            while (idx >= 0 && idx + 1 < host.Length)
            {
                string parent = host.Substring(idx + 1);
                if (set.Contains(parent)) return true;
                idx = host.IndexOf('.', idx + 1);
            }
            return false;
        }

        private static string MapPermissionKindKey(CoreWebView2PermissionKind kind)
        {
            switch (kind)
            {
                case CoreWebView2PermissionKind.Camera: return "camera";
                case CoreWebView2PermissionKind.Microphone: return "microphone";
                case CoreWebView2PermissionKind.Geolocation: return "geolocation";
                case CoreWebView2PermissionKind.Notifications: return "notifications";
                case CoreWebView2PermissionKind.ClipboardRead: return "clipboard";
                default: return "";
            }
        }

        private void HandleBrowserSetAdblockRules(int id, Dictionary<string, object> args)
        {
            try
            {
                _adblockEnabled = GetBoolArg(args, "enabled", true);
                _adblockDomains.Clear();
                _adblockAllowSites.Clear();
                object domainsObj;
                if (args != null && args.TryGetValue("blockDomains", out domainsObj) && domainsObj is System.Collections.IEnumerable)
                {
                    foreach (object item in (System.Collections.IEnumerable)domainsObj)
                    {
                        string d = item != null ? item.ToString().Trim().ToLowerInvariant() : "";
                        if (!string.IsNullOrEmpty(d)) _adblockDomains.Add(d);
                    }
                }
                object allowObj;
                if (args != null && args.TryGetValue("allowSites", out allowObj) && allowObj is System.Collections.IEnumerable)
                {
                    foreach (object item in (System.Collections.IEnumerable)allowObj)
                    {
                        string d = item != null ? item.ToString().Trim().ToLowerInvariant() : "";
                        if (!string.IsNullOrEmpty(d)) _adblockAllowSites.Add(d);
                    }
                }
                ResolveBridge(id, true, true);
            }
            catch (Exception ex)
            {
                ResolveBridge(id, false, ex.Message);
            }
        }

        private void HandleBrowserSetSitePolicies(int id, Dictionary<string, object> args)
        {
            try
            {
                _sitePolicies.Clear();
                object polObj;
                if (args != null && args.TryGetValue("policies", out polObj) && polObj is Dictionary<string, object>)
                {
                    Dictionary<string, object> map = (Dictionary<string, object>)polObj;
                    foreach (KeyValuePair<string, object> kv in map)
                    {
                        Dictionary<string, object> inner = kv.Value as Dictionary<string, object>;
                        if (inner == null) continue;
                        Dictionary<string, string> clean = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                        foreach (KeyValuePair<string, object> pkv in inner)
                        {
                            if (pkv.Value != null) clean[pkv.Key] = pkv.Value.ToString();
                        }
                        _sitePolicies[kv.Key.Trim().ToLowerInvariant()] = clean;
                    }
                }
                ResolveBridge(id, true, true);
            }
            catch (Exception ex)
            {
                ResolveBridge(id, false, ex.Message);
            }
        }

        private async void HandleBrowserPrintToPdfAsync(int id, string tabId, string requestedPath)
        {
            BrowserTabHost host = ResolveBrowserTabForAgent(tabId);
            if (host == null || host.Core == null)
            {
                ResolveBridge(id, false, "No active browser tab");
                return;
            }
            try
            {
                string outPath = requestedPath;
                if (string.IsNullOrWhiteSpace(outPath))
                {
                    string dlDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
                    Directory.CreateDirectory(dlDir);
                    string stamp = DateTime.Now.ToString("yyyyMMdd-HHmmss");
                    outPath = Path.Combine(dlDir, "tedcub-page-" + stamp + ".pdf");
                }
                bool ok = await host.Core.PrintToPdfAsync(outPath, null);
                Dictionary<string, object> res = new Dictionary<string, object>();
                res["ok"] = ok;
                res["filePath"] = outPath;
                ResolveBridge(id, ok, res);
            }
            catch (Exception ex)
            {
                ResolveBridge(id, false, ex.Message);
            }
        }

        private static bool RevealPathInExplorer(string targetPath)
        {
            if (string.IsNullOrWhiteSpace(targetPath)) return false;
            try
            {
                string full = Path.GetFullPath(targetPath.Trim());
                if (Directory.Exists(full))
                {
                    Process.Start("explorer.exe", "\"" + full + "\"");
                    return true;
                }
                if (File.Exists(full))
                {
                    Process.Start("explorer.exe", "/select,\"" + full + "\"");
                    return true;
                }
                string parent = Path.GetDirectoryName(full);
                if (!string.IsNullOrEmpty(parent) && Directory.Exists(parent))
                {
                    Process.Start("explorer.exe", "\"" + parent + "\"");
                    return true;
                }
                return false;
            }
            catch
            {
                return false;
            }
        }

        private static bool IsImageExt(string ext)
        {
            foreach (string e in ImageExtensions)
            {
                if (string.Equals(e, ext, StringComparison.OrdinalIgnoreCase)) return true;
            }
            return false;
        }

        private static string InferMimeType(string ext, bool isDir)
        {
            if (isDir) return "inode/directory";
            switch (ext.ToLowerInvariant())
            {
                case "png": return "image/png";
                case "jpg":
                case "jpeg": return "image/jpeg";
                case "gif": return "image/gif";
                case "webp": return "image/webp";
                case "bmp": return "image/bmp";
                case "ico": return "image/x-icon";
                case "svg": return "image/svg+xml";
                case "pdf": return "application/pdf";
                case "md":
                case "markdown": return "text/markdown";
                case "txt":
                case "log": return "text/plain";
                case "json": return "application/json";
                case "mp4": return "video/mp4";
                case "mov": return "video/quicktime";
                case "mp3": return "audio/mpeg";
                case "m4a": return "audio/mp4";
                case "wav": return "audio/wav";
                default: return "application/octet-stream";
            }
        }

        private static List<Dictionary<string, object>> BuildLocalPathItems(IEnumerable<string> rawPaths, int limit)
        {
            List<Dictionary<string, object>> items = new List<Dictionary<string, object>>();
            HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (string raw in rawPaths)
            {
                if (string.IsNullOrWhiteSpace(raw)) continue;
                string full;
                try { full = Path.GetFullPath(raw.Trim()); }
                catch { continue; }

                if (seen.Contains(full)) continue;
                bool isDir = Directory.Exists(full);
                bool isFile = !isDir && File.Exists(full);
                if (!isDir && !isFile) continue;

                seen.Add(full);
                string ext = isDir ? "" : Path.GetExtension(full).TrimStart('.').ToLowerInvariant();
                string kind = isDir ? "folder" : (IsImageExt(ext) ? "image" : "file");
                long size = 0;
                if (isFile)
                {
                    try { size = new FileInfo(full).Length; } catch { size = 0; }
                }
                string name = Path.GetFileName(full.TrimEnd('\\', '/'));
                if (string.IsNullOrEmpty(name)) name = full;

                Dictionary<string, object> item = new Dictionary<string, object>();
                item["path"] = full;
                item["name"] = name;
                item["kind"] = kind;
                item["size"] = size;
                item["mimeType"] = InferMimeType(ext, isDir);
                items.Add(item);

                if (items.Count >= limit) break;
            }
            return items;
        }

        private void OnFormClosing(object sender, FormClosingEventArgs e)
        {
            if (!_forceExitFromTray && e.CloseReason == CloseReason.UserClosing && _trayIcon != null && _trayIcon.Visible)
            {
                e.Cancel = true;
                Hide();
                _trayIcon.ShowBalloonTip(2500, "Tedcub 已最小化到托盘", "后台服务仍在运行，双击托盘图标可随时恢复窗口。", ToolTipIcon.Info);
                return;
            }
            _isClosing = true;
            try { NativeMethods.UnregisterHotKey(Handle, HOTKEY_SUMMON_ID); } catch { }
            if (_trayIcon != null)
            {
                _trayIcon.Visible = false;
                _trayIcon.Dispose();
                _trayIcon = null;
            }
            SystemEvents.UserPreferenceChanged -= OnSystemPreferenceChanged;
            DisposeAllBrowserTabs(true);
            TerminateSpawnedServer();
        }

        private void TerminateSpawnedServer()
        {
            Process proc = _spawnedServer;
            _spawnedServer = null;
            if (_serverJobHandle != IntPtr.Zero)
            {
                try { NativeMethods.CloseHandle(_serverJobHandle); } catch { }
                _serverJobHandle = IntPtr.Zero;
            }
            if (proc == null) return;
            try
            {
                if (!proc.HasExited)
                {
                    ProcessStartInfo psi = new ProcessStartInfo("taskkill", "/PID " + proc.Id + " /T /F");
                    psi.CreateNoWindow = true;
                    psi.UseShellExecute = false;
                    using (Process tk = Process.Start(psi))
                    {
                        if (tk != null) tk.WaitForExit(3000);
                    }
                }
            }
            catch
            {
                try { if (!proc.HasExited) proc.Kill(); } catch { }
            }
            finally
            {
                try { proc.Dispose(); } catch { }
            }
        }
    }

    internal static class Program
    {
        private const string AppVersion = "__TEDCUB_VERSION__";
        private const string AppBuild = "__TEDCUB_BUILD__";

        [STAThread]
        private static void Main()
        {
            NativeMethods.EnableDpiAwareness();
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new TedcubMainForm(AppVersion, AppBuild));
        }
    }
}
