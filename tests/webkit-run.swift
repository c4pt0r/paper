// Runs tests/page.test.js in real WebKit (WKWebView), the engine Paper uses.
// Usage: tests/run.sh --webkit
import Cocoa
import WebKit

let page = URL(fileURLWithPath: CommandLine.arguments[1])
let app = NSApplication.shared
final class Runner: NSObject, WKNavigationDelegate {
    let web: WKWebView = {
        // headless pages get their timers throttled / suspended; the tests
        // rely on setTimeout, so switch that off (test-only, private keys)
        let c = WKWebViewConfiguration()
        for key in ["hiddenPageDOMTimerThrottlingEnabled", "hiddenPageDOMTimerThrottlingAutoIncreases",
                    "pageVisibilityBasedProcessSuppressionEnabled"] {
            if c.preferences.responds(to: NSSelectorFromString("_set" + key.prefix(1).uppercased() + key.dropFirst() + ":")) {
                c.preferences.setValue(false, forKey: key)
            }
        }
        return WKWebView(frame: NSRect(x: 0, y: 0, width: 900, height: 700), configuration: c)
    }()
    var tries = 0
    func start() {
        web.navigationDelegate = self
        web.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
        poll()
    }
    func poll() {
        web.evaluateJavaScript("(() => { const r = document.getElementById('results'); return r ? r.textContent : null })()") { res, err in
            if let s = res as? String { print(s); exit(s.contains("FAIL") ? 1 : 0) }
            self.tries += 1
            if self.tries > 150 {
                self.web.evaluateJavaScript("(window.__errors || []).concat(['--- last results:'], (window.__out || []).slice(-4)).join('\\n')") { e, _ in
                    print("FAIL no results after 15s (page crashed?)\n\(e as? String ?? "")"); exit(1)
                }
                return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.poll() }
        }
    }
}
let r = Runner()
r.start()
app.run()
