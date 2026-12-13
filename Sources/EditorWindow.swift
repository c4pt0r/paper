import Cocoa
import UniformTypeIdentifiers
import WebKit

/// One editor window: a web view running web/index.html, plus the file it
/// edits. Handles page -> host messages (docs/ARCHITECTURE.md).
@MainActor
final class EditorWindow: NSObject, NSWindowDelegate, WKScriptMessageHandler {
    private(set) var window: NSWindow!
    private(set) var web: WKWebView!
    private(set) var url: URL?
    private(set) var preview: PreviewWindow?
    /// Folder opened explicitly in this window (shows the sidebar), if any.
    private(set) var folder: URL?
    private(set) var isDirty = false { didSet { window.isDocumentEdited = isDirty } }
    private var ready = false
    private var pendingText: String?
    // swap file (Swap.swift): the one this window writes, and what it was named for
    private var swapURL: URL?
    private var swapWant: URL?
    private var untitledId = ""
    private var pendingSwap: [String: Any]?
    private(set) var swapOffered = false
    /// Directories the sidebar shows (`watchDirs`), watched for added / removed entries.
    private var watchers: [String: DispatchSourceFileSystemObject] = [:]
    private var changedDirs: [String] = []
    var onClose: ((EditorWindow) -> Void)?
    /// Called once when the window closes, with its exit status (1 after :cq): `paper --wait`.
    var onClosed: [(Int32) -> Void] = []
    private var exitStatus: Int32 = 0

    var isPristine: Bool { url == nil && !isDirty }
    private var app: AppDelegate? { NSApp.delegate as? AppDelegate }

    override init() {
        super.init()
        web = makeWebView(handler: self)
        window = makePaperWindow(frame: NSRect(x: 0, y: 0, width: 820, height: 900), web: web)
        window.title = "Untitled"
        window.delegate = self
        loadPage(web, "index.html")
    }

    func show() {
        if let key = NSApp.keyWindow {
            window.setFrame(key.frame, display: false)
            window.setFrameTopLeftPoint(NSPoint(x: key.frame.minX + 24, y: key.frame.maxY - 24))
        } else {
            window.center()
        }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
    }

    /// Menu / shortcut command handled by the page.
    func command(_ name: String) { web.call("paper.command", name) }

    // MARK: printing

    private var printPreviewURL: URL?

    /// The system print panel (it has its own preview), or (preview) a PDF in
    /// the temp folder opened in the default viewer. The page is already laid
    /// out for print media (js/print.js).
    func print(preview: Bool) {
        let info = (NSPrintInfo.shared.copy() as? NSPrintInfo) ?? NSPrintInfo()
        info.horizontalPagination = .fit
        info.verticalPagination = .automatic
        info.isHorizontallyCentered = false
        info.isVerticallyCentered = false
        printPreviewURL = nil
        if preview {
            let dir = FileManager.default.temporaryDirectory.appendingPathComponent("paper-print", isDirectory: true)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let name = url?.deletingPathExtension().lastPathComponent ?? "Untitled"
            let pdf = dir.appendingPathComponent(name + ".pdf")
            try? FileManager.default.removeItem(at: pdf)
            info.jobDisposition = .save
            info.dictionary().setObject(pdf, forKey: NSPrintInfo.AttributeKey.jobSavingURL.rawValue as NSString)
            printPreviewURL = pdf
        }
        let op = web.printOperation(with: info)
        op.jobTitle = url?.lastPathComponent ?? "Untitled"
        op.showsPrintPanel = !preview
        op.showsProgressPanel = false
        op.view?.frame = web.bounds   // WKWebView's print view starts out empty
        op.runModal(for: window, delegate: self,
                    didRun: #selector(printed(_:success:contextInfo:)), contextInfo: nil)
    }

    @objc private func printed(_ op: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
        guard let pdf = printPreviewURL else { return }
        printPreviewURL = nil
        if success { NSWorkspace.shared.open(pdf) }
        else { web.call("paper.error", "Print preview failed") }
    }

    // MARK: export

    /// Ask where to save, then write the files (Exporter.swift).
    private func export(_ m: PageMessage) {
        let id = m.body["id"] as? Int ?? 0
        guard let job = Exporter.Job(m.body) else { return web.call("paper.reply", id, false, "bad export request") }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = m.string("name")
        panel.allowedContentTypes = [job.format == "html" ? .html : job.format == "pdf" ? .pdf : .png]
        if let dir = url?.deletingLastPathComponent() ?? folder { panel.directoryURL = dir }
        panel.beginSheetModal(for: window) { [weak self] resp in
            guard resp == .OK, let target = panel.url else {
                self?.web.call("paper.reply", id, true, ["cancelled": true])
                return
            }
            Task { @MainActor in
                do {
                    let files = try await Exporter.write(job, to: target)
                    self?.web.call("paper.reply", id, true, ["files": files.map(\.path)])
                } catch {
                    self?.web.call("paper.reply", id, false, error.localizedDescription)
                }
            }
        }
    }

    /// A setting changed in another window.
    func setting(_ key: String, _ value: Any) {
        web.call("paper.setting", key, value)
        preview?.setting(key, value)
    }

    // MARK: files

    func open(_ fileURL: URL) {
        debugLog("EditorWindow.open \(fileURL.path)")
        let text: String
        do { text = try Files.read(fileURL) } catch {
            return web.call("paper.error", "E484: Can't open file \(fileURL.path)")
        }
        setURL(fileURL)
        Platform.noteRecent(fileURL)
        if ready { web.call("paper.load", text, fileURL.path) } else { pendingText = text }
        checkSwap(fileURL, text: text)
    }

    // MARK: swap files

    private func writeSwap(_ m: PageMessage) {
        if url == nil && untitledId.isEmpty { untitledId = Swap.newUntitledId() }
        let want = url.map(Swap.forFile) ?? Swap.forUntitled(untitledId)
        if swapURL == nil || swapWant != want {   // first write, or the file got a (new) name
            if let old = swapURL { Swap.remove(old) }
            // another one there (another Paper, or one not recovered): leave it, use want.1, want.2 ...
            var p = want
            var i = 1
            while FileManager.default.fileExists(atPath: p.path) && i < 100 {
                p = URL(fileURLWithPath: want.path + ".\(i)"); i += 1
            }
            swapURL = p
            swapWant = want
        }
        Swap.write(swapURL!, ["version": 1, "path": url?.path ?? "", "text": m.string("text"),
                              "cursor": m.body["cursor"] ?? [String: Any](), "pid": Int(getpid()),
                              "time": Int(Date().timeIntervalSince1970 * 1000)])
    }

    private func clearSwap() {
        if let s = swapURL { Swap.remove(s) }
        swapURL = nil
        swapWant = nil
    }

    /// The page recovered from `swap`: it is this window's own from now on.
    private func adoptSwap(_ swap: URL) {
        guard Swap.inDirectory(swap) else { return }
        if let s = swapURL, s != swap { Swap.remove(s) }
        if url == nil { untitledId = Swap.untitledId(swap) }
        swapURL = swap
        swapWant = url.map(Swap.forFile) ?? Swap.forUntitled(untitledId)
    }

    private func checkSwap(_ file: URL, text: String) {
        let swap = Swap.forFile(file)
        guard let data = Swap.read(swap) else { return }
        let inUse = Swap.ownerRunning(data)
        if !inUse && data["text"] as? String == text { Swap.remove(swap); return }   // nothing lost
        offerSwap(swap, data, inUse: inUse)
    }

    /// Offer the page a swap file to recover (js/swap.js), now or once it is ready.
    func offerSwap(_ swap: URL, _ data: [String: Any], inUse: Bool) {
        swapOffered = true
        let info: [String: Any] = ["swap": swap.path, "path": data["path"] as? String ?? "",
                                   "text": data["text"] as? String ?? "", "cursor": data["cursor"] ?? [String: Any](),
                                   "time": data["time"] ?? 0, "pid": data["pid"] ?? 0, "inUse": inUse]
        if ready { web.call("paper.swapFound", info) } else { pendingSwap = info }
    }

    /// Show `dir` in this window's sidebar.
    func setFolder(_ dir: URL) {
        folder = dir.standardizedFileURL
        if url == nil { window.title = folder!.lastPathComponent }
        if ready { web.call("paper.setFolder", folder!.path) }
    }

    /// A file or folder was renamed (sidebar): follow it if it is, or holds, this file.
    func moved(from: URL, to: URL) {
        guard let u = url?.standardized else { return }
        let f = from.path, p = u.path
        guard p == f || p.hasPrefix(f + "/") else { return }
        let np = URL(fileURLWithPath: to.path + p.dropFirst(f.count))
        setURL(np)
        web.call("paper.setPath", np.path)
    }

    // MARK: watching the sidebar's directories

    private func watch(_ paths: [String]) {
        let want = Set(paths)
        for (p, s) in watchers where !want.contains(p) { s.cancel(); watchers[p] = nil }
        for p in want where watchers[p] == nil {
            let fd = Darwin.open(p, O_EVTONLY)
            guard fd >= 0 else { continue }
            let s = DispatchSource.makeFileSystemObjectSource(
                fileDescriptor: fd, eventMask: [.write, .delete, .rename, .link], queue: .main)
            s.setEventHandler { [weak self] in
                MainActor.assumeIsolated { self?.dirChanged(p) }
            }
            s.setCancelHandler { Darwin.close(fd) }
            s.resume()
            watchers[p] = s
        }
    }

    /// Coalesce bursts (a sync writes many files) into one re-list per directory.
    private func dirChanged(_ p: String) {
        if !changedDirs.contains(p) { changedDirs.append(p) }
        guard changedDirs.count == 1 else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
            MainActor.assumeIsolated {
                guard let self else { return }
                let dirs = self.changedDirs
                self.changedDirs = []
                if self.ready { dirs.forEach { self.web.call("paper.dirChanged", $0) } }
            }
        }
    }

    private func setURL(_ u: URL?) {
        url = u
        window.title = u?.lastPathComponent ?? folder?.lastPathComponent ?? "Untitled"
        window.representedURL = u
        preview?.window.title = "Preview — \(window.title)"
    }

    private func save(_ text: String, to target: URL?, thenClose: Bool) {
        guard let target else {
            let panel = NSSavePanel()
            panel.nameFieldStringValue = url?.lastPathComponent ?? "Untitled.txt"
            if let dir = url?.deletingLastPathComponent() ?? folder { panel.directoryURL = dir }
            panel.beginSheetModal(for: window) { [weak self] resp in
                guard resp == .OK, let u = panel.url else {
                    self?.web.call("paper.saveCancelled")
                    return
                }
                self?.save(text, to: u, thenClose: thenClose)
            }
            return
        }
        do { try Files.write(text, to: target) } catch {
            return web.call("paper.error", "E212: Can't open file for writing: \(error.localizedDescription)")
        }
        setURL(target)
        Platform.noteRecent(target)
        web.call("paper.saved", target.path)
        if AIConfig.affectsExtensions(target) { app?.reloadExtensions() }
        if target.standardizedFileURL == Settings.url.standardizedFileURL { app?.reloadSettings() }
        if target.standardizedFileURL == Config.url.standardizedFileURL { app?.reloadConfig() }
        if thenClose { isDirty = false; window.close() }
    }

    // MARK: page -> host

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let m = PageMessage(message) else { return }
        if ProcessInfo.processInfo.environment["PAPER_DEBUG"] != nil {
            let brief = m.body.filter { $0.key != "text" && $0.key != "input" }
            FileHandle.standardError.write(Data("page→host \(brief)\n".utf8))
        }
        switch m.type {
        case "ready":
            ready = true
            web.call("paper.init", ["settings": Settings.all, "shortcuts": app?.shortcuts ?? [:],
                                    "extensions": app?.extensions.pageInfo ?? [:], "fonts": app?.fonts ?? [],
                                    "keys": app?.bindings ?? [:], "native": AppDelegate.nativeCommands,
                                    "platform": "mac", "config": Config.load()])
            if let f = folder { web.call("paper.setFolder", f.path) }
            if let t = pendingText, let u = url { pendingText = nil; web.call("paper.load", t, u.path) }
            if let s = pendingSwap { pendingSwap = nil; web.call("paper.swapFound", s) }
        case "mode":
            if window.isKeyWindow { Platform.vimModeChanged(m.string("mode")) }
        case "dirty":
            isDirty = m.bool("dirty")
        case "save":
            let path = m.string("path")
            let target = m.bool("saveAs") ? nil : path.isEmpty ? url : Files.resolve(path, relativeTo: url, folder: folder)
            save(m.string("text"), to: target, thenClose: m.bool("quit"))
        case "quit":
            if let s = m.body["status"] as? NSNumber { exitStatus = s.int32Value }   // :cq
            isDirty = false
            window.close()
        case "swap":   // js/swap.js: the unsaved text
            writeSwap(m)
        case "swapClear":
            clearSwap()
        case "swapAdopt":
            adoptSwap(URL(fileURLWithPath: m.string("path")))
        case "swapDelete":
            Swap.remove(URL(fileURLWithPath: m.string("path")))
        case "listSwaps":   // :recover
            web.call("paper.reply", m.body["id"] as? Int ?? 0, true, ["swaps": Swap.list()])
        case "swapOpen":    // :recover: its file (or a new window), with the offer
            let swap = URL(fileURLWithPath: m.string("path"))
            guard Swap.inDirectory(swap), let data = Swap.read(swap), let app else { return }
            let file = data["path"] as? String ?? ""
            if (data["pid"] as? NSNumber)?.int32Value == getpid() {   // a window of ours keeps it: just go there
                if !file.isEmpty { app.openFile(URL(fileURLWithPath: file)) }
                return
            }
            let w = file.isEmpty ? (isPristine ? self : app.newDocument()) : app.openFile(URL(fileURLWithPath: file))
            w?.offerSwap(swap, data, inUse: Swap.ownerRunning(data))
        case "print":   // js/print.js has laid the document out for print media
            print(preview: m.bool("preview"))
        case "export":   // js/export.js has made the document and its pages
            export(m)
        case "imageData":
            let id = m.body["id"] as? Int ?? 0, path = m.string("path")
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                let r = Result { try Exporter.imageDataURL(path) }
                DispatchQueue.main.async {
                    MainActor.assumeIsolated {
                        switch r {
                        case .success(let url): self?.web.call("paper.reply", id, true, ["url": url])
                        case .failure(let e): self?.web.call("paper.reply", id, false, e.localizedDescription)
                        }
                    }
                }
            }
        case "everyWindow":   // :wa :wqa :xa :qa!: a page command in each editor window
            let name = m.string("command")
            for e in app?.editors ?? [] { e.command(name) }
        case "open":
            let path = m.string("path")
            if !path.isEmpty { open(Files.resolve(path, relativeTo: url, folder: folder)) }
            else if let u = url { open(u) }
            else { web.call("paper.error", "E32: No file name") }
        case "new":
            app?.newDocument(folder: folder)
        case "listDir":
            // path "" = the workspace root for `file` (or this window's file)
            let id = m.body["id"] as? Int ?? 0
            let path = m.string("path"), file = m.string("file")
            let dir = !path.isEmpty ? URL(fileURLWithPath: path).standardizedFileURL
                : folder ?? Workspace.root(for: file.isEmpty ? url : URL(fileURLWithPath: file))
            web.call("paper.reply", id, true, ["path": dir.path, "entries": Workspace.list(dir)])
        case "listFiles":
            let id = m.body["id"] as? Int ?? 0
            let root = URL(fileURLWithPath: m.string("root"))
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                let r = Workspace.allFiles(under: root)
                DispatchQueue.main.async {
                    MainActor.assumeIsolated {
                        self?.web.call("paper.reply", id, true,
                                       ["root": root.path, "files": r.files, "truncated": r.truncated])
                    }
                }
            }
        case "runPlugin":
            runPlugin(m)
        case "reloadPlugins":
            app?.reloadExtensions()
        case "reloadConfig":
            app?.reloadConfig()
        case "keymap":
            app?.applyKeymap(m.body["keys"] as? [String: String] ?? [:])
        case "menu":
            app?.runMenuCommand(m.string("command"), for: window)
        case "command":
            app?.runHostCommand(m.string("name"), for: window)
        case "setting":
            app?.settingChanged(m.string("key"), m.body["value"] ?? NSNull(), from: self)
        case "previewWindow":
            m.bool("open") ? openPreview() : closePreview()
        case "preview":
            preview?.update(text: m.string("text"), dir: m.string("dir"))
        case "previewScroll":
            preview?.scroll(to: m.double("ratio"))
        case "openLink":
            Platform.openExternal(m.string("url"))
        case "openPath":
            app?.openFile(URL(fileURLWithPath: m.string("path")), folder: folder)
        case "fileOp":
            let id = m.body["id"] as? Int ?? 0
            let op = m.string("op"), path = m.string("path")
            do {
                let result = try FileOps.run(op, path: path, to: m.string("to"), in: folder)
                if op == "rename" { app?.moved(from: URL(fileURLWithPath: path).standardized, to: result) }
                web.call("paper.reply", id, true, ["path": result.path])
            } catch {
                web.call("paper.reply", id, false, error.localizedDescription)
            }
        case "reveal":
            Platform.revealItem(URL(fileURLWithPath: m.string("path")))
        case "copyText":
            Platform.copyText(m.string("text"))
        case "watchDirs":
            watch(m.body["paths"] as? [String] ?? [])
        default:
            break
        }
    }

    // MARK: plugins

    /// Plugins / templates changed (reload): tell the page.
    func extensionsChanged(_ ext: Extensions) {
        web.call("paper.setExtensions", ext.pageInfo)
    }

    /// init.js was saved / reloaded.
    func reloadConfig(_ config: [String: Any]) {
        if ready { web.call("paper.reloadConfig", config) }
    }

    private func runPlugin(_ m: PageMessage) {
        let id = m.body["id"] as? Int ?? 0
        guard let plugin = app?.plugins.first(where: { $0.id == m.string("plugin") }) else {
            return web.call("paper.pluginResult", id, false, "plugin not found: \(m.string("plugin"))")
        }
        let aiConfig = AIConfig.effectiveURL(defaults: AppDelegate.configDefaults).path
        Plugins.run(plugin, option: m.body["option"] as? Int, prompt: m.string("prompt"), input: m.string("input"),
                    file: m.string("file"), extraEnv: ["PAPER_AI_CONFIG": aiConfig]) { [weak self] result in
            MainActor.assumeIsolated {
                switch result {
                case .ok(let out): self?.web.call("paper.pluginResult", id, true, out)
                case .failed(let err): self?.web.call("paper.pluginResult", id, false, err)
                }
            }
        }
    }

    // MARK: preview window

    private func openPreview() {
        if let p = preview { p.window.orderFront(nil); return }
        let p = PreviewWindow(beside: window)
        p.window.title = "Preview — \(window.title)"
        p.onReady = { [weak self] in self?.web.call("paper.previewReady") }
        p.onUserClose = { [weak self] in
            self?.preview = nil
            self?.web.call("paper.previewClosed")
        }
        preview = p
        window.makeKeyAndOrderFront(nil)  // keep typing in the editor
    }

    private func closePreview() {
        guard let p = preview else { return }
        preview = nil
        p.onUserClose = nil
        p.window.close()
    }

    // MARK: window

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard isDirty else { return true }
        let alert = NSAlert()
        alert.messageText = "Save changes to \(window.title)?"
        alert.addButton(withTitle: "Save")
        alert.addButton(withTitle: "Cancel")
        alert.addButton(withTitle: "Don't Save")
        alert.beginSheetModal(for: window) { [weak self] resp in
            guard let self else { return }
            switch resp {
            case .alertFirstButtonReturn: self.command("saveAndClose")
            case .alertThirdButtonReturn: self.isDirty = false; self.window.close()
            default: break
            }
        }
        return false
    }

    func windowWillClose(_ notification: Notification) {
        clearSwap()   // closed on purpose: nothing to recover
        let closed = onClosed
        onClosed = []
        closed.forEach { $0(exitStatus) }
        watch([])
        closePreview()
        detachBridge(web)
        onClose?(self)
    }

    func windowDidBecomeKey(_ notification: Notification) {
        web.call("paper.focus")
        web.call("paper.windowFocused")
        // re-apply the IME rule for the current vim mode
        web.evaluateJavaScript("window.Paper && Paper.inputMode()") { r, _ in
            if let mode = r as? String { Platform.vimModeChanged(mode) }
        }
    }
}
