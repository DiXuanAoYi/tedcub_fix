import Cocoa

// MARK: - Layer 4: Native macOS Draggable-Icon Permission Assistant & App Installer
// Modeled after proven macOS TCC drag-recovery UX (NSDraggingSource with Bundle.main.bundleURL):
// Users drag the real Tedcub.app icon directly from this always-on-top native floating card
// straight into macOS System Settings -> Privacy & Security (Full Disk Access / Files & Folders).

enum MacOsPrivacyPane: String {
    case fullDiskAccess = "full_disk_access"
    case filesAndFolders = "files_and_folders"
    case accessibility = "accessibility"
    case screenRecording = "screen_recording"
    case automation = "automation"

    var settingsURLString: String {
        switch self {
        case .fullDiskAccess:
            return "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles"
        case .filesAndFolders:
            return "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders"
        case .accessibility:
            return "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
        case .screenRecording:
            return "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
        case .automation:
            return "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"
        }
    }

    var chineseTitle: String {
        switch self {
        case .fullDiskAccess:
            return "完全磁盘访问权限"
        case .filesAndFolders:
            return "文件和文件夹"
        case .accessibility:
            return "辅助功能"
        case .screenRecording:
            return "屏幕录制"
        case .automation:
            return "自动化"
        }
    }
}

// MARK: - LaunchServices Registration & One-Click /Applications Installer

enum MacOsAppInstaller {
    static let applicationsAppURL = URL(fileURLWithPath: "/Applications/Tedcub.app")
    private static let lsregisterPath = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

    static var isRunningFromApplications: Bool {
        Bundle.main.bundlePath.hasPrefix("/Applications/")
    }

    static var preferredBundleURL: URL {
        // Always drag the currently running signed bundle unless it's already in /Applications,
        // ensuring TCC records the exact TeamID + BundleID currently executing.
        return Bundle.main.bundleURL
    }

    static func registerWithLaunchServices(bundleURL: URL = Bundle.main.bundleURL) {
        guard FileManager.default.isExecutableFile(atPath: lsregisterPath) else { return }
        DispatchQueue.global(qos: .utility).async {
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: lsregisterPath)
            proc.arguments = ["-f", bundleURL.path]
            proc.standardOutput = Pipe()
            proc.standardError = Pipe()
            try? proc.run()
            proc.waitUntilExit()
        }
    }

    static func installToApplications(relaunch: Bool) -> [String: Any] {
        let sourceURL = Bundle.main.bundleURL
        let targetURL = applicationsAppURL
        let fm = FileManager.default

        if sourceURL.standardizedFileURL.path == targetURL.standardizedFileURL.path {
            registerWithLaunchServices(bundleURL: targetURL)
            return [
                "ok": true,
                "alreadyInstalled": true,
                "targetPath": targetURL.path,
                "relaunched": false,
            ]
        }

        do {
            if fm.fileExists(atPath: targetURL.path) {
                try fm.removeItem(at: targetURL)
            }
            try fm.copyItem(at: sourceURL, to: targetURL)
            registerWithLaunchServices(bundleURL: targetURL)

            var didRelaunch = false
            if relaunch {
                let config = NSWorkspace.OpenConfiguration()
                config.createsNewApplicationInstance = true
                NSWorkspace.shared.openApplication(at: targetURL, configuration: config) { _, _ in
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.45) {
                        NSApp.terminate(nil)
                    }
                }
                didRelaunch = true
            }

            return [
                "ok": true,
                "alreadyInstalled": false,
                "targetPath": targetURL.path,
                "relaunched": didRelaunch,
            ]
        } catch {
            return [
                "ok": false,
                "alreadyInstalled": false,
                "targetPath": targetURL.path,
                "relaunched": false,
                "error": error.localizedDescription,
            ]
        }
    }
}

// MARK: - Native Draggable App Icon Tile (NSDraggingSource)

private final class DynamicSurfaceView: NSView {
    private let colorProvider: () -> NSColor
    private let cornerRadius: CGFloat

    init(cornerRadius: CGFloat = 12, colorProvider: @escaping () -> NSColor) {
        self.cornerRadius = cornerRadius
        self.colorProvider = colorProvider
        super.init(frame: .zero)
        wantsLayer = true
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    override var wantsUpdateLayer: Bool { true }

    override func updateLayer() {
        super.updateLayer()
        effectiveAppearance.performAsCurrentDrawingAppearance {
            layer?.cornerRadius = cornerRadius
            layer?.backgroundColor = colorProvider().cgColor
        }
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        needsDisplay = true
    }
}

final class DraggableAppTileView: NSView, NSDraggingSource {
    private let iconView = NSImageView()
    private let nameField = NSTextField(labelWithString: "")
    private let hintField = NSTextField(labelWithString: "")
    private var mouseDownPoint: NSPoint?
    private var isDraggingNow = false
    private var isPressed = false
    private var targetURL: URL
    var onDragCompleted: (() -> Void)?

    init(targetURL: URL = MacOsAppInstaller.preferredBundleURL, hint: String = "按住拖进列表 →") {
        self.targetURL = targetURL
        super.init(frame: .zero)
        wantsLayer = true

        refreshBundle(targetURL, hint: hint)

        iconView.imageScaling = .scaleProportionallyUpOrDown
        iconView.unregisterDraggedTypes()

        nameField.font = .systemFont(ofSize: 12, weight: .semibold)
        nameField.textColor = .labelColor
        nameField.alignment = .center
        nameField.lineBreakMode = .byTruncatingMiddle

        hintField.font = .systemFont(ofSize: 10.5, weight: .medium)
        hintField.textColor = .controlAccentColor
        hintField.alignment = .center

        let stack = NSStackView(views: [iconView, nameField, hintField])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 4
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)

        NSLayoutConstraint.activate([
            iconView.widthAnchor.constraint(equalToConstant: 48),
            iconView.heightAnchor.constraint(equalToConstant: 48),
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
            stack.leadingAnchor.constraint(greaterThanOrEqualTo: leadingAnchor, constant: 8),
            stack.trailingAnchor.constraint(lessThanOrEqualTo: trailingAnchor, constant: -8),
        ])
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) has not been implemented") }

    func refreshBundle(_ url: URL, hint: String? = nil) {
        self.targetURL = url
        let baseIcon = NSWorkspace.shared.icon(forFile: url.path)
        let icon = (baseIcon.copy() as? NSImage) ?? baseIcon
        icon.size = NSSize(width: 48, height: 48)
        iconView.image = icon
        nameField.stringValue = url.lastPathComponent
        if let hint = hint {
            hintField.stringValue = hint
        }
    }

    override var wantsUpdateLayer: Bool { true }

    override func updateLayer() {
        super.updateLayer()
        effectiveAppearance.performAsCurrentDrawingAppearance {
            layer?.cornerRadius = 12
            layer?.borderWidth = 1.25
            layer?.borderColor = NSColor.controlAccentColor.withAlphaComponent(0.45).cgColor
            layer?.backgroundColor = (
                isPressed
                    ? NSColor.controlAccentColor.withAlphaComponent(0.10)
                    : NSColor.controlBackgroundColor
            ).cgColor
        }
    }

    override func viewDidChangeEffectiveAppearance() {
        super.viewDidChangeEffectiveAppearance()
        needsDisplay = true
    }

    // Allows dragging in ONE single motion even while macOS System Settings is the foreground app!
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func resetCursorRects() {
        addCursorRect(bounds, cursor: .openHand)
    }

    override func mouseDown(with event: NSEvent) {
        mouseDownPoint = convert(event.locationInWindow, from: nil)
        isDraggingNow = false
        isPressed = true
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        isPressed = false
        needsDisplay = true
    }

    override func mouseDragged(with event: NSEvent) {
        guard !isDraggingNow, let down = mouseDownPoint else { return }
        let cur = convert(event.locationInWindow, from: nil)
        guard hypot(cur.x - down.x, cur.y - down.y) >= 3 else { return }
        isDraggingNow = true

        let item = NSDraggingItem(pasteboardWriter: targetURL as NSURL)
        let baseImg = NSWorkspace.shared.icon(forFile: targetURL.path)
        let img = (baseImg.copy() as? NSImage) ?? baseImg
        img.size = NSSize(width: 56, height: 56)
        item.setDraggingFrame(NSRect(x: cur.x - 28, y: cur.y - 28, width: 56, height: 56), contents: img)
        beginDraggingSession(with: [item], event: event, source: self)
    }

    func draggingSession(_ session: NSDraggingSession, sourceOperationMaskFor context: NSDraggingContext) -> NSDragOperation {
        return .copy
    }

    func draggingSession(_ session: NSDraggingSession, endedAt screenPoint: NSPoint, operation: NSDragOperation) {
        DispatchQueue.main.async { [weak self] in
            guard let self = self else { return }
            self.isDraggingNow = false
            self.isPressed = false
            self.needsDisplay = true
            self.onDragCompleted?()
        }
    }
}

// MARK: - Always-on-Top Native Floating Drag-to-Grant Panel

final class PermissionDragPanelController: NSObject, NSWindowDelegate {
    private var panel: NSPanel?
    private var currentPane: MacOsPrivacyPane = .fullDiskAccess
    private var statusBadge = NSTextField(labelWithString: "")
    private var guideLabel = NSTextField(wrappingLabelWithString: "")
    private var installStatusLabel = NSTextField(labelWithString: "")
    private var installButton = NSButton(title: "安装到「应用程序」", target: nil, action: nil)
    private var openSettingsButton = NSButton(title: "打开系统设置", target: nil, action: nil)
    private var paneSegment = NSSegmentedControl(labels: ["完全磁盘访问", "文件和文件夹"], trackingMode: .selectOne, target: nil, action: nil)
    private var dragTile: DraggableAppTileView!
    private var activeObserver: NSObjectProtocol?

    private var probeFdaStatus: (() -> Bool)?
    private var onExternalStatusRefresh: (() -> Void)?

    func show(
        pane: MacOsPrivacyPane,
        anchorWindow: NSWindow?,
        probeFdaStatus: @escaping () -> Bool,
        onExternalStatusRefresh: @escaping () -> Void
    ) {
        self.currentPane = pane
        self.probeFdaStatus = probeFdaStatus
        self.onExternalStatusRefresh = onExternalStatusRefresh

        if panel == nil {
            buildPanel()
        }

        panel?.appearance = anchorWindow?.appearance ?? NSApp.appearance
        paneSegment.selectedSegment = (pane == .filesAndFolders) ? 1 : 0
        updateCopyAndStatus()
        positionBesideSystemSettings(anchorWindow: anchorWindow)
        panel?.orderFrontRegardless()
    }

    func refreshStatusIfVisible() {
        guard panel?.isVisible == true else { return }
        updateCopyAndStatus()
    }

    func closePanel() {
        panel?.orderOut(nil)
    }

    deinit {
        if let obs = activeObserver {
            NotificationCenter.default.removeObserver(obs)
        }
    }

    private func buildPanel() {
        let p = NSPanel(
            contentRect: NSRect(x: 0, y: 0, width: 416, height: 274),
            styleMask: [.titled, .closable, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        p.title = "Tedcub · 拖拽授权助手"
        p.isFloatingPanel = true
        p.level = .floating
        p.hidesOnDeactivate = false
        p.isReleasedWhenClosed = false
        p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        p.delegate = self

        let root = NSView(frame: p.contentView!.bounds)
        root.autoresizingMask = [.width, .height]
        p.contentView = root

        // Top row: Title + live status badge
        let titleLabel = NSTextField(labelWithString: "把下方图标直接拖进系统设置列表")
        titleLabel.font = .systemFont(ofSize: 13.5, weight: .semibold)
        titleLabel.translatesAutoresizingMaskIntoConstraints = false

        statusBadge.font = .systemFont(ofSize: 11, weight: .medium)
        statusBadge.alignment = .right
        statusBadge.translatesAutoresizingMaskIntoConstraints = false

        // Segmented pane selector
        paneSegment.segmentStyle = .rounded
        paneSegment.target = self
        paneSegment.action = #selector(paneChanged(_:))
        paneSegment.translatesAutoresizingMaskIntoConstraints = false

        // Hero drag container (LeanTake DragToGrantStrip style)
        let heroBox = DynamicSurfaceView(cornerRadius: 12) {
            NSColor.labelColor.withAlphaComponent(0.045)
        }
        heroBox.translatesAutoresizingMaskIntoConstraints = false

        dragTile = DraggableAppTileView(targetURL: MacOsAppInstaller.preferredBundleURL, hint: "按住拖进列表 →")
        dragTile.translatesAutoresizingMaskIntoConstraints = false
        dragTile.onDragCompleted = { [weak self] in
            self?.guideLabel.stringValue = "拖入列表后请打开 Tedcub 右侧开关；如系统提示重新打开，点击确认即可。"
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
                self?.updateCopyAndStatus()
                self?.onExternalStatusRefresh?()
            }
        }

        let arrowLabel = NSTextField(labelWithString: "→")
        arrowLabel.font = .systemFont(ofSize: 22, weight: .semibold)
        arrowLabel.textColor = .controlAccentColor
        arrowLabel.alignment = .center
        arrowLabel.translatesAutoresizingMaskIntoConstraints = false

        guideLabel.font = .systemFont(ofSize: 11.5)
        guideLabel.textColor = .secondaryLabelColor
        guideLabel.maximumNumberOfLines = 4
        guideLabel.translatesAutoresizingMaskIntoConstraints = false

        openSettingsButton.bezelStyle = .rounded
        openSettingsButton.keyEquivalent = "\r"
        openSettingsButton.target = self
        openSettingsButton.action = #selector(openCurrentPaneInSettings)
        openSettingsButton.translatesAutoresizingMaskIntoConstraints = false

        heroBox.addSubview(dragTile)
        heroBox.addSubview(arrowLabel)
        heroBox.addSubview(guideLabel)
        heroBox.addSubview(openSettingsButton)

        // Footer row: /Applications status + one-click install + refresh
        installStatusLabel.font = .systemFont(ofSize: 11)
        installStatusLabel.textColor = .secondaryLabelColor
        installStatusLabel.lineBreakMode = .byTruncatingMiddle
        installStatusLabel.translatesAutoresizingMaskIntoConstraints = false

        installButton.bezelStyle = .rounded
        installButton.controlSize = .small
        installButton.font = .systemFont(ofSize: 11)
        installButton.target = self
        installButton.action = #selector(installAppClicked)
        installButton.translatesAutoresizingMaskIntoConstraints = false

        let refreshBtn = NSButton(title: "重新检测", target: self, action: #selector(refreshClicked))
        refreshBtn.bezelStyle = .rounded
        refreshBtn.controlSize = .small
        refreshBtn.font = .systemFont(ofSize: 11)
        refreshBtn.translatesAutoresizingMaskIntoConstraints = false

        root.addSubview(titleLabel)
        root.addSubview(statusBadge)
        root.addSubview(paneSegment)
        root.addSubview(heroBox)
        root.addSubview(installStatusLabel)
        root.addSubview(installButton)
        root.addSubview(refreshBtn)

        NSLayoutConstraint.activate([
            titleLabel.topAnchor.constraint(equalTo: root.topAnchor, constant: 14),
            titleLabel.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 16),

            statusBadge.centerYAnchor.constraint(equalTo: titleLabel.centerYAnchor),
            statusBadge.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -16),
            statusBadge.leadingAnchor.constraint(greaterThanOrEqualTo: titleLabel.trailingAnchor, constant: 8),

            paneSegment.topAnchor.constraint(equalTo: titleLabel.bottomAnchor, constant: 10),
            paneSegment.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 16),
            paneSegment.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -16),

            heroBox.topAnchor.constraint(equalTo: paneSegment.bottomAnchor, constant: 12),
            heroBox.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 16),
            heroBox.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -16),
            heroBox.heightAnchor.constraint(equalToConstant: 132),

            dragTile.leadingAnchor.constraint(equalTo: heroBox.leadingAnchor, constant: 12),
            dragTile.centerYAnchor.constraint(equalTo: heroBox.centerYAnchor),
            dragTile.widthAnchor.constraint(equalToConstant: 118),
            dragTile.heightAnchor.constraint(equalToConstant: 106),

            arrowLabel.leadingAnchor.constraint(equalTo: dragTile.trailingAnchor, constant: 6),
            arrowLabel.centerYAnchor.constraint(equalTo: heroBox.centerYAnchor),
            arrowLabel.widthAnchor.constraint(equalToConstant: 24),

            guideLabel.topAnchor.constraint(equalTo: heroBox.topAnchor, constant: 14),
            guideLabel.leadingAnchor.constraint(equalTo: arrowLabel.trailingAnchor, constant: 6),
            guideLabel.trailingAnchor.constraint(equalTo: heroBox.trailingAnchor, constant: -12),

            openSettingsButton.leadingAnchor.constraint(equalTo: guideLabel.leadingAnchor),
            openSettingsButton.bottomAnchor.constraint(equalTo: heroBox.bottomAnchor, constant: -14),

            installStatusLabel.leadingAnchor.constraint(equalTo: root.leadingAnchor, constant: 16),
            installStatusLabel.bottomAnchor.constraint(equalTo: root.bottomAnchor, constant: -14),
            installStatusLabel.trailingAnchor.constraint(lessThanOrEqualTo: installButton.leadingAnchor, constant: -8),

            refreshBtn.trailingAnchor.constraint(equalTo: root.trailingAnchor, constant: -16),
            refreshBtn.centerYAnchor.constraint(equalTo: installStatusLabel.centerYAnchor),

            installButton.trailingAnchor.constraint(equalTo: refreshBtn.leadingAnchor, constant: -8),
            installButton.centerYAnchor.constraint(equalTo: installStatusLabel.centerYAnchor),
        ])

        // Zero-polling auto-refresh when user clicks back to Tedcub after toggling System Settings
        activeObserver = NotificationCenter.default.addObserver(
            forName: NSApplication.didBecomeActiveNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            self?.refreshStatusIfVisible()
        }

        self.panel = p
    }

    private func positionBesideSystemSettings(anchorWindow: NSWindow?) {
        guard let p = panel else { return }
        let screenFrame = (anchorWindow?.screen ?? NSScreen.main)?.visibleFrame
            ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        // Park cleanly on the upper-left area so System Settings (center-right) is never covered
        let x = screenFrame.minX + 36
        let y = screenFrame.maxY - p.frame.height - 84
        p.setFrameOrigin(NSPoint(x: x, y: max(screenFrame.minY + 40, y)))
    }

    private func updateCopyAndStatus() {
        let hasFda = probeFdaStatus?() ?? false
        if hasFda {
            statusBadge.stringValue = "● 完全磁盘访问已授权"
            statusBadge.textColor = .systemGreen
        } else {
            statusBadge.stringValue = "● 待拖入授权"
            statusBadge.textColor = .systemOrange
        }

        if currentPane == .filesAndFolders {
            guideLabel.stringValue = "按住左侧 Tedcub 图标，直接拖进系统设置「文件和文件夹」列表并打开开关。"
            openSettingsButton.title = "打开「文件和文件夹」"
        } else {
            guideLabel.stringValue = "苹果禁止应用自动加入该列表。按住左侧 Tedcub 图标，直接拖进「完全磁盘访问权限」并打开开关。"
            openSettingsButton.title = "打开「完全磁盘访问」"
        }

        dragTile.refreshBundle(MacOsAppInstaller.preferredBundleURL)

        let inApps = MacOsAppInstaller.isRunningFromApplications
        let existsInApps = FileManager.default.fileExists(atPath: MacOsAppInstaller.applicationsAppURL.path)
        if inApps {
            installStatusLabel.stringValue = "✓ 当前已从「应用程序」运行"
            installStatusLabel.textColor = .systemGreen
            installButton.isHidden = true
        } else if existsInApps {
            installStatusLabel.stringValue = "已复制到 /Applications，拖拽即可生效"
            installStatusLabel.textColor = .secondaryLabelColor
            installButton.title = "更新 /Applications"
            installButton.isHidden = false
        } else {
            installStatusLabel.stringValue = "提示：尚未安装到 /Applications"
            installStatusLabel.textColor = .systemOrange
            installButton.title = "安装到「应用程序」"
            installButton.isHidden = false
        }
    }

    @objc private func paneChanged(_ sender: NSSegmentedControl) {
        currentPane = (sender.selectedSegment == 1) ? .filesAndFolders : .fullDiskAccess
        updateCopyAndStatus()
        openCurrentPaneInSettings()
    }

    @objc private func openCurrentPaneInSettings() {
        if let url = URL(string: currentPane.settingsURLString) {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func installAppClicked() {
        let result = MacOsAppInstaller.installToApplications(relaunch: false)
        if (result["ok"] as? Bool) == true {
            installStatusLabel.stringValue = "✓ 已安装并注册到 /Applications/Tedcub.app"
            installStatusLabel.textColor = .systemGreen
            installButton.title = "已安装"
            onExternalStatusRefresh?()
        } else {
            let err = result["error"] as? String ?? "复制失败"
            installStatusLabel.stringValue = "安装失败：\(err)"
            installStatusLabel.textColor = .systemRed
        }
    }

    @objc private func refreshClicked() {
        updateCopyAndStatus()
        onExternalStatusRefresh?()
    }
}
