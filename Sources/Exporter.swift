import Cocoa
import PDFKit
import UniformTypeIdentifiers
import WebKit

/// Export (web/js/export.js): the page sends one self-contained HTML document
/// and, for PDF and images, the width to lay it out at and the strips that are
/// its pages. This renders it in a web view nobody sees and writes the files.
@MainActor
final class Exporter: NSObject, WKNavigationDelegate {
    struct Job {
        let format: String      // html | pdf | png
        let html: String
        let width: Double       // CSS px
        let scale: Double       // image pixels per CSS px
        let pages: [CGRect]

        init?(_ body: [String: Any]) {
            guard let f = body["format"] as? String, ["html", "pdf", "png"].contains(f),
                  let h = body["html"] as? String else { return nil }
            func num(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? 0 }
            format = f
            html = h
            let w = num(body["width"])
            width = w
            scale = max(1, num(body["scale"]))
            pages = (body["pages"] as? [[String: Any]] ?? [])
                .map { CGRect(x: 0, y: num($0["y"]), width: w, height: num($0["h"])) }
            if f != "html" && (w < 1 || pages.isEmpty || pages.contains { $0.height < 1 }) { return nil }
        }
    }

    struct Failure: LocalizedError {
        let errorDescription: String?
        init(_ m: String) { errorDescription = m }
    }

    /// Write `job` to `target`; returns the files (several images when the
    /// text is too long for one).
    static func write(_ job: Job, to target: URL) async throws -> [URL] {
        if job.format == "html" {
            try Files.write(job.html, to: target)
            return [target]
        }
        let strips = try await Exporter(job).render()
        // drawing and compressing a long image takes a moment: off the main thread
        return try await Task.detached(priority: .userInitiated) {
            job.format == "pdf" ? [try writePDF(strips, to: target)]
                : try writeImages(strips, scale: job.scale, to: target)
        }.value
    }

    // MARK: rendering

    private let job: Job
    private let web: WKWebView
    private var loaded: CheckedContinuation<Void, Error>?

    private init(_ job: Job) {
        self.job = job
        let config = WKWebViewConfiguration()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        config.websiteDataStore = .nonPersistent()
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: job.width, height: 800), configuration: config)
        super.init()
        web.navigationDelegate = self
    }

    /// Each page as a one-page PDF: vectors, with text and links.
    private func render() async throws -> [Data] {
        try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
            loaded = c
            web.loadHTMLString(job.html, baseURL: nil)
            // a web image that never arrives must not hang the export
            DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in self?.finishLoading(nil) }
        }
        var out: [Data] = []
        for page in job.pages {
            let config = WKPDFConfiguration()
            config.rect = page
            out.append(try await web.pdf(configuration: config))
        }
        return out
    }

    private func finishLoading(_ error: Error?) {
        guard let c = loaded else { return }
        loaded = nil
        if let error { c.resume(throwing: error) } else { c.resume() }
    }

    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { finishLoading(nil) }
    func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { finishLoading(e) }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { finishLoading(e) }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { finishLoading(Failure("the page could not be rendered")) }

    // only the document itself: no frames, no redirects
    func webView(_ w: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.absoluteString == "about:blank" && action.targetFrame?.isMainFrame == true
            ? .allow : .cancel)
    }

    // MARK: files

    nonisolated private static func page(_ data: Data) throws -> PDFPage {
        guard let p = PDFDocument(data: data)?.page(at: 0) else { throw Failure("the page could not be rendered") }
        return p
    }

    /// One document; CSS px become points (794 px = A4).
    nonisolated private static func writePDF(_ strips: [Data], to target: URL) throws -> URL {
        let out = NSMutableData()
        guard let consumer = CGDataConsumer(data: out), let ctx = CGContext(consumer: consumer, mediaBox: nil, nil) else {
            throw Failure("can't create a PDF")
        }
        let k = 0.75
        for data in strips {
            let p = try page(data)
            let size = p.bounds(for: .mediaBox).size
            var box = CGRect(x: 0, y: 0, width: size.width * k, height: size.height * k)
            ctx.beginPage(mediaBox: &box)
            ctx.saveGState()
            ctx.scaleBy(x: k, y: k)
            if let ref = p.pageRef { ctx.drawPDFPage(ref) }
            ctx.restoreGState()
            for a in p.annotations {   // drawing leaves the links behind
                guard let url = a.url ?? (a.action as? PDFActionURL)?.url else { continue }
                ctx.setURL(url as CFURL, for: a.bounds.applying(CGAffineTransform(scaleX: k, y: k)))
            }
            ctx.endPage()
        }
        ctx.closePDF()
        try (out as Data).write(to: target, options: .atomic)
        return target
    }

    nonisolated private static func writeImages(_ strips: [Data], scale: Double, to target: URL) throws -> [URL] {
        let files = strips.count == 1 ? [target] : numbered(target, strips.count)
        for (data, file) in zip(strips, files) {
            try autoreleasepool {
                let p = try page(data)
                let size = p.bounds(for: .mediaBox).size
                let w = Int((size.width * scale).rounded()), h = Int((size.height * scale).rounded())
                guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                                          space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                          bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue), let ref = p.pageRef else {
                    throw Failure("not enough memory for the image")
                }
                ctx.scaleBy(x: scale, y: scale)
                ctx.drawPDFPage(ref)
                guard let image = ctx.makeImage(),
                      let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
                    throw Failure("can't create the image")
                }
                try png.write(to: file, options: .atomic)
            }
        }
        return files
    }

    /// "a.png" -> "a-1.png", "a-2.png" …; the save dialog asked only about
    /// "a.png", so names that are taken are avoided: "a 2-1.png" …
    nonisolated static func numbered(_ target: URL, _ count: Int) -> [URL] {
        let dir = target.deletingLastPathComponent(), ext = target.pathExtension
        let stem = target.deletingPathExtension().lastPathComponent
        for attempt in 1... {
            let base = attempt == 1 ? stem : "\(stem) \(attempt)"
            let files = (1...count).map { dir.appendingPathComponent("\(base)-\($0)" + (ext.isEmpty ? "" : "." + ext)) }
            if !files.contains(where: { FileManager.default.fileExists(atPath: $0.path) }) { return files }
        }
        return []
    }

    // MARK: images in the document

    /// A local image as a data: URL, for the page to embed. Images only: the
    /// page has no other way to read a file it was not given.
    nonisolated static func imageDataURL(_ path: String) throws -> String {
        let url = URL(fileURLWithPath: path)
        guard let type = UTType(filenameExtension: url.pathExtension), type.conforms(to: .image),
              let mime = type.preferredMIMEType else { throw Failure("not an image: \(url.lastPathComponent)") }
        let data = try Data(contentsOf: url)
        guard data.count <= 50_000_000 else { throw Failure("too large: \(url.lastPathComponent)") }
        return "data:\(mime);base64," + data.base64EncodedString()
    }
}
