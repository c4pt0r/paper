import Cocoa

// Paper — a blank-paper text editor with vim keys.
//
//   web/          the editor itself (HTML/CSS/JS) — portable, host-agnostic
//   Sources/      the macOS shell around it:
//     Core.swift          Foundation-only logic (files, settings, menu spec)
//     Platform.swift      macOS specifics (IME, appearance, links)
//     Web.swift           web view / window plumbing
//     EditorWindow.swift  one editor window + page messages
//     PreviewWindow.swift markdown preview window
//     AppDelegate.swift   lifecycle, menus, settings fan-out
//
// See docs/ARCHITECTURE.md for the page <-> host protocol.

MainActor.assumeIsolated {
    Platform.configureProcess()
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    app.setActivationPolicy(.regular)
    app.run()
}
