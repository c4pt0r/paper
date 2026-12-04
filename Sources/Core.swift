import Foundation

// Portable shell logic: Foundation only, no AppKit / WebKit. A Linux shell can
// reuse these semantics as-is (or this file, with swift-corelibs-foundation).

/// File IO for the editor. The page decides what to write; we just do it.
enum Files {
    /// A missing file reads as empty, like vim editing a new file.
    static func read(_ url: URL) throws -> String {
        guard FileManager.default.fileExists(atPath: url.path) else { return "" }
        let data = try Data(contentsOf: url)
        return String(data: data, encoding: .utf8) ?? String(decoding: data, as: UTF8.self)
    }

    static func write(_ text: String, to url: URL) throws {
        try text.write(to: url, atomically: true, encoding: .utf8)
    }

    /// Resolve a path typed in an ex command (`:w foo`, `:e ~/x`): `~` expands,
    /// relative paths are relative to the current file's folder (else the
    /// window's folder, else home).
    static func resolve(_ path: String, relativeTo file: URL?, folder: URL? = nil) -> URL {
        let expanded = (path as NSString).expandingTildeInPath
        if expanded.hasPrefix("/") { return URL(fileURLWithPath: expanded).standardizedFileURL }
        let base = file?.deletingLastPathComponent() ?? folder
            ?? FileManager.default.homeDirectoryForCurrentUser
        return base.appendingPathComponent(expanded).standardizedFileURL
    }
}

/// The sidebar's file operations (`fileOp` messages), confined to the
/// window's folder.
enum FileOps {
    struct Failure: LocalizedError {
        let errorDescription: String?
        init(_ m: String) { errorDescription = m }
    }

    /// op: newFile | newFolder | rename (to `to`) | trash. Returns the resulting path.
    static func run(_ op: String, path raw: String, to rawTo: String, in folder: URL?) throws -> URL {
        guard let folder else { throw Failure("no folder is open in this window") }
        let fm = FileManager.default
        // lexical only: standardizedFileURL maps /private/tmp to /tmp only for paths that exist
        let root = folder.standardized.path
        let path = URL(fileURLWithPath: raw).standardized
        let within = { (u: URL) in u.path.hasPrefix(root + "/") }
        guard within(path) else { throw Failure("not inside \(folder.lastPathComponent): \(raw)") }
        let name = path.lastPathComponent
        switch op {
        case "newFile", "newFolder":
            if fm.fileExists(atPath: path.path) { throw Failure("\"\(name)\" already exists") }
            if op == "newFolder" {
                try fm.createDirectory(at: path, withIntermediateDirectories: true)
            } else {
                try fm.createDirectory(at: path.deletingLastPathComponent(), withIntermediateDirectories: true)
                guard fm.createFile(atPath: path.path, contents: Data()) else { throw Failure("can't create \"\(name)\"") }
            }
            return path
        case "rename":
            let to = URL(fileURLWithPath: rawTo).standardized
            guard within(to) else { throw Failure("not inside \(folder.lastPathComponent): \(rawTo)") }
            // a case-only rename sees itself on a case-insensitive volume
            if fm.fileExists(atPath: to.path) && to.path.lowercased() != path.path.lowercased() {
                throw Failure("\"\(to.lastPathComponent)\" already exists")
            }
            try fm.moveItem(at: path, to: to)
            return to
        case "trash":
            try fm.trashItem(at: path, resultingItemURL: nil)
            return path
        default:
            throw Failure("unknown file operation: \(op)")
        }
    }
}

/// Page settings, stored in ~/.paper/settings.json (readable, hand-editable).
/// The page owns the keys and defaults (web/js/core.js); the shell only
/// persists them and forwards changes.
enum Settings {
    static var url: URL { Plugins.home.appendingPathComponent("settings.json") }

    static var all: [String: Any] {
        if let data = try? Data(contentsOf: url),
           let s = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            return s
        }
        // first run after the switch from UserDefaults: carry values over
        let d = UserDefaults.standard
        var s = d.dictionary(forKey: "settings") ?? [:]
        for k in ["fontSize", "lineNumbers", "syntax", "theme"] where s[k] == nil {
            if let v = d.object(forKey: k) { s[k] = v }
        }
        if !s.isEmpty { write(s) }
        return s
    }

    static func set(_ key: String, _ value: Any?) {
        var s = all
        if let value, !(value is NSNull) { s[key] = value } else { s.removeValue(forKey: key) }
        write(s)
    }

    /// The file, created with the current values, for editing by hand.
    static func prepareForEditing() -> URL {
        if !FileManager.default.fileExists(atPath: url.path) { write(all) }
        return url
    }

    private static func write(_ s: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: s, options: [.prettyPrinted, .sortedKeys]) else { return }
        try? FileManager.default.createDirectory(at: Plugins.home, withIntermediateDirectories: true)
        try? (data + Data("\n".utf8)).write(to: url, options: .atomic)
    }
}

/// `paper://open?path=/a&path=/b` — how the `paper` CLI hands over files
/// (works for files that don't exist yet, unlike `open -a`).
enum OpenRequest {
    static func paths(from url: URL) -> [String]? {
        guard url.scheme == "paper" else { return nil }
        let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
        return items.filter { $0.name == "path" }.compactMap(\.value)
    }

    /// `&wait=<fifo>` (`paper --wait`): where to report once the windows have closed.
    static func waitPath(from url: URL) -> String? {
        URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "wait" }?.value
    }
}

/// `paper --wait`: the bin/paper script reads a FIFO it made until Paper writes
/// the exit status there — once every window the call opened has closed (1 if
/// any was left with :cq, like vim), or when Paper quits.
@MainActor
final class Waiter {
    private let fifo: String
    private var pending = 0
    private var status: Int32 = 0
    private var done = false
    static var all: [Waiter] = []

    init(fifo: String) { self.fifo = fifo }

    func watch(_ windows: [EditorWindow]) {
        var seen = Set<ObjectIdentifier>()
        for w in windows where seen.insert(ObjectIdentifier(w)).inserted {
            pending += 1
            w.onClosed.append { [self] s in
                if s != 0 { status = s }
                pending -= 1
                if pending == 0 { finish() }
            }
        }
        if pending == 0 { finish() } else { Waiter.all.append(self) }
    }

    func finish() {
        guard !done else { return }
        done = true
        Waiter.all.removeAll { $0 === self }
        // only a FIFO of this user's: the URL can come from anywhere
        var st = stat()
        guard lstat(fifo, &st) == 0, (st.st_mode & S_IFMT) == S_IFIFO, st.st_uid == getuid() else { return }
        let fd = open(fifo, O_WRONLY | O_NONBLOCK)
        guard fd >= 0 else { return }
        let line = "\(status)\n"
        _ = line.withCString { write(fd, $0, strlen($0)) }
        close(fd)
    }
}

/// The user's config script, ~/.paper/init.js (web/js/config.js runs it).
enum Config {
    static var url: URL { Plugins.home.appendingPathComponent("init.js") }

    /// { path, source } for the page; source "" when there is no file.
    static func load() -> [String: Any] {
        ["path": url.path, "source": (try? String(contentsOf: url, encoding: .utf8)) ?? ""]
    }

    /// Create it from the bundled template (config/init.js) if missing.
    static func prepareForEditing(defaults: URL) -> URL {
        let fm = FileManager.default
        if !fm.fileExists(atPath: url.path) {
            try? fm.createDirectory(at: Plugins.home, withIntermediateDirectories: true)
            try? fm.copyItem(at: defaults.appendingPathComponent("init.js"), to: url)
        }
        return url
    }
}

/// web/menu.json, decoded.
struct MenuSpec {
    struct Item {
        let title: String
        let command: String
        let key: String
        let mods: [String]
        let hidden: Bool
        /// Checkmark bound to a setting: checked when settings[key] (or
        /// `fallback` when unset) equals `value`.
        let check: (key: String, value: Any, fallback: Any?)?
        /// Non-nil: this item opens a submenu.
        let submenu: [Item?]?
    }
    struct Menu {
        let title: String
        let items: [Item?]  // nil = separator
    }
    let menus: [Menu]

    /// Display shortcut per command (first visible menu item wins), for the
    /// palette. `format` renders platform-specific modifier names.
    func shortcuts(format: (_ mods: [String], _ key: String) -> String) -> [String: String] {
        var out: [String: String] = [:]
        func visit(_ items: [Item?]) {
            for case let i? in items {
                if let sub = i.submenu { visit(sub); continue }
                if !i.key.isEmpty && !i.hidden && out[i.command] == nil { out[i.command] = format(i.mods, i.key) }
            }
        }
        menus.forEach { visit($0.items) }
        return out
    }

    /// Default bindings for the page's keymap: { "cmd+shift+p": command },
    /// first item per combo (web/js/keymap.js normalizes the names).
    func bindings() -> [String: String] {
        var out: [String: String] = [:]
        func visit(_ items: [Item?]) {
            for case let i? in items {
                if let sub = i.submenu { visit(sub); continue }
                guard !i.key.isEmpty else { continue }
                let combo = (i.mods + [i.key.lowercased()]).joined(separator: "+")
                if out[combo] == nil { out[combo] = i.command }
            }
        }
        menus.forEach { visit($0.items) }
        return out
    }

    init(contentsOf url: URL) throws {
        let json = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any] ?? [:]
        func items(_ list: [Any]) -> [Item?] {
            list.map { raw in
                guard let i = raw as? [String: Any] else { return nil }   // "-" = separator
                var check: (key: String, value: Any, fallback: Any?)?
                if let c = i["checked"] as? [String: Any], let k = c["setting"] as? String, let v = c["value"] {
                    check = (k, v, c["default"])
                }
                return Item(
                    title: i["title"] as? String ?? "",
                    command: i["command"] as? String ?? "",
                    key: i["key"] as? String ?? "",
                    mods: i["mods"] as? [String] ?? ["cmd"],
                    hidden: i["hidden"] as? Bool ?? false,
                    check: check,
                    submenu: (i["items"] as? [Any]).map(items))
            }
        }
        menus = (json["menus"] as? [[String: Any]] ?? []).map {
            Menu(title: $0["title"] as? String ?? "", items: items($0["items"] as? [Any] ?? []))
        }
    }
}

// MARK: - Plugins
//
// A plugin is a folder in ~/.paper/plugins/<id>/ with a plugin.json manifest
// and an executable in any language. Paper runs it with the input text on
// stdin and applies its stdout as the manifest says. See docs/PLUGINS.md.

struct Plugin {
    struct Option { let title: String; let args: [String]; let output: String? }

    let id: String
    let dir: URL
    let title: String
    let description: String
    let input: String    // selection | document | none
    let output: String   // insertAfter | replace | notify | none
    let run: String
    let args: [String]
    let options: [Option]
    let timeout: Double
    let role: String     // "ai" = the LLM engine used by AI templates
    let prompt: String   // label for a free-text instruction, "" = none
    let hidden: Bool     // not listed in the palette (e.g. an engine)

    /// What the page needs to list and run it (no paths or commands).
    var pageInfo: [String: Any] {
        ["id": id, "title": title, "description": description,
         "input": input, "output": output, "role": role, "prompt": prompt, "hidden": hidden,
         "options": options.map { o -> [String: Any] in
             var d: [String: Any] = ["title": o.title]
             if let out = o.output { d["output"] = out }
             return d
         }]
    }
}

enum PluginResult: Sendable {
    case ok(String)
    case failed(String)
}

enum Plugins {
    /// $PAPER_HOME, default ~/.paper
    static var home: URL {
        if let h = ProcessInfo.processInfo.environment["PAPER_HOME"], !h.isEmpty {
            return URL(fileURLWithPath: (h as NSString).expandingTildeInPath)
        }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".paper")
    }
    static var directory: URL { home.appendingPathComponent("plugins") }

    static func load() -> [Plugin] {
        let fm = FileManager.default
        guard let dirs = try? fm.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil) else { return [] }
        return dirs.sorted { $0.lastPathComponent < $1.lastPathComponent }.compactMap { dir in
            let manifest = dir.appendingPathComponent("plugin.json")
            guard let data = try? Data(contentsOf: manifest),
                  let j = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let run = j["run"] as? String, !run.isEmpty else { return nil }
            let options = (j["options"] as? [[String: Any]] ?? []).map {
                Plugin.Option(title: $0["title"] as? String ?? "?", args: $0["args"] as? [String] ?? [],
                              output: $0["output"] as? String)
            }
            return Plugin(
                id: dir.lastPathComponent, dir: dir,
                title: j["title"] as? String ?? dir.lastPathComponent,
                description: j["description"] as? String ?? "",
                input: j["input"] as? String ?? "selection",
                output: j["output"] as? String ?? "insertAfter",
                run: run, args: j["args"] as? [String] ?? [], options: options,
                timeout: j["timeout"] as? Double ?? 120,
                role: j["role"] as? String ?? "",
                prompt: j["prompt"] as? String ?? "",
                hidden: j["hidden"] as? Bool ?? false)
        }
    }

    /// Run `plugin` with `input` on stdin. `completion` is called on the main
    /// queue. The command goes through the user's login shell (PATH from
    /// their profile) after sourcing $PAPER_HOME/env, where API keys can live.
    static func run(_ plugin: Plugin, option: Int?, prompt: String = "", input: String, file: String,
                    extraEnv: [String: String] = [:],
                    completion: @escaping @Sendable (PluginResult) -> Void) {
        var args = plugin.args
        var optionTitle = ""
        if let i = option, plugin.options.indices.contains(i) {
            args += plugin.options[i].args
            optionTitle = plugin.options[i].title
        }
        let exe = plugin.run.hasPrefix("/") ? plugin.run
            : FileManager.default.fileExists(atPath: plugin.dir.appendingPathComponent(plugin.run).path)
                ? plugin.dir.appendingPathComponent(plugin.run).path : plugin.run

        let userShell = ProcessInfo.processInfo.environment["SHELL"] ?? ""
        let shell = (userShell.hasSuffix("zsh") || userShell.hasSuffix("bash")) ? userShell : "/bin/sh"
        let script = """
            export PATH="$PATH:$HOME/.local/bin:/opt/homebrew/bin:/usr/local/bin"
            [ -f "$PAPER_HOME/env" ] && . "$PAPER_HOME/env"
            exec "$@"
            """
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: shell)
        proc.arguments = (shell == "/bin/sh" ? ["-c"] : ["-lc"]) + [script, "paper-plugin", exe] + args
        proc.currentDirectoryURL = plugin.dir
        var env = ProcessInfo.processInfo.environment
        env["PAPER_HOME"] = home.path
        env["PAPER_PLUGIN_DIR"] = plugin.dir.path
        env["PAPER_FILE"] = file
        env["PAPER_OPTION"] = optionTitle
        env["PAPER_PROMPT"] = prompt
        env.merge(extraEnv) { _, new in new }
        proc.environment = env

        let stdin = Pipe(), stdout = Pipe(), stderr = Pipe()
        proc.standardInput = stdin
        proc.standardOutput = stdout
        proc.standardError = stderr
        do { try proc.run() } catch {
            completion(.failed("can't start \(exe): \(error.localizedDescription)"))
            return
        }

        final class Box: @unchecked Sendable { var err = Data(); var timedOut = false }
        let box = Box()
        let data = Data(input.utf8)
        DispatchQueue.global().async {
            stdin.fileHandleForWriting.write(data)
            try? stdin.fileHandleForWriting.close()
        }
        let errDone = DispatchSemaphore(value: 0)
        DispatchQueue.global().async {
            box.err = stderr.fileHandleForReading.readDataToEndOfFile()
            errDone.signal()
        }
        DispatchQueue.global().asyncAfter(deadline: .now() + plugin.timeout) {
            if proc.isRunning { box.timedOut = true; proc.terminate() }
        }
        DispatchQueue.global().async {
            let out = stdout.fileHandleForReading.readDataToEndOfFile()
            errDone.wait()
            proc.waitUntilExit()
            let text = String(decoding: out, as: UTF8.self)
            let err = String(decoding: box.err, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
            let result: PluginResult
            if box.timedOut {
                result = .failed("timed out after \(Int(plugin.timeout))s")
            } else if proc.terminationStatus != 0 {
                result = .failed(err.isEmpty ? "exit status \(proc.terminationStatus)" : err)
            } else {
                result = .ok(text)
            }
            DispatchQueue.main.async { completion(result) }
        }
    }
}

// MARK: - AI config: ~/.paper/ai.json
//
// One file for the AI provider + keys and templates. When it
// doesn't exist the bundled default (Resources/config/ai.json) is used.
// The page only ever gets the templates and the provider *name* —
// keys are read by the ai plugin itself (via $PAPER_AI_CONFIG).

enum AIConfig {
    static var userURL: URL { Plugins.home.appendingPathComponent("ai.json") }

    /// The file in effect: the user's, else the bundled default.
    static func effectiveURL(defaults: URL) -> URL {
        FileManager.default.fileExists(atPath: userURL.path) ? userURL : defaults.appendingPathComponent("ai.json")
    }

    static func load(defaults: URL) -> (config: [String: Any], error: String?) {
        let url = effectiveURL(defaults: defaults)
        guard let data = try? Data(contentsOf: url) else { return ([:], nil) }
        do {
            return ((try JSONSerialization.jsonObject(with: data) as? [String: Any]) ?? [:], nil)
        } catch {
            return ([:], "ai.json: \(error.localizedDescription)")
        }
    }

    /// Copy the bundled default into place (if missing), private to the user
    /// since it holds API keys, and return it for editing.
    static func prepareForEditing(defaults: URL) -> URL {
        let fm = FileManager.default
        if !fm.fileExists(atPath: userURL.path) {
            try? fm.createDirectory(at: Plugins.home, withIntermediateDirectories: true)
            try? fm.copyItem(at: defaults.appendingPathComponent("ai.json"), to: userURL)
        }
        try? fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: userURL.path)
        return userURL
    }

    /// Does saving this file change extensions (the AI config or a plugin)?
    static func affectsExtensions(_ url: URL) -> Bool {
        let p = url.standardizedFileURL.path
        return p == userURL.standardizedFileURL.path
            || p.hasPrefix(Plugins.directory.standardizedFileURL.path + "/")
    }
}

/// Everything the page needs about plugins and templates.
struct Extensions {
    var plugins: [Plugin] = []
    var templates: [Any] = []
    var provider = "auto"
    var errors: [String] = []

    static func load(defaults: URL) -> Extensions {
        var e = Extensions()
        e.plugins = Plugins.load()
        let (cfg, error) = AIConfig.load(defaults: defaults)
        e.templates = cfg["templates"] as? [Any] ?? []
        e.provider = cfg["provider"] as? String ?? "auto"
        e.errors = [error].compactMap { $0 }
        return e
    }

    /// No keys, ever.
    var pageInfo: [String: Any] {
        ["plugins": plugins.map(\.pageInfo), "templates": templates, "provider": provider, "errors": errors]
    }
}

// MARK: - Workspace: the folder shown in the sidebar / searched by quick open

enum Workspace {
    /// Directories quick open doesn't descend into (dotfiles are always skipped).
    static let skipped: Set<String> = ["node_modules", "build", "dist", "target", "__pycache__", "Pods", "DerivedData"]

    /// The git repository containing `file`, else its folder; home for untitled.
    static func root(for file: URL?) -> URL {
        let fm = FileManager.default
        guard let file else { return fm.homeDirectoryForCurrentUser }
        let dir = file.deletingLastPathComponent().standardizedFileURL
        var d = dir
        while d.path != "/" && d.path != "" {
            if fm.fileExists(atPath: d.appendingPathComponent(".git").path) { return d }
            d = d.deletingLastPathComponent()
        }
        return dir
    }

    /// One directory: folders first, then files, natural order, no dotfiles.
    static func list(_ dir: URL) -> [[String: Any]] {
        let items = (try? FileManager.default.contentsOfDirectory(
            at: dir, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles])) ?? []
        return items
            .map { ($0.lastPathComponent, (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true) }
            .sorted { $0.1 != $1.1 ? $0.1 : $0.0.localizedStandardCompare($1.0) == .orderedAscending }
            .map { ["name": $0.0, "dir": $0.1] }
    }

    /// Every file under `root` as a relative path (sorted), for quick open.
    static func allFiles(under root: URL, limit: Int = 20000) -> (files: [String], truncated: Bool) {
        let base = root.standardizedFileURL.path
        guard let e = FileManager.default.enumerator(
            at: root, includingPropertiesForKeys: [.isRegularFileKey],
            options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { return ([], false) }
        var files: [String] = []
        var truncated = false
        for case let u as URL in e {
            if skipped.contains(u.lastPathComponent) { e.skipDescendants(); continue }
            guard (try? u.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else { continue }
            let p = u.standardizedFileURL.path
            files.append(p.hasPrefix(base + "/") ? String(p.dropFirst(base.count + 1)) : p)
            if files.count >= limit { truncated = true; break }
        }
        files.sort { $0.localizedStandardCompare($1) == .orderedAscending }
        return (files, truncated)
    }
}

// MARK: - Bundled plugins

extension Plugins {
    /// Copy each plugin shipped in the app (Resources/plugins/<id>) into
    /// ~/.paper/plugins unless one with that id is already there — so a
    /// downloaded Paper.app has the ai engine, bonsai, … from the first launch,
    /// and a user's edited copy is never overwritten.
    static func installBundled(from bundled: URL) {
        let fm = FileManager.default
        guard let items = try? fm.contentsOfDirectory(at: bundled, includingPropertiesForKeys: nil) else { return }
        try? fm.createDirectory(at: directory, withIntermediateDirectories: true)
        for src in items where fm.fileExists(atPath: src.appendingPathComponent("plugin.json").path) {
            let dst = directory.appendingPathComponent(src.lastPathComponent)
            if !fm.fileExists(atPath: dst.path) { try? fm.copyItem(at: src, to: dst) }
        }
    }
}
