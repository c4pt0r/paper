import Cocoa

/// App lifecycle, window list, menus (from web/menu.json) and settings fan-out.
@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation {
    private(set) var editors: [EditorWindow] = []
    private var openedAtLaunch = false
    private var menuSpec: MenuSpec?
    /// Shortcut labels by command name, sent to pages for the palette.
    private(set) var shortcuts: [String: String] = [:]
    /// Default bindings for the page's keymap, { "cmd+shift+p": command } (menu.json).
    private(set) var bindings: [String: String] = [:]
    /// Menu items with a command, for re-keying them from the user's init.js.
    private var commandItems: [(item: NSMenuItem, spec: MenuSpec.Item)] = []
    /// Shortcuts init.js changed: { command: combo | "" } (keymap.js publish).
    private var keyOverrides: [String: String] = [:]
    /// Plugins and AI templates (docs/PLUGINS.md).
    private(set) var extensions = Extensions()
    var plugins: [Plugin] { extensions.plugins }
    /// Installed font families, for the page's font picker.
    private(set) lazy var fonts: [[String: Any]] = Platform.fontFamilies()
    static let configDefaults = Bundle.main.resourceURL!.appendingPathComponent("config")

    /// Editor that menu commands go to.
    var current: EditorWindow? {
        let key = NSApp.keyWindow
        return editors.first { $0.window == key || $0.preview?.window == key } ?? editors.last
    }

    // MARK: lifecycle

    func applicationDidFinishLaunching(_ n: Notification) {
        menuSpec = try? MenuSpec(contentsOf: webRoot.appendingPathComponent("menu.json"))
        shortcuts = menuSpec?.shortcuts(format: Platform.shortcutLabel) ?? [:]
        bindings = menuSpec?.bindings() ?? [:]
        Plugins.installBundled(from: Bundle.main.resourceURL!.appendingPathComponent("plugins"))
        extensions = Extensions.load(defaults: Self.configDefaults)
        NSApp.mainMenu = buildMenu()
        Platform.applyTheme(Settings.all["theme"] as? String)
        for a in CommandLine.arguments.dropFirst() where !a.hasPrefix("-") {
            openFile(URL(fileURLWithPath: (a as NSString).expandingTildeInPath))
        }
        if editors.isEmpty && !openedAtLaunch { newDocument() }
        recoverUntitled()
        NSApp.activate(ignoringOtherApps: true)
    }

    /// Once, at launch: a window for each Untitled swap file a crashed Paper left.
    private var recovered = false
    func recoverUntitled() {
        guard !recovered else { return }
        recovered = true
        Swap.cleanStale()
        for swap in Swap.strayUntitled() {
            guard let data = Swap.read(swap) else { continue }
            if (data["text"] as? String ?? "").isEmpty { Swap.remove(swap); continue }
            let cur = current
            let target = (cur.map { $0.isPristine && !$0.swapOffered } ?? false) ? cur! : newDocument()
            target.offerSwap(swap, data, inUse: false)
        }
    }

    func application(_ app: NSApplication, open urls: [URL]) {
        debugLog("application(open:) \(urls.map(\.path))")
        openedAtLaunch = true
        for u in urls {
            if let paths = OpenRequest.paths(from: u) {
                let wait = OpenRequest.waitPath(from: u)
                var opened = paths.compactMap { openFile(URL(fileURLWithPath: $0)) }
                if paths.isEmpty && (editors.isEmpty || wait != nil) { opened.append(newDocument()) }
                if let wait { Waiter(fifo: wait).watch(opened) }
            } else {
                openFile(u)
            }
        }
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if !hasVisibleWindows { newDocument() }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        Waiter.all.forEach { $0.finish() }   // paper --wait callers return
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { true }

    func applicationShouldTerminate(_ s: NSApplication) -> NSApplication.TerminateReply {
        if let e = editors.first(where: { $0.isDirty }) {
            e.window.makeKeyAndOrderFront(nil)
            e.window.performClose(nil)
            return .terminateCancel
        }
        return .terminateNow
    }

    // MARK: windows

    @discardableResult
    /// A new window; `folder`: the folder of the window it was asked from,
    /// shown in its sidebar too (new files are saved there).
    func newDocument(folder: URL? = nil) -> EditorWindow {
        let e = EditorWindow()
        e.onClose = { [weak self] closed in self?.editors.removeAll { $0 === closed } }
        editors.append(e)
        if let folder { e.setFolder(folder) }
        e.show()
        return e
    }

    /// A sidebar renamed `from`: windows editing it (or a file inside it) follow.
    func moved(from: URL, to: URL) {
        editors.forEach { $0.moved(from: from, to: to) }
    }

    /// Open a file — or a folder, which shows the sidebar. `folder`: the
    /// folder of the window this was opened from, kept by a new window.
    @discardableResult
    func openFile(_ raw: URL, folder: URL? = nil) -> EditorWindow? {
        let u = raw.standardizedFileURL
        debugLog("openFile \(u.path) folder=\(folder?.path ?? "-")")
        var isDir: ObjCBool = false
        if FileManager.default.fileExists(atPath: u.path, isDirectory: &isDir), isDir.boolValue {
            return openFolder(u)
        }
        if let existing = editors.first(where: { $0.url?.standardizedFileURL == u }) {
            existing.window.makeKeyAndOrderFront(nil)
            return existing
        }
        let target = current.flatMap { $0.isPristine ? $0 : nil } ?? newDocument()
        if let folder, target.folder == nil { target.setFolder(folder) }
        target.open(u)
        return target
    }

    @discardableResult
    func openFolder(_ dir: URL) -> EditorWindow {
        let d = dir.standardizedFileURL
        if let existing = editors.first(where: { $0.folder == d }) {
            existing.window.makeKeyAndOrderFront(nil)
            return existing
        }
        let target = current.flatMap { $0.isPristine && $0.folder == nil ? $0 : nil } ?? newDocument()
        target.setFolder(d)
        Platform.noteRecent(d)
        return target
    }

    private func chooseFolder() {
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.prompt = "Open Folder"
        if panel.runModal() == .OK, let u = panel.url { openFolder(u) }
    }

    private func openDocument() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = true
        if panel.runModal() == .OK { panel.urls.forEach { openFile($0) } }
    }

    // MARK: settings

    /// The page in `source` changed a setting: store it, apply what the shell
    /// owns (window chrome), and forward it to every other window.
    func settingChanged(_ key: String, _ value: Any, from source: EditorWindow) {
        guard !key.isEmpty else { return }
        Settings.set(key, value)
        if key == "theme" { Platform.applyTheme(value as? String) }
        for e in editors {
            if e === source { e.preview?.setting(key, value) } else { e.setting(key, value) }
        }
    }

    /// settings.json was edited by hand: re-apply every value everywhere.
    func reloadSettings() {
        let s = Settings.all
        Platform.applyTheme(s["theme"] as? String)
        for e in editors { s.forEach { e.setting($0.key, $0.value) } }
    }

    // MARK: menu (web/menu.json)

    /// Commands the shell handles itself; everything else goes to the page.
    private static let responderCommands: [String: Selector] = [
        "about": #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
        "hide": #selector(NSApplication.hide(_:)),
        "hideOthers": #selector(NSApplication.hideOtherApplications(_:)),
        "quit": #selector(NSApplication.terminate(_:)),
        "close": #selector(NSWindow.performClose(_:)),
        "cut": #selector(NSText.cut(_:)),
        "copy": #selector(NSText.copy(_:)),
        "paste": #selector(NSText.paste(_:)),
        "minimize": #selector(NSWindow.miniaturize(_:)),
        "zoom": #selector(NSWindow.zoom(_:)),
        "fullscreen": #selector(NSWindow.toggleFullScreen(_:)),
    ]

    func reloadExtensions() {
        extensions = Extensions.load(defaults: Self.configDefaults)
        editors.forEach { $0.extensionsChanged(extensions) }
    }

    /// init.js changed: run it again in every editor.
    func reloadConfig() {
        let config = Config.load()
        editors.forEach { $0.reloadConfig(config) }
    }

    /// Commands the page posts as { type: 'menu' } instead of running them itself.
    static let nativeCommands: [String] = Array(responderCommands.keys) +
        ["new", "open", "openFolder", "installCLI", "editSettings", "editAIConfig", "editConfig", "openPluginsFolder"]

    /// A native command from the page's keymap (a shortcut the menu bar didn't claim).
    func runMenuCommand(_ name: String, for window: NSWindow) {
        if let sel = Self.responderCommands[name] { NSApp.sendAction(sel, to: nil, from: nil) }
        else { runHostCommand(name, for: window) }
    }

    /// Re-key the menu items whose shortcut init.js changed; restore the rest.
    func applyKeymap(_ keys: [String: String]) {
        guard keys != keyOverrides else { return }   // every window publishes the same map
        keyOverrides = keys
        for (mi, spec) in commandItems {
            if let combo = keys[spec.command] {
                // a hidden alternative (⌘+ for Bigger) goes; the page still runs it if bound
                let k = spec.hidden ? nil : Self.keyEquivalent(combo)
                mi.keyEquivalent = k?.key ?? ""
                mi.keyEquivalentModifierMask = k?.mods ?? []
            } else {
                mi.keyEquivalent = spec.key
                mi.keyEquivalentModifierMask = Self.modifiers(spec.mods)
            }
        }
    }

    /// keymap.js combo ("shift+meta+p", "meta++", "f5") -> menu key equivalent.
    private static func keyEquivalent(_ combo: String) -> (key: String, mods: NSEvent.ModifierFlags)? {
        var parts = combo.components(separatedBy: "+")
        var key = parts.removeLast()
        if key.isEmpty, parts.last == "" { parts.removeLast(); key = "+" }   // "meta++"
        var mods: NSEvent.ModifierFlags = []
        for p in parts {
            switch p {
            case "ctrl": mods.insert(.control)
            case "alt": mods.insert(.option)
            case "shift": mods.insert(.shift)
            case "meta": mods.insert(.command)
            default: return nil
            }
        }
        let named: [String: Int] = [
            "arrowup": NSUpArrowFunctionKey, "arrowdown": NSDownArrowFunctionKey,
            "arrowleft": NSLeftArrowFunctionKey, "arrowright": NSRightArrowFunctionKey,
            "home": NSHomeFunctionKey, "end": NSEndFunctionKey, "pageup": NSPageUpFunctionKey,
            "pagedown": NSPageDownFunctionKey, "delete": NSDeleteFunctionKey, "insert": NSInsertFunctionKey,
            "enter": 0x0d, "tab": 0x09, "space": 0x20, "escape": 0x1b, "backspace": 0x08,
        ]
        var code = named[key]
        if code == nil, key.count > 1, key.hasPrefix("f"), let n = Int(key.dropFirst()), (1...24).contains(n) {
            code = NSF1FunctionKey + n - 1
        }
        if let code {
            guard let scalar = UnicodeScalar(UInt32(code)) else { return nil }
            return (String(Character(scalar)), mods)
        }
        return key.count == 1 ? (key, mods) : nil
    }

    /// A shell command requested by a page (palette / ex), for its window.
    func runHostCommand(_ name: String, for window: NSWindow) {
        switch name {
        case "new": newDocument(folder: (editors.first { $0.window == window } ?? current)?.folder)
        case "open": openDocument()
        case "close": window.performClose(nil)
        case "minimize": window.miniaturize(nil)
        case "zoom": window.zoom(nil)
        case "fullscreen": window.toggleFullScreen(nil)
        case "quit": NSApp.terminate(nil)
        case "installCLI": Platform.installCLI()
        case "openFolder": chooseFolder()
        case "editSettings":
            openFile(Settings.prepareForEditing())
        case "editAIConfig":
            openFile(AIConfig.prepareForEditing(defaults: Self.configDefaults))
        case "editConfig":
            openFile(Config.prepareForEditing(defaults: Self.configDefaults))
        case "openPluginsFolder":
            try? FileManager.default.createDirectory(at: Plugins.directory, withIntermediateDirectories: true)
            Platform.reveal(Plugins.directory)
        default: break
        }
    }

    @objc private func runCommand(_ sender: NSMenuItem) {
        guard let name = sender.representedObject as? String else { return }
        switch name {
        case "new": newDocument(folder: current?.folder)
        case "open": openDocument()
        case "installCLI": Platform.installCLI()
        case "selectAll":
            // the editor page selects its whole document (also in vim normal
            // mode); anywhere else (a preview window) the standard action
            if let e = current, e.window == NSApp.keyWindow { e.command("selectAll") }
            else { NSApp.sendAction(#selector(NSText.selectAll(_:)), to: nil, from: sender) }
        default: current?.command(name)
        }
    }

    private func buildMenu() -> NSMenu {
        let main = NSMenu()
        guard let spec = menuSpec else { return main }
        for m in spec.menus {
            let host = NSMenuItem()
            host.submenu = buildMenu(m.title == "$app" ? "Paper" : m.title, m.items)
            main.addItem(host)
        }
        return main
    }

    private func buildMenu(_ title: String, _ items: [MenuSpec.Item?]) -> NSMenu {
        let menu = NSMenu(title: title)
        for item in items {
            guard let item else { menu.addItem(.separator()); continue }
            if let sub = item.submenu {
                let mi = NSMenuItem(title: item.title, action: nil, keyEquivalent: "")
                mi.submenu = buildMenu(item.title, sub)
                menu.addItem(mi)
                continue
            }
            let mi: NSMenuItem
            if let sel = Self.responderCommands[item.command] {
                mi = NSMenuItem(title: item.title, action: sel, keyEquivalent: item.key)
            } else {
                mi = NSMenuItem(title: item.title, action: #selector(runCommand(_:)), keyEquivalent: item.key)
                mi.target = self
                mi.representedObject = item.command
                if let c = item.check { menuChecks[ObjectIdentifier(mi)] = c }
            }
            mi.keyEquivalentModifierMask = Self.modifiers(item.mods)
            if !item.command.isEmpty { commandItems.append((mi, item)) }
            if item.hidden { mi.isHidden = true; mi.allowsKeyEquivalentWhenHidden = true }
            menu.addItem(mi)
        }
        return menu
    }

    /// Checkmarks bound to settings (menu.json "checked"), refreshed whenever
    /// a menu opens.
    private var menuChecks: [ObjectIdentifier: (key: String, value: Any, fallback: Any?)] = [:]

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if let c = menuChecks[ObjectIdentifier(item)] {
            let current = Settings.all[c.key] ?? c.fallback
            let on = (current as? NSObject)?.isEqual(c.value) ?? false
            item.state = on ? .on : .off
        }
        return true
    }

    private static func modifiers(_ mods: [String]) -> NSEvent.ModifierFlags {
        var f: NSEvent.ModifierFlags = []
        for m in mods {
            switch m {
            case "cmd": f.insert(.command)
            case "shift": f.insert(.shift)
            case "alt": f.insert(.option)
            case "ctrl": f.insert(.control)
            default: break
            }
        }
        return f
    }
}

/// Debug trace on stderr when PAPER_DEBUG is set.
func debugLog(_ s: @autoclosure () -> String) {
    if ProcessInfo.processInfo.environment["PAPER_DEBUG"] != nil {
        FileHandle.standardError.write(Data((s() + "\n").utf8))
    }
}
