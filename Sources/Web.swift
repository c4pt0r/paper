import Cocoa
import WebKit

// Web view + window plumbing shared by the editor and preview windows.

let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web")

/// Name of the page -> host message channel (window.webkit.messageHandlers.paper).
let bridgeName = "paper"

@MainActor
func makeWebView(handler: any WKScriptMessageHandler) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.userContentController.add(WeakHandler(handler), name: bridgeName)
    let web = WKWebView(frame: .zero, configuration: config)
    web.setValue(false, forKey: "drawsBackground")
    web.allowsMagnification = false
    web.navigationDelegate = NavGuard.shared
    return web
}

@MainActor
func loadPage(_ web: WKWebView, _ page: String) {
    // Read access to "/" so the markdown preview can show images next to the
    // file. Rendered markdown is sanitized and NavGuard blocks navigation, so
    // the page only ever runs our own code.
    web.loadFileURL(webRoot.appendingPathComponent(page),
                    allowingReadAccessTo: URL(fileURLWithPath: "/"))
}

@MainActor
func detachBridge(_ web: WKWebView) {
    web.configuration.userContentController.removeScriptMessageHandler(forName: bridgeName)
}

/// A chrome-less "sheet of paper" window hosting `web`, with a drag strip
/// where the hidden title bar would be.
@MainActor
func makePaperWindow(frame: NSRect, web: WKWebView) -> NSWindow {
    let window = NSWindow(
        contentRect: frame,
        styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
        backing: .buffered, defer: false)
    window.titlebarAppearsTransparent = true
    window.titleVisibility = .visible   // file name, centred, over the paper
    window.isReleasedWhenClosed = false
    window.tabbingMode = .disallowed
    window.backgroundColor = NSColor(name: nil) { appearance in
        appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? .black : .white
    }
    let container = NSView(frame: NSRect(origin: .zero, size: frame.size))
    web.frame = container.bounds
    web.autoresizingMask = [.width, .height]
    container.addSubview(web)
    let strip = DragStrip(frame: NSRect(x: 0, y: frame.height - 28, width: frame.width, height: 28))
    strip.autoresizingMask = [.width, .minYMargin]
    container.addSubview(strip)
    window.contentView = container
    return window
}

extension WKWebView {
    /// Call a page function with plist-compatible arguments, e.g.
    /// `call("paper.load", text, path)` -> `paper.load(a0, a1)`.
    func call(_ function: String, _ args: Any...) {
        var named: [String: Any] = [:]
        for (i, a) in args.enumerated() { named["a\(i)"] = a }
        let list = args.indices.map { "a\($0)" }.joined(separator: ", ")
        callAsyncJavaScript("\(function)(\(list))", arguments: named, in: nil, in: .page)
    }
}

/// Decoded page -> host message.
struct PageMessage {
    let type: String
    let body: [String: Any]
    init?(_ message: WKScriptMessage) {
        guard let b = message.body as? [String: Any], let t = b["type"] as? String else { return nil }
        type = t
        body = b
    }
    func string(_ k: String) -> String { body[k] as? String ?? "" }
    func bool(_ k: String) -> Bool { body[k] as? Bool ?? false }
    func double(_ k: String) -> Double { body[k] as? Double ?? 0 }
}

/// The pages must never navigate away from our bundled HTML.
final class NavGuard: NSObject, WKNavigationDelegate {
    @MainActor static let shared = NavGuard()

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url
        let ours = url?.isFileURL == true
            && url!.standardizedFileURL.path.hasPrefix(webRoot.standardizedFileURL.path)
        let allow = ours && action.navigationType == .other && action.targetFrame?.isMainFrame == true
        decisionHandler(allow ? .allow : .cancel)
    }
}

/// Breaks the WKUserContentController -> handler retain cycle.
final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: (any WKScriptMessageHandler)?
    init(_ t: any WKScriptMessageHandler) { target = t }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        target?.userContentController(c, didReceive: m)
    }
}

/// Transparent strip over the hidden title bar: the web view would otherwise
/// swallow the mouse there, making the window impossible to drag.
final class DragStrip: NSView {
    override var mouseDownCanMoveWindow: Bool { true }
    override func mouseDown(with event: NSEvent) {
        if event.clickCount == 2 { window?.performZoom(nil) } else { window?.performDrag(with: event) }
    }
}
