import ApplicationServices
import Cocoa
import CryptoKit
import Network
import WebKit

// MARK: - Layer 4: Native macOS Thin Desktop Shell for Tedcub
// Owns native AppKit window, macOS TCC permission checks, NSOpenPanel folder picker,
// System Settings deep-links, and automatic local Core server attach/spawn.

// Native WKWebView subclass that strips browser-only menu items (Reload, Inspect Element, etc.)
// while preserving native macOS Copy/Paste/Cut/Look Up for selected text and editable inputs.
final class TedcubWebView: WKWebView {
    private static let blockedMenuIdentifiers: Set<String> = [
        "WKMenuItemIdentifierReload",
        "WKMenuItemIdentifierInspectElement",
        "WKMenuItemIdentifierOpenLinkInNewWindow",
        "WKMenuItemIdentifierDownloadLinkedFile",
        "WKMenuItemIdentifierOpenFrameInNewWindow",
        "WKMenuItemIdentifierOpenImageInNewWindow",
        "WKMenuItemIdentifierOpenMediaInNewWindow",
        "WKMenuItemIdentifierGoBack",
        "WKMenuItemIdentifierGoForward",
    ]

    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
        super.willOpenMenu(menu, with: event)
        for item in menu.items {
            if let id = item.identifier?.rawValue,
               TedcubWebView.blockedMenuIdentifiers.contains(id) {
                menu.removeItem(item)
            }
        }
        // Clean up leading/trailing/consecutive separators after pruning
        while let first = menu.items.first, first.isSeparatorItem {
            menu.removeItem(first)
        }
        while let last = menu.items.last, last.isSeparatorItem {
            menu.removeItem(last)
        }
        var idx = menu.items.count - 1
        while idx > 0 {
            if menu.items[idx].isSeparatorItem && menu.items[idx - 1].isSeparatorItem {
                menu.removeItem(at: idx)
            }
            idx -= 1
        }
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let baseMods = event.modifierFlags
            .intersection(.deviceIndependentFlagsMask)
            .subtracting([.numericPad, .function, .capsLock])
        if baseMods == [.command] || baseMods == [.command, .shift] {
            let chars = event.charactersIgnoringModifiers ?? ""
            if chars == "=" || chars == "+" {
                evaluateJavaScript(
                    "window.dispatchEvent(new CustomEvent('tedcub:font-scale', { detail: { action: 'increase' } }));",
                    completionHandler: nil
                )
                return true
            }
        }
        return super.performKeyEquivalent(with: event)
    }

    private static let imageExtensions: Set<String> = [
        "png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "avif", "heic", "heif", "tiff", "tif",
    ]

    private static func inferMimeType(ext: String, isDirectory: Bool) -> String {
        if isDirectory { return "inode/directory" }
        switch ext.lowercased() {
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "gif": return "image/gif"
        case "webp": return "image/webp"
        case "bmp": return "image/bmp"
        case "ico": return "image/x-icon"
        case "avif": return "image/avif"
        case "heic": return "image/heic"
        case "heif": return "image/heif"
        case "svg": return "image/svg+xml"
        case "pdf": return "application/pdf"
        case "md", "markdown": return "text/markdown"
        case "txt", "log": return "text/plain"
        case "json": return "application/json"
        case "mp4": return "video/mp4"
        case "mov": return "video/quicktime"
        case "mp3": return "audio/mpeg"
        case "m4a": return "audio/mp4"
        case "wav": return "audio/wav"
        default: return "application/octet-stream"
        }
    }

    static func buildLocalPathItems(from urls: [URL], limit: Int = 12) -> [[String: Any]] {
        let fm = FileManager.default
        var items: [[String: Any]] = []
        var seen = Set<String>()
        for url in urls {
            guard url.isFileURL else { continue }
            let resolved = url.standardizedFileURL.resolvingSymlinksInPath().path
            if resolved.isEmpty || seen.contains(resolved) { continue }
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: resolved, isDirectory: &isDir) else { continue }
            seen.insert(resolved)
            let ext = URL(fileURLWithPath: resolved).pathExtension.lowercased()
            let kind: String
            if isDir.boolValue {
                kind = "folder"
            } else if imageExtensions.contains(ext) {
                kind = "image"
            } else {
                kind = "file"
            }
            let sizeBytes: Int = {
                if isDir.boolValue { return 0 }
                let vals = try? URL(fileURLWithPath: resolved).resourceValues(forKeys: [.fileSizeKey])
                return vals?.fileSize ?? 0
            }()
            let name = URL(fileURLWithPath: resolved).lastPathComponent
            items.append([
                "path": resolved,
                "name": name.isEmpty ? resolved : name,
                "kind": kind,
                "size": sizeBytes,
                "mimeType": inferMimeType(ext: ext, isDirectory: isDir.boolValue),
            ])
            if items.count >= limit { break }
        }
        return items
    }

    private static func extractDroppedFileURLs(from sender: NSDraggingInfo) -> [URL] {
        let pb = sender.draggingPasteboard
        if let urls = pb.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL],
           !urls.isEmpty {
            return urls
        }
        return []
    }

    private func emitDragState(_ active: Bool) {
        evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('tedcub:native-drag-state', { detail: { active: \(active ? "true" : "false") } }));",
            completionHandler: nil
        )
    }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        if !Self.extractDroppedFileURLs(from: sender).isEmpty {
            emitDragState(true)
            return .copy
        }
        return super.draggingEntered(sender)
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        if !Self.extractDroppedFileURLs(from: sender).isEmpty {
            return .copy
        }
        return super.draggingUpdated(sender)
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        emitDragState(false)
        super.draggingExited(sender)
    }

    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if !Self.extractDroppedFileURLs(from: sender).isEmpty {
            return true
        }
        return super.prepareForDragOperation(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        emitDragState(false)
        let urls = Self.extractDroppedFileURLs(from: sender)
        let items = Self.buildLocalPathItems(from: urls)
        guard !items.isEmpty else {
            return super.performDragOperation(sender)
        }
        if let data = try? JSONSerialization.data(withJSONObject: ["items": items], options: []),
           let json = String(data: data, encoding: .utf8) {
            evaluateJavaScript(
                "window.dispatchEvent(new CustomEvent('tedcub:native-file-drop', { detail: \(json) }));",
                completionHandler: nil
            )
        }
        return true
    }
}

final class BrowserTabWebView: WKWebView {
    var onFocus: (() -> Void)?
    var onZoomShortcut: ((String) -> Void)?

    override func becomeFirstResponder() -> Bool {
        let ok = super.becomeFirstResponder()
        if ok {
            onFocus?()
        }
        return ok
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        let baseMods = event.modifierFlags
            .intersection(.deviceIndependentFlagsMask)
            .subtracting([.numericPad, .function, .capsLock])
        if baseMods == [.command] || baseMods == [.command, .shift] {
            let chars = event.charactersIgnoringModifiers ?? ""
            if chars == "=" || chars == "+" {
                onZoomShortcut?("in")
                return true
            }
            if chars == "-" {
                onZoomShortcut?("out")
                return true
            }
            if chars == "0" {
                onZoomShortcut?("reset")
                return true
            }
        }
        return super.performKeyEquivalent(with: event)
    }
}

final class BrowserTabDelegate: NSObject, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    weak var owner: TedcubAppDelegate?
    let tabId: String

    init(owner: TedcubAppDelegate, tabId: String) {
        self.owner = owner
        self.tabId = tabId
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        owner?.emitNativeBrowserState(tabId: tabId, webView: webView, isLoading: true)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        owner?.reapplyBrowserTabMuteIfNeeded(tabId: tabId, webView: webView)
        owner?.emitNativeBrowserState(tabId: tabId, webView: webView, isLoading: true)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        owner?.restorePendingBrowserScrollY(tabId: tabId, webView: webView)
        owner?.reapplyBrowserTabMuteIfNeeded(tabId: tabId, webView: webView)
        owner?.emitNativeBrowserState(tabId: tabId, webView: webView, isLoading: false)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        let nsErr = error as NSError
        owner?.emitNativeBrowserState(tabId: tabId, webView: webView, isLoading: false)
        if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled { return }
        owner?.emitNativeBrowserError(tabId: tabId, url: webView.url?.absoluteString ?? "", message: error.localizedDescription)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let nsErr = error as NSError
        owner?.emitNativeBrowserState(tabId: tabId, webView: webView, isLoading: false)
        if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled { return }
        owner?.emitNativeBrowserError(tabId: tabId, url: webView.url?.absoluteString ?? "", message: error.localizedDescription)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if let targetURL = navigationAction.request.url,
           let scheme = targetURL.scheme?.lowercased(),
           (scheme == "http" || scheme == "https") {
            let hasCmd = navigationAction.modifierFlags.contains(.command)
            let isLinkOrNewTarget = navigationAction.navigationType == .linkActivated || navigationAction.targetFrame == nil
            if hasCmd && isLinkOrNewTarget {
                decisionHandler(.cancel)
                owner?.emitNativeBrowserNewTab(tabId: tabId, url: targetURL.absoluteString, fromCtrlClick: true)
                return
            }
        }
        decisionHandler(.allow)
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationResponse: WKNavigationResponse,
        decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void
    ) {
        if !navigationResponse.canShowMIMEType {
            decisionHandler(.download)
            return
        }
        if let http = navigationResponse.response as? HTTPURLResponse,
           let cd = http.value(forHTTPHeaderField: "Content-Disposition"),
           cd.lowercased().contains("attachment") {
            decisionHandler(.download)
            return
        }
        decisionHandler(.allow)
    }

    func webView(
        _ webView: WKWebView,
        navigationAction: WKNavigationAction,
        didBecome download: WKDownload
    ) {
        download.delegate = self
        owner?.registerWKDownload(tabId: tabId, download: download)
    }

    func webView(
        _ webView: WKWebView,
        navigationResponse: WKNavigationResponse,
        didBecome download: WKDownload
    ) {
        download.delegate = self
        owner?.registerWKDownload(tabId: tabId, download: download)
    }

    func download(
        _ download: WKDownload,
        decideDestinationUsing response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        guard let owner = owner else {
            completionHandler(nil)
            return
        }
        owner.decideWKDownloadDestination(
            tabId: tabId,
            download: download,
            response: response,
            suggestedFilename: suggestedFilename,
            completionHandler: completionHandler
        )
    }

    func downloadDidFinish(_ download: WKDownload) {
        owner?.finishWKDownload(download)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        owner?.failWKDownload(download, error: error, resumeData: resumeData)
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let targetURL = navigationAction.request.url,
           let scheme = targetURL.scheme?.lowercased(),
           (scheme == "http" || scheme == "https") {
            let hasCmd = navigationAction.modifierFlags.contains(.command)
                || navigationAction.modifierFlags.contains(.control)
                || !NSEvent.modifierFlags.intersection([.command, .control]).isEmpty
            owner?.emitNativeBrowserNewTab(tabId: tabId, url: targetURL.absoluteString, fromCtrlClick: hasCmd)
        }
        return nil
    }
}

final class BrowserDirectDownloadDelegate: NSObject, URLSessionDownloadDelegate {
    weak var owner: TedcubAppDelegate?

    init(owner: TedcubAppDelegate) {
        self.owner = owner
    }

    func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didWriteData bytesWritten: Int64,
        totalBytesWritten: Int64,
        totalBytesExpectedToWrite: Int64
    ) {
        DispatchQueue.main.async { [weak self] in
            self?.owner?.updateDirectDownloadProgress(
                task: downloadTask,
                bytesWritten: totalBytesWritten,
                totalExpected: totalBytesExpectedToWrite
            )
        }
    }

    func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didFinishDownloadingTo location: URL
    ) {
        let owner = self.owner
        let response = downloadTask.response
        let tempCopy = FileManager.default.temporaryDirectory
            .appendingPathComponent("tedcub-dl-\(UUID().uuidString)")
        do {
            try FileManager.default.moveItem(at: location, to: tempCopy)
        } catch {
            DispatchQueue.main.async {
                owner?.failDirectDownload(task: downloadTask, error: error, resumeData: nil)
            }
            return
        }
        DispatchQueue.main.async {
            owner?.finishDirectDownload(task: downloadTask, tempFile: tempCopy, response: response)
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let downloadTask = task as? URLSessionDownloadTask, let error = error else { return }
        let nsErr = error as NSError
        let resumeData = nsErr.userInfo[NSURLSessionDownloadTaskResumeData] as? Data
        DispatchQueue.main.async { [weak self] in
            self?.owner?.failDirectDownload(task: downloadTask, error: error, resumeData: resumeData)
        }
    }
}

final class TedcubAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, NSSoundDelegate {
    private final class BrowserTabEntry {
        let tabId: String
        let incognito: Bool
        let profileId: String
        let proxyServer: String
        let webView: BrowserTabWebView
        let delegate: BrowserTabDelegate
        var isMuted: Bool = false
        var zoomFactor: Double = 1.0

        init(tabId: String, incognito: Bool, profileId: String = "", proxyServer: String = "", webView: BrowserTabWebView, delegate: BrowserTabDelegate) {
            self.tabId = tabId
            self.incognito = incognito
            self.profileId = profileId
            self.proxyServer = proxyServer
            self.webView = webView
            self.delegate = delegate
        }
    }

    private struct BrowserPaneSyncSlot {
        let paneId: String
        let tabId: String
        let boundsCss: NSRect
    }

    private struct BrowserSleepingTab {
        let tabId: String
        let incognito: Bool
        let profileId: String
        let proxyServer: String
        let url: String
        let title: String
        let scrollY: Double
    }

    private final class BrowserDownloadEntry {
        let id: String
        let tabId: String
        let url: String
        var fileName: String
        var savePath: String
        var pendingPath: String
        var mimeType: String
        var state: String
        var bytesReceived: Int64
        var totalBytes: Int64
        var canResume: Bool
        var isDangerous: Bool
        var dangerReason: String
        var error: String
        let startedAt: Int64
        var completedAt: Int64?
        let incognito: Bool
        weak var wkDownload: WKDownload?
        var directTask: URLSessionDownloadTask?
        var resumeData: Data?
        var isPausing: Bool
        var lastEmitAt: TimeInterval

        init(id: String, tabId: String, url: String, fileName: String, savePath: String, mimeType: String, incognito: Bool) {
            self.id = id
            self.tabId = tabId
            self.url = url
            self.fileName = fileName
            self.savePath = savePath
            self.pendingPath = ""
            self.mimeType = mimeType
            self.state = "in_progress"
            self.bytesReceived = 0
            self.totalBytes = -1
            self.canResume = false
            self.isDangerous = false
            self.dangerReason = ""
            self.error = ""
            self.startedAt = Int64(Date().timeIntervalSince1970 * 1000.0)
            self.completedAt = nil
            self.incognito = incognito
            self.wkDownload = nil
            self.directTask = nil
            self.resumeData = nil
            self.isPausing = false
            self.lastEmitAt = 0
        }
    }

    private static let dangerousDownloadExtensions: Set<String> = [
        "exe", "msi", "bat", "cmd", "ps1", "vbs", "vbe", "js", "jse",
        "wsf", "wsh", "scr", "com", "pif", "cpl", "hta", "jar", "reg",
        "dmg", "pkg", "app", "deb", "rpm", "appimage", "run", "bin", "sh", "apk",
    ]

    private let maxBrowserDownloads = 200
    private var browserDownloads: [String: BrowserDownloadEntry] = [:]
    private var browserDownloadOrder: [String] = []
    private var browserDownloadByObjectId: [ObjectIdentifier: String] = [:]
    private var browserDownloadDefaultDir: String = ""
    private var browserDownloadAskWhereToSave: Bool = false
    private var browserDownloadPollTimer: Timer? = nil
    private lazy var browserDirectDownloadDelegate = BrowserDirectDownloadDelegate(owner: self)
    private lazy var browserDirectDownloadSession: URLSession = {
        let cfg = URLSessionConfiguration.default
        return URLSession(configuration: cfg, delegate: browserDirectDownloadDelegate, delegateQueue: nil)
    }()

    private var window: NSWindow!
    private var webView: WKWebView!
    private var browserTabs: [String: BrowserTabEntry] = [:]
    private var sleepingBrowserTabs: [String: BrowserSleepingTab] = [:]
    private var pendingBrowserScrollY: [String: Double] = [:]
    private var activeBrowserTabId: String? = nil
    private var browserVisible = false
    private var lastBrowserBoundsCss: NSRect = .zero
    private var browserPaneSlots: [BrowserPaneSyncSlot] = []
    private var browserEventMonitor: Any? = nil
    private var firstResponderObservation: NSKeyValueObservation? = nil
    private var browserDataStoresByProfile: [String: WKWebsiteDataStore] = [:]

    private lazy var persistentBrowserDataStore: WKWebsiteDataStore = {
        if #available(macOS 14.0, *),
           let id = UUID(uuidString: "9C1E8B10-6F3A-4E2F-A7D5-000000000001") {
            return WKWebsiteDataStore(forIdentifier: id)
        }
        return .default()
    }()
    private var incognitoBrowserDataStore: WKWebsiteDataStore? = nil
    private var spawnedServerProcess: Process?
    private var isAppTerminating = false
    private var forceDistNextSpawn = false
    private var lastSpawnUsedTsx = false
    private let permissionPanel = PermissionDragPanelController()
    private var appearanceObservation: NSKeyValueObservation?
    private var lastReportedSystemAppearance: String?
    private var lastReportedWindowOccluded: Bool?
    private var activePreviewSound: NSSound?
    private var activeNotificationSounds: [ObjectIdentifier: NSSound] = [:]
    private var lastActivityPingAt: Date = .distantPast
    private var isEnsuringCore = false
    private var lastWebRecoveryAt: Date = .distantPast
    private var lastUnsupportedNodeFound: (path: String, version: String)? = nil
    private let defaultPort: Int = {
        if let raw = ProcessInfo.processInfo.environment["PORT"], let p = Int(raw), p > 0 {
            return p
        }
        return 3789
    }()

    private var targetAppURL: URL {
        if let custom = ProcessInfo.processInfo.environment["TEDCUB_APP_URL"],
           let url = URL(string: custom) {
            return url
        }
        return URL(string: "http://127.0.0.1:\(defaultPort)/")!
    }

    private var healthURL: URL {
        URL(string: "http://127.0.0.1:\(defaultPort)/api/health")!
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        MacOsAppInstaller.registerWithLaunchServices()
        setupMainMenu()
        setupWindow()
        setupAppearanceObservers()
        setupPowerAndOcclusionObservers()
        loadStartupSplash()
        ensureCoreAndLoad()
        TedcubUpdater.shared.onStateChanged = { [weak self] state in
            self?.emitUpdateStateToWebView(state)
        }
        TedcubUpdater.shared.activeDataDirProvider = { [weak self] in
            self?.resolvedUserDataDir()
        }
        TedcubUpdater.shared.activeServerPidProvider = { [weak self] in
            guard let self else { return nil }
            if let proc = self.spawnedServerProcess, proc.isRunning {
                return proc.processIdentifier
            }
            return self.findListeningPid(port: self.defaultPort)
        }
        TedcubUpdater.shared.activeVersionMetaProvider = { [weak self] in
            guard let self, let root = self.findPrototypeRoot() else { return nil }
            let isEmbedded = Bundle.main.resourcePath.map { root.hasPrefix($0) } ?? false
            guard !isEmbedded else { return nil }
            let meta = self.readExpectedVersionMeta(expectedRoot: root)
            let buildInt = Int(meta.build.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 1
            return (version: meta.version, build: buildInt)
        }
        TedcubUpdater.shared.scheduleStartupCheckIfDue()
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if let win = self.window {
            if win.isMiniaturized {
                win.deminiaturize(nil)
            }
            if !flag || !win.isVisible {
                win.makeKeyAndOrderFront(nil)
            }
            // If core went down while window was closed/hidden (e.g. attached core self-restarted), recover automatically
            if webView?.url == nil || webView?.url?.scheme == "about" {
                ensureCoreAndLoad()
            } else {
                checkHealth { [weak self] alive in
                    if !alive {
                        DispatchQueue.main.async {
                            self?.loadStartupSplash(subtitle: "正在重新连接本地核心服务…")
                            self?.ensureCoreAndLoad()
                        }
                    }
                }
            }
        } else {
            setupWindow()
            loadStartupSplash()
            ensureCoreAndLoad()
        }
        NSApp.activate(ignoringOtherApps: true)
        return true
    }

    func windowDidBecomeKey(_ notification: Notification) {
        repositionTrafficLights()
        // Zero-polling focus refresh (avoids wasteful background timers while keeping TCC status live)
        permissionPanel.refreshStatusIfVisible()
        pushSystemAppearanceToWeb(force: false)
        notifyUserActivityIfNeeded()
        webView?.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('tedcub:window-focus'));",
            completionHandler: nil
        )
    }

    func windowDidResignKey(_ notification: Notification) {
        repositionTrafficLights()
    }

    func windowDidUpdate(_ notification: Notification) {
        repositionTrafficLights()
    }

    func windowDidResize(_ notification: Notification) {
        repositionTrafficLights()
        applyBrowserLayout()
    }

    func windowDidExitFullScreen(_ notification: Notification) {
        repositionTrafficLights()
    }

    func windowDidEndLiveResize(_ notification: Notification) {
        repositionTrafficLights()
    }

    func windowDidDeminiaturize(_ notification: Notification) {
        repositionTrafficLights()
        pushSystemAppearanceToWeb(force: false)
        pushWindowOcclusionToWeb(force: true)
    }

    func windowDidChangeOcclusionState(_ notification: Notification) {
        pushWindowOcclusionToWeb(force: false)
    }

    private func repositionTrafficLights() {
        guard let window = self.window else { return }
        // In full-screen macOS hides/manages traffic lights automatically
        if window.styleMask.contains(.fullScreen) { return }
        let types: [NSWindow.ButtonType] = [.closeButton, .miniaturizeButton, .zoomButton]
        let buttons = types.compactMap { window.standardWindowButton($0) }
        guard let superview = buttons.first?.superview, !buttons.isEmpty else { return }
        // Leftmost frosted Activity Rail is 76pt wide.
        // Center the 3 standard traffic lights symmetrically inside the 76pt rail so there is
        // uniform breathing space on the left and before the unified white card corner at x = 76pt.
        let railWidth: CGFloat = 76
        let spacing: CGFloat = 20
        let btnW = buttons[0].frame.width
        let totalW = CGFloat(buttons.count - 1) * spacing + btnW
        let startX = round((railWidth - totalW) / 2.0)
        let containerH = superview.bounds.height
        for (idx, btn) in buttons.enumerated() {
            let h = btn.frame.height
            let targetX = startX + CGFloat(idx) * spacing
            // Sit neatly ~10pt below top window edge (matching WeChat macOS vertical rhythm)
            let targetY = max(2, min(containerH - h - 2, round(containerH - h - 10)))
            if abs(btn.frame.origin.x - targetX) > 0.5 || abs(btn.frame.origin.y - targetY) > 0.5 {
                btn.setFrameOrigin(NSPoint(x: targetX, y: targetY))
            }
        }
    }

    private func terminateProcessTree(rootPid: pid_t) {
        // Collect all descendant PIDs via `/bin/ps` so child `node` processes spawned by `tsx`
        // are terminated cleanly alongside the parent wrapper (never leaving orphan servers on :3789).
        let ps = Process()
        ps.executableURL = URL(fileURLWithPath: "/bin/ps")
        ps.arguments = ["-eo", "pid=,ppid="]
        let pipe = Pipe()
        ps.standardOutput = pipe
        ps.standardError = FileHandle.nullDevice

        var childrenByParent: [pid_t: [pid_t]] = [:]
        if (try? ps.run()) != nil {
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            ps.waitUntilExit()
            if let text = String(data: data, encoding: .utf8) {
                for line in text.split(separator: "\n") {
                    let parts = line.split(whereSeparator: { $0.isWhitespace })
                    if parts.count >= 2,
                       let pid = pid_t(parts[0]),
                       let ppid = pid_t(parts[1]) {
                        childrenByParent[ppid, default: []].append(pid)
                    }
                }
            }
        }

        // BFS to find all descendants, then send SIGTERM bottom-up (children first, root last)
        var order: [pid_t] = []
        var queue: [pid_t] = [rootPid]
        while !queue.isEmpty {
            let current = queue.removeFirst()
            order.append(current)
            for child in childrenByParent[current] ?? [] {
                queue.append(child)
            }
        }
        for pid in order.reversed() where pid > 1 {
            kill(pid, SIGTERM)
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        isAppTerminating = true
        disposeAllBrowserTabs(wipeIncognito: true)
        DistributedNotificationCenter.default().removeObserver(self)
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        appearanceObservation?.invalidate()
        appearanceObservation = nil
        if let proc = spawnedServerProcess, proc.isRunning {
            terminateProcessTree(rootPid: proc.processIdentifier)
            proc.terminate()
            // Wait briefly for Node core server to close SQLite and release its port cleanly
            let deadline = Date().addingTimeInterval(2.5)
            while proc.isRunning && Date() < deadline {
                usleep(50_000)
            }
        }
    }

    // MARK: - Unified System Appearance & Liquid Glass Synchronization

    private func currentSystemAppearance() -> String {
        if let globalDomain = UserDefaults.standard.persistentDomain(forName: UserDefaults.globalDomain),
           let style = globalDomain["AppleInterfaceStyle"] as? String,
           style.caseInsensitiveCompare("Dark") == .orderedSame {
            return "dark"
        }
        // Fallback check when app has not explicitly overridden system appearance
        if NSApp.appearance == nil {
            let match = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua])
            if match == .darkAqua {
                return "dark"
            }
        }
        return "light"
    }

    private func setupPowerAndOcclusionObservers() {
        NSWorkspace.shared.notificationCenter.addObserver(
            self,
            selector: #selector(handleSystemWillSleep),
            name: NSWorkspace.willSleepNotification,
            object: nil
        )
        NSWorkspace.shared.notificationCenter.addObserver(
            self,
            selector: #selector(handleSystemDidWake),
            name: NSWorkspace.didWakeNotification,
            object: nil
        )
    }

    @objc private func handleSystemWillSleep(_ notification: Notification) {
        guard let url = URL(string: "http://127.0.0.1:\(defaultPort)/api/runtime/trim-idle") else {
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 1.0
        URLSession.shared.dataTask(with: req).resume()
    }

    @objc private func handleSystemDidWake(_ notification: Notification) {
        guard let url = URL(string: "http://127.0.0.1:\(defaultPort)/api/runtime/system-wake") else {
            return
        }
        let isDisplayAsleep = CGDisplayIsAsleep(CGMainDisplayID()) != 0
        let hidIdleSeconds = CGEventSource.secondsSinceLastEventType(
            .combinedSessionState,
            eventType: CGEventType(rawValue: ~0)!
        )
        if !isDisplayAsleep || hidIdleSeconds < 45 {
            lastActivityPingAt = Date()
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        req.timeoutInterval = 1.5
        let payload: [String: Any] = [
            "isDisplayAsleep": isDisplayAsleep,
            "hidIdleSeconds": hidIdleSeconds,
        ]
        req.httpBody = try? JSONSerialization.data(withJSONObject: payload, options: [])
        URLSession.shared.dataTask(with: req).resume()
    }

    private func notifyUserActivityIfNeeded() {
        let now = Date()
        if now.timeIntervalSince(lastActivityPingAt) < 15.0 {
            return
        }
        lastActivityPingAt = now
        guard let url = URL(string: "http://127.0.0.1:\(defaultPort)/api/runtime/user-activity") else {
            return
        }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.timeoutInterval = 1.0
        URLSession.shared.dataTask(with: req) { [weak self] _, _, error in
            guard let self = self, let err = error as? URLError else { return }
            if err.code == .cannotConnectToHost || err.code == .networkConnectionLost {
                self.recoverCoreIfDisconnected()
            }
        }.resume()
    }

    private func recoverCoreIfDisconnected() {
        let now = Date()
        if now.timeIntervalSince(lastWebRecoveryAt) < 4.0 || isEnsuringCore {
            return
        }
        lastWebRecoveryAt = now
        DispatchQueue.main.async { [weak self] in
            guard let self = self, !self.isAppTerminating else { return }
            self.loadStartupSplash(subtitle: "正在重新连接本地核心服务…")
            self.ensureCoreAndLoad()
        }
    }

    private func pushWindowOcclusionToWeb(force: Bool) {
        guard let window = self.window else { return }
        let occluded = !window.occlusionState.contains(.visible)
        if !force && lastReportedWindowOccluded == occluded {
            return
        }
        lastReportedWindowOccluded = occluded
        let val = occluded ? "true" : "false"
        let js = """
        (() => {
          if (document.documentElement) {
            document.documentElement.dataset.tedcubOccluded = '\(val)';
          }
          window.dispatchEvent(new CustomEvent('tedcub:window-occlusion', { detail: { occluded: \(val) } }));
        })();
        """
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    private func setupAppearanceObservers() {
        DistributedNotificationCenter.default().addObserver(
            self,
            selector: #selector(handleSystemThemeChanged),
            name: Notification.Name("AppleInterfaceThemeChangedNotification"),
            object: nil
        )
        appearanceObservation = NSApp.observe(\.effectiveAppearance, options: [.new]) { [weak self] _, _ in
            DispatchQueue.main.async {
                self?.pushSystemAppearanceToWeb(force: false)
            }
        }
    }

    @objc private func handleSystemThemeChanged(_ notification: Notification) {
        DispatchQueue.main.async { [weak self] in
            self?.pushSystemAppearanceToWeb(force: true)
        }
    }

    private func pushSystemAppearanceToWeb(force: Bool) {
        let appearance = currentSystemAppearance()
        if !force && lastReportedSystemAppearance == appearance {
            return
        }
        lastReportedSystemAppearance = appearance
        let js = """
        (() => {
          if (document.documentElement) {
            document.documentElement.dataset.tedcubSystemAppearance = '\(appearance)';
          }
          window.dispatchEvent(new CustomEvent('tedcub:system-appearance', { detail: { appearance: '\(appearance)' } }));
        })();
        """
        webView?.evaluateJavaScript(js, completionHandler: nil)
    }

    @discardableResult
    private func applyNativeAppearance(mode: String) -> String {
        switch mode {
        case "light":
            let aqua = NSAppearance(named: .aqua)
            NSApp.appearance = aqua
            window?.appearance = aqua
            window?.contentView?.appearance = aqua
            window?.contentView?.needsDisplay = true
            return "light"
        case "dark":
            let darkAqua = NSAppearance(named: .darkAqua)
            NSApp.appearance = darkAqua
            window?.appearance = darkAqua
            window?.contentView?.appearance = darkAqua
            window?.contentView?.needsDisplay = true
            return "dark"
        default:
            NSApp.appearance = nil
            window?.appearance = nil
            window?.contentView?.appearance = nil
            window?.contentView?.needsDisplay = true
            return currentSystemAppearance()
        }
    }

    // MARK: - Native Menu Bar (Enables Cmd+C/V/X/A/Z, Cmd+R, Cmd+,)

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // App Menu
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu(title: "Tedcub")
        appMenuItem.submenu = appMenu

        let authItem = NSMenuItem(
            title: "设置…",
            action: #selector(openAuthSettings),
            keyEquivalent: ","
        )
        authItem.target = self
        appMenu.addItem(authItem)

        let checkUpdatesItem = NSMenuItem(
            title: "检查更新…",
            action: #selector(checkForUpdatesFromMenu),
            keyEquivalent: ""
        )
        checkUpdatesItem.target = self
        appMenu.addItem(checkUpdatesItem)

        let dragGrantItem = NSMenuItem(
            title: "打开拖拽授权助手…",
            action: #selector(openDragGrantAssistantMenu),
            keyEquivalent: ""
        )
        dragGrantItem.target = self
        appMenu.addItem(dragGrantItem)

        let reloadItem = NSMenuItem(
            title: "重新加载页面",
            action: #selector(reloadWebView),
            keyEquivalent: "r"
        )
        reloadItem.target = self
        appMenu.addItem(reloadItem)

        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(NSMenuItem(title: "隐藏 Tedcub", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h"))
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(NSMenuItem(title: "退出 Tedcub", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))

        // Edit Menu (Required for copy/paste inside WKWebView)
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "编辑")
        editMenuItem.submenu = editMenu
        editMenu.addItem(NSMenuItem(title: "撤销", action: Selector(("undo:")), keyEquivalent: "z"))
        editMenu.addItem(NSMenuItem(title: "重做", action: Selector(("redo:")), keyEquivalent: "Z"))
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(NSMenuItem(title: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
        editMenu.addItem(NSMenuItem(title: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
        editMenu.addItem(NSMenuItem(title: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
        editMenu.addItem(NSMenuItem(title: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))

        // View Menu (Text scaling shortcuts Cmd++ / Cmd+- / Cmd+0)
        let viewMenuItem = NSMenuItem()
        mainMenu.addItem(viewMenuItem)
        let viewMenu = NSMenu(title: "显示")
        viewMenuItem.submenu = viewMenu

        let zoomInItem = NSMenuItem(
            title: "放大文字",
            action: #selector(zoomFontIn),
            keyEquivalent: "+"
        )
        zoomInItem.target = self
        viewMenu.addItem(zoomInItem)

        let zoomOutItem = NSMenuItem(
            title: "缩小文字",
            action: #selector(zoomFontOut),
            keyEquivalent: "-"
        )
        zoomOutItem.target = self
        viewMenu.addItem(zoomOutItem)

        let zoomResetItem = NSMenuItem(
            title: "还原文字大小",
            action: #selector(zoomFontReset),
            keyEquivalent: "0"
        )
        zoomResetItem.target = self
        viewMenu.addItem(zoomResetItem)

        // Window Menu
        let windowMenuItem = NSMenuItem()
        mainMenu.addItem(windowMenuItem)
        let windowMenu = NSMenu(title: "窗口")
        windowMenuItem.submenu = windowMenu
        windowMenu.addItem(NSMenuItem(title: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m"))
        windowMenu.addItem(NSMenuItem(title: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w"))

        NSApp.mainMenu = mainMenu
    }

    @objc private func openAuthSettings() {
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tedcub:open-settings'));", completionHandler: nil)
    }

    @objc private func zoomFontIn() {
        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('tedcub:font-scale', { detail: { action: 'increase' } }));",
            completionHandler: nil
        )
    }

    @objc private func zoomFontOut() {
        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('tedcub:font-scale', { detail: { action: 'decrease' } }));",
            completionHandler: nil
        )
    }

    @objc private func zoomFontReset() {
        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('tedcub:font-scale', { detail: { action: 'reset' } }));",
            completionHandler: nil
        )
    }

    @objc private func checkForUpdatesFromMenu() {
        webView.evaluateJavaScript("window.dispatchEvent(new CustomEvent('tedcub:open-settings', { detail: { tab: 'about' } }));", completionHandler: nil)
        TedcubUpdater.shared.checkNow(manual: true) { _ in }
    }

    private func emitUpdateStateToWebView(_ state: [String: Any]) {
        guard let webView,
              let data = try? JSONSerialization.data(withJSONObject: state, options: []),
              let json = String(data: data, encoding: .utf8) else {
            return
        }
        webView.evaluateJavaScript(
            "window.dispatchEvent(new CustomEvent('tedcub:update-state', { detail: \(json) }));",
            completionHandler: nil
        )
    }

    @objc private func openDragGrantAssistantMenu() {
        _ = showPermissionAssistant(pane: .fullDiskAccess)
    }

    @objc private func reloadWebView() {
        if isEnsuringCore { return }
        if webView.url == nil || webView.url?.scheme == "about" {
            loadStartupSplash(subtitle: "正在连接本地核心服务…")
            ensureCoreAndLoad()
            return
        }
        fetchCoreHealth { [weak self] health in
            guard let self = self else { return }
            guard let health = health else {
                DispatchQueue.main.async {
                    self.loadStartupSplash(subtitle: "正在重新连接本地核心服务…")
                    self.ensureCoreAndLoad()
                }
                return
            }
            if let expectedRoot = self.findPrototypeRoot(),
               self.findNodeBinary() != nil,
               let staleReason = self.staleCoreReason(for: health, expectedRoot: expectedRoot) {
                self.resolveActiveTurnCount(health: health) { activeCount in
                    if activeCount == 0 {
                        NSLog("[Tedcub] Reload detected stale core (%@); restarting core cleanly.", staleReason)
                        DispatchQueue.main.async {
                            self.ensureCoreAndLoad()
                        }
                    } else {
                        NSLog("[Tedcub] Reload detected stale core (%@) with %d active turn(s); reloading UI only.", staleReason, activeCount)
                        DispatchQueue.main.async {
                            self.webView.reloadFromOrigin()
                        }
                    }
                }
                return
            }
            DispatchQueue.main.async {
                self.webView.reloadFromOrigin()
            }
        }
    }

    // MARK: - Window & WKWebView + Native Shell Bridge Injection

    private func setupWindow() {
        let contentController = WKUserContentController()
        contentController.add(self, name: "tedcubBridge")

        let initialSystemAppearance = currentSystemAppearance()
        lastReportedSystemAppearance = initialSystemAppearance

        // The bridge script lives in shells/shared/native-bridge.js and is embedded here by
        // scripts/generate-native-bridge.mjs (GeneratedNativeBridge.swift). Only the appearance
        // placeholder is substituted at runtime.
        let bridgeScript = nativeBridgeScript(initialSystemAppearance)
        contentController.addUserScript(
            WKUserScript(source: bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
        )

        let config = WKWebViewConfiguration()
        config.userContentController = contentController
        config.mediaTypesRequiringUserActionForPlayback = []
        if #available(macOS 12.3, *) {
            config.preferences.isElementFullscreenEnabled = true
        }
        if ProcessInfo.processInfo.environment["TEDCUB_DEVTOOLS"] == "1" {
            config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        }

        let frame = NSRect(x: 0, y: 0, width: 1220, height: 820)
        window = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        // Critical: AppKit defaults NSWindow.isReleasedWhenClosed to true; keeping it true frees the
        // window on Cmd+W / red close button and causes EXC_BAD_ACCESS in applicationShouldHandleReopen.
        window.isReleasedWhenClosed = false
        window.title = "Tedcub"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        if #available(macOS 11.0, *) {
            window.titlebarSeparatorStyle = .none
        }
        window.isMovableByWindowBackground = false
        window.isOpaque = false
        window.backgroundColor = .clear
        window.minSize = NSSize(width: 860, height: 600)
        window.center()
        window.setFrameAutosaveName("TedcubMainWindow")
        window.delegate = self

        // Layer 0: Full-bleed native Apple Liquid Glass baseplate (macOS 26+ NSGlassEffectView)
        // with graceful NSVisualEffectView (.hudWindow) fallback on macOS 13–15.
        webView = TedcubWebView(frame: frame, configuration: config)
        webView.setValue(false, forKey: "drawsBackground")
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.uiDelegate = self

        if #available(macOS 26.0, *) {
            // Host transparent WKWebView via official `contentView` contract so Apple's native
            // Liquid Glass material renders seamlessly behind the floating rounded white card.
            let glassView = NSGlassEffectView(frame: frame)
            glassView.autoresizingMask = [.width, .height]
            glassView.style = .regular
            glassView.contentView = webView
            window.contentView = glassView
        } else {
            let visualEffect = NSVisualEffectView(frame: frame)
            visualEffect.autoresizingMask = [.width, .height]
            visualEffect.blendingMode = .behindWindow
            visualEffect.material = .hudWindow
            visualEffect.state = .active
            visualEffect.addSubview(webView)
            window.contentView = visualEffect
        }
        repositionTrafficLights()
        installBrowserFocusMonitors()
        window.makeKeyAndOrderFront(nil)
        DispatchQueue.main.async { [weak self] in
            self?.repositionTrafficLights()
        }
    }

    private func loadStartupSplash(subtitle: String = "正在连接本地核心服务…") {
        let escapedSub = subtitle
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let html = """
        <!doctype html>
        <html lang="zh-CN">
        <head>
          <meta charset="utf-8" />
          <style>
            html, body {
              margin: 0; height: 100vh; display: flex; align-items: center; justify-content: center;
              font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
              background: transparent; color: #0f172a;
            }
            .box { text-align: center; }
            .title { font-size: 20px; font-weight: 600; letter-spacing: -0.02em; }
            .sub { margin-top: 8px; font-size: 13px; color: #475569; }
            @media (prefers-color-scheme: dark) {
              html, body { color: #f1f5f9; }
              .sub { color: #94a3b8; }
            }
          </style>
        </head>
        <body>
          <div class="box">
            <div class="title">Tedcub</div>
            <div class="sub">\(escapedSub)</div>
          </div>
        </body>
        </html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    // MARK: - Local Core Server Auto-Attach / Auto-Spawn / Stale Core Auto-Replace

    private struct CoreHealthSnapshot {
        let appName: String?
        let version: String?
        let build: String?
        let runtimePid: pid_t?
        let runtimeStartedAtMs: Double?
        let runtimePrototypeRoot: String?
        let runtimeCodeMtimeMs: Double?
        let activeTurnCount: Int?
    }

    private func ensureCoreAndLoad() {
        if isEnsuringCore { return }
        isEnsuringCore = true
        fetchCoreHealth { [weak self] health in
            guard let self = self else { return }
            if let health = health {
                if let expectedRoot = self.findPrototypeRoot(),
                   self.findNodeBinary() != nil,
                   let staleReason = self.staleCoreReason(for: health, expectedRoot: expectedRoot) {
                    self.resolveActiveTurnCount(health: health) { activeCount in
                        if activeCount > 0 {
                            NSLog("[Tedcub] Stale core (%@) has %d active turn(s); attaching without interrupting.", staleReason, activeCount)
                            self.isEnsuringCore = false
                            DispatchQueue.main.async {
                                self.webView.load(URLRequest(url: self.targetAppURL))
                            }
                            return
                        }
                        NSLog("[Tedcub] Stale core detected (%@); restarting local core service cleanly.", staleReason)
                        DispatchQueue.main.async {
                            self.loadStartupSplash(subtitle: "检测到内核更新，正在平滑重启本地核心服务…")
                        }
                        self.terminateStaleCoreProcess(pidHint: health.runtimePid)
                        self.waitForHealthDown(attemptsLeft: 16) { stopped in
                            if !stopped {
                                NSLog("[Tedcub] Stale core did not exit in time; attaching to existing core.")
                                self.isEnsuringCore = false
                                DispatchQueue.main.async {
                                    self.webView.load(URLRequest(url: self.targetAppURL))
                                }
                                return
                            }
                            self.spawnAndWaitForCore()
                        }
                    }
                    return
                }

                self.isEnsuringCore = false
                DispatchQueue.main.async {
                    self.webView.load(URLRequest(url: self.targetAppURL))
                }
                return
            }

            self.spawnAndWaitForCore()
        }
    }

    private func spawnAndWaitForCore(allowDistFallback: Bool = true) {
        if self.spawnLocalCoreServer() {
            self.waitForHealth(attemptsLeft: 40) { ready in
                if !ready, allowDistFallback, self.lastSpawnUsedTsx, let root = self.findPrototypeRoot(),
                   FileManager.default.fileExists(atPath: (root as NSString).appendingPathComponent("packages/server/dist/server.mjs")) {
                    // Brick guard: freshly edited source failed to boot via tsx → fall back to the last good bundle.
                    NSLog("[Tedcub] Core failed to boot from source; falling back to prebuilt dist bundle.")
                    if let proc = self.spawnedServerProcess, proc.isRunning {
                        self.terminateProcessTree(rootPid: proc.processIdentifier)
                    }
                    self.forceDistNextSpawn = true
                    DispatchQueue.global().asyncAfter(deadline: .now() + 1.0) {
                        self.spawnAndWaitForCore(allowDistFallback: false)
                    }
                    return
                }
                self.isEnsuringCore = false
                DispatchQueue.main.async {
                    if ready {
                        self.webView.load(URLRequest(url: self.targetAppURL))
                    } else {
                        self.showBootError("本地核心服务启动超时（端口 \(self.defaultPort)）。请检查 ~/Library/Logs/Tedcub/core.log 或先运行 npm run dev。")
                    }
                }
            }
        } else {
            self.isEnsuringCore = false
            let hasProto = self.findPrototypeRoot() != nil
            let unsupportedNode = self.lastUnsupportedNodeFound
            DispatchQueue.main.async {
                if !hasProto {
                    self.showBootError(
                        "应用包内缺少核心运行文件。请重新下载官方最新版 Tedcub-macOS.dmg 并将其拖入「应用程序」后重试。",
                        title: "未找到 Tedcub 本地核心文件",
                        showNodeGuide: false
                    )
                } else if let outdated = unsupportedNode {
                    self.showBootError(
                        "当前检测到 Node.js \(outdated.version)（\(outdated.path)），版本过低。Tedcub 依赖 Node.js 22.5 及以上版本内置的 SQLite 引擎，请升级后点击下方「重新检测」。",
                        title: "需要升级 Node.js 运行时（22.5+）",
                        showNodeGuide: true
                    )
                } else {
                    self.showBootError(
                        "Tedcub 本地核心需要 Node.js 22.5 或更高版本（同时支持 Apple Silicon 与 Intel Mac）。请安装后点击下方「重新检测」。",
                        title: "未检测到 Node.js 22.5+ 运行时",
                        showNodeGuide: true
                    )
                }
            }
        }
    }

    private func fetchCoreHealth(completion: @escaping (CoreHealthSnapshot?) -> Void) {
        var req = URLRequest(url: healthURL)
        req.timeoutInterval = 1.2
        URLSession.shared.dataTask(with: req) { data, response, error in
            guard error == nil,
                  let http = response as? HTTPURLResponse,
                  http.statusCode == 200,
                  let data = data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                completion(nil)
                return
            }
            let appDict = json["app"] as? [String: Any]
            let runtimeDict = json["runtime"] as? [String: Any]
            let pidNum = runtimeDict?["pid"] as? NSNumber
            let startedNum = runtimeDict?["startedAtMs"] as? NSNumber
            let codeMtimeNum = runtimeDict?["codeMtimeMs"] as? NSNumber
            let activeTurnNum = runtimeDict?["activeTurnCount"] as? NSNumber
            completion(CoreHealthSnapshot(
                appName: appDict?["name"] as? String,
                version: appDict?["version"] as? String,
                build: appDict?["build"] as? String,
                runtimePid: pidNum.map { pid_t($0.intValue) },
                runtimeStartedAtMs: startedNum?.doubleValue,
                runtimePrototypeRoot: runtimeDict?["prototypeRoot"] as? String,
                runtimeCodeMtimeMs: codeMtimeNum?.doubleValue,
                activeTurnCount: activeTurnNum?.intValue
            ))
        }.resume()
    }

    private func checkHealth(completion: @escaping (Bool) -> Void) {
        var req = URLRequest(url: healthURL)
        req.timeoutInterval = 1.2
        URLSession.shared.dataTask(with: req) { _, response, error in
            if error == nil, let http = response as? HTTPURLResponse, http.statusCode == 200 {
                completion(true)
            } else {
                completion(false)
            }
        }.resume()
    }

    private func waitForHealth(attemptsLeft: Int, completion: @escaping (Bool) -> Void) {
        checkHealth { [weak self] ok in
            if ok {
                completion(true)
                return
            }
            if attemptsLeft <= 1 {
                completion(false)
                return
            }
            DispatchQueue.global().asyncAfter(deadline: .now() + 0.35) {
                self?.waitForHealth(attemptsLeft: attemptsLeft - 1, completion: completion)
            }
        }
    }

    private func waitForHealthDown(attemptsLeft: Int, completion: @escaping (Bool) -> Void) {
        checkHealth { [weak self] alive in
            if !alive {
                completion(true)
                return
            }
            if attemptsLeft <= 1 {
                completion(false)
                return
            }
            DispatchQueue.global().asyncAfter(deadline: .now() + 0.18) {
                self?.waitForHealthDown(attemptsLeft: attemptsLeft - 1, completion: completion)
            }
        }
    }

    private func resolveActiveTurnCount(health: CoreHealthSnapshot, completion: @escaping (Int) -> Void) {
        if let count = health.activeTurnCount {
            completion(count)
            return
        }
        guard let url = URL(string: "http://127.0.0.1:\(defaultPort)/api/rooms/active-turns") else {
            completion(0)
            return
        }
        var req = URLRequest(url: url)
        req.timeoutInterval = 1.0
        URLSession.shared.dataTask(with: req) { data, response, error in
            guard error == nil,
                  let http = response as? HTTPURLResponse,
                  http.statusCode == 200,
                  let data = data,
                  let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let running = json["runningRoomIds"] as? [Any] else {
                completion(0)
                return
            }
            completion(running.count)
        }.resume()
    }

    private func readExpectedVersionMeta(expectedRoot: String) -> (version: String, build: String) {
        var ver = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.1"
        var bld = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "001"
        let pkgPath = (expectedRoot as NSString).appendingPathComponent("package.json")
        if let data = FileManager.default.contents(atPath: pkgPath),
           let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            if let v = json["version"] as? String, !v.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                ver = v.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            if let b = json["tedcubBuild"] as? String, !b.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                bld = b.trimmingCharacters(in: .whitespacesAndNewlines)
            }
        }
        return (ver, bld)
    }

    private func computeExpectedBackendSourceMtimeMs(rootDir: String) -> Double {
        let fm = FileManager.default
        var latestMs: Double = 0
        func record(_ path: String) {
            if let attrs = try? fm.attributesOfItem(atPath: path),
               let date = attrs[.modificationDate] as? Date {
                let ms = date.timeIntervalSince1970 * 1000.0
                if ms > latestMs { latestMs = ms }
            }
        }
        func walk(_ dir: String) {
            guard let entries = try? fm.contentsOfDirectory(atPath: dir) else { return }
            for name in entries {
                if name.hasPrefix(".") || name == "node_modules" || name == "dist" { continue }
                let full = (dir as NSString).appendingPathComponent(name)
                var isDir: ObjCBool = false
                guard fm.fileExists(atPath: full, isDirectory: &isDir) else { continue }
                if isDir.boolValue {
                    walk(full)
                } else if !name.hasPrefix("verify-") && !name.hasPrefix("bench-") &&
                          (name.hasSuffix(".ts") || name.hasSuffix(".mts") || name.hasSuffix(".mjs") || name.hasSuffix(".json")) {
                    record(full)
                }
            }
        }
        record((rootDir as NSString).appendingPathComponent("package.json"))
        for pkg in ["sop-kernel", "harness-auth", "provider-plugins", "harness-pi", "server"] {
            walk((rootDir as NSString).appendingPathComponent("packages/\(pkg)/src"))
        }
        return latestMs
    }

    private func computeExpectedBackendCodeMtimeMs(rootDir: String) -> Double {
        var latestMs = computeExpectedBackendSourceMtimeMs(rootDir: rootDir)
        let distPath = (rootDir as NSString).appendingPathComponent("packages/server/dist/server.mjs")
        if let attrs = try? FileManager.default.attributesOfItem(atPath: distPath),
           let date = attrs[.modificationDate] as? Date {
            let ms = date.timeIntervalSince1970 * 1000.0
            if ms > latestMs { latestMs = ms }
        }
        return latestMs
    }

    private func staleCoreReason(for health: CoreHealthSnapshot, expectedRoot: String) -> String? {
        guard health.appName == "Tedcub" else { return nil }
        guard health.runtimeStartedAtMs != nil else {
            return "missing_runtime_fingerprint"
        }
        let expectedMeta = readExpectedVersionMeta(expectedRoot: expectedRoot)
        if health.version != expectedMeta.version || health.build != expectedMeta.build {
            return "version_mismatch(\(health.version ?? "?"):\(health.build ?? "?") != \(expectedMeta.version):\(expectedMeta.build))"
        }
        let stdExpectedRoot = URL(fileURLWithPath: expectedRoot).standardizedFileURL.resolvingSymlinksInPath().path
        if let runningRoot = health.runtimePrototypeRoot {
            let stdRunningRoot = URL(fileURLWithPath: runningRoot).standardizedFileURL.resolvingSymlinksInPath().path
            if stdRunningRoot != stdExpectedRoot {
                return "prototype_root_mismatch"
            }
        }
        if let runningMtime = health.runtimeCodeMtimeMs {
            let expectedMtime = computeExpectedBackendCodeMtimeMs(rootDir: expectedRoot)
            if expectedMtime > runningMtime + 1500.0 {
                return "backend_code_updated"
            }
        }
        return nil
    }

    private func findListeningPid(port: Int) -> pid_t? {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/sbin/lsof")
        proc.arguments = ["-nP", "-t", "-iTCP:\(port)", "-sTCP:LISTEN"]
        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = FileHandle.nullDevice
        guard (try? proc.run()) != nil else { return nil }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        proc.waitUntilExit()
        guard let text = String(data: data, encoding: .utf8) else { return nil }
        for line in text.split(separator: "\n") {
            if let pid = pid_t(line.trimmingCharacters(in: .whitespacesAndNewlines)), pid > 1 {
                return pid
            }
        }
        return nil
    }

    private func readProcessInfo(pid: pid_t) -> (ppid: pid_t?, command: String) {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/ps")
        proc.arguments = ["-p", "\(pid)", "-o", "ppid=,command="]
        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = FileHandle.nullDevice
        guard (try? proc.run()) != nil else { return (nil, "") }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        proc.waitUntilExit()
        let line = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if line.isEmpty { return (nil, "") }
        let parts = line.split(maxSplits: 1, whereSeparator: { $0.isWhitespace })
        let ppid = parts.first.flatMap { pid_t($0) }
        let cmd = parts.count > 1 ? String(parts[1]) : ""
        return (ppid, cmd)
    }

    private func terminateStaleCoreProcess(pidHint: pid_t?) {
        guard let targetPid = pidHint ?? findListeningPid(port: defaultPort), targetPid > 1 else {
            return
        }
        var rootPid = targetPid
        let info = readProcessInfo(pid: targetPid)
        if let ppid = info.ppid, ppid > 1 {
            let parentInfo = readProcessInfo(pid: ppid)
            if parentInfo.command.contains("tsx") && parentInfo.command.contains("packages/server/src/index.ts") {
                rootPid = ppid
            }
        }
        terminateProcessTree(rootPid: rootPid)
    }

    private func hasServerEntry(atRoot root: String) -> Bool {
        let fm = FileManager.default
        return fm.fileExists(atPath: (root as NSString).appendingPathComponent("packages/server/dist/server.mjs")) ||
               fm.fileExists(atPath: (root as NSString).appendingPathComponent("packages/server/src/index.ts"))
    }

    private func findPrototypeRoot() -> String? {
        if let envRoot = ProcessInfo.processInfo.environment["TEDCUB_PROTOTYPE_DIR"],
           hasServerEntry(atRoot: envRoot) {
            return envRoot
        }
        // Standalone bundled server inside Tedcub.app/Contents/Resources/prototype (works outside source tree / DMG)
        if let resPath = Bundle.main.resourcePath {
            let embeddedRoot = (resPath as NSString).appendingPathComponent("prototype")
            if hasServerEntry(atRoot: embeddedRoot) {
                return embeddedRoot
            }
        }
        if let plistRoot = Bundle.main.object(forInfoDictionaryKey: "TedcubPrototypePath") as? String,
           !plistRoot.isEmpty,
           hasServerEntry(atRoot: plistRoot) {
            return plistRoot
        }
        // Check ancestor directories of .app bundle (e.g., prototype/dist/macos/Tedcub.app)
        var cursor = (Bundle.main.bundlePath as NSString).deletingLastPathComponent
        for _ in 0..<5 {
            if hasServerEntry(atRoot: cursor) {
                return cursor
            }
            cursor = (cursor as NSString).deletingLastPathComponent
        }
        return nil
    }

    private static func probeNodeVersion(atPath nodePath: String) -> (raw: String, major: Int, minor: Int)? {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: nodePath)
        proc.arguments = ["-v"]
        let outPipe = Pipe()
        proc.standardOutput = outPipe
        proc.standardError = FileHandle.nullDevice
        do {
            try proc.run()
        } catch {
            return nil
        }
        proc.waitUntilExit()
        guard proc.terminationStatus == 0 else { return nil }
        let data = outPipe.fileHandleForReading.readDataToEndOfFile()
        guard let raw = String(data: data, encoding: .utf8)?
            .trimmingCharacters(in: .whitespacesAndNewlines),
              !raw.isEmpty else {
            return nil
        }
        let cleaned = raw.hasPrefix("v") || raw.hasPrefix("V") ? String(raw.dropFirst()) : raw
        let parts = cleaned.split(separator: ".")
        guard let major = parts.first.flatMap({ Int($0.prefix { $0.isNumber }) }) else {
            return nil
        }
        let minor = parts.count > 1 ? (Int(parts[1].prefix { $0.isNumber }) ?? 0) : 0
        return (raw: raw, major: major, minor: minor)
    }

    private static func isSupportedNodeVersion(major: Int, minor: Int) -> Bool {
        return major > 22 || (major == 22 && minor >= 5)
    }

    static func resolveNodeBinary(
        onUnsupportedFound: ((String, String) -> Void)? = nil
    ) -> (path: String, version: String?)? {
        let fm = FileManager.default
        let home = NSHomeDirectory()
        var candidates: [String] = []

        if let envNode = ProcessInfo.processInfo.environment["TEDCUB_NODE_BIN"]?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !envNode.isEmpty {
            candidates.append(envNode)
        }

        // Cover both Apple Silicon Homebrew (/opt/homebrew) and Intel Homebrew / nodejs.org pkg (/usr/local)
        candidates.append(contentsOf: [
            "/opt/homebrew/bin/node",
            "/opt/homebrew/opt/node/bin/node",
            "/opt/homebrew/opt/node@22/bin/node",
            "/usr/local/bin/node",
            "/usr/local/opt/node/bin/node",
            "/usr/local/opt/node@22/bin/node",
            "\(home)/.volta/bin/node",
            "\(home)/.local/share/mise/shims/node",
            "\(home)/.asdf/shims/node",
            "\(home)/.fnm/current/bin/node",
            "/opt/local/bin/node",
            "/usr/bin/node",
        ])

        // Scan nvm / fnm / mise / asdf versioned installations (highest semver first so Node 22.5+ is picked first)
        let versionedDirs: [(root: String, suffix: String)] = [
            ("\(home)/.nvm/versions/node", "bin/node"),
            ("\(home)/.fnm/node-versions", "installation/bin/node"),
            ("\(home)/.local/share/mise/installs/node", "bin/node"),
            ("\(home)/.asdf/installs/nodejs", "bin/node"),
        ]
        for entry in versionedDirs {
            if let versions = try? fm.contentsOfDirectory(atPath: entry.root) {
                let sorted = versions.sorted { $0.compare($1, options: .numeric) == .orderedDescending }
                for ver in sorted {
                    candidates.append("\(entry.root)/\(ver)/\(entry.suffix)")
                }
            }
        }

        // Also ask user's login shell (zsh first, then bash for older Intel setups) where node lives
        for shellPath in ["/bin/zsh", "/bin/bash"] where fm.isExecutableFile(atPath: shellPath) {
            let probe = Process()
            probe.executableURL = URL(fileURLWithPath: shellPath)
            probe.arguments = ["-lc", "command -v node"]
            let outPipe = Pipe()
            probe.standardOutput = outPipe
            probe.standardError = FileHandle.nullDevice
            if (try? probe.run()) != nil {
                probe.waitUntilExit()
                if probe.terminationStatus == 0 {
                    let data = outPipe.fileHandleForReading.readDataToEndOfFile()
                    if let resolved = String(data: data, encoding: .utf8)?
                        .trimmingCharacters(in: .whitespacesAndNewlines),
                       !resolved.isEmpty {
                        candidates.append(resolved)
                    }
                }
            }
        }

        var seenRealPaths = Set<String>()
        var highestOutdated: (path: String, raw: String, major: Int, minor: Int)? = nil

        for rawPath in candidates {
            guard fm.isExecutableFile(atPath: rawPath) else { continue }
            let realPath = URL(fileURLWithPath: rawPath).standardizedFileURL.resolvingSymlinksInPath().path
            if seenRealPaths.contains(realPath) { continue }
            seenRealPaths.insert(realPath)

            if let info = probeNodeVersion(atPath: rawPath) {
                if isSupportedNodeVersion(major: info.major, minor: info.minor) {
                    return (path: rawPath, version: info.raw)
                }
                if highestOutdated == nil ||
                    info.major > highestOutdated!.major ||
                    (info.major == highestOutdated!.major && info.minor > highestOutdated!.minor) {
                    highestOutdated = (path: rawPath, raw: info.raw, major: info.major, minor: info.minor)
                }
            }
        }

        if let outdated = highestOutdated {
            onUnsupportedFound?(outdated.path, outdated.raw)
        }
        return nil
    }

    private func findNodeBinary() -> String? {
        lastUnsupportedNodeFound = nil
        return TedcubAppDelegate.resolveNodeBinary(onUnsupportedFound: { [weak self] path, ver in
            self?.lastUnsupportedNodeFound = (path: path, version: ver)
        })?.path
    }

    /// Canonical user data directory on macOS (strictly decoupled from the .app program bundle
    /// so in-place app updates or switching between dev/release builds never lose chat history or settings).
    private func resolvedUserDataDir() -> String {
        if let override = ProcessInfo.processInfo.environment["TEDCUB_DATA_DIR"]?
            .trimmingCharacters(in: .whitespacesAndNewlines),
           !override.isEmpty {
            return override
        }
        return (NSHomeDirectory() as NSString)
            .appendingPathComponent("Library/Application Support/Tedcub/data")
    }

    /// One-time non-destructive migration helper when upgrading from a legacy source-tree build
    /// whose data lived in `<prototypeRoot>/../data` into `~/Library/Application Support/Tedcub/data`.
    private func migrateLegacyDevDataIfNeeded(prototypeRoot: String, targetDataDir: String) {
        let fm = FileManager.default
        let targetDb = (targetDataDir as NSString).appendingPathComponent("chat.db")
        if fm.fileExists(atPath: targetDb) {
            return
        }
        let legacyDataDir = ((prototypeRoot as NSString).deletingLastPathComponent as NSString)
            .appendingPathComponent("data")
        guard legacyDataDir != targetDataDir else { return }
        let legacyDb = (legacyDataDir as NSString).appendingPathComponent("chat.db")
        guard fm.fileExists(atPath: legacyDb) else { return }

        let skipNames: Set<String> = ["safe-monkey-sandbox", "managed-services", ".DS_Store"]
        if let items = try? fm.contentsOfDirectory(atPath: legacyDataDir) {
            for item in items where !skipNames.contains(item) {
                let src = (legacyDataDir as NSString).appendingPathComponent(item)
                let dst = (targetDataDir as NSString).appendingPathComponent(item)
                if !fm.fileExists(atPath: dst) {
                    try? fm.copyItem(atPath: src, toPath: dst)
                }
            }
        }
        let legacyEnv = (prototypeRoot as NSString).appendingPathComponent(".env")
        let targetEnv = (targetDataDir as NSString).appendingPathComponent(".env")
        if fm.fileExists(atPath: legacyEnv), !fm.fileExists(atPath: targetEnv) {
            try? fm.copyItem(atPath: legacyEnv, toPath: targetEnv)
            try? fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: targetEnv)
        }
    }

    private func spawnLocalCoreServer() -> Bool {
        guard let root = findPrototypeRoot(), let nodeBin = findNodeBinary() else {
            return false
        }
        let fm = FileManager.default
        let serverDist = (root as NSString).appendingPathComponent("packages/server/dist/server.mjs")
        let tsxCli = (root as NSString).appendingPathComponent("node_modules/tsx/dist/cli.mjs")
        let serverEntry = (root as NSString).appendingPathComponent("packages/server/src/index.ts")
        let isEmbeddedRoot = Bundle.main.resourcePath.map { root.hasPrefix($0) } ?? false
        let distExists = fm.fileExists(atPath: serverDist)
        let distMtimeMs: Double = {
            guard distExists,
                  let attrs = try? fm.attributesOfItem(atPath: serverDist),
                  let date = attrs[.modificationDate] as? Date else {
                return 0
            }
            return date.timeIntervalSince1970 * 1000.0
        }()
        let sourceMtimeMs = computeExpectedBackendSourceMtimeMs(rootDir: root)
        let canUsePrebuiltDist = distExists && (
            forceDistNextSpawn ||
            isEmbeddedRoot ||
            !fm.fileExists(atPath: tsxCli) ||
            distMtimeMs + 1000.0 >= sourceMtimeMs
        )
        forceDistNextSpawn = false
        lastSpawnUsedTsx = !canUsePrebuiltDist

        let launchArgs: [String]
        if canUsePrebuiltDist {
            launchArgs = [serverDist]
        } else if fm.fileExists(atPath: tsxCli), fm.fileExists(atPath: serverEntry) {
            launchArgs = [tsxCli, serverEntry]
        } else {
            return false
        }

        let logDir = (NSHomeDirectory() as NSString).appendingPathComponent("Library/Logs/Tedcub")
        try? fm.createDirectory(atPath: logDir, withIntermediateDirectories: true)
        let logFile = (logDir as NSString).appendingPathComponent("core.log")
        // Append, never truncate: crash evidence from the previous core run must survive respawns.
        if !fm.fileExists(atPath: logFile) {
            fm.createFile(atPath: logFile, contents: nil)
        }
        let logHandle = FileHandle(forWritingAtPath: logFile)
        logHandle?.seekToEndOfFile()

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: nodeBin)
        proc.arguments = launchArgs
        proc.currentDirectoryURL = URL(fileURLWithPath: root)

        var env = ProcessInfo.processInfo.environment
        let home = NSHomeDirectory()
        let nodeDir = (nodeBin as NSString).deletingLastPathComponent
        let extraPaths = [
            nodeDir,
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "\(home)/.local/bin",
            "\(home)/.volta/bin",
            "\(home)/.npm-global/bin",
            "\(home)/.bun/bin",
            "\(home)/.cargo/bin",
        ].joined(separator: ":")
        env["PATH"] = "\(extraPaths):\(env["PATH"] ?? "/usr/bin:/bin")"
        env["PORT"] = "\(defaultPort)"
        // Always store user data in the canonical user data directory (~/Library/Application Support/Tedcub/data
        // unless TEDCUB_DATA_DIR is explicitly overridden), completely decoupled from .app bundle updates.
        let appSupportData = resolvedUserDataDir()
        try? FileManager.default.createDirectory(atPath: appSupportData, withIntermediateDirectories: true)
        if !isEmbeddedRoot {
            migrateLegacyDevDataIfNeeded(prototypeRoot: root, targetDataDir: appSupportData)
        }
        env["TEDCUB_DATA_DIR"] = appSupportData
        // Lets the core offer the self-iteration `tedcub_restart_core` tool (exit 75 → shell respawns it).
        env["TEDCUB_SHELL_SUPERVISED"] = "1"
        if (env["TEDCUB_USER_DOCUMENTS_DIR"] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
           let docsUrl = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
            env["TEDCUB_USER_DOCUMENTS_DIR"] = docsUrl.path
        }
        proc.environment = env

        if let handle = logHandle {
            proc.standardOutput = handle
            proc.standardError = handle
        }

        proc.terminationHandler = { [weak self] finished in
            guard let self = self else { return }
            // Exit code 75 = core asked for a deferred self-restart after all rooms went idle.
            guard finished.terminationStatus == 75, !self.isAppTerminating else { return }
            NSLog("[Tedcub] Core requested self-restart (exit 75); respawning.")
            DispatchQueue.main.async {
                self.loadStartupSplash(subtitle: "内核已更新，正在重启本地核心服务…")
            }
            DispatchQueue.global().asyncAfter(deadline: .now() + 0.8) {
                self.spawnAndWaitForCore()
            }
        }

        do {
            try proc.run()
            spawnedServerProcess = proc
            return true
        } catch {
            return false
        }
    }

    private func showBootError(_ message: String, title: String = "无法连接 Tedcub 本地核心", showNodeGuide: Bool = false) {
        let escapedTitle = title
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let escaped = message
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
        let nodeGuideHtml = showNodeGuide ? """
          <div class="steps">
            <div>1. 前往 <a href="https://nodejs.org/">nodejs.org</a> 下载安装 <strong>Node.js 22 LTS</strong>（macOS 通用安装包），或在终端执行 <code>brew install node</code>。</div>
            <div>2. 安装完成后点击下方按钮重新检测，无需重装 Tedcub。</div>
          </div>
          <div class="actions">
            <a class="btn primary" href="https://nodejs.org/">下载 Node.js 22+</a>
            <a class="btn" href="tedcub-retry://boot">重新检测</a>
          </div>
        """ : """
          <div class="actions">
            <a class="btn primary" href="tedcub-retry://boot">重试连接</a>
          </div>
        """
        let html = """
        <!doctype html>
        <html lang="zh-CN">
        <head><meta charset="utf-8" />
        <style>
          body { margin: 0; height: 100vh; display: flex; align-items: center; justify-content: center;
                 font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
                 background: transparent; color: #0f172a; padding: 24px; box-sizing: border-box; }
          .card { max-width: 480px; background: rgba(255,255,255,0.92); border: 1px solid #e2e8f0;
                  border-radius: 16px; padding: 24px; box-shadow: 0 10px 30px rgba(15,23,42,0.08); }
          h2 { margin: 0 0 8px; font-size: 16px; }
          p { margin: 0; font-size: 13px; color: #475569; line-height: 1.6; }
          .steps { margin-top: 14px; padding: 12px; border-radius: 10px; background: #f8fafc;
                   font-size: 12.5px; color: #334155; line-height: 1.7; }
          .steps code { background: #e2e8f0; padding: 1px 6px; border-radius: 5px; font-size: 12px; }
          .steps a { color: #0284c7; text-decoration: none; font-weight: 500; }
          .actions { margin-top: 16px; display: flex; gap: 10px; }
          .btn { display: inline-block; padding: 8px 14px; border-radius: 9px; font-size: 12.5px;
                 font-weight: 500; text-decoration: none; border: 1px solid #cbd5e1; color: #0f172a; background: #fff; }
          .btn.primary { background: #0f172a; color: #fff; border-color: #0f172a; }
          @media (prefers-color-scheme: dark) {
            body { color: #f1f5f9; }
            .card { background: rgba(28,31,38,0.94); border-color: #334155; }
            p { color: #94a3b8; }
            .steps { background: #0f172a; color: #cbd5e1; }
            .steps code { background: #1e293b; color: #e2e8f0; }
            .btn { background: #1e293b; border-color: #475569; color: #f1f5f9; }
            .btn.primary { background: #38bdf8; border-color: #38bdf8; color: #0f172a; }
          }
        </style></head>
        <body><div class="card"><h2>\(escapedTitle)</h2><p>\(escaped)</p>\(nodeGuideHtml)</div></body>
        </html>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }

    // MARK: - Open External Links in Default Browser

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        pushSystemAppearanceToWeb(force: true)
        pushWindowOcclusionToWeb(force: true)
        emitUpdateStateToWebView(TedcubUpdater.shared.snapshot())
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let nsErr = error as NSError
        if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled {
            return
        }
        NSLog("[Tedcub] Provisional navigation failed: %@", error.localizedDescription)
        recoverCoreIfDisconnected()
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        let nsErr = error as NSError
        if nsErr.domain == NSURLErrorDomain && nsErr.code == NSURLErrorCancelled {
            return
        }
        NSLog("[Tedcub] Navigation failed: %@", error.localizedDescription)
        recoverCoreIfDisconnected()
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        NSLog("[Tedcub] WKWebView content process terminated; reloading UI.")
        recoverCoreIfDisconnected()
    }

    func webView(
        _ webView: WKWebView,
        decidePolicyFor navigationAction: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        if let url = navigationAction.request.url,
           let scheme = url.scheme?.lowercased() {
            if scheme == "tedcub-retry" {
                decisionHandler(.cancel)
                loadStartupSplash(subtitle: "正在重新检测本地运行时与核心服务…")
                ensureCoreAndLoad()
                return
            }
            if (scheme == "http" || scheme == "https"),
               navigationAction.targetFrame?.isMainFrame == true,
               url.host != "127.0.0.1" && url.host != "localhost" {
                NSWorkspace.shared.open(url)
                decisionHandler(.cancel)
                return
            }
        }
        decisionHandler(.allow)
    }

    // MARK: - Native Shell Bridge (`window.TedcubNativeShell`)

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        // Security: only accept native bridge calls from the main frame of our local Tedcub origin.
        let originHost = message.frameInfo.securityOrigin.host.lowercased()
        guard message.frameInfo.isMainFrame,
              (originHost == "127.0.0.1" || originHost == "localhost"),
              message.frameInfo.securityOrigin.port == (self.targetAppURL.port ?? self.defaultPort) else {
            NSLog("[Tedcub] Blocked native bridge message from untrusted frame/origin: main=%@ host=%@ port=%ld",
                  message.frameInfo.isMainFrame ? "true" : "false",
                  originHost,
                  message.frameInfo.securityOrigin.port)
            return
        }
        guard let body = message.body as? [String: Any],
              let id = body["id"] as? Int,
              let method = body["method"] as? String else {
            return
        }
        let args = body["args"] as? [String: Any] ?? [:]

        switch method {
        case "getShellInfo":
            let bundlePath = Bundle.main.bundlePath
            let existsInApps = FileManager.default.fileExists(atPath: MacOsAppInstaller.applicationsAppURL.path)
            let shellVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.1"
            let shellBuild = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "001"
            let protoRoot = findPrototypeRoot()
            let isEmbeddedProto = protoRoot.flatMap { root in
                Bundle.main.resourcePath.map { root.hasPrefix($0) }
            } ?? false
            let isDevMode = protoRoot != nil && !isEmbeddedProto
            let effectiveMeta: (version: String, build: String) = {
                if let root = protoRoot, isDevMode {
                    return readExpectedVersionMeta(expectedRoot: root)
                }
                return (shellVersion, shellBuild)
            }()
            let info: [String: Any] = [
                "platform": "macos",
                "isNativeDesktop": true,
                "framelessTitlebar": true,
                "appVersion": effectiveMeta.version,
                "appBuild": effectiveMeta.build,
                "shellVersion": shellVersion,
                "shellBuild": shellBuild,
                "isDevMode": isDevMode,
                "bundleId": Bundle.main.bundleIdentifier ?? "com.hooosberg.tedcub",
                "appPath": bundlePath,
                "isInApplications": bundlePath.hasPrefix("/Applications/"),
                "installedInApplications": existsInApps,
            ]
            resolveBridge(id: id, ok: true, payload: info)

        case "reloadApp":
            DispatchQueue.main.async { [weak self] in
                self?.reloadWebView()
                self?.resolveBridge(id: id, ok: true, payload: true)
            }

        case "startWindowDrag":
            DispatchQueue.main.async { [weak self] in
                if let event = NSApp.currentEvent {
                    self?.window.performDrag(with: event)
                }
                self?.resolveBridge(id: id, ok: true, payload: true)
            }

        case "toggleWindowZoom":
            DispatchQueue.main.async { [weak self] in
                self?.window.performZoom(nil)
                self?.resolveBridge(id: id, ok: true, payload: true)
            }

        case "getSystemAppearance":
            DispatchQueue.main.async { [weak self] in
                let appearance = self?.currentSystemAppearance() ?? "light"
                self?.resolveBridge(id: id, ok: true, payload: appearance)
            }

        case "setAppearance":
            let mode = args["mode"] as? String ?? "system"
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let resolved = self.applyNativeAppearance(mode: mode)
                self.resolveBridge(id: id, ok: true, payload: resolved)
            }

        case "getUpdateState":
            resolveBridge(id: id, ok: true, payload: TedcubUpdater.shared.snapshot())

        case "checkForUpdates":
            TedcubUpdater.shared.checkNow(manual: true) { [weak self] state in
                self?.resolveBridge(id: id, ok: true, payload: state)
            }

        case "installUpdate":
            TedcubUpdater.shared.installAvailableUpdate { [weak self] state in
                self?.resolveBridge(id: id, ok: true, payload: state)
            }

        case "playNotificationSound":
            let soundId = (args["soundId"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let relUrl = (args["url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let volume = (args["volume"] as? NSNumber)?.doubleValue ?? 0.72
            let isPreview = args["isPreview"] as? Bool ?? false
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let played = self.playNativeNotificationSound(
                    soundId: soundId,
                    relativeUrl: relUrl,
                    volume: volume,
                    isPreview: isPreview
                )
                self.resolveBridge(id: id, ok: true, payload: played)
            }

        case "pickDirectory":
            let promptText = args["prompt"] as? String ?? "选择要授权的文件夹"
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let panel = NSOpenPanel()
                panel.canChooseFiles = false
                panel.canChooseDirectories = true
                panel.allowsMultipleSelection = false
                panel.canCreateDirectories = true
                panel.prompt = "授权此文件夹"
                if !promptText.isEmpty {
                    panel.message = promptText
                }
                panel.beginSheetModal(for: self.window) { response in
                    if response == .OK, let path = panel.url?.path {
                        self.resolveBridge(id: id, ok: true, payload: path)
                    } else {
                        self.resolveBridge(id: id, ok: true, payload: NSNull())
                    }
                }
            }

        case "pickLocalPaths":
            let promptText = args["prompt"] as? String ?? "选择文件、图片或文件夹（仅传本地路径，零上传）"
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let panel = NSOpenPanel()
                panel.canChooseFiles = true
                panel.canChooseDirectories = true
                panel.allowsMultipleSelection = true
                panel.resolvesAliases = true
                panel.prompt = "添加"
                if !promptText.isEmpty {
                    panel.message = promptText
                }
                panel.beginSheetModal(for: self.window) { response in
                    if response == .OK {
                        let items = TedcubWebView.buildLocalPathItems(from: panel.urls)
                        self.resolveBridge(id: id, ok: true, payload: items)
                    } else {
                        self.resolveBridge(id: id, ok: true, payload: [])
                    }
                }
            }

        case "checkOsPermissions":
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                guard let self = self else { return }
                let items = self.probeMacOsPermissions()
                self.resolveBridge(id: id, ok: true, payload: items)
            }

        case "requestFolderPermissions":
            // Explicitly probes Desktop/Documents/Downloads on a background queue so macOS presents
            // native TCC "Allow" prompts and registers Tedcub under Privacy -> Files & Folders.
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                guard let self = self else { return }
                let fm = FileManager.default
                let home = NSHomeDirectory()
                for rel in ["Documents", "Desktop", "Downloads"] {
                    let full = (home as NSString).appendingPathComponent(rel)
                    _ = try? fm.contentsOfDirectory(atPath: full)
                }
                let items = self.probeMacOsPermissions()
                self.resolveBridge(id: id, ok: true, payload: items)
            }

        case "openPermissionAssistant", "guideFullDiskAccess":
            // Proven LeanTake-style UX: open macOS System Settings directly AND float a native
            // always-on-top card with a real NSDraggingSource Tedcub.app icon right beside it!
            let paneRaw = args["pane"] as? String ?? "full_disk_access"
            let pane = MacOsPrivacyPane(rawValue: paneRaw) ?? .fullDiskAccess
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let openedSettings = self.showPermissionAssistant(pane: pane)
                self.resolveBridge(id: id, ok: true, payload: [
                    "openedSettings": openedSettings,
                    "revealedApp": true,
                    "appPath": Bundle.main.bundlePath,
                ])
            }

        case "installToApplications":
            let relaunch = args["relaunch"] as? Bool ?? false
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                guard let self = self else { return }
                let result = MacOsAppInstaller.installToApplications(relaunch: relaunch)
                DispatchQueue.main.async {
                    self.permissionPanel.refreshStatusIfVisible()
                }
                self.resolveBridge(id: id, ok: true, payload: result)
            }

        case "revealAppBundle":
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                NSWorkspace.shared.activateFileViewerSelecting([Bundle.main.bundleURL])
                self.resolveBridge(id: id, ok: true, payload: true)
            }

        case "openSystemPrivacy":
            let pane = args["pane"] as? String ?? "full_disk_access"
            let urlMap: [String: String] = [
                "full_disk_access": "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles",
                "files_and_folders": "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders",
                "accessibility": "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
                "screen_recording": "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
                "automation": "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
            ]
            let target = urlMap[pane] ?? urlMap["full_disk_access"]!
            let opened = URL(string: target).map { NSWorkspace.shared.open($0) } ?? false
            resolveBridge(id: id, ok: true, payload: opened)

        case "revealInFileManager":
            let rawPath = (args["targetPath"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !rawPath.isEmpty else {
                resolveBridge(id: id, ok: true, payload: false)
                return
            }
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let opened = self.revealPathInFinder(rawPath)
                self.resolveBridge(id: id, ok: true, payload: opened)
            }

        case "browserEnsureTab":
            let tabId = (args["tabId"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let urlStr = (args["url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let incognito = args["incognito"] as? Bool ?? false
            let profileId = (args["profileId"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let proxyServer = (args["proxyServer"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            DispatchQueue.main.async { [weak self] in
                guard let self = self, !tabId.isEmpty else {
                    self?.resolveBridge(id: id, ok: false, payload: "Invalid tabId")
                    return
                }
                self.ensureBrowserTab(
                    tabId: tabId,
                    urlString: urlStr,
                    incognito: incognito,
                    profileId: profileId,
                    proxyServer: proxyServer
                )
                self.resolveBridge(id: id, ok: true, payload: true)
            }

        case "browserNavigate":
            let tabId = args["tabId"] as? String ?? ""
            let urlStr = (args["url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let ok = self.navigateBrowserTab(tabId: tabId, urlString: urlStr)
                self.resolveBridge(id: id, ok: true, payload: ok)
            }

        case "browserAction":
            let tabId = args["tabId"] as? String ?? ""
            let action = args["action"] as? String ?? ""
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let ok = self.performBrowserAction(tabId: tabId, action: action)
                self.resolveBridge(id: id, ok: true, payload: ok)
            }

        case "browserSyncState":
            let visible = args["visible"] as? Bool ?? false
            let activeTabId = (args["activeTabId"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            let boundsDict = args["bounds"] as? [String: Any]
            let rawPanes = args["panes"] as? [[String: Any]]
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.browserVisible = visible
                self.activeBrowserTabId = (activeTabId?.isEmpty == true) ? nil : activeTabId
                if let b = boundsDict {
                    let x = (b["x"] as? NSNumber)?.doubleValue ?? 0
                    let y = (b["y"] as? NSNumber)?.doubleValue ?? 0
                    let w = (b["width"] as? NSNumber)?.doubleValue ?? 0
                    let h = (b["height"] as? NSNumber)?.doubleValue ?? 0
                    self.lastBrowserBoundsCss = NSRect(x: x, y: y, width: max(0, w), height: max(0, h))
                }
                var parsedPanes: [BrowserPaneSyncSlot] = []
                if let panes = rawPanes, !panes.isEmpty {
                    for p in panes.prefix(2) {
                        guard let tabId = (p["tabId"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
                              !tabId.isEmpty,
                              let pb = p["bounds"] as? [String: Any] else { continue }
                        let paneIdRaw = (p["paneId"] as? String ?? "primary").lowercased()
                        let paneId = paneIdRaw == "secondary" ? "secondary" : "primary"
                        let px = (pb["x"] as? NSNumber)?.doubleValue ?? 0
                        let py = (pb["y"] as? NSNumber)?.doubleValue ?? 0
                        let pw = (pb["width"] as? NSNumber)?.doubleValue ?? 0
                        let ph = (pb["height"] as? NSNumber)?.doubleValue ?? 0
                        parsedPanes.append(BrowserPaneSyncSlot(
                            paneId: paneId,
                            tabId: tabId,
                            boundsCss: NSRect(x: px, y: py, width: max(0, pw), height: max(0, ph))
                        ))
                    }
                }
                self.browserPaneSlots = parsedPanes
                self.applyBrowserLayout()
                self.resolveBridge(id: id, ok: true, payload: true)
            }

        case "browserSetVisible":
            let visible = args["visible"] as? Bool ?? false
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.browserVisible = visible
                self.applyBrowserLayout()
                self.resolveBridge(id: id, ok: true, payload: true)
            }

        case "browserCloseTab":
            let tabId = args["tabId"] as? String ?? ""
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.closeBrowserTab(tabId: tabId)
                self.resolveBridge(id: id, ok: true, payload: true)
            }

        case "browserCloseAllTabs":
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.disposeAllBrowserTabs(wipeIncognito: true)
                self.resolveBridge(id: id, ok: true, payload: true)
            }

        case "browserSleepTab":
            let tabId = (args["tabId"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.sleepBrowserTab(tabId: tabId) { payload in
                    self.resolveBridge(id: id, ok: true, payload: payload)
                }
            }

        case "browserWakeTab":
            let tabId = (args["tabId"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let urlStr = (args["url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let scrollY = (args["scrollY"] as? NSNumber)?.doubleValue ?? 0
            let incognito = args["incognito"] as? Bool ?? false
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let payload = self.wakeBrowserTab(tabId: tabId, urlString: urlStr, scrollY: scrollY, incognito: incognito)
                self.resolveBridge(id: id, ok: true, payload: payload)
            }

        case "browserListCookieDomains":
            let incognito = args["incognito"] as? Bool ?? false
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.listBrowserCookieDomains(incognito: incognito) { items in
                    self.resolveBridge(id: id, ok: true, payload: items)
                }
            }

        case "browserClearDomainData":
            let domain = (args["domain"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let incognito = args["incognito"] as? Bool ?? false
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.clearBrowserDomainData(domain: domain, incognito: incognito) { count in
                    self.resolveBridge(id: id, ok: true, payload: count)
                }
            }

        case "browserClearAllData":
            let incognito = args["incognito"] as? Bool ?? false
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.clearAllBrowserData(incognito: incognito) {
                    self.resolveBridge(id: id, ok: true, payload: true)
                }
            }

        case "browserImportCookies":
            let incognito = args["incognito"] as? Bool ?? false
            let rawCookies = args["cookies"] as? [[String: Any]] ?? []
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.importBrowserCookies(rawCookies: rawCookies, incognito: incognito) { summary in
                    self.resolveBridge(id: id, ok: true, payload: summary)
                }
            }

        case "browserExportCookies":
            let domain = (args["domain"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let incognito = args["incognito"] as? Bool ?? false
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                self.exportBrowserCookies(domain: domain, incognito: incognito) { items in
                    self.resolveBridge(id: id, ok: true, payload: items)
                }
            }

        case "browserExecScript":
            let tabId = args["tabId"] as? String ?? ""
            let script = args["script"] as? String ?? ""
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                guard let entry = self.resolveBrowserTabForAgent(tabId: tabId) else {
                    self.resolveBridge(id: id, ok: false, payload: "No built-in browser tab is available")
                    return
                }
                let trimmed = script.trimmingCharacters(in: .whitespacesAndNewlines)
                guard !trimmed.isEmpty else {
                    self.resolveBridge(id: id, ok: false, payload: "Script is empty")
                    return
                }
                let wrapped = "return await (async () => { return (\(trimmed)); })();"
                if #available(macOS 11.0, *) {
                    entry.webView.callAsyncJavaScript(wrapped, arguments: [:], in: nil, in: .page) { calcResult in
                        switch calcResult {
                        case .failure(let error):
                            self.resolveBridge(id: id, ok: false, payload: error.localizedDescription)
                        case .success(let value):
                            let res: [String: Any] = [
                                "ok": true,
                                "tabId": entry.tabId,
                                "url": entry.webView.url?.absoluteString ?? "",
                                "title": entry.webView.title ?? "",
                                "result": value,
                            ]
                            self.resolveBridge(id: id, ok: true, payload: res)
                        }
                    }
                } else {
                    entry.webView.evaluateJavaScript(trimmed) { result, error in
                        if let error = error {
                            self.resolveBridge(id: id, ok: false, payload: error.localizedDescription)
                            return
                        }
                        let res: [String: Any] = [
                            "ok": true,
                            "tabId": entry.tabId,
                            "url": entry.webView.url?.absoluteString ?? "",
                            "title": entry.webView.title ?? "",
                            "result": result ?? NSNull(),
                        ]
                        self.resolveBridge(id: id, ok: true, payload: res)
                    }
                }
            }

        case "browserCaptureScreenshot":
            let tabId = args["tabId"] as? String ?? ""
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                guard let entry = self.resolveBrowserTabForAgent(tabId: tabId) else {
                    self.resolveBridge(id: id, ok: false, payload: "No built-in browser tab is available")
                    return
                }
                entry.webView.takeSnapshot(with: nil) { image, error in
                    if let error = error {
                        self.resolveBridge(id: id, ok: false, payload: error.localizedDescription)
                        return
                    }
                    guard let image = image,
                          let tiff = image.tiffRepresentation,
                          let rep = NSBitmapImageRep(data: tiff),
                          let pngData = rep.representation(using: .png, properties: [:]) else {
                        self.resolveBridge(id: id, ok: false, payload: "Failed to encode screenshot PNG")
                        return
                    }
                    let res: [String: Any] = [
                        "ok": true,
                        "tabId": entry.tabId,
                        "url": entry.webView.url?.absoluteString ?? "",
                        "title": entry.webView.title ?? "",
                        "mimeType": "image/png",
                        "dataUrl": "data:image/png;base64," + pngData.base64EncodedString(),
                        "byteLength": pngData.count,
                    ]
                    self.resolveBridge(id: id, ok: true, payload: res)
                }
            }

        case "browserGetLogs":
            let tabId = args["tabId"] as? String ?? ""
            let clear = args["clear"] as? Bool ?? false
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                guard let entry = self.resolveBrowserTabForAgent(tabId: tabId) else {
                    self.resolveBridge(id: id, ok: false, payload: "No built-in browser tab is available")
                    return
                }
                let js = "typeof window.__tedcubGetLogs === 'function' ? window.__tedcubGetLogs(\(clear ? "true" : "false")) : []"
                entry.webView.evaluateJavaScript(js) { result, _ in
                    let res: [String: Any] = [
                        "ok": true,
                        "tabId": entry.tabId,
                        "url": entry.webView.url?.absoluteString ?? "",
                        "title": entry.webView.title ?? "",
                        "console": result ?? [],
                        "network": [],
                    ]
                    self.resolveBridge(id: id, ok: true, payload: res)
                }
            }

        case "browserListTabs":
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let rows: [[String: Any]] = self.browserTabs.values.map { entry in
                    [
                        "tabId": entry.tabId,
                        "incognito": entry.incognito,
                        "isActive": entry.tabId == self.activeBrowserTabId,
                        "url": entry.webView.url?.absoluteString ?? "",
                        "title": entry.webView.title ?? "",
                        "canGoBack": entry.webView.canGoBack,
                        "canGoForward": entry.webView.canGoForward,
                        "isLoading": entry.webView.isLoading,
                        "muted": entry.isMuted,
                        "zoomFactor": entry.zoomFactor,
                    ]
                }
                self.resolveBridge(id: id, ok: true, payload: rows)
            }

        case "browserSetTabMuted":
            let tabId = (args["tabId"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let muted = args["muted"] as? Bool ?? false
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let ok = self.setBrowserTabMuted(tabId: tabId, muted: muted)
                self.resolveBridge(id: id, ok: true, payload: ok)
            }

        case "browserSetTabZoom":
            let tabId = (args["tabId"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let zoomFactor = (args["zoomFactor"] as? NSNumber)?.doubleValue ?? 1.0
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let ok = self.setBrowserTabZoom(tabId: tabId, zoomFactor: zoomFactor)
                self.resolveBridge(id: id, ok: true, payload: ok)
            }

        case "browserListExtensions":
            resolveBridge(id: id, ok: true, payload: [])

        case "browserInstallExtension":
            resolveBridge(id: id, ok: true, payload: [
                "ok": false,
                "error": "macOS WKWebView 暂不支持 Chrome CRX 扩展",
            ])

        case "browserSetExtensionEnabled":
            resolveBridge(id: id, ok: true, payload: false)

        case "browserRemoveExtension":
            resolveBridge(id: id, ok: true, payload: false)

        case "browserListDownloads":
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let rows: [[String: Any]] = self.browserDownloadOrder.compactMap { dlId in
                    guard let entry = self.browserDownloads[dlId] else { return nil }
                    return self.serializeBrowserDownload(entry)
                }
                self.resolveBridge(id: id, ok: true, payload: rows)
            }

        case "browserControlDownload":
            let dlId = (args["id"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let dlAction = (args["action"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let ok = self.controlBrowserDownload(id: dlId, action: dlAction)
                self.resolveBridge(id: id, ok: true, payload: ok)
            }

        case "browserConfigureDownloads":
            let hasDefaultDir = args.keys.contains("defaultDir")
            let rawDir = (args["defaultDir"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let hasAsk = args.keys.contains("askWhereToSave")
            let askFlag = args["askWhereToSave"] as? Bool
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                if hasDefaultDir {
                    if rawDir.isEmpty {
                        self.browserDownloadDefaultDir = ""
                    } else {
                        let expanded = (rawDir as NSString).expandingTildeInPath
                        let url = URL(fileURLWithPath: expanded).standardizedFileURL
                        if (try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)) != nil {
                            self.browserDownloadDefaultDir = url.path
                        }
                    }
                }
                if hasAsk, let flag = askFlag {
                    self.browserDownloadAskWhereToSave = flag
                }
                let res: [String: Any] = [
                    "ok": true,
                    "defaultDir": self.resolveDefaultBrowserDownloadDir(),
                    "askWhereToSave": self.browserDownloadAskWhereToSave,
                ]
                self.resolveBridge(id: id, ok: true, payload: res)
            }

        case "browserStartDownload":
            let tabId = (args["tabId"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let urlStr = (args["url"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let suggestedName = (args["fileName"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let incognito = args["incognito"] as? Bool ?? false
            DispatchQueue.main.async { [weak self] in
                guard let self = self else { return }
                let res = self.startDirectBrowserDownload(
                    tabId: tabId,
                    urlString: urlStr,
                    suggestedFileName: suggestedName,
                    incognito: incognito
                )
                self.resolveBridge(id: id, ok: true, payload: res)
            }

        case "browserGetCapabilities":
            let caps: [String: Any] = [
                "engine": "wkwebview",
                "platform": "macos",
                "cdp": false,
                "silentFileUpload": false,
                "a11yTree": false,
                "fullPageScreenshot": false,
                "networkHar": false,
                "printToPdf": false,
                "multiProfile": true,
            ]
            resolveBridge(id: id, ok: true, payload: caps)

        case "browserCdpCall", "browserSetFileInputFiles", "browserGetA11yTree",
             "browserCaptureFullScreenshot", "browserNetworkCapture":
            resolveBridge(id: id, ok: false, payload: "CDP native method \(method) is only available on Windows WebView2; fallback to DOM runtime.")

        default:
            resolveBridge(id: id, ok: false, payload: "Unknown bridge method: \(method)")
        }
    }

    // MARK: - Native Embedded Browser (WKWebView)

    private func isAllowedBrowserURL(_ urlString: String) -> URL? {
        guard let url = URL(string: urlString),
              let scheme = url.scheme?.lowercased(),
              (scheme == "http" || scheme == "https") else {
            return nil
        }
        return url
    }

    private func resolveBrowserDataStore(incognito: Bool, profileId: String, proxyServer: String) -> WKWebsiteDataStore? {
        if incognito {
            if incognitoBrowserDataStore == nil {
                incognitoBrowserDataStore = WKWebsiteDataStore.nonPersistent()
            }
            return incognitoBrowserDataStore!
        }
        let trimmedProfile = profileId.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedProxy = proxyServer.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmedProfile.isEmpty || trimmedProfile == "default", trimmedProxy.isEmpty {
            return persistentBrowserDataStore
        }
        let cacheKey = "\(trimmedProfile)|\(trimmedProxy)"
        if let cached = browserDataStoresByProfile[cacheKey] {
            return cached
        }
        if #available(macOS 14.0, *) {
            // Deterministic UUID from profileId for isolated WKWebsiteDataStore storage.
            let digest = SHA256.hash(data: Data("tedcub-browser-profile:\(trimmedProfile.isEmpty ? "proxied" : trimmedProfile)".utf8))
            let bytes = Array(digest.prefix(16))
            let uuid = UUID(uuid: (
                bytes[0], bytes[1], bytes[2], bytes[3],
                bytes[4], bytes[5],
                (bytes[6] & 0x0F) | 0x50, bytes[7],
                (bytes[8] & 0x3F) | 0x80, bytes[9],
                bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]
            ))
            let store = WKWebsiteDataStore(forIdentifier: uuid)
            if !trimmedProxy.isEmpty {
                guard !trimmedProxy.contains("@"),
                      let proxyUrl = URL(string: trimmedProxy),
                      proxyUrl.scheme?.lowercased() == "http",
                      let host = proxyUrl.host?.lowercased(),
                      (host == "127.0.0.1" || host == "localhost"),
                      let portInt = proxyUrl.port,
                      portInt > 0, portInt <= 65535,
                      let nwPort = NWEndpoint.Port(rawValue: UInt16(portInt)) else {
                    // Fail CLOSED: never silently fall back to direct host IP when proxyServer is invalid.
                    return nil
                }
                let endpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: nwPort)
                let cfg = ProxyConfiguration(httpCONNECTProxy: endpoint)
                store.proxyConfigurations = [cfg]
            }
            browserDataStoresByProfile[cacheKey] = store
            return store
        }
        // Fail CLOSED on macOS < 14 when a proxied profile is requested (never leak direct host IP).
        if !trimmedProxy.isEmpty {
            return nil
        }
        let fallback = WKWebsiteDataStore.nonPersistent()
        browserDataStoresByProfile[cacheKey] = fallback
        return fallback
    }

    @discardableResult
    private func ensureBrowserTab(
        tabId: String,
        urlString: String,
        incognito: Bool,
        profileId: String = "",
        proxyServer: String = ""
    ) -> Bool {
        if let existing = browserTabs[tabId] {
            if let url = isAllowedBrowserURL(urlString) {
                existing.webView.load(URLRequest(url: url))
            }
            applyBrowserLayout()
            return true
        }
        guard let dataStore = resolveBrowserDataStore(
            incognito: incognito,
            profileId: profileId,
            proxyServer: proxyServer
        ) else {
            return false
        }
        let config = WKWebViewConfiguration()
        config.websiteDataStore = dataStore
        // Security isolation: never attach `tedcubBridge` or privileged user scripts.
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        let consoleHook = """
        (function(){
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
          Object.defineProperty(window, '__tedcubGetLogs', {
            value: function(clear){ var out = buf.slice(); if (clear) buf.length = 0; return out; },
            configurable: true, enumerable: false, writable: false
          });
        })();
        """
        config.userContentController.addUserScript(WKUserScript(source: consoleHook, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let ctrlClickHook = #"""
        (function(){
          if (window.__tedcubCtrlClickHookInstalled) return;
          window.__tedcubCtrlClickHookInstalled = true;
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
              if (raw) { var u = __tcResolveHttpUrl(raw); if (u) return u; }
              if (typeof el.href === 'string') { var u2 = __tcResolveHttpUrl(el.href); if (u2) return u2; }
              else if (el.href && typeof el.href.baseVal === 'string') { var u3 = __tcResolveHttpUrl(el.href.baseVal); if (u3) return u3; }
            }
            if (el.getAttribute) {
              var attrs = ['data-href', 'data-url', 'data-link', 'data-target-url', 'xlink:href'];
              for (var i = 0; i < attrs.length; i++) {
                var v = el.getAttribute(attrs[i]);
                if (v) { var u4 = __tcResolveHttpUrl(v); if (u4) return u4; }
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
                  if (sa) { var sau = __tcHrefFromEl(sa); if (sau) return sau; }
                }
              } catch(_) {}
            }
            var cardSel = '[data-video-id],[data-vkey],.videoBox,.phimage,.videoblock,.pcVideoListItem,ytd-reel-item-renderer,ytm-shorts-lockup-view-model,ytm-shorts-lockup-view-model-v2,ytd-rich-item-renderer,ytd-compact-video-renderer,ytd-video-renderer,[role="link"]';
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
          function __tcHandleBgOpenClick(e) {
            try {
              var isCtrlPrimary = e.type === 'click' && (e.ctrlKey || e.metaKey) && !e.altKey && e.button === 0;
              var isMiddleClick = e.type === 'auxclick' && e.button === 1;
              if (!isCtrlPrimary && !isMiddleClick) return;
              var href = __tcExtractEventLinkUrl(e);
              if (!href) return;
              e.preventDefault();
              e.stopPropagation();
              if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
              if (typeof __origOpen === 'function') { __origOpen.call(window, href, '_blank', 'noopener'); }
              else { window.open(href, '_blank', 'noopener'); }
            } catch(_) {}
          }
          window.addEventListener('click', __tcHandleBgOpenClick, true);
          window.addEventListener('auxclick', __tcHandleBgOpenClick, true);
        })();
        """#
        config.userContentController.addUserScript(WKUserScript(source: ctrlClickHook, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        let domRuntimeHook = #"(function(){if(window.__tedcubDom&&window.__tedcubDom.v===1)return{ok:true,v:1};function __tcGetHlTarget(e){if(!e||!e.getBoundingClientRect)return null;var r=e.getBoundingClientRect();if(r.width>=2&&r.height>=2)return e;try{var d=e.ownerDocument||document,l=e.id&&d.querySelector('label[for="'+e.id.replace(/"/g,'\\"')+'"]');if(l){var lr=l.getBoundingClientRect();if(lr.width>=2&&lr.height>=2)return l}var w=e.closest&&e.closest('label');if(w){var wr=w.getBoundingClientRect();if(wr.width>=2&&wr.height>=2)return w}if(e.parentElement){var pr=e.parentElement.getBoundingClientRect();if(pr.width>=2&&pr.height>=2)return e.parentElement}}catch(_){}return e};function __tcTopRect(e){var t=__tcGetHlTarget(e);if(!t||!t.getBoundingClientRect)return null;var r=t.getBoundingClientRect(),L=r.left,T=r.top,w=t.ownerDocument&&t.ownerDocument.defaultView,h=0;while(w&&w!==window&&h++<8){try{var f=w.frameElement;if(!f)break;var fr=f.getBoundingClientRect();L+=fr.left+(f.clientLeft||0);T+=fr.top+(f.clientTop||0);w=w.parent}catch(_){break}}return{left:L,top:T,width:Math.max(r.width,14),height:Math.max(r.height,14)}};function __tedcubHighlight(e,lbl,c){try{if(!document.body)return;var r=__tcTopRect(e);if(!r)return;var s=c||'#4f46e5',o=document.getElementById('__tedcub_ai_hl__');if(!o){o=document.createElement('div');o.id='__tedcub_ai_hl__';o.setAttribute('aria-hidden','true');o.style.cssText='position:fixed;pointer-events:none;z-index:2147483647;border-radius:6px;box-sizing:border-box;transition:opacity .24s ease-out,transform .14s ease-out;opacity:0;';var b=document.createElement('span');b.id='__tedcub_ai_hl_badge__';b.style.cssText='position:absolute;top:-20px;left:-2px;padding:1px 6px;border-radius:4px;font:600 10px/16px system-ui,-apple-system,sans-serif;color:#fff;white-space:nowrap;box-shadow:0 1px 4px rgba(0,0,0,.22);';o.appendChild(b);document.body.appendChild(o)}var bg=document.getElementById('__tedcub_ai_hl_badge__'),p=3,bl=Math.max(0,r.left-p),bt=Math.max(0,r.top-p);o.style.left=bl+'px';o.style.top=bt+'px';o.style.width=(r.width+p*2)+'px';o.style.height=(r.height+p*2)+'px';o.style.border='2px solid '+s;o.style.boxShadow='0 0 0 3px '+s+'33';o.style.background=s+'14';if(bg){bg.textContent=lbl||'AI';bg.style.background=s;bg.style.top=bt<22?'calc(100% + 4px)':'-20px'}if(window.__tedcubHlTimer)clearTimeout(window.__tedcubHlTimer);if(window.__tedcubHlFadeTimer)clearTimeout(window.__tedcubHlFadeTimer);o.style.opacity='1';o.style.transform='scale(1.015)';setTimeout(function(){if(o)o.style.transform='scale(1)'},90);window.__tedcubHlFadeTimer=setTimeout(function(){var n=document.getElementById('__tedcub_ai_hl__');if(n)n.style.opacity='0'},650);window.__tedcubHlTimer=setTimeout(function(){var n=document.getElementById('__tedcub_ai_hl__');if(n&&n.parentNode)n.parentNode.removeChild(n)},950)}catch(_){}};function __tcQueryDeep(sel,root,d){if(!root||d>5)return null;try{var f=root.querySelector?root.querySelector(sel):null;if(f)return f}catch(_){return null}var ns;try{ns=root.querySelectorAll?root.querySelectorAll('*'):[]}catch(_){ns=[]}for(var i=0;i<ns.length;i++){var n=ns[i];if(n.shadowRoot){var sh=__tcQueryDeep(sel,n.shadowRoot,d+1);if(sh)return sh}if(n.tagName==='IFRAME'){try{var id=n.contentDocument;if(id){var fh=__tcQueryDeep(sel,id,d+1);if(fh)return fh}}catch(_){}}}return null};function __tcPointDeep(x,y){var d=document,cx=x,cy=y,e=null;for(var h=0;h<6;h++){e=d.elementFromPoint(cx,cy);if(!e)break;if(e.shadowRoot&&typeof e.shadowRoot.elementFromPoint==='function'){var inn=e.shadowRoot.elementFromPoint(cx,cy);if(inn&&inn!==e){e=inn;continue}}if(e.tagName==='IFRAME'){try{var id=e.contentDocument;if(id){var fr=e.getBoundingClientRect();cx-=fr.left+(e.clientLeft||0);cy-=fr.top+(e.clientTop||0);d=id;continue}}catch(_){}}break}return e};function __tcCheckHighRiskUrl(){var u=String((typeof location!=='undefined'&&location&&location.href)||'');if(!u)return null;if(new RegExp("(?:captcha|recaptcha|hcaptcha|turnstile|arkoselabs|cdn-cgi\\/challenge|verify-human)",'i').test(u))return{reason:'captcha',url:u,message:'检测到人机验证/验证码页面，已自动交由人工处理，绝不模拟轨迹绕过。'};if(new RegExp("(?:^|\\/|_|-)(?:2fa|mfa|totp|otp|two-factor|second-factor|verify-device|security-check)(?:\\/|\\?|$|_|-)",'i').test(u))return{reason:'2fa',url:u,message:'检测到二次验证 (2FA/MFA) 边界，已自动交由人工完成验证。'};if(new RegExp("(?:checkout|payment|billing|cashier|pay\\.stripe\\.com|checkout\\.stripe\\.com|paypal\\.com\\/checkout|alipay|wxpay)",'i').test(u))return{reason:'payment',url:u,message:'检测到支付/结算高风控页面，已自动交由人工确认与操作。'};if(new RegExp("(?:^|\\/|\\.)(?:login|signin|sign-in|log-in|oauth2?|authorize|sso|auth)(?:\\/|\\?|$|\\.)|accounts\\.google\\.com|login\\.microsoftonline\\.com|github\\.com\\/login",'i').test(u))return{reason:'login',url:u,message:'检测到账号登录/OAuth 授权页面，已自动交由人工在真实浏览器中完成登录。'};return null};function __tcResolveTarget(c){var e=null;if(typeof c.ref==='number'){e=(window.__tedcubRefs&&window.__tedcubRefs[c.ref])||null;if(!e)return{err:'找不到 ref='+c.ref+' 对应'+(c.noun||'元素')+'，请先重新调用 extract_content。'}}else if(c.sel){e=__tcQueryDeep(c.sel,document,0);if(!e)return{err:'找不到选择器: '+c.sel}}else if(c.xy&&typeof c.x==='number'&&typeof c.y==='number'){e=__tcPointDeep(c.x,c.y);if(!e)return{err:'坐标 ('+c.x+', '+c.y+') 处无元素。'}}else if(c.fb==='active'){e=document.activeElement;if(!e)return{err:'无可用输入目标。'}}else if(c.fb==='activeOrBody'){e=document.activeElement||document.body;if(!e)return{err:'无可用按键目标。'}}else if(c.fb==='file'){e=__tcQueryDeep('input[type="file"]',document,0);if(!e)return{err:'页面未找到 <input type="file"> 文件上传控件。'}}else{return{err:c.req||'缺少目标定位参数。'}}return{el:e}};var __impactRe=new RegExp("(?:^|[\\s\"'[\\]=._:-])(?:submit|publish|send|post|delete|remove|destroy|confirm|pay|purchase|checkout|place[-_\\s]?order|transfer)(?:$|[\\s\"'[\\]=._:-])|(?:发送|发布|提交|删除|注销|确认支付|立即支付|下单|转账|付款)",'i');function __u(){return String((typeof location!=='undefined'&&location&&location.href)||'')}function __g(){var h=__tcCheckHighRiskUrl();return h?{ok:false,blockedBoundary:h.reason,url:h.url,message:h.message}:null}function __lbl(e){return(e.innerText||(e.getAttribute&&e.getAttribute('aria-label'))||e.tagName).replace(/\s+/g,' ').trim().slice(0,60)}var api={v:1,hl:__tedcubHighlight,qd:__tcQueryDeep,pd:__tcPointDeep,hr:__tcCheckHighRiskUrl,rt:__tcResolveTarget,click:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,xy:true,x:o.x,y:o.y,req:'click 需要提供 ref、selector 或 x+y。'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;if(o.semiAuto){var t=(el.getAttribute&&(el.getAttribute('type')||'')).toLowerCase();var probe=[el.innerText||'',(el.getAttribute&&el.getAttribute('aria-label'))||'',(el.getAttribute&&el.getAttribute('title'))||'',(el.getAttribute&&el.getAttribute('name'))||'',(el.getAttribute&&el.getAttribute('data-testid'))||'',typeof el.value==='string'?el.value:'',(el.tagName==='BUTTON'||el.tagName==='INPUT')&&t==='submit'?'submit':''].join(' ').replace(/\s+/g,' ').trim();if(probe&&__impactRe.test(probe)){try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI 建议点击 · 请人工确认','#d97706');var dl=__lbl(el);return{ok:true,draftBlocked:true,label:dl,url:__u(),message:'检测到高影响交互目标（'+dl+'），半自动共驾已高亮目标元素，请人工确认后点击。'}}}try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI · 点击','#4f46e5');try{el.click()}catch(e){return{ok:false,message:'点击异常: '+(e.message||e)}}return{ok:true,url:__u(),message:'已点击 <'+el.tagName.toLowerCase()+'> '+__lbl(el)}},hlOnly:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,xy:true,x:o.x,y:o.y,req:'高亮目标需要提供 ref、selector 或 x+y。'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,o.badge||'AI 建议点击 · 请人工确认','#d97706');return{ok:true,message:'已高亮待确认 <'+el.tagName.toLowerCase()+'> '+__lbl(el)}},type:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,noun:'输入框',fb:'active'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,o.badge||'AI · 输入',o.badge?'#d97706':'#0ea5e9');try{el.focus()}catch(_){}var text=String(o.text==null?'':o.text);if('value' in el){var win=(el.ownerDocument&&el.ownerDocument.defaultView)||window;var proto=el.tagName==='TEXTAREA'?win.HTMLTextAreaElement.prototype:win.HTMLInputElement.prototype;var setter=Object.getOwnPropertyDescriptor(proto,'value')?.set;if(setter)setter.call(el,text);else el.value=text;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))}else if(el.isContentEditable){var doc=el.ownerDocument||document;doc.execCommand('selectAll',false,null);doc.execCommand('insertText',false,text)}else{return{ok:false,message:'目标元素不支持文本输入: <'+el.tagName.toLowerCase()+'>'}}if(o.submit){el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));el.dispatchEvent(new KeyboardEvent('keypress',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));el.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',code:'Enter',keyCode:13,which:13,bubbles:true}));if(el.form&&typeof el.form.requestSubmit==='function'){try{el.form.requestSubmit()}catch(_){}}}return{ok:true,message:'已输入 '+text.length+' 字符'+(o.submit?' 并提交':'')}},hover:function(o){var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,xy:true,x:o.x,y:o.y,req:'hover 需要提供 ref、selector 或 x+y。'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI · 悬停','#8b5cf6');var r=el.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2,win=(el.ownerDocument&&el.ownerDocument.defaultView)||window,mo={bubbles:true,cancelable:true,view:win,clientX:cx,clientY:cy};try{if(typeof win.PointerEvent==='function'){el.dispatchEvent(new win.PointerEvent('pointerover',mo));el.dispatchEvent(new win.PointerEvent('pointerenter',Object.assign({},mo,{bubbles:false})));el.dispatchEvent(new win.PointerEvent('pointermove',mo))}el.dispatchEvent(new win.MouseEvent('mouseover',mo));el.dispatchEvent(new win.MouseEvent('mouseenter',Object.assign({},mo,{bubbles:false})));el.dispatchEvent(new win.MouseEvent('mousemove',mo))}catch(e){return{ok:false,message:'悬停事件异常: '+(e.message||e)}}return{ok:true,message:'已悬停 <'+el.tagName.toLowerCase()+'> '+__lbl(el)}},sel:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,noun:'下拉框',req:'select_option 需要提供 ref 或 selector。'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;if(el.tagName!=='SELECT')return{ok:false,message:'目标元素不是 <select> 下拉框（实际为 <'+el.tagName.toLowerCase()+'>）。自定义下拉组件请改用 click。'};var optsList=Array.from(el.options||[]);if(optsList.length===0)return{ok:false,message:'下拉框没有可选项。'};var targetOpt=null;if(typeof o.index==='number'){if(o.index>=0&&o.index<optsList.length)targetOpt=optsList[o.index]}else{var want=String(o.value==null?'':o.value).trim(),wl=want.toLowerCase();targetOpt=optsList.find(function(x){return x.value===want})||optsList.find(function(x){return(x.text||'').trim()===want})||optsList.find(function(x){return x.value.toLowerCase()===wl||(x.text||'').trim().toLowerCase()===wl})||null}if(!targetOpt)return{ok:false,message:'未找到匹配选项，可选前几项：'+optsList.slice(0,12).map(function(x){return(x.text||x.value).trim()}).join(' / ')};try{el.scrollIntoView({behavior:'instant',block:'center'})}catch(_){}__tedcubHighlight(el,'AI · 选择','#059669');var win=(el.ownerDocument&&el.ownerDocument.defaultView)||window,setter=Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype,'value')?.set;if(setter)setter.call(el,targetOpt.value);else el.value=targetOpt.value;targetOpt.selected=true;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return{ok:true,message:'已选择：'+(targetOpt.text||targetOpt.value).trim()+' (value='+targetOpt.value+')'}},key:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,fb:'activeOrBody'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;if(typeof o.ref==='number'||o.sel){try{el.focus()}catch(_){}}var rawSpec=String(o.key||''),parts=rawSpec.split('+').map(function(s){return s.trim()}).filter(Boolean),ctrlKey=false,altKey=false,shiftKey=false,metaKey=false,mainKey=parts.length?parts[parts.length-1]:rawSpec;for(var i=0;i<parts.length-1;i++){var m=parts[i].toLowerCase();if(m==='ctrl'||m==='control')ctrlKey=true;else if(m==='alt'||m==='option')altKey=true;else if(m==='shift')shiftKey=true;else if(m==='meta'||m==='cmd'||m==='command'||m==='win')metaKey=true}var km={enter:['Enter','Enter',13],escape:['Escape','Escape',27],esc:['Escape','Escape',27],tab:['Tab','Tab',9],space:[' ','Space',32],backspace:['Backspace','Backspace',8],delete:['Delete','Delete',46],arrowdown:['ArrowDown','ArrowDown',40],arrowup:['ArrowUp','ArrowUp',38],arrowleft:['ArrowLeft','ArrowLeft',37],arrowright:['ArrowRight','ArrowRight',39],home:['Home','Home',36],end:['End','End',35],pageup:['PageUp','PageUp',33],pagedown:['PageDown','PageDown',34]},mp=km[mainKey.toLowerCase()],key=mp?mp[0]:mainKey,code=mp?mp[1]:(mainKey.length===1&&/[a-z]/i.test(mainKey)?'Key'+mainKey.toUpperCase():mainKey),kc=mp?mp[2]:(mainKey.length===1?mainKey.toUpperCase().charCodeAt(0):0);if(el!==document.body&&el!==document.documentElement)__tedcubHighlight(el,'AI · 按键 '+rawSpec,'#d97706');var win=(el.ownerDocument&&el.ownerDocument.defaultView)||window,ei={key:key,code:code,keyCode:kc,which:kc,ctrlKey:ctrlKey,altKey:altKey,shiftKey:shiftKey,metaKey:metaKey,bubbles:true,cancelable:true},nc=el.dispatchEvent(new win.KeyboardEvent('keydown',ei));if(key==='Enter'||(key.length===1&&!ctrlKey&&!altKey&&!metaKey))el.dispatchEvent(new win.KeyboardEvent('keypress',ei));el.dispatchEvent(new win.KeyboardEvent('keyup',ei));if(nc&&key==='Enter'&&!ctrlKey&&!altKey&&!metaKey&&el.tagName==='INPUT'&&el.form&&typeof el.form.requestSubmit==='function'){try{el.form.requestSubmit()}catch(_){}}return{ok:true,message:'已在 <'+el.tagName.toLowerCase()+'> 按下 '+rawSpec}},upload:function(o){var g=__g();if(g)return g;var tr=__tcResolveTarget({ref:o.ref,sel:o.sel,noun:'文件输入框',fb:'file'});if(tr.err)return{ok:false,message:tr.err};var el=tr.el;if(el.tagName==='LABEL'){var doc=el.ownerDocument||document,tid=el.getAttribute('for'),lnk=tid?doc.getElementById(tid):el.querySelector('input[type="file"]');if(lnk)el=lnk}if(el.tagName!=='INPUT'||(el.getAttribute('type')||'').toLowerCase()!=='file')return{ok:false,message:'目标元素不是 <input type="file">（实际为 <'+el.tagName.toLowerCase()+'>）。'};var payload=o.files||[],dt=new DataTransfer();for(var i=0;i<payload.length;i++){var f=payload[i],bin=atob(f.base64),bytes=new Uint8Array(bin.length);for(var j=0;j<bin.length;j++)bytes[j]=bin.charCodeAt(j);dt.items.add(new File([bytes],f.name,{type:f.mimeType||'application/octet-stream'}))}__tedcubHighlight(el,'AI · 上传','#0d9488');el.files=dt.files;el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));return{ok:true,message:'已向文件输入框注入 '+payload.length+' 个文件：'+payload.map(function(x){return x.name}).join(', ')}}};Object.defineProperty(window,'__tedcubDom',{value:api,configurable:true,enumerable:false,writable:true});return{ok:true,v:1}})()"#
        config.userContentController.addUserScript(WKUserScript(source: domRuntimeHook, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let bv = BrowserTabWebView(frame: .zero, configuration: config)
        let delegate = BrowserTabDelegate(owner: self, tabId: tabId)
        bv.onFocus = { [weak self] in
            self?.emitNativeBrowserFocus(tabId: tabId)
        }
        bv.onZoomShortcut = { [weak self] delta in
            self?.emitNativeBrowserZoomShortcut(tabId: tabId, delta: delta)
        }
        bv.navigationDelegate = delegate
        bv.uiDelegate = delegate
        bv.isHidden = true
        window.contentView?.addSubview(bv, positioned: .above, relativeTo: webView)
        browserTabs[tabId] = BrowserTabEntry(
            tabId: tabId,
            incognito: incognito,
            profileId: profileId,
            proxyServer: proxyServer,
            webView: bv,
            delegate: delegate
        )
        if let url = isAllowedBrowserURL(urlString) {
            bv.load(URLRequest(url: url))
        }
        applyBrowserLayout()
        return true
    }

    private func resolveBrowserTabForAgent(tabId: String) -> BrowserTabEntry? {
        if !tabId.isEmpty, let entry = browserTabs[tabId] {
            return entry
        }
        if let activeId = activeBrowserTabId, let entry = browserTabs[activeId] {
            return entry
        }
        return browserTabs.values.first
    }

    private func navigateBrowserTab(tabId: String, urlString: String) -> Bool {
        guard let entry = browserTabs[tabId], let url = isAllowedBrowserURL(urlString) else {
            return false
        }
        entry.webView.load(URLRequest(url: url))
        return true
    }

    private func performBrowserAction(tabId: String, action: String) -> Bool {
        guard let entry = browserTabs[tabId] else { return false }
        switch action {
        case "back":
            if entry.webView.canGoBack { entry.webView.goBack() }
            return true
        case "forward":
            if entry.webView.canGoForward { entry.webView.goForward() }
            return true
        case "reload":
            entry.webView.reload()
            return true
        case "stop":
            entry.webView.stopLoading()
            return true
        default:
            return false
        }
    }

    private func applyBrowserLayout() {
        guard let contentView = window?.contentView else { return }
        let contentH = contentView.bounds.height

        if !browserPaneSlots.isEmpty {
            var visibleFramesByTabId: [String: NSRect] = [:]
            if browserVisible {
                for slot in browserPaneSlots.prefix(2) {
                    guard slot.boundsCss.width > 8,
                          slot.boundsCss.height > 8,
                          browserTabs[slot.tabId] != nil else { continue }
                    let frame = NSRect(
                        x: slot.boundsCss.origin.x,
                        y: contentH - slot.boundsCss.origin.y - slot.boundsCss.height,
                        width: slot.boundsCss.width,
                        height: slot.boundsCss.height
                    )
                    visibleFramesByTabId[slot.tabId] = frame
                }
            }
            for (tid, entry) in browserTabs {
                if let frame = visibleFramesByTabId[tid] {
                    entry.webView.frame = frame
                    entry.webView.isHidden = false
                } else {
                    entry.webView.isHidden = true
                }
            }
            return
        }

        let show = browserVisible
            && activeBrowserTabId != nil
            && browserTabs[activeBrowserTabId!] != nil
            && lastBrowserBoundsCss.width > 8
            && lastBrowserBoundsCss.height > 8

        let frame = NSRect(
            x: lastBrowserBoundsCss.origin.x,
            y: contentH - lastBrowserBoundsCss.origin.y - lastBrowserBoundsCss.height,
            width: lastBrowserBoundsCss.width,
            height: lastBrowserBoundsCss.height
        )
        for (tid, entry) in browserTabs {
            if show && tid == activeBrowserTabId {
                entry.webView.frame = frame
                entry.webView.isHidden = false
            } else {
                entry.webView.isHidden = true
            }
        }
    }

    func restorePendingBrowserScrollY(tabId: String, webView: WKWebView) {
        guard let y = pendingBrowserScrollY.removeValue(forKey: tabId), y > 0 else { return }
        let script = "window.scrollTo(0, \(Int(y.rounded())));"
        webView.evaluateJavaScript(script, completionHandler: nil)
    }

    private func sleepBrowserTab(tabId: String, completion: @escaping ([String: Any]) -> Void) {
        guard !tabId.isEmpty else {
            completion(["ok": false])
            return
        }
        if tabId == activeBrowserTabId {
            completion(["ok": false])
            return
        }
        if let existingSnap = sleepingBrowserTabs[tabId] {
            completion(["ok": true, "level": "deep", "scrollY": existingSnap.scrollY])
            return
        }
        guard let entry = browserTabs[tabId] else {
            completion(["ok": false])
            return
        }
        let currentUrl = entry.webView.url?.absoluteString ?? ""
        let currentTitle = entry.webView.title ?? ""
        entry.webView.evaluateJavaScript("Number(window.scrollY || 0)") { [weak self] value, _ in
            guard let self = self else { return }
            if tabId == self.activeBrowserTabId {
                self.applyBrowserLayout()
                completion(["ok": false])
                return
            }
            let scrollY = max(0, (value as? NSNumber)?.doubleValue ?? 0)
            guard let removed = self.browserTabs.removeValue(forKey: tabId) else {
                completion(["ok": false])
                return
            }
            removed.webView.stopLoading()
            removed.webView.removeFromSuperview()
            // WKWebView has no public TrySuspend API; snapshot state and release the view.
            // Persistent WKWebsiteDataStore keeps cookies and logins intact for wake/recreate.
            self.sleepingBrowserTabs[tabId] = BrowserSleepingTab(
                tabId: tabId,
                incognito: removed.incognito,
                profileId: removed.profileId,
                proxyServer: removed.proxyServer,
                url: currentUrl,
                title: currentTitle,
                scrollY: scrollY
            )
            self.applyBrowserLayout()
            completion(["ok": true, "level": "deep", "scrollY": scrollY])
        }
    }

    private func wakeBrowserTab(tabId: String, urlString: String, scrollY: Double, incognito: Bool) -> [String: Any] {
        guard !tabId.isEmpty else {
            return ["ok": false]
        }
        if browserTabs[tabId] != nil {
            if tabId == activeBrowserTabId {
                applyBrowserLayout()
            }
            return ["ok": true, "restoredFrom": "active"]
        }
        var targetUrl = urlString
        var restoreY = scrollY
        var targetIncognito = incognito
        var targetProfileId = ""
        var targetProxyServer = ""
        if let snap = sleepingBrowserTabs.removeValue(forKey: tabId) {
            if targetUrl.isEmpty { targetUrl = snap.url }
            if restoreY <= 0 { restoreY = snap.scrollY }
            targetIncognito = snap.incognito
            targetProfileId = snap.profileId
            targetProxyServer = snap.proxyServer
        }
        guard isAllowedBrowserURL(targetUrl) != nil else {
            return ["ok": false]
        }
        if restoreY > 0 {
            pendingBrowserScrollY[tabId] = restoreY
        }
        let created = ensureBrowserTab(
            tabId: tabId,
            urlString: targetUrl,
            incognito: targetIncognito,
            profileId: targetProfileId,
            proxyServer: targetProxyServer
        )
        if !created {
            return ["ok": false, "error": "Failed to bind isolated browser proxy"]
        }
        return ["ok": true, "restoredFrom": "recreated"]
    }

    private func closeBrowserTab(tabId: String) {
        sleepingBrowserTabs.removeValue(forKey: tabId)
        pendingBrowserScrollY.removeValue(forKey: tabId)
        guard let entry = browserTabs.removeValue(forKey: tabId) else { return }
        entry.webView.stopLoading()
        entry.webView.removeFromSuperview()
        if activeBrowserTabId == tabId {
            activeBrowserTabId = nil
        }
        let hasOtherIncognito = browserTabs.values.contains(where: { $0.incognito })
            || sleepingBrowserTabs.values.contains(where: { $0.incognito })
        if entry.incognito && !hasOtherIncognito {
            if let store = incognitoBrowserDataStore {
                store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {}
                incognitoBrowserDataStore = nil
            }
        }
        applyBrowserLayout()
    }

    private func disposeAllBrowserTabs(wipeIncognito: Bool) {
        browserVisible = false
        activeBrowserTabId = nil
        browserPaneSlots.removeAll()
        for entry in browserTabs.values {
            entry.webView.stopLoading()
            entry.webView.removeFromSuperview()
        }
        browserTabs.removeAll()
        sleepingBrowserTabs.removeAll()
        pendingBrowserScrollY.removeAll()
        if wipeIncognito, let store = incognitoBrowserDataStore {
            store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {}
            incognitoBrowserDataStore = nil
        }
    }

    private func listBrowserCookieDomains(incognito: Bool, completion: @escaping ([[String: Any]]) -> Void) {
        guard let store: WKWebsiteDataStore = incognito ? incognitoBrowserDataStore : persistentBrowserDataStore else {
            completion([])
            return
        }
        store.httpCookieStore.getAllCookies { cookies in
            var counts: [String: Int] = [:]
            var sessions: [String: Bool] = [:]
            for c in cookies {
                let d = c.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
                if d.isEmpty { continue }
                counts[d, default: 0] += 1
                sessions[d] = (sessions[d] ?? false) || c.isSessionOnly
            }
            let items: [[String: Any]] = counts.map { (k, v) in
                ["domain": k, "cookieCount": v, "hasSessionCookie": sessions[k] ?? false]
            }.sorted { a, b in
                let ca = a["cookieCount"] as? Int ?? 0
                let cb = b["cookieCount"] as? Int ?? 0
                if ca != cb { return ca > cb }
                return (a["domain"] as? String ?? "") < (b["domain"] as? String ?? "")
            }
            completion(items)
        }
    }

    private func clearBrowserDomainData(domain: String, incognito: Bool, completion: @escaping (Int) -> Void) {
        let target = domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
        guard !target.isEmpty,
              let store: WKWebsiteDataStore = incognito ? incognitoBrowserDataStore : persistentBrowserDataStore else {
            completion(0)
            return
        }
        store.httpCookieStore.getAllCookies { cookies in
            let matching = cookies.filter { c in
                let d = c.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
                return d == target || d.hasSuffix("." + target)
            }
            if matching.isEmpty {
                completion(0)
                return
            }
            let group = DispatchGroup()
            for c in matching {
                group.enter()
                store.httpCookieStore.delete(c) { group.leave() }
            }
            group.notify(queue: .main) {
                store.fetchDataRecords(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes()) { records in
                    let recs = records.filter { r in
                        let dn = r.displayName.lowercased()
                        return dn == target || dn.hasSuffix("." + target)
                    }
                    if !recs.isEmpty {
                        store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), for: recs) {
                            completion(matching.count)
                        }
                    } else {
                        completion(matching.count)
                    }
                }
            }
        }
    }

    private func clearAllBrowserData(incognito: Bool, completion: @escaping () -> Void) {
        guard let store: WKWebsiteDataStore = incognito ? incognitoBrowserDataStore : persistentBrowserDataStore else {
            completion()
            return
        }
        store.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {
            completion()
        }
    }

    private func importBrowserCookies(rawCookies: [[String: Any]], incognito: Bool, completion: @escaping ([String: Any]) -> Void) {
        guard let store: WKWebsiteDataStore = incognito ? incognitoBrowserDataStore : persistentBrowserDataStore else {
            completion([
                "imported": 0,
                "failed": 0,
                "errors": [incognito ? "No active incognito browser session." : "No active browser profile yet."],
            ])
            return
        }
        let maxUnixSec = 253370764800.0
        var imported = 0
        var failed = 0
        var errors: [String] = []
        let group = DispatchGroup()

        for item in rawCookies {
            let name = (item["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let value: String
            if let v = item["value"] as? String {
                value = v
            } else if let v = item["value"] {
                value = "\(v)"
            } else {
                value = ""
            }
            let rawDomain = (item["domain"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            var path = (item["path"] as? String ?? "/").trimmingCharacters(in: .whitespacesAndNewlines)
            if path.isEmpty { path = "/" }
            if !path.hasPrefix("/") { path = "/" + path }

            let cleanHost = rawDomain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
            if name.isEmpty || cleanHost.isEmpty {
                failed += 1
                if errors.count < 8 { errors.append("Missing name or domain") }
                continue
            }

            var hostOnly = item["hostOnly"] as? Bool ?? !rawDomain.hasPrefix(".")
            var secure = item["secure"] as? Bool ?? false
            let httpOnly = item["httpOnly"] as? Bool ?? false
            let sameSiteStr = (item["sameSite"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()

            if name.hasPrefix("__Secure-") {
                secure = true
            }
            if name.hasPrefix("__Host-") {
                secure = true
                path = "/"
                hostOnly = true
            }

            let cookieDomain = hostOnly ? cleanHost : ("." + cleanHost)
            var props: [HTTPCookiePropertyKey: Any] = [
                .name: name,
                .value: value,
                .domain: cookieDomain,
                .path: path,
            ]
            if secure {
                props[.secure] = "TRUE"
            }
            if httpOnly {
                props[HTTPCookiePropertyKey("HttpOnly")] = "TRUE"
            }
            if sameSiteStr == "none" || sameSiteStr == "norestriction" {
                props[.secure] = "TRUE"
                if #available(macOS 10.15, *) {
                    props[.sameSitePolicy] = HTTPCookieStringPolicy(rawValue: "none")
                }
            } else if sameSiteStr == "strict" {
                if #available(macOS 10.15, *) {
                    props[.sameSitePolicy] = HTTPCookieStringPolicy.sameSiteStrict
                }
            } else {
                if #available(macOS 10.15, *) {
                    props[.sameSitePolicy] = HTTPCookieStringPolicy.sameSiteLax
                }
            }

            let isSession = item["isSession"] as? Bool ?? false
            if !isSession, let rawExp = item["expires"] {
                let expNum: Double?
                if let d = rawExp as? Double { expNum = d }
                else if let i = rawExp as? Int { expNum = Double(i) }
                else if let n = rawExp as? NSNumber { expNum = n.doubleValue }
                else { expNum = nil }
                if let exp = expNum, exp.isFinite, exp > 0 {
                    let clamped = min(max(exp, 1.0), maxUnixSec)
                    props[.expires] = Date(timeIntervalSince1970: clamped)
                }
            }

            guard let cookie = HTTPCookie(properties: props) else {
                failed += 1
                if errors.count < 8 { errors.append("\(name)@\(cookieDomain): invalid cookie properties") }
                continue
            }
            imported += 1
            group.enter()
            store.httpCookieStore.setCookie(cookie) {
                group.leave()
            }
        }

        group.notify(queue: .main) {
            var summary: [String: Any] = [
                "imported": imported,
                "failed": failed,
            ]
            if !errors.isEmpty { summary["errors"] = errors }
            completion(summary)
        }
    }

    private func exportBrowserCookies(domain: String, incognito: Bool, completion: @escaping ([[String: Any]]) -> Void) {
        guard let store: WKWebsiteDataStore = incognito ? incognitoBrowserDataStore : persistentBrowserDataStore else {
            completion([])
            return
        }
        let filter = domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
        store.httpCookieStore.getAllCookies { cookies in
            var result: [[String: Any]] = []
            for c in cookies {
                let rawCd = c.domain.trimmingCharacters(in: .whitespacesAndNewlines)
                let cleanCd = rawCd.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
                if !filter.isEmpty && cleanCd != filter && !cleanCd.hasSuffix("." + filter) {
                    continue
                }
                var sameSite = "lax"
                if #available(macOS 10.15, *) {
                    if let p = c.sameSitePolicy {
                        if p.rawValue.lowercased() == "none" { sameSite = "none" }
                        else if p == .sameSiteStrict { sameSite = "strict" }
                    }
                }
                var row: [String: Any] = [
                    "name": c.name,
                    "value": c.value,
                    "domain": rawCd,
                    "path": c.path.isEmpty ? "/" : c.path,
                    "hostOnly": !rawCd.hasPrefix("."),
                    "secure": c.isSecure,
                    "httpOnly": c.isHTTPOnly,
                    "isSession": c.isSessionOnly,
                    "sameSite": sameSite,
                ]
                if !c.isSessionOnly, let exp = c.expiresDate {
                    let ts = exp.timeIntervalSince1970
                    if ts > 0 {
                        row["expires"] = floor(ts)
                    } else {
                        row["expires"] = NSNull()
                    }
                } else {
                    row["expires"] = NSNull()
                }
                result.append(row)
            }
            completion(result)
        }
    }

    func emitNativeBrowserState(tabId: String, webView bv: WKWebView, isLoading: Bool) {
        emitNativeBrowserEvent([
            "type": "state",
            "tabId": tabId,
            "url": bv.url?.absoluteString ?? "",
            "title": bv.title ?? "",
            "canGoBack": bv.canGoBack,
            "canGoForward": bv.canGoForward,
            "isLoading": isLoading,
        ])
    }

    func emitNativeBrowserNewTab(tabId: String, url: String, fromCtrlClick: Bool = false) {
        emitNativeBrowserEvent([
            "type": "new-tab",
            "tabId": tabId,
            "url": url,
            "fromCtrlClick": fromCtrlClick,
        ])
    }

    func emitNativeBrowserFocus(tabId: String) {
        emitNativeBrowserEvent([
            "type": "focus",
            "tabId": tabId,
        ])
    }

    func emitNativeBrowserZoomShortcut(tabId: String, delta: String) {
        emitNativeBrowserEvent([
            "type": "zoom-shortcut",
            "tabId": tabId,
            "delta": delta,
        ])
    }

    private func installBrowserFocusMonitors() {
        if browserEventMonitor == nil {
            browserEventMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] event in
                guard let self = self,
                      let win = self.window,
                      event.window === win,
                      self.browserVisible else {
                    return event
                }
                let loc = event.locationInWindow
                for entry in self.browserTabs.values where !entry.webView.isHidden {
                    let pt = entry.webView.convert(loc, from: nil)
                    if entry.webView.bounds.contains(pt) {
                        self.emitNativeBrowserFocus(tabId: entry.tabId)
                        break
                    }
                }
                return event
            }
        }
        if firstResponderObservation == nil, let win = window {
            firstResponderObservation = win.observe(\.firstResponder, options: [.new]) { [weak self] _, change in
                guard let self = self,
                      self.browserVisible,
                      let view = change.newValue as? NSView else { return }
                for entry in self.browserTabs.values where !entry.webView.isHidden {
                    if view === entry.webView || view.isDescendant(of: entry.webView) {
                        self.emitNativeBrowserFocus(tabId: entry.tabId)
                        break
                    }
                }
            }
        }
    }

    private func buildMuteMediaScript(muted: Bool) -> String {
        let m = muted ? "true" : "false"
        return """
        (function(muted){
          window.__tedcubMuted = Boolean(muted);
          function applyMute(root){
            try {
              var els = (root || document).querySelectorAll('audio, video');
              for (var i = 0; i < els.length; i++) {
                if (window.__tedcubMuted) {
                  if (typeof els[i].dataset.tedcubOrigMuted === 'undefined') {
                    els[i].dataset.tedcubOrigMuted = els[i].muted ? '1' : '0';
                  }
                  els[i].muted = true;
                } else {
                  if (els[i].dataset.tedcubOrigMuted === '0') els[i].muted = false;
                  delete els[i].dataset.tedcubOrigMuted;
                }
              }
            } catch(_) {}
          }
          applyMute(document);
          if (!window.__tedcubMuteObserver && typeof MutationObserver !== 'undefined') {
            window.__tedcubMuteObserver = new MutationObserver(function(mutations){
              if (!window.__tedcubMuted) return;
              for (var i = 0; i < mutations.length; i++) {
                var nodes = mutations[i].addedNodes;
                for (var j = 0; j < nodes.length; j++) {
                  var n = nodes[j];
                  if (!n || n.nodeType !== 1) continue;
                  if (n.tagName === 'AUDIO' || n.tagName === 'VIDEO') {
                    if (typeof n.dataset.tedcubOrigMuted === 'undefined') n.dataset.tedcubOrigMuted = n.muted ? '1' : '0';
                    n.muted = true;
                  } else if (n.querySelectorAll) {
                    applyMute(n);
                  }
                }
              }
            });
            var target = document.documentElement || document;
            if (target) window.__tedcubMuteObserver.observe(target, { childList: true, subtree: true });
          }
        })(\(m));
        """
    }

    func reapplyBrowserTabMuteIfNeeded(tabId: String, webView bv: WKWebView) {
        guard let entry = browserTabs[tabId], entry.isMuted else { return }
        bv.evaluateJavaScript(buildMuteMediaScript(muted: true), completionHandler: nil)
    }

    private func setBrowserTabMuted(tabId: String, muted: Bool) -> Bool {
        guard let entry = browserTabs[tabId] else { return false }
        entry.isMuted = muted
        entry.webView.evaluateJavaScript(buildMuteMediaScript(muted: muted), completionHandler: nil)
        return true
    }

    private func setBrowserTabZoom(tabId: String, zoomFactor: Double) -> Bool {
        guard let entry = browserTabs[tabId] else { return false }
        let clamped = max(0.5, min(2.0, zoomFactor))
        entry.zoomFactor = clamped
        if #available(macOS 11.0, *) {
            entry.webView.pageZoom = CGFloat(clamped)
        }
        return true
    }

    func emitNativeBrowserError(tabId: String, url: String, message: String) {
        emitNativeBrowserEvent([
            "type": "error",
            "tabId": tabId,
            "url": url,
            "error": message,
        ])
    }

    // MARK: - Native Browser Downloads (WKDownload + URLSession)

    private func resolveDefaultBrowserDownloadDir() -> String {
        let fm = FileManager.default
        if !browserDownloadDefaultDir.isEmpty {
            if (try? fm.createDirectory(atPath: browserDownloadDefaultDir, withIntermediateDirectories: true)) != nil {
                return browserDownloadDefaultDir
            }
        }
        let urls = fm.urls(for: .downloadsDirectory, in: .userDomainMask)
        if let dir = urls.first {
            try? fm.createDirectory(at: dir, withIntermediateDirectories: true)
            return dir.path
        }
        return NSTemporaryDirectory()
    }

    private func sanitizeDownloadFileName(_ raw: String) -> String {
        let invalid = CharacterSet(charactersIn: "/\\:*?\"<>|\n\r\t")
        let base = (raw as NSString).lastPathComponent
        let cleaned = base.unicodeScalars.map { invalid.contains($0) ? "_" : String($0) }.joined().trimmingCharacters(in: .whitespacesAndNewlines)
        return cleaned.isEmpty ? "download" : cleaned
    }

    private func buildUniqueDownloadURL(dirPath: String, suggested: String) -> URL {
        let safe = sanitizeDownloadFileName(suggested)
        let dirURL = URL(fileURLWithPath: dirPath, isDirectory: true)
        var candidate = dirURL.appendingPathComponent(safe)
        let fm = FileManager.default
        if !fm.fileExists(atPath: candidate.path) {
            return candidate
        }
        let ns = safe as NSString
        let ext = ns.pathExtension
        let stem = ext.isEmpty ? safe : ns.deletingPathExtension
        for idx in 1...999 {
            let nextName = ext.isEmpty ? "\(stem) (\(idx))" : "\(stem) (\(idx)).\(ext)"
            candidate = dirURL.appendingPathComponent(nextName)
            if !fm.fileExists(atPath: candidate.path) {
                return candidate
            }
        }
        return dirURL.appendingPathComponent("\(stem)-\(UUID().uuidString.prefix(6))\(ext.isEmpty ? "" : ".\(ext)")")
    }

    private func isDangerousDownloadFileName(_ name: String) -> Bool {
        let ext = (name as NSString).pathExtension.lowercased()
        return !ext.isEmpty && Self.dangerousDownloadExtensions.contains(ext)
    }

    private func serializeBrowserDownload(_ entry: BrowserDownloadEntry) -> [String: Any] {
        var row: [String: Any] = [
            "id": entry.id,
            "tabId": entry.tabId,
            "url": entry.url,
            "fileName": entry.fileName,
            "savePath": entry.savePath,
            "mimeType": entry.mimeType,
            "state": entry.state,
            "bytesReceived": entry.bytesReceived,
            "totalBytes": entry.totalBytes,
            "canResume": entry.canResume,
            "error": entry.error,
            "startedAt": entry.startedAt,
            "incognito": entry.incognito,
        ]
        if entry.isDangerous {
            row["isDangerous"] = true
        }
        if !entry.dangerReason.isEmpty {
            row["dangerReason"] = entry.dangerReason
        }
        if let completedAt = entry.completedAt {
            row["completedAt"] = completedAt
        }
        return row
    }

    private func emitBrowserDownloadEvent(_ entry: BrowserDownloadEntry, force: Bool) {
        let now = Date().timeIntervalSince1970
        if !force && (now - entry.lastEmitAt) < 0.18 {
            return
        }
        entry.lastEmitAt = now
        emitNativeBrowserEvent([
            "type": "download",
            "tabId": entry.tabId,
            "download": serializeBrowserDownload(entry),
        ])
    }

    private func registerBrowserDownloadEntry(_ entry: BrowserDownloadEntry) {
        browserDownloads[entry.id] = entry
        browserDownloadOrder.removeAll(where: { $0 == entry.id })
        browserDownloadOrder.insert(entry.id, at: 0)
        while browserDownloadOrder.count > maxBrowserDownloads {
            guard let oldestId = browserDownloadOrder.last else { break }
            if let oldest = browserDownloads[oldestId], (oldest.state == "in_progress" || oldest.state == "paused") {
                break
            }
            browserDownloadOrder.removeLast()
            browserDownloads.removeValue(forKey: oldestId)
        }
        ensureBrowserDownloadPollTimer()
    }

    private func ensureBrowserDownloadPollTimer() {
        if browserDownloadPollTimer != nil { return }
        browserDownloadPollTimer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
            guard let self = self else { return }
            var hasActiveWK = false
            for entry in self.browserDownloads.values where entry.state == "in_progress" {
                if let wk = entry.wkDownload {
                    hasActiveWK = true
                    let p = wk.progress
                    entry.bytesReceived = max(entry.bytesReceived, p.completedUnitCount)
                    if p.totalUnitCount > 0 {
                        entry.totalBytes = p.totalUnitCount
                    }
                    self.emitBrowserDownloadEvent(entry, force: false)
                }
            }
            if !hasActiveWK {
                self.browserDownloadPollTimer?.invalidate()
                self.browserDownloadPollTimer = nil
            }
        }
    }

    func registerWKDownload(tabId: String, download: WKDownload) {
        // Entry is finalized in decideDestinationUsing where filename & response are available.
        let key = ObjectIdentifier(download)
        if browserDownloadByObjectId[key] == nil {
            browserDownloadByObjectId[key] = ""
        }
    }

    func decideWKDownloadDestination(
        tabId: String,
        download: WKDownload,
        response: URLResponse,
        suggestedFilename: String,
        completionHandler: @escaping (URL?) -> Void
    ) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else {
                completionHandler(nil)
                return
            }
            let dirPath = self.resolveDefaultBrowserDownloadDir()
            var targetURL = self.buildUniqueDownloadURL(dirPath: dirPath, suggested: suggestedFilename)
            if self.browserDownloadAskWhereToSave {
                let panel = NSSavePanel()
                panel.title = "保存下载文件"
                panel.directoryURL = URL(fileURLWithPath: dirPath, isDirectory: true)
                panel.nameFieldStringValue = self.sanitizeDownloadFileName(suggestedFilename)
                panel.canCreateDirectories = true
                if panel.runModal() != .OK || panel.url == nil {
                    completionHandler(nil)
                    return
                }
                targetURL = panel.url!
            }

            let isRisk = self.isDangerousDownloadFileName(targetURL.lastPathComponent)
            let pendingURL = isRisk ? URL(fileURLWithPath: targetURL.path + ".tedcub-pending") : nil

            let key = ObjectIdentifier(download)
            let existingId = self.browserDownloadByObjectId[key] ?? ""
            let incognito = self.browserTabs[tabId]?.incognito ?? false
            let entry: BrowserDownloadEntry
            if !existingId.isEmpty, let existing = self.browserDownloads[existingId] {
                entry = existing
                entry.savePath = targetURL.path
                entry.pendingPath = pendingURL?.path ?? ""
                entry.fileName = targetURL.lastPathComponent
                entry.isDangerous = isRisk
                entry.dangerReason = isRisk ? "risk_extension" : ""
                entry.state = "in_progress"
                entry.isPausing = false
                entry.wkDownload = download
            } else {
                let dlId = "dl_" + String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12)).lowercased()
                entry = BrowserDownloadEntry(
                    id: dlId,
                    tabId: tabId,
                    url: response.url?.absoluteString ?? download.originalRequest?.url?.absoluteString ?? "",
                    fileName: targetURL.lastPathComponent,
                    savePath: targetURL.path,
                    mimeType: response.mimeType ?? "",
                    incognito: incognito
                )
                entry.pendingPath = pendingURL?.path ?? ""
                entry.isDangerous = isRisk
                entry.dangerReason = isRisk ? "risk_extension" : ""
                entry.totalBytes = response.expectedContentLength > 0 ? response.expectedContentLength : -1
                entry.wkDownload = download
                self.browserDownloadByObjectId[key] = dlId
                self.registerBrowserDownloadEntry(entry)
            }
            self.emitBrowserDownloadEvent(entry, force: true)
            self.ensureBrowserDownloadPollTimer()
            completionHandler(pendingURL ?? targetURL)
        }
    }

    func finishWKDownload(_ download: WKDownload) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            let key = ObjectIdentifier(download)
            guard let dlId = self.browserDownloadByObjectId.removeValue(forKey: key),
                  let entry = self.browserDownloads[dlId] else { return }
            let activePath = !entry.pendingPath.isEmpty ? entry.pendingPath : entry.savePath
            if let attrs = try? FileManager.default.attributesOfItem(atPath: activePath),
               let size = (attrs[.size] as? NSNumber)?.int64Value {
                entry.bytesReceived = size
                if entry.totalBytes <= 0 { entry.totalBytes = size }
            }
            if entry.isDangerous || (!entry.pendingPath.isEmpty && FileManager.default.fileExists(atPath: entry.pendingPath)) {
                entry.state = "pending_confirm"
                if entry.dangerReason.isEmpty { entry.dangerReason = "risk_extension" }
            } else {
                entry.state = "completed"
                entry.completedAt = Int64(Date().timeIntervalSince1970 * 1000.0)
            }
            entry.canResume = false
            entry.error = ""
            entry.wkDownload = nil
            entry.resumeData = nil
            self.emitBrowserDownloadEvent(entry, force: true)
        }
    }

    func failWKDownload(_ download: WKDownload, error: Error, resumeData: Data?) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            let key = ObjectIdentifier(download)
            guard let dlId = self.browserDownloadByObjectId.removeValue(forKey: key),
                  let entry = self.browserDownloads[dlId] else { return }
            entry.wkDownload = nil
            entry.resumeData = resumeData
            if entry.isPausing {
                entry.isPausing = false
                entry.state = "paused"
                entry.canResume = resumeData != nil
                self.emitBrowserDownloadEvent(entry, force: true)
                return
            }
            if entry.state == "cancelled" {
                self.emitBrowserDownloadEvent(entry, force: true)
                return
            }
            entry.state = "interrupted"
            entry.canResume = resumeData != nil
            entry.error = error.localizedDescription
            entry.completedAt = Int64(Date().timeIntervalSince1970 * 1000.0)
            self.emitBrowserDownloadEvent(entry, force: true)
        }
    }

    private func startDirectBrowserDownload(tabId: String, urlString: String, suggestedFileName: String, incognito: Bool) -> [String: Any] {
        guard let url = isAllowedBrowserURL(urlString) else {
            return ["ok": false, "error": "仅支持 http:// 或 https:// 下载链接"]
        }
        let fallbackName: String
        if !suggestedFileName.isEmpty {
            fallbackName = suggestedFileName
        } else {
            let last = url.lastPathComponent
            fallbackName = (last.isEmpty || last == "/") ? "download" : last
        }
        let dirPath = resolveDefaultBrowserDownloadDir()
        var targetURL = buildUniqueDownloadURL(dirPath: dirPath, suggested: fallbackName)
        if browserDownloadAskWhereToSave {
            let panel = NSSavePanel()
            panel.title = "保存下载文件"
            panel.directoryURL = URL(fileURLWithPath: dirPath, isDirectory: true)
            panel.nameFieldStringValue = sanitizeDownloadFileName(fallbackName)
            panel.canCreateDirectories = true
            if panel.runModal() != .OK || panel.url == nil {
                return ["ok": false, "error": "已取消保存"]
            }
            targetURL = panel.url!
        }

        let dlId = "dl_" + String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(12)).lowercased()
        let entry = BrowserDownloadEntry(
            id: dlId,
            tabId: tabId,
            url: url.absoluteString,
            fileName: targetURL.lastPathComponent,
            savePath: targetURL.path,
            mimeType: "",
            incognito: incognito
        )
        let isRisk = isDangerousDownloadFileName(targetURL.lastPathComponent)
        if isRisk {
            entry.isDangerous = true
            entry.dangerReason = "risk_extension"
            entry.pendingPath = targetURL.path + ".tedcub-pending"
        }
        let task = browserDirectDownloadSession.downloadTask(with: url)
        entry.directTask = task
        browserDownloadByObjectId[ObjectIdentifier(task)] = dlId
        registerBrowserDownloadEntry(entry)
        emitBrowserDownloadEvent(entry, force: true)
        task.resume()
        return ["ok": true, "id": dlId]
    }

    func updateDirectDownloadProgress(task: URLSessionDownloadTask, bytesWritten: Int64, totalExpected: Int64) {
        let key = ObjectIdentifier(task)
        guard let dlId = browserDownloadByObjectId[key],
              let entry = browserDownloads[dlId] else { return }
        entry.bytesReceived = bytesWritten
        if totalExpected > 0 { entry.totalBytes = totalExpected }
        if entry.mimeType.isEmpty, let mime = task.response?.mimeType {
            entry.mimeType = mime
        }
        emitBrowserDownloadEvent(entry, force: false)
    }

    func finishDirectDownload(task: URLSessionDownloadTask, tempFile: URL, response: URLResponse?) {
        let key = ObjectIdentifier(task)
        guard let dlId = browserDownloadByObjectId.removeValue(forKey: key),
              let entry = browserDownloads[dlId] else {
            try? FileManager.default.removeItem(at: tempFile)
            return
        }
        let fm = FileManager.default
        let isRisk = entry.isDangerous || isDangerousDownloadFileName(entry.fileName)
        if isRisk && entry.pendingPath.isEmpty {
            entry.isDangerous = true
            if entry.dangerReason.isEmpty { entry.dangerReason = "risk_extension" }
            entry.pendingPath = entry.savePath + ".tedcub-pending"
        }
        let destURL = URL(fileURLWithPath: (isRisk && !entry.pendingPath.isEmpty) ? entry.pendingPath : entry.savePath)
        do {
            try fm.createDirectory(at: destURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            if fm.fileExists(atPath: destURL.path) {
                try fm.removeItem(at: destURL)
            }
            try fm.moveItem(at: tempFile, to: destURL)
            if let attrs = try? fm.attributesOfItem(atPath: destURL.path),
               let size = (attrs[.size] as? NSNumber)?.int64Value {
                entry.bytesReceived = size
                entry.totalBytes = size
            }
            if entry.mimeType.isEmpty, let mime = response?.mimeType {
                entry.mimeType = mime
            }
            if isRisk {
                entry.state = "pending_confirm"
                entry.canResume = false
                entry.error = ""
            } else {
                entry.state = "completed"
                entry.canResume = false
                entry.error = ""
                entry.completedAt = Int64(Date().timeIntervalSince1970 * 1000.0)
            }
        } catch {
            try? fm.removeItem(at: tempFile)
            entry.state = "interrupted"
            entry.error = error.localizedDescription
            entry.completedAt = Int64(Date().timeIntervalSince1970 * 1000.0)
        }
        entry.directTask = nil
        entry.resumeData = nil
        emitBrowserDownloadEvent(entry, force: true)
    }

    func failDirectDownload(task: URLSessionDownloadTask, error: Error, resumeData: Data?) {
        let key = ObjectIdentifier(task)
        guard let dlId = browserDownloadByObjectId.removeValue(forKey: key),
              let entry = browserDownloads[dlId] else { return }
        entry.directTask = nil
        entry.resumeData = resumeData
        if entry.isPausing {
            entry.isPausing = false
            entry.state = "paused"
            entry.canResume = resumeData != nil
            emitBrowserDownloadEvent(entry, force: true)
            return
        }
        if entry.state == "cancelled" {
            emitBrowserDownloadEvent(entry, force: true)
            return
        }
        entry.state = "interrupted"
        entry.canResume = resumeData != nil
        entry.error = error.localizedDescription
        entry.completedAt = Int64(Date().timeIntervalSince1970 * 1000.0)
        emitBrowserDownloadEvent(entry, force: true)
    }

    private func controlBrowserDownload(id dlId: String, action: String) -> Bool {
        let lower = action.lowercased()
        if lower == "clear" {
            let removeIds = browserDownloadOrder.filter { key in
                guard let e = browserDownloads[key] else { return true }
                return e.state != "in_progress" && e.state != "paused" && e.state != "pending_confirm"
            }
            for key in removeIds {
                browserDownloadOrder.removeAll(where: { $0 == key })
                browserDownloads.removeValue(forKey: key)
            }
            return true
        }
        if lower == "reveal" && (dlId.isEmpty || dlId == "__folder__") {
            let dir = resolveDefaultBrowserDownloadDir()
            try? FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
            return NSWorkspace.shared.open(URL(fileURLWithPath: dir, isDirectory: true))
        }
        guard !dlId.isEmpty, let entry = browserDownloads[dlId] else { return false }

        switch lower {
        case "pause":
            guard entry.state == "in_progress" else { return false }
            if let wk = entry.wkDownload {
                entry.isPausing = true
                wk.cancel { [weak self] data in
                    DispatchQueue.main.async {
                        guard let self = self else { return }
                        entry.wkDownload = nil
                        entry.isPausing = false
                        entry.resumeData = data
                        entry.state = "paused"
                        entry.canResume = data != nil
                        self.emitBrowserDownloadEvent(entry, force: true)
                    }
                }
                return true
            }
            if let task = entry.directTask {
                entry.isPausing = true
                task.cancel(byProducingResumeData: { [weak self] data in
                    DispatchQueue.main.async {
                        guard let self = self else { return }
                        entry.directTask = nil
                        entry.isPausing = false
                        entry.resumeData = data
                        entry.state = "paused"
                        entry.canResume = data != nil
                        self.emitBrowserDownloadEvent(entry, force: true)
                    }
                })
                return true
            }
            return false

        case "resume":
            guard let data = entry.resumeData else { return false }
            if let tab = resolveBrowserTabForAgent(tabId: entry.tabId) {
                tab.webView.resumeDownload(fromResumeData: data) { [weak self] newDownload in
                    DispatchQueue.main.async {
                        guard let self = self else { return }
                        newDownload.delegate = tab.delegate
                        entry.wkDownload = newDownload
                        entry.resumeData = nil
                        entry.state = "in_progress"
                        entry.error = ""
                        self.browserDownloadByObjectId[ObjectIdentifier(newDownload)] = entry.id
                        self.emitBrowserDownloadEvent(entry, force: true)
                        self.ensureBrowserDownloadPollTimer()
                    }
                }
                return true
            }
            let task = browserDirectDownloadSession.downloadTask(withResumeData: data)
            entry.directTask = task
            entry.resumeData = nil
            entry.state = "in_progress"
            entry.error = ""
            browserDownloadByObjectId[ObjectIdentifier(task)] = entry.id
            emitBrowserDownloadEvent(entry, force: true)
            task.resume()
            return true

        case "cancel":
            if entry.state == "in_progress" || entry.state == "paused" {
                entry.state = "cancelled"
                entry.canResume = false
                entry.isPausing = false
                entry.resumeData = nil
                entry.completedAt = Int64(Date().timeIntervalSince1970 * 1000.0)
                if let wk = entry.wkDownload {
                    wk.cancel { _ in }
                    entry.wkDownload = nil
                }
                if let task = entry.directTask {
                    task.cancel()
                    entry.directTask = nil
                }
                if !entry.pendingPath.isEmpty {
                    try? FileManager.default.removeItem(atPath: entry.pendingPath)
                    entry.pendingPath = ""
                }
                emitBrowserDownloadEvent(entry, force: true)
                return true
            }
            return false

        case "keep":
            let fm = FileManager.default
            let srcPath: String
            if !entry.pendingPath.isEmpty && fm.fileExists(atPath: entry.pendingPath) {
                srcPath = entry.pendingPath
            } else if fm.fileExists(atPath: entry.savePath) {
                srcPath = entry.savePath
            } else {
                return false
            }
            if srcPath != entry.savePath {
                var finalURL = URL(fileURLWithPath: entry.savePath)
                if fm.fileExists(atPath: finalURL.path) {
                    finalURL = buildUniqueDownloadURL(
                        dirPath: finalURL.deletingLastPathComponent().path,
                        suggested: finalURL.lastPathComponent
                    )
                }
                do {
                    try fm.createDirectory(at: finalURL.deletingLastPathComponent(), withIntermediateDirectories: true)
                    try fm.moveItem(at: URL(fileURLWithPath: srcPath), to: finalURL)
                    entry.savePath = finalURL.path
                    entry.fileName = finalURL.lastPathComponent
                } catch {
                    return false
                }
            }
            entry.pendingPath = ""
            entry.state = "completed"
            entry.error = ""
            entry.canResume = false
            entry.completedAt = Int64(Date().timeIntervalSince1970 * 1000.0)
            emitBrowserDownloadEvent(entry, force: true)
            return true

        case "discard":
            let fm = FileManager.default
            if !entry.pendingPath.isEmpty && fm.fileExists(atPath: entry.pendingPath) {
                try? fm.removeItem(atPath: entry.pendingPath)
            }
            if entry.state == "pending_confirm" && !entry.savePath.isEmpty && fm.fileExists(atPath: entry.savePath) {
                try? fm.removeItem(atPath: entry.savePath)
            }
            entry.pendingPath = ""
            entry.state = "cancelled"
            entry.error = ""
            entry.canResume = false
            entry.completedAt = Int64(Date().timeIntervalSince1970 * 1000.0)
            emitBrowserDownloadEvent(entry, force: true)
            return true

        case "open":
            guard !entry.savePath.isEmpty, FileManager.default.fileExists(atPath: entry.savePath) else { return false }
            return NSWorkspace.shared.open(URL(fileURLWithPath: entry.savePath))

        case "reveal":
            guard !entry.savePath.isEmpty else { return false }
            return revealPathInFinder(entry.savePath)

        case "remove":
            if entry.state == "in_progress" || entry.state == "paused" {
                entry.state = "cancelled"
                entry.wkDownload?.cancel { _ in }
                entry.directTask?.cancel()
            }
            if !entry.pendingPath.isEmpty {
                try? FileManager.default.removeItem(atPath: entry.pendingPath)
            }
            browserDownloadOrder.removeAll(where: { $0 == dlId })
            browserDownloads.removeValue(forKey: dlId)
            return true

        default:
            return false
        }
    }

    private func emitNativeBrowserEvent(_ detail: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: detail),
              let json = String(data: data, encoding: .utf8) else {
            return
        }
        let js = "window.dispatchEvent(new CustomEvent('tedcub:native-browser-event', { detail: \(json) }));"
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func runOpenCommand(_ arguments: [String]) -> Bool {
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        proc.arguments = arguments
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        do {
            try proc.run()
            proc.waitUntilExit()
            return proc.terminationStatus == 0
        } catch {
            return false
        }
    }

    private func revealPathInFinder(_ rawInput: String) -> Bool {
        var cleaned = rawInput.trimmingCharacters(in: .whitespacesAndNewlines)
        if cleaned.isEmpty { return false }

        // Web-relative upload URLs, HTTP URLs, or relative paths must fall back to the local Core server
        // which knows how to map /api/uploads/* and workspace-relative paths to disk.
        if cleaned.hasPrefix("/api/uploads/") ||
            cleaned.hasPrefix("http://") ||
            cleaned.hasPrefix("https://") {
            return false
        }

        if cleaned.hasPrefix("file://") {
            if let parsed = URL(string: cleaned), parsed.isFileURL {
                cleaned = parsed.path
            } else {
                let stripped = String(cleaned.dropFirst("file://".count))
                cleaned = stripped.removingPercentEncoding ?? stripped
            }
        }

        if !cleaned.hasPrefix("/") && !cleaned.hasPrefix("~") {
            return false
        }

        let expanded = (cleaned as NSString).expandingTildeInPath
        let fm = FileManager.default
        var isDir: ObjCBool = false

        if fm.fileExists(atPath: expanded, isDirectory: &isDir) {
            let resolvedURL = URL(fileURLWithPath: expanded).standardizedFileURL.resolvingSymlinksInPath()
            let isPackage = NSWorkspace.shared.isFilePackage(atPath: resolvedURL.path)
            if isDir.boolValue && !isPackage {
                if NSWorkspace.shared.open(resolvedURL) {
                    return true
                }
                return runOpenCommand([resolvedURL.path])
            } else {
                // Select files and macOS package bundles (.app, .xcodeproj, etc.) in Finder instead of launching them.
                // Prefer selectFile(_:inFileViewerRootedAtPath:) over activateFileViewerSelecting(_:)
                // because it returns a real Bool and avoids CFPasteboard sandbox extension failures on macOS 26.
                if NSWorkspace.shared.selectFile(resolvedURL.path, inFileViewerRootedAtPath: "") {
                    NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first?.activate(options: [])
                    return true
                }
                return runOpenCommand(["-R", resolvedURL.path])
            }
        }

        // Target file was deleted or moved: walk up to the nearest existing ancestor directory (never blindly open "/").
        var cursor = (expanded as NSString).deletingLastPathComponent
        while !cursor.isEmpty && cursor != "/" {
            var parentIsDir: ObjCBool = false
            if fm.fileExists(atPath: cursor, isDirectory: &parentIsDir), parentIsDir.boolValue {
                let dirURL = URL(fileURLWithPath: cursor).standardizedFileURL.resolvingSymlinksInPath()
                if NSWorkspace.shared.isFilePackage(atPath: dirURL.path) {
                    if NSWorkspace.shared.selectFile(dirURL.path, inFileViewerRootedAtPath: "") {
                        NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first?.activate(options: [])
                        return true
                    }
                    return runOpenCommand(["-R", dirURL.path])
                }
                if NSWorkspace.shared.open(dirURL) {
                    return true
                }
                return runOpenCommand([dirURL.path])
            }
            let next = (cursor as NSString).deletingLastPathComponent
            if next == cursor { break }
            cursor = next
        }

        return false
    }

    private func hasFullDiskAccess() -> Bool {
        let fm = FileManager.default
        let home = NSHomeDirectory()
        let fdaPaths = [
            (home as NSString).appendingPathComponent("Library/Application Support/com.apple.TCC/TCC.db"),
            (home as NSString).appendingPathComponent("Library/Safari"),
        ]
        for p in fdaPaths {
            if fm.isReadableFile(atPath: p) {
                return true
            }
        }
        return false
    }

    @discardableResult
    private func showPermissionAssistant(pane: MacOsPrivacyPane) -> Bool {
        let pb = NSPasteboard.general
        pb.clearContents()
        pb.setString(Bundle.main.bundlePath, forType: .string)

        let openedSettings = URL(string: pane.settingsURLString).map { NSWorkspace.shared.open($0) } ?? false

        permissionPanel.show(
            pane: pane,
            anchorWindow: window,
            probeFdaStatus: { [weak self] in
                self?.hasFullDiskAccess() ?? false
            },
            onExternalStatusRefresh: { [weak self] in
                self?.webView?.evaluateJavaScript(
                    "window.dispatchEvent(new CustomEvent('tedcub:window-focus'));",
                    completionHandler: nil
                )
            }
        )
        return openedSettings
    }

    private func probeMacOsPermissions() -> [[String: Any]] {
        let fm = FileManager.default
        let home = NSHomeDirectory()

        func probeDir(_ rel: String) -> Bool {
            let full = (home as NSString).appendingPathComponent(rel)
            return (try? fm.contentsOfDirectory(atPath: full)) != nil
        }

        let hasFda = hasFullDiskAccess()
        let hasAccessibility = AXIsProcessTrusted()
        let hasScreenRecording = CGPreflightScreenCaptureAccess()

        let docsOk = probeDir("Documents")
        let desktopOk = probeDir("Desktop")
        let downloadsOk = probeDir("Downloads")

        return [
            [
                "id": "documents",
                "label": "文稿目录 (~/Documents)",
                "status": docsOk ? "granted" : "denied",
                "detail": docsOk ? "可读取文稿目录" : "受 macOS 隐私保护，需在「文件和文件夹」中授权",
                "privacyPane": "files_and_folders",
            ],
            [
                "id": "desktop",
                "label": "桌面目录 (~/Desktop)",
                "status": desktopOk ? "granted" : "denied",
                "detail": desktopOk ? "可读取桌面目录" : "受 macOS 隐私保护，需在「文件和文件夹」中授权",
                "privacyPane": "files_and_folders",
            ],
            [
                "id": "downloads",
                "label": "下载目录 (~/Downloads)",
                "status": downloadsOk ? "granted" : "denied",
                "detail": downloadsOk ? "可读取下载目录" : "受 macOS 隐私保护，需在「文件和文件夹」中授权",
                "privacyPane": "files_and_folders",
            ],
            [
                "id": "full_disk_access",
                "label": "完全磁盘访问权限 (Full Disk Access)",
                "status": hasFda ? "granted" : "denied",
                "detail": hasFda ? "已授予，可无障碍访问已授权目录与本地文件" : "如需跨目录检索或访问受保护路径，建议在系统设置中勾选 Tedcub",
                "privacyPane": "full_disk_access",
            ],
            [
                "id": "accessibility",
                "label": "辅助功能 (Accessibility)",
                "status": hasAccessibility ? "granted" : "denied",
                "detail": hasAccessibility ? "已授予，AI 可执行窗口读取与鼠键控制" : "开启 AI 操控本机桌面应用时需要此权限",
                "privacyPane": "accessibility",
            ],
            [
                "id": "screen_recording",
                "label": "屏幕录制 (Screen Recording)",
                "status": hasScreenRecording ? "granted" : "denied",
                "detail": hasScreenRecording ? "已授予，AI 可查看屏幕画面并定位界面元素" : "开启 AI 识别屏幕与桌面截图时需要此权限（首次开启需重开应用）",
                "privacyPane": "screen_recording",
            ],
        ]
    }

    // MARK: - WKUIDelegate (Native <input type="file"> Open Panel & target="_blank" links)

    func webView(
        _ webView: WKWebView,
        runOpenPanelWith parameters: WKOpenPanelParameters,
        initiatedByFrame frame: WKFrameInfo,
        completionHandler: @escaping ([URL]?) -> Void
    ) {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.resolvesAliases = true
        panel.prompt = "选择"
        panel.message = parameters.allowsMultipleSelection ? "选择要添加到对话的文件或图片" : "选择要添加的文件"

        let handleResponse: (NSApplication.ModalResponse) -> Void = { response in
            if response == .OK {
                completionHandler(panel.urls)
            } else {
                completionHandler(nil)
            }
        }

        if let win = self.window {
            panel.beginSheetModal(for: win, completionHandler: handleResponse)
        } else {
            handleResponse(panel.runModal())
        }
    }

    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            if url.scheme == "http" || url.scheme == "https" {
                NSWorkspace.shared.open(url)
            }
        }
        return nil
    }

    // MARK: - Native Notification Sound Playback (`NSSound`)

    private func resolveSoundFileURL(soundId: String, relativeUrl: String) -> URL? {
        let rawName: String
        if !relativeUrl.isEmpty,
           let parsed = URL(string: relativeUrl),
           !parsed.lastPathComponent.isEmpty {
            rawName = parsed.lastPathComponent
        } else if !soundId.isEmpty {
            rawName = "\(soundId).mp3"
        } else {
            return nil
        }

        let safeName = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !safeName.isEmpty,
              !safeName.contains(".."),
              !safeName.contains("/"),
              !safeName.contains("\\") else {
            return nil
        }
        let ext = (safeName as NSString).pathExtension.lowercased()
        guard ["mp3", "wav", "m4a", "aac", "aiff"].contains(ext) else {
            return nil
        }

        let fm = FileManager.default
        var candidates: [URL] = []
        if let resURL = Bundle.main.resourceURL {
            candidates.append(resURL.appendingPathComponent("sounds/\(safeName)"))
            candidates.append(resURL.appendingPathComponent("prototype/packages/web-chat/dist/sounds/\(safeName)"))
        }
        if let root = findPrototypeRoot() {
            let rootURL = URL(fileURLWithPath: root, isDirectory: true)
            candidates.append(rootURL.appendingPathComponent("packages/web-chat/public/sounds/\(safeName)"))
            candidates.append(rootURL.appendingPathComponent("packages/web-chat/dist/sounds/\(safeName)"))
        }
        for url in candidates {
            var isDir: ObjCBool = false
            if fm.fileExists(atPath: url.path, isDirectory: &isDir), !isDir.boolValue {
                return url
            }
        }
        return nil
    }

    private func playNativeNotificationSound(
        soundId: String,
        relativeUrl: String,
        volume: Double,
        isPreview: Bool
    ) -> Bool {
        let clampedVol = min(1.0, max(0.0, volume))
        if clampedVol <= 0.005 {
            return true
        }
        guard let fileURL = resolveSoundFileURL(soundId: soundId, relativeUrl: relativeUrl),
              let sound = NSSound(contentsOf: fileURL, byReference: true) else {
            return false
        }
        if isPreview, let prev = activePreviewSound {
            prev.stop()
            activeNotificationSounds.removeValue(forKey: ObjectIdentifier(prev))
            activePreviewSound = nil
        }
        sound.volume = Float(clampedVol)
        sound.delegate = self
        let key = ObjectIdentifier(sound)
        activeNotificationSounds[key] = sound
        if isPreview {
            activePreviewSound = sound
        }
        if !sound.play() {
            activeNotificationSounds.removeValue(forKey: key)
            if activePreviewSound === sound {
                activePreviewSound = nil
            }
            return false
        }
        return true
    }

    func sound(_ sound: NSSound, didFinishPlaying flag: Bool) {
        let key = ObjectIdentifier(sound)
        activeNotificationSounds.removeValue(forKey: key)
        if activePreviewSound === sound {
            activePreviewSound = nil
        }
    }

    private func resolveBridge(id: Int, ok: Bool, payload: Any) {
        if id <= 0 { return }
        let jsonStr: String
        if payload is NSNull {
            jsonStr = "null"
        } else if let str = payload as? String {
            if let data = try? JSONSerialization.data(withJSONObject: [str]),
               let arr = String(data: data, encoding: .utf8), arr.count >= 2 {
                jsonStr = String(arr.dropFirst().dropLast())
            } else {
                jsonStr = "\"\""
            }
        } else if let b = payload as? Bool {
            jsonStr = b ? "true" : "false"
        } else if JSONSerialization.isValidJSONObject(payload),
                  let data = try? JSONSerialization.data(withJSONObject: payload),
                  let str = String(data: data, encoding: .utf8) {
            jsonStr = str
        } else {
            jsonStr = "null"
        }

        let js = "window.__tedcubBridgeResolve(\(id), \(ok ? "true" : "false"), \(jsonStr));"
        DispatchQueue.main.async { [weak self] in
            self?.webView.evaluateJavaScript(js, completionHandler: nil)
        }
    }
    func runHeadlessSelfCheck() -> Never {
        let arch: String
        #if arch(arm64)
        arch = "arm64"
        #elseif arch(x86_64)
        arch = "x86_64"
        #else
        arch = "unknown"
        #endif
        let osVer = ProcessInfo.processInfo.operatingSystemVersion
        let osStr = "\(osVer.majorVersion).\(osVer.minorVersion).\(osVer.patchVersion)"
        let protoRoot = findPrototypeRoot()
        let isEmbedded = protoRoot.flatMap { root in
            Bundle.main.resourcePath.map { root.hasPrefix($0) }
        } ?? false
        let serverDistExists = protoRoot.map {
            FileManager.default.fileExists(atPath: ($0 as NSString).appendingPathComponent("packages/server/dist/server.mjs"))
        } ?? false
        var outdatedInfo: (path: String, version: String)? = nil
        let nodeInfo = TedcubAppDelegate.resolveNodeBinary(onUnsupportedFound: { path, ver in
            outdatedInfo = (path: path, version: ver)
        })
        let payload: [String: Any] = [
            "ok": protoRoot != nil && serverDistExists && nodeInfo != nil,
            "arch": arch,
            "osVersion": osStr,
            "minSystemVersion": Bundle.main.object(forInfoDictionaryKey: "LSMinimumSystemVersion") as? String ?? "",
            "bundleVersion": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "",
            "bundleBuild": Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "",
            "prototypeRoot": protoRoot ?? "",
            "isEmbeddedRoot": isEmbedded,
            "serverDistExists": serverDistExists,
            "nodeBin": nodeInfo?.path ?? "",
            "nodeVersion": nodeInfo?.version ?? "",
            "nodeSupported": nodeInfo != nil,
            "outdatedNode": outdatedInfo.map { "\($0.version) (\($0.path))" } ?? "",
        ]
        if let data = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]),
           let str = String(data: data, encoding: .utf8) {
            print(str)
        }
        exit(0)
    }
}

let delegate = TedcubAppDelegate()
if CommandLine.arguments.contains("--self-check") {
    delegate.runHeadlessSelfCheck()
}

let app = NSApplication.shared
app.delegate = delegate
app.run()
