import AppKit
import CryptoKit
import Foundation
import Security

// Hooosberg Updater protocol for Tedcub (aligned with LeanTake HooosbergUpdater.swift).
// Supports static version.json manifest check, SHA-256 + Team ID verification,
// DMG/ZIP staging, and atomic POSIX replace + automatic relaunch with rollback.

enum TedcubUpdaterConfig {
    static let productID = "tedcub"
    static let defaultsLastCheckKey = "hb.tedcub.update.lastCheckAt"
    /// Lightweight startup debounce (5 minutes, matching CDN cache max-age) so relaunching
    /// after a release immediately detects the new version instead of staying blind for 24h.
    static let checkCooldownSeconds: TimeInterval = 5 * 60
    static let periodicCheckIntervalSeconds: TimeInterval = 6 * 3600
    static let startupDelaySeconds: TimeInterval = 3.0

    static var manifestURL: URL {
        if let override = ProcessInfo.processInfo.environment["TEDCUB_UPDATE_URL"],
           !override.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
           let url = URL(string: override.trimmingCharacters(in: .whitespacesAndNewlines)) {
            return url
        }
        return URL(string: "https://tedcub.hooosberg.com/downloads/tedcub/version.json")!
    }

    static var allowLocalDevHost: Bool {
        if let override = ProcessInfo.processInfo.environment["TEDCUB_UPDATE_URL"],
           !override.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return true
        }
        return false
    }

    static let allowedDownloadHosts: Set<String> = [
        "hooosberg.com",
        "tedcub.hooosberg.com",
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "ghfast.top",
        "gh-proxy.com",
        "ghproxy.net",
    ]

    static let githubMirrorPrefixes: [String] = [
        "https://ghfast.top/",
        "https://gh-proxy.com/",
        "https://ghproxy.net/",
    ]
}

struct TedcubReleaseManifest: Decodable, Equatable {
    let schema_version: Int
    let product_id: String
    let platform: String
    let channel: String?
    let latest_version: String
    let latest_build: Int
    let min_os_version: String?
    let published_at: String?
    let urgency: String?
    let download_url: String
    let fallback_download_url: String?
    let release_page_url: [String: String]?
    let sha256: String?
    let size_bytes: Int?
    let notes: [String: String]?
}

enum TedcubVersionLogic {
    static func parse(_ raw: String) -> [Int] {
        let cleaned = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "^[vV]", with: "", options: .regularExpression)
        guard !cleaned.isEmpty else { return [0] }
        return cleaned.split(separator: ".").map { part in
            let digits = part.prefix { $0.isNumber }
            return Int(digits) ?? 0
        }
    }

    static func compare(_ a: String, _ b: String) -> Int {
        let pa = parse(a), pb = parse(b)
        let n = max(pa.count, pb.count)
        for i in 0..<n {
            let va = i < pa.count ? pa[i] : 0
            let vb = i < pb.count ? pb[i] : 0
            if va != vb { return va < vb ? -1 : 1 }
        }
        return 0
    }

    static func isNewer(remoteVersion: String, remoteBuild: Int, localVersion: String, localBuild: Int) -> Bool {
        let cmp = compare(remoteVersion, localVersion)
        if cmp != 0 { return cmp > 0 }
        return remoteBuild > localBuild
    }

    static func meetsMinOS(_ minOS: String?, current: OperatingSystemVersion = ProcessInfo.processInfo.operatingSystemVersion) -> Bool {
        guard let minOS, !minOS.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return true }
        let cur = "\(current.majorVersion).\(current.minorVersion).\(current.patchVersion)"
        return compare(cur, minOS) >= 0
    }

    static func isTrustedURL(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased(), let host = url.host?.lowercased() else { return false }
        if TedcubUpdaterConfig.allowLocalDevHost && (host == "localhost" || host == "127.0.0.1") {
            return scheme == "http" || scheme == "https"
        }
        guard scheme == "https" else { return false }
        if TedcubUpdaterConfig.allowedDownloadHosts.contains(host) { return true }
        return host.hasSuffix(".hooosberg.com")
    }

    static func localizedNote(_ manifest: TedcubReleaseManifest) -> String? {
        guard let notes = manifest.notes else { return nil }
        let preferred = Locale.preferredLanguages.first ?? "zh-Hans"
        if let exact = notes[preferred], !exact.isEmpty { return exact }
        if preferred.hasPrefix("zh"), let zh = notes["zh-Hans"], !zh.isEmpty { return zh }
        return notes["zh-Hans"] ?? notes["en"]
    }

    static func localizedReleasePageURL(_ manifest: TedcubReleaseManifest) -> String? {
        guard let pages = manifest.release_page_url else { return nil }
        let preferred = Locale.preferredLanguages.first ?? "zh-Hans"
        let raw = pages[preferred]
            ?? (preferred.hasPrefix("zh") ? pages["zh-Hans"] : nil)
            ?? pages["en"]
        guard let candidate = raw, let url = URL(string: candidate), isTrustedURL(url) else { return nil }
        return url.absoluteString
    }
}

private enum TedcubSelfUpdateError: LocalizedError {
    case downloadFailed(String)
    case verificationFailed(String)
    case installFailed(String)

    var errorDescription: String? {
        switch self {
        case .downloadFailed(let msg): return msg
        case .verificationFailed(let msg): return msg
        case .installFailed(let msg): return msg
        }
    }
}

private final class DownloadProgressDelegate: NSObject, URLSessionDownloadDelegate {
    private let onProgress: (Double) -> Void
    private let onComplete: (Result<URL, Error>) -> Void
    private var finished = false

    init(onProgress: @escaping (Double) -> Void, onComplete: @escaping (Result<URL, Error>) -> Void) {
        self.onProgress = onProgress
        self.onComplete = onComplete
    }

    func urlSession(
        _ session: URLSession,
        downloadTask: URLSessionDownloadTask,
        didWriteData bytesWritten: Int64,
        totalBytesWritten: Int64,
        totalBytesExpectedToWrite: Int64
    ) {
        guard totalBytesExpectedToWrite > 0 else { return }
        let ratio = min(1.0, max(0.0, Double(totalBytesWritten) / Double(totalBytesExpectedToWrite)))
        onProgress(ratio)
    }

    func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
        if let http = downloadTask.response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
            finish(.failure(TedcubSelfUpdateError.downloadFailed("下载失败（HTTP \(http.statusCode)）")))
            return
        }
        let ext = downloadTask.originalRequest?.url?.pathExtension.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let suffix = ext.isEmpty ? ".dmg" : ".\(ext)"
        let tempCopy = FileManager.default.temporaryDirectory
            .appendingPathComponent("tedcub-update-\(UUID().uuidString)\(suffix)")
        do {
            try FileManager.default.moveItem(at: location, to: tempCopy)
            finish(.success(tempCopy))
        } catch {
            finish(.failure(TedcubSelfUpdateError.downloadFailed("保存安装包失败：\(error.localizedDescription)")))
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if let error {
            finish(.failure(TedcubSelfUpdateError.downloadFailed("网络下载中断：\(error.localizedDescription)")))
        }
    }

    private func finish(_ result: Result<URL, Error>) {
        guard !finished else { return }
        finished = true
        onComplete(result)
    }
}

private enum TedcubSelfUpdaterEngine {
    static let atomicReplaceScript = """
    #!/bin/sh
    exec >/dev/null 2>&1
    PID="$1"
    STAGED="$2"
    TARGET="$3"
    CLEANUP_DIR="$4"
    SERVER_PID="$5"

    # Wait for the macOS app shell process to exit cleanly
    i=0
    while kill -0 "$PID" 2>/dev/null && [ $i -lt 150 ]; do
      sleep 0.1
      i=$((i + 1))
    done

    # Also wait for the local Node core server to flush SQLite and release its port
    if [ -n "$SERVER_PID" ] && [ "$SERVER_PID" -gt 1 ] 2>/dev/null; then
      j=0
      while kill -0 "$SERVER_PID" 2>/dev/null && [ $j -lt 80 ]; do
        sleep 0.1
        j=$((j + 1))
      done
      if kill -0 "$SERVER_PID" 2>/dev/null; then
        kill -TERM "$SERVER_PID" 2>/dev/null || true
        k=0
        while kill -0 "$SERVER_PID" 2>/dev/null && [ $k -lt 40 ]; do
          sleep 0.1
          k=$((k + 1))
        done
      fi
    fi

    # Atomic swap of the .app program bundle ONLY (user data under ~/Library/Application Support/Tedcub/data is never touched)
    BACKUP="${TARGET}.old.$$"
    if [ -e "$TARGET" ]; then
      mv "$TARGET" "$BACKUP" || exit 1
    fi

    if mv "$STAGED" "$TARGET"; then
      rm -rf "$BACKUP"
      rm -rf "$CLEANUP_DIR"
      xattr -dr com.apple.quarantine "$TARGET" 2>/dev/null || true
      open "$TARGET"
      exit 0
    else
      if [ -e "$BACKUP" ]; then
        mv "$BACKUP" "$TARGET"
      fi
      rm -rf "$CLEANUP_DIR"
      exit 1
    fi
    """

    /// Creates a lightweight, non-destructive safety snapshot of critical user data files
    /// before swapping the .app bundle (retains the latest 3 snapshots). Never modifies live data.
    static func backupUserDataBeforeUpdate(dataDir: String, currentVersion: String, currentBuild: Int) {
        let fm = FileManager.default
        let sourceDir = URL(fileURLWithPath: dataDir, isDirectory: true)
        guard fm.fileExists(atPath: sourceDir.path) else { return }

        let parentDir = sourceDir.deletingLastPathComponent()
        let backupsRoot = parentDir.appendingPathComponent("update-backups", isDirectory: true)
        do {
            try fm.createDirectory(at: backupsRoot, withIntermediateDirectories: true)
        } catch {
            return
        }

        let formatter = DateFormatter()
        formatter.dateFormat = "yyyyMMdd-HHmmss"
        let stamp = formatter.string(from: Date())
        let safeVersion = currentVersion.replacingOccurrences(of: "/", with: "_")
        let snapshotDir = backupsRoot.appendingPathComponent("pre-update-v\(safeVersion)-b\(currentBuild)-\(stamp)", isDirectory: true)
        do {
            try fm.createDirectory(at: snapshotDir, withIntermediateDirectories: true)
        } catch {
            return
        }

        let criticalFiles = [
            "chat.db",
            "chat.db-wal",
            "chat.db-shm",
            "tedcub-llm-config.json",
            "permissions.json",
            "personas.json",
            "sop-workspace.yaml",
            "hot-context.yaml",
            "trails.log",
            ".env",
        ]
        var copiedAny = false
        for name in criticalFiles {
            let src = sourceDir.appendingPathComponent(name)
            guard fm.fileExists(atPath: src.path) else { continue }
            let dst = snapshotDir.appendingPathComponent(name)
            if (try? fm.copyItem(at: src, to: dst)) != nil {
                copiedAny = true
            }
        }
        if !copiedAny {
            try? fm.removeItem(at: snapshotDir)
            return
        }

        // Prune older snapshots, retaining only the 3 most recent pre-update backups
        if let entries = try? fm.contentsOfDirectory(
            at: backupsRoot,
            includingPropertiesForKeys: [.creationDateKey],
            options: [.skipsHiddenFiles]
        ) {
            let preUpdates = entries
                .filter { $0.lastPathComponent.hasPrefix("pre-update-") }
                .sorted { $0.lastPathComponent > $1.lastPathComponent }
            if preUpdates.count > 3 {
                for stale in preUpdates.dropFirst(3) {
                    try? fm.removeItem(at: stale)
                }
            }
        }
    }

    static func sha256Hex(of fileURL: URL) throws -> String {
        let handle = try FileHandle(forReadingFrom: fileURL)
        defer { try? handle.close() }
        var hasher = SHA256()
        while autoreleasepool(invoking: {
            let chunk = handle.readData(ofLength: 1024 * 1024)
            if chunk.isEmpty { return false }
            hasher.update(data: chunk)
            return true
        }) {}
        return hasher.finalize().map { String(format: "%02x", $0) }.joined()
    }

    static func extractTeamID(for bundleURL: URL) -> String? {
        var staticCode: SecStaticCode?
        guard SecStaticCodeCreateWithPath(bundleURL as CFURL, [], &staticCode) == errSecSuccess,
              let code = staticCode else {
            return nil
        }
        // Verify full cryptographic code signature validity before trusting signing metadata.
        guard SecStaticCodeCheckValidity(code, SecCSFlags(rawValue: kSecCSCheckAllArchitectures), nil) == errSecSuccess else {
            return nil
        }
        var infoCF: CFDictionary?
        guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &infoCF) == errSecSuccess,
              let info = infoCF as? [String: Any] else {
            return nil
        }
        return info[kSecCodeInfoTeamIdentifier as String] as? String
    }

    static func resolveInstallTarget(currentBundleURL: URL) -> URL {
        let appsTarget = URL(fileURLWithPath: "/Applications/Tedcub.app")
        if currentBundleURL.path.hasPrefix("/Applications/") {
            return currentBundleURL
        }
        return appsTarget
    }

    static func verifyAndStagePackage(
        downloadedURL: URL,
        originalFilename: String,
        expectedSHA256: String?,
        currentTeamID: String?
    ) throws -> (stagedAppURL: URL, workDir: URL) {
        if let expected = expectedSHA256?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
           !expected.isEmpty {
            let actual = try sha256Hex(of: downloadedURL)
            guard actual == expected else {
                throw TedcubSelfUpdateError.verificationFailed("安装包 SHA-256 校验未通过，已中止安装")
            }
        } else {
            throw TedcubSelfUpdateError.verificationFailed("更新清单缺少 SHA-256 校验值，已拒绝安装未校验包")
        }

        let fm = FileManager.default
        let workDir = fm.temporaryDirectory.appendingPathComponent("tedcub-stage-\(UUID().uuidString)", isDirectory: true)
        try fm.createDirectory(at: workDir, withIntermediateDirectories: true)

        let stagedAppURL = workDir.appendingPathComponent("Tedcub.app", isDirectory: true)
        let lowerName = originalFilename.lowercased()

        if lowerName.hasSuffix(".zip") {
            let extractDir = workDir.appendingPathComponent("unzipped", isDirectory: true)
            try fm.createDirectory(at: extractDir, withIntermediateDirectories: true)
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
            proc.arguments = ["-xk", downloadedURL.path, extractDir.path]
            proc.standardOutput = FileHandle.nullDevice
            proc.standardError = FileHandle.nullDevice
            try proc.run()
            proc.waitUntilExit()
            guard proc.terminationStatus == 0 else {
                throw TedcubSelfUpdateError.installFailed("解压更新包失败")
            }
            guard let foundApp = findAppBundle(in: extractDir) else {
                throw TedcubSelfUpdateError.installFailed("更新包中未找到 Tedcub.app")
            }
            try fm.moveItem(at: foundApp, to: stagedAppURL)
        } else {
            // Default: DMG mount via hdiutil
            let mountDir = workDir.appendingPathComponent("mnt", isDirectory: true)
            try fm.createDirectory(at: mountDir, withIntermediateDirectories: true)
            let attach = Process()
            attach.executableURL = URL(fileURLWithPath: "/usr/bin/hdiutil")
            attach.arguments = ["attach", "-nobrowse", "-readonly", "-mountpoint", mountDir.path, downloadedURL.path]
            attach.standardOutput = Pipe()
            attach.standardError = Pipe()
            try attach.run()
            attach.waitUntilExit()
            guard attach.terminationStatus == 0 else {
                throw TedcubSelfUpdateError.installFailed("挂载 DMG 安装包失败")
            }
            defer {
                let detach = Process()
                detach.executableURL = URL(fileURLWithPath: "/usr/bin/hdiutil")
                detach.arguments = ["detach", mountDir.path, "-force"]
                detach.standardOutput = Pipe()
                detach.standardError = Pipe()
                try? detach.run()
                detach.waitUntilExit()
            }
            guard let foundApp = findAppBundle(in: mountDir) else {
                throw TedcubSelfUpdateError.installFailed("DMG 镜像中未找到 Tedcub.app")
            }
            let copy = Process()
            copy.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
            copy.arguments = [foundApp.path, stagedAppURL.path]
            copy.standardOutput = FileHandle.nullDevice
            copy.standardError = FileHandle.nullDevice
            try copy.run()
            copy.waitUntilExit()
            guard copy.terminationStatus == 0 else {
                throw TedcubSelfUpdateError.installFailed("拷贝新版应用失败")
            }
        }

        if let expectedTeam = currentTeamID, !expectedTeam.isEmpty {
            let newTeam = extractTeamID(for: stagedAppURL)
            guard let newTeam, !newTeam.isEmpty, newTeam == expectedTeam else {
                throw TedcubSelfUpdateError.verificationFailed("新版应用缺少有效签名或开发者 Team ID 不匹配，已拦截安装")
            }
        }

        return (stagedAppURL, workDir)
    }

    private static func findAppBundle(in dir: URL) -> URL? {
        let fm = FileManager.default
        if let items = try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) {
            if let exact = items.first(where: { $0.lastPathComponent == "Tedcub.app" }) {
                return exact
            }
            if let anyApp = items.first(where: { $0.pathExtension.lowercased() == "app" }) {
                return anyApp
            }
        }
        return nil
    }

    static func launchAtomicSwapAndTerminate(
        stagedAppURL: URL,
        targetAppURL: URL,
        workDir: URL,
        serverPid: Int32?
    ) throws {
        let scriptURL = workDir.appendingPathComponent("swap-and-relaunch.sh")
        try atomicReplaceScript.write(to: scriptURL, atomically: true, encoding: .utf8)
        try FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: scriptURL.path)

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/bin/sh")
        proc.arguments = [
            scriptURL.path,
            String(ProcessInfo.processInfo.processIdentifier),
            stagedAppURL.path,
            targetAppURL.path,
            workDir.path,
            serverPid.map { String($0) } ?? "0",
        ]
        proc.standardInput = FileHandle.nullDevice
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        try proc.run()
    }
}

final class TedcubUpdater {
    static let shared = TedcubUpdater()

    var onStateChanged: (([String: Any]) -> Void)?
    var activeDataDirProvider: (() -> String?)?
    var activeServerPidProvider: (() -> Int32?)?
    var activeVersionMetaProvider: (() -> (version: String, build: Int)?)?

    private let lock = NSLock()
    private var status: String = "idle"
    private var availableRelease: TedcubReleaseManifest?
    private var progress: Double = 0
    private var message: String?
    private var checkedAt: Double?
    private var activeSession: URLSession?
    private var periodicTimer: Timer?

    private var currentVersion: String {
        if let live = activeVersionMetaProvider?(), !live.version.isEmpty {
            return live.version
        }
        return Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.1"
    }

    private var currentBuild: Int {
        if let live = activeVersionMetaProvider?(), live.build > 0 {
            return live.build
        }
        let raw = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "1"
        return Int(raw.trimmingCharacters(in: .whitespacesAndNewlines)) ?? 1
    }

    func snapshot() -> [String: Any] {
        lock.lock()
        defer { lock.unlock() }
        var out: [String: Any] = [
            "status": status,
            "currentVersion": currentVersion,
            "currentBuild": currentBuild,
            "progress": progress,
            "manifestUrl": TedcubUpdaterConfig.manifestURL.absoluteString,
        ]
        if let message { out["message"] = message }
        if let checkedAt { out["checkedAt"] = checkedAt }
        if let rel = availableRelease {
            var relDict: [String: Any] = [
                "version": rel.latest_version,
                "build": rel.latest_build,
                "downloadUrl": rel.download_url,
            ]
            if let published = rel.published_at { relDict["publishedAt"] = published }
            if let size = rel.size_bytes { relDict["sizeBytes"] = size }
            if let note = TedcubVersionLogic.localizedNote(rel) { relDict["notes"] = note }
            if let page = TedcubVersionLogic.localizedReleasePageURL(rel) { relDict["releasePageUrl"] = page }
            out["release"] = relDict
        }
        return out
    }

    private func updateState(
        status: String,
        release: TedcubReleaseManifest?? = nil,
        progress: Double? = nil,
        message: String?? = nil,
        checkedAt: Double? = nil
    ) {
        lock.lock()
        self.status = status
        if let release { self.availableRelease = release }
        if let progress { self.progress = progress }
        if let message { self.message = message }
        if let checkedAt { self.checkedAt = checkedAt }
        lock.unlock()

        let snap = snapshot()
        DispatchQueue.main.async { [weak self] in
            self?.onStateChanged?(snap)
        }
    }

    func scheduleStartupCheckIfDue() {
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            self.periodicTimer?.invalidate()
            self.periodicTimer = Timer.scheduledTimer(
                withTimeInterval: TedcubUpdaterConfig.periodicCheckIntervalSeconds,
                repeats: true
            ) { [weak self] _ in
                self?.checkNow(manual: false) { _ in }
            }
        }
        let now = Date().timeIntervalSince1970
        let last = UserDefaults.standard.double(forKey: TedcubUpdaterConfig.defaultsLastCheckKey)
        guard last <= 0 || (now - last >= TedcubUpdaterConfig.checkCooldownSeconds) else { return }
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + TedcubUpdaterConfig.startupDelaySeconds) { [weak self] in
            self?.checkNow(manual: false) { _ in }
        }
    }

    func checkNow(manual: Bool, completion: @escaping ([String: Any]) -> Void) {
        lock.lock()
        let busy = (status == "checking" || status == "downloading" || status == "verifying" || status == "installing")
        lock.unlock()
        if busy {
            completion(snapshot())
            return
        }

        lock.lock()
        let hadAvailableRelease = availableRelease
        lock.unlock()

        updateState(status: "checking", progress: 0, message: .some(nil))
        var req = URLRequest(url: TedcubUpdaterConfig.manifestURL)
        req.cachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        req.timeoutInterval = 12

        let task = URLSession.shared.dataTask(with: req) { [weak self] data, response, error in
            guard let self else { return }
            let nowTs = Date().timeIntervalSince1970 * 1000.0
            if let error {
                if manual {
                    self.updateState(
                        status: "error",
                        message: .some("暂时无法连接更新服务器（\(error.localizedDescription)）"),
                        checkedAt: nowTs
                    )
                } else if let prev = hadAvailableRelease {
                    self.updateState(status: "available", release: .some(prev), message: .some("发现新版本 v\(prev.latest_version) (\(prev.latest_build))"))
                } else {
                    self.updateState(status: "idle", message: .some(nil))
                }
                completion(self.snapshot())
                return
            }

            if let http = response as? HTTPURLResponse, !(200...299).contains(http.statusCode) {
                if manual {
                    let hint = http.statusCode == 404
                        ? "当前版本已为最新（暂未发布线上更新包）"
                        : "更新服务暂不可用（HTTP \(http.statusCode)）"
                    self.updateState(
                        status: http.statusCode == 404 ? "up_to_date" : "error",
                        release: .some(nil),
                        message: .some(hint),
                        checkedAt: nowTs
                    )
                } else if let prev = hadAvailableRelease {
                    self.updateState(status: "available", release: .some(prev), message: .some("发现新版本 v\(prev.latest_version) (\(prev.latest_build))"))
                } else {
                    self.updateState(status: "idle", message: .some(nil))
                }
                completion(self.snapshot())
                return
            }

            guard let data,
                  let manifest = try? JSONDecoder().decode(TedcubReleaseManifest.self, from: data),
                  manifest.product_id == TedcubUpdaterConfig.productID else {
                if manual {
                    self.updateState(
                        status: "error",
                        message: .some("更新清单格式校验失败"),
                        checkedAt: nowTs
                    )
                } else if let prev = hadAvailableRelease {
                    self.updateState(status: "available", release: .some(prev), message: .some("发现新版本 v\(prev.latest_version) (\(prev.latest_build))"))
                } else {
                    self.updateState(status: "idle", message: .some(nil))
                }
                completion(self.snapshot())
                return
            }

            UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: TedcubUpdaterConfig.defaultsLastCheckKey)

            guard let dlURL = URL(string: manifest.download_url), TedcubVersionLogic.isTrustedURL(dlURL) else {
                self.updateState(
                    status: "error",
                    release: .some(nil),
                    message: .some("更新下载地址未通过可信域名校验"),
                    checkedAt: nowTs
                )
                completion(self.snapshot())
                return
            }

            let newer = TedcubVersionLogic.isNewer(
                remoteVersion: manifest.latest_version,
                remoteBuild: manifest.latest_build,
                localVersion: self.currentVersion,
                localBuild: self.currentBuild
            )
            let osOK = TedcubVersionLogic.meetsMinOS(manifest.min_os_version)

            if newer && osOK {
                self.updateState(
                    status: "available",
                    release: .some(manifest),
                    progress: 0,
                    message: .some("发现新版本 v\(manifest.latest_version) (\(manifest.latest_build))"),
                    checkedAt: nowTs
                )
            } else {
                self.updateState(
                    status: "up_to_date",
                    release: .some(nil),
                    progress: 0,
                    message: .some("当前已是最新版本"),
                    checkedAt: nowTs
                )
            }
            completion(self.snapshot())
        }
        task.resume()
    }

    func installAvailableUpdate(completion: @escaping ([String: Any]) -> Void) {
        lock.lock()
        let release = availableRelease
        let busy = (status == "downloading" || status == "verifying" || status == "installing")
        lock.unlock()

        if busy {
            completion(snapshot())
            return
        }
        guard let release,
              let dlURL = URL(string: release.download_url),
              TedcubVersionLogic.isTrustedURL(dlURL) else {
            updateState(status: "error", message: .some("没有可安装的更新包，请先检查更新"))
            completion(snapshot())
            return
        }

        updateState(status: "downloading", progress: 0.02, message: .some("正在下载 v\(release.latest_version)…"))
        completion(snapshot())

        let fallbackURL: URL? = {
            if let raw = release.fallback_download_url,
               let url = URL(string: raw),
               url != dlURL,
               TedcubVersionLogic.isTrustedURL(url) {
                return url
            }
            if let host = dlURL.host?.lowercased(),
               (host == "github.com" || host.hasSuffix(".githubusercontent.com")),
               let mirrored = URL(string: TedcubUpdaterConfig.githubMirrorPrefixes[0] + dlURL.absoluteString),
               TedcubVersionLogic.isTrustedURL(mirrored) {
                return mirrored
            }
            return nil
        }()

        startDownload(release: release, url: dlURL, fallbackURL: fallbackURL)
    }

    private func startDownload(release: TedcubReleaseManifest, url: URL, fallbackURL: URL?) {
        let delegate = DownloadProgressDelegate(
            onProgress: { [weak self] ratio in
                self?.updateState(
                    status: "downloading",
                    progress: ratio,
                    message: .some("正在下载 v\(release.latest_version)（\(Int(ratio * 100))%）…")
                )
            },
            onComplete: { [weak self] result in
                guard let self else { return }
                self.activeSession?.finishTasksAndInvalidate()
                self.activeSession = nil

                switch result {
                case .failure(let err):
                    if let fallbackURL {
                        self.updateState(
                            status: "downloading",
                            progress: 0.02,
                            message: .some("主下载节点失败，正在切换备用镜像下载 v\(release.latest_version)…")
                        )
                        self.startDownload(release: release, url: fallbackURL, fallbackURL: nil)
                        return
                    }
                    self.updateState(status: "error", progress: 0, message: .some(err.localizedDescription))
                case .success(let downloadedURL):
                    DispatchQueue.global(qos: .userInitiated).async {
                        defer { try? FileManager.default.removeItem(at: downloadedURL) }
                        self.updateState(status: "verifying", progress: 1.0, message: .some("正在校验签名与完整性…"))
                        do {
                            let currentBundleURL = Bundle.main.bundleURL
                            let currentTeamID = TedcubSelfUpdaterEngine.extractTeamID(for: currentBundleURL)
                            let (stagedAppURL, workDir) = try TedcubSelfUpdaterEngine.verifyAndStagePackage(
                                downloadedURL: downloadedURL,
                                originalFilename: url.lastPathComponent,
                                expectedSHA256: release.sha256,
                                currentTeamID: currentTeamID
                            )
                            let targetAppURL = TedcubSelfUpdaterEngine.resolveInstallTarget(currentBundleURL: currentBundleURL)
                            self.updateState(status: "installing", progress: 1.0, message: .some("校验通过，正在备份用户数据并无损更新程序…"))
                            if let dataDir = self.activeDataDirProvider?(), !dataDir.isEmpty {
                                TedcubSelfUpdaterEngine.backupUserDataBeforeUpdate(
                                    dataDir: dataDir,
                                    currentVersion: self.currentVersion,
                                    currentBuild: self.currentBuild
                                )
                            }
                            let serverPid = self.activeServerPidProvider?()
                            try TedcubSelfUpdaterEngine.launchAtomicSwapAndTerminate(
                                stagedAppURL: stagedAppURL,
                                targetAppURL: targetAppURL,
                                workDir: workDir,
                                serverPid: serverPid
                            )
                            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                                NSApp.terminate(nil)
                            }
                        } catch {
                            self.updateState(status: "error", progress: 0, message: .some(error.localizedDescription))
                        }
                    }
                }
            }
        )

        let session = URLSession(configuration: .default, delegate: delegate, delegateQueue: nil)
        activeSession = session
        session.downloadTask(with: url).resume()
    }
}
