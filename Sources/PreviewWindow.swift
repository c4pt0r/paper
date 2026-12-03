import Cocoa
import WebKit

/// Standalone markdown preview (web/preview.html) next to an editor window.
@MainActor
final class PreviewWindow: NSObject, NSWindowDelegate, WKScriptMessageHandler {
    private(set) var window: NSWindow!
    private var web: WKWebView!
    private var ready = false
    private var pending: (text: String, dir: String)?
    private var pendingRatio: Double?
    var onReady: (() -> Void)?
    var onUserClose: (() -> Void)?

    init(beside editor: NSWindow) {
        super.init()
        web = makeWebView(handler: self)
        let f = editor.frame
        window = makePaperWindow(frame: NSRect(x: f.maxX + 12, y: f.minY, width: f.width, height: f.height), web: web)
        window.setFrame(NSRect(x: f.maxX + 12, y: f.minY, width: f.width, height: f.height), display: false)
        window.delegate = self
        loadPage(web, "preview.html")
        window.orderFront(nil)
    }

    func update(text: String, dir: String) {
        guard ready else { pending = (text, dir); return }
        web.call("preview.update", text, dir)
    }

    func scroll(to ratio: Double) {
        guard ready else { pendingRatio = ratio; return }
        web.call("preview.scroll", ratio)
    }

    func setting(_ key: String, _ value: Any) {
        guard ready else { return }  // init() on ready sends everything
        web.call("preview.setting", key, value)
    }

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let m = PageMessage(message) else { return }
        switch m.type {
        case "ready":
            ready = true
            web.call("preview.init", ["settings": Settings.all])
            if let p = pending { pending = nil; update(text: p.text, dir: p.dir) }
            if let r = pendingRatio { pendingRatio = nil; scroll(to: r) }
            onReady?()
        case "openLink":
            Platform.openExternal(m.string("url"))
        case "openPath":
            (NSApp.delegate as? AppDelegate)?.openFile(URL(fileURLWithPath: m.string("path")))
        default:
            break
        }
    }

    func windowWillClose(_ notification: Notification) {
        detachBridge(web)
        onUserClose?()
    }
}
