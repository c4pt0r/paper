import Cocoa

/// Swap files, $PAPER_HOME/swap: a window's unsaved text (written by the page a
/// moment after edits, removed once saved or closed), to recover after a crash.
/// One per file, named after its path (/a/b.txt -> %a%b.txt.swp), or
/// untitled-<id>.swp. JSON: { version, path, text, cursor, pid, time }.
/// The same files and rules as the Linux shell (linux/src/core.cpp).
enum Swap {
    static var directory: URL { Plugins.home.appendingPathComponent("swap", isDirectory: true) }

    static func forFile(_ file: URL) -> URL {
        // like nvim: the path with '/' as '%' ('%' doubled); a long one keeps its end + a hash
        var out = file.standardizedFileURL.path
            .replacingOccurrences(of: "%", with: "%%")
            .replacingOccurrences(of: "/", with: "%")
        if out.utf8.count > 200 {
            var h: UInt64 = 1469598103934665603   // FNV-1a: stable across runs
            for b in out.utf8 { h = (h ^ UInt64(b)) &* 1099511628211 }
            out = String(out.suffix(150)) + "-" + String(format: "%016llx", h)
        }
        return directory.appendingPathComponent(out + ".swp")
    }

    static func forUntitled(_ id: String) -> URL { directory.appendingPathComponent("untitled-\(id).swp") }

    private static var seq = 0
    static func newUntitledId() -> String {
        seq += 1
        return "\(getpid())-\(Int(Date().timeIntervalSince1970 * 1000))-\(seq)"
    }

    /// The id in an untitled-<id>.swp name, or "".
    static func untitledId(_ swap: URL) -> String {
        let n = swap.lastPathComponent
        guard n.hasPrefix("untitled-"), n.hasSuffix(".swp"), n.count > "untitled-.swp".count else { return "" }
        return String(n.dropFirst("untitled-".count).dropLast(".swp".count))
    }

    static func inDirectory(_ url: URL) -> Bool {
        url.standardizedFileURL.deletingLastPathComponent().path == directory.standardizedFileURL.path
    }

    static func read(_ swap: URL) -> [String: Any]? {
        guard let data = try? Data(contentsOf: swap),
              let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              j["text"] is String else { return nil }
        return j
    }

    static func write(_ swap: URL, _ data: [String: Any]) {
        let fm = FileManager.default
        try? fm.createDirectory(at: directory, withIntermediateDirectories: true)
        guard let d = try? JSONSerialization.data(withJSONObject: data) else { return }
        do {
            try d.write(to: swap, options: .atomic)
            try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: swap.path)
        } catch { debugLog("swap write failed: \(error)") }
    }

    static func remove(_ swap: URL) {
        if inDirectory(swap) { try? FileManager.default.removeItem(at: swap) }
    }

    /// Written by another Paper process that is still running?
    static func ownerRunning(_ data: [String: Any]) -> Bool {
        let pid = (data["pid"] as? NSNumber)?.int32Value ?? 0
        guard pid > 0, pid != getpid(), kill(pid, 0) == 0 || errno == EPERM else { return false }
        // a reused pid is some other program: only a Paper counts
        guard let app = NSRunningApplication(processIdentifier: pid) else { return true }
        return app.bundleIdentifier == Bundle.main.bundleIdentifier
    }

    /// untitled-*.swp left by Paper processes that are gone (after a crash).
    static func strayUntitled() -> [URL] {
        let files = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)) ?? []
        return files.filter { !untitledId($0).isEmpty }
            .filter { u in read(u).map { !ownerRunning($0) } ?? false }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
    }
}
