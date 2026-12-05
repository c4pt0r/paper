import Cocoa
import Carbon

// macOS-specific behaviour that is not window plumbing. A Linux shell
// replaces this file: fcitx5-remote / ibus for the input method, xdg-open for
// links, the GTK dark-theme preference for appearance.

@MainActor
enum Platform {
    /// Process-wide setup, before NSApplication starts.
    static func configureProcess() {
        // Holding h/j/k/l should auto-repeat like in vim, not open the accent
        // picker. Set in this app's own domain so other apps are untouched.
        UserDefaults.standard.set(false, forKey: "ApplePressAndHoldEnabled")
    }

    /// The vim mode of the focused editor changed. In normal mode a CJK IME
    /// would swallow vim keys, so switch to an ASCII layout. Only on "normal"
    /// (leaving insert mode, or the window becoming key): switching the input
    /// source as visual mode starts, mid key sequence, could eat the Esc that
    /// follows. Visual mode is entered from normal mode, so it is ASCII already.
    /// We never switch back: re-selecting a CJK IME programmatically is
    /// unreliable on macOS.
    static func vimModeChanged(_ mode: String) {
        if mode == "normal" { InputSource.useASCII() }
    }

    /// Window chrome (title bar buttons, alerts, sheets) follows the theme
    /// setting; page colours are handled by the page itself.
    static func applyTheme(_ theme: String?) {
        switch theme {
        case "dark": NSApp.appearance = NSAppearance(named: .darkAqua)
        case "light": NSApp.appearance = NSAppearance(named: .aqua)
        default: NSApp.appearance = nil
        }
    }

    /// Open an http(s)/mailto link in the default app. Anything else is ignored.
    static func openExternal(_ link: String?) {
        guard let link, let url = URL(string: link),
              ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") else { return }
        NSWorkspace.shared.open(url)
    }

    /// Installed font families for the font picker: [{ name, mono }].
    static func fontFamilies() -> [[String: Any]] {
        let fm = NSFontManager.shared
        return fm.availableFontFamilies.filter { !$0.hasPrefix(".") }.map { family in
            let traits = (fm.availableMembers(ofFontFamily: family)?.first?[3] as? NSNumber)?.uintValue ?? 0
            let mono = NSFontTraitMask(rawValue: traits).contains(.fixedPitchFontMask)
            return ["name": family, "mono": mono]
        }
    }

    /// "⌃⌥⇧⌘P" — macOS menu-style shortcut label.
    static func shortcutLabel(_ mods: [String], _ key: String) -> String {
        let order: [(String, String)] = [("ctrl", "⌃"), ("alt", "⌥"), ("shift", "⇧"), ("cmd", "⌘")]
        return order.filter { mods.contains($0.0) }.map(\.1).joined() + key.uppercased()
    }

    /// Show a folder in the file manager.
    static func reveal(_ url: URL) {
        NSWorkspace.shared.open(url)
    }

    /// Select a file or folder in a Finder window.
    static func revealItem(_ url: URL) {
        NSWorkspace.shared.activateFileViewerSelecting([url])
    }

    static func copyText(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
    }

    // MARK: command-line tool

    /// Symlink the bundled `paper` script into a directory on the user's PATH:
    /// ~/.local/bin when the login shell's PATH has it (no password), else
    /// /usr/local/bin (admin prompt if it isn't writable). Reports the result.
    static func installCLI() {
        let fm = FileManager.default
        let source = Bundle.main.resourceURL!.appendingPathComponent("bin/paper").path
        guard fm.isExecutableFile(atPath: source) else {
            return report("Can't install", "The paper script is missing from the app bundle (\(source)).")
        }
        let userBin = fm.homeDirectoryForCurrentUser.appendingPathComponent(".local/bin").path
        let dir = loginShellPATH().contains(userBin) ? userBin : "/usr/local/bin"
        let target = dir + "/paper"

        // something that isn't our symlink already there? ask first
        if let attrs = try? fm.attributesOfItem(atPath: target),
           attrs[.type] as? FileAttributeType != .typeSymbolicLink {
            let a = NSAlert()
            a.messageText = "Replace the existing \(target)?"
            a.informativeText = "A file named paper that isn't Paper's link is already there."
            a.addButton(withTitle: "Replace")
            a.addButton(withTitle: "Cancel")
            guard a.runModal() == .alertFirstButtonReturn else { return }
        }

        do {
            try fm.createDirectory(atPath: dir, withIntermediateDirectories: true)
            if (try? fm.attributesOfItem(atPath: target)) != nil { try fm.removeItem(atPath: target) }
            try fm.createSymbolicLink(atPath: target, withDestinationPath: source)
        } catch {
            // not writable (typically /usr/local/bin): ask for an admin password
            let q = { (s: String) in "'" + s.replacingOccurrences(of: "'", with: "'\\''") + "'" }
            let sh = "mkdir -p \(q(dir)) && ln -sf \(q(source)) \(q(target))"
            let script = "do shell script \"\(sh.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\""))\" with administrator privileges"
            var err: NSDictionary?
            NSAppleScript(source: script)?.executeAndReturnError(&err)
            if let err {
                if (err[NSAppleScript.errorNumber] as? Int) == -128 { return }  // user cancelled
                return report("Can't install", (err[NSAppleScript.errorMessage] as? String) ?? "\(err)")
            }
        }
        report("Installed the paper command",
               "\(target) → Paper\n\nOpen a new terminal and run:  paper notes.md")
    }

    /// PATH as the user's interactive login shell sets it (Finder-launched
    /// apps get a minimal PATH of their own).
    private static func loginShellPATH() -> [String] {
        let shell = ProcessInfo.processInfo.environment["SHELL"] ?? "/bin/zsh"
        let p = Process()
        p.executableURL = URL(fileURLWithPath: shell)
        p.arguments = ["-ilc", "printf '%s' \"$PATH\""]
        p.standardInput = FileHandle.nullDevice
        let out = Pipe()
        p.standardOutput = out
        p.standardError = FileHandle.nullDevice
        guard (try? p.run()) != nil else { return [] }
        DispatchQueue.global().asyncAfter(deadline: .now() + 3) { if p.isRunning { p.terminate() } }
        let data = out.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        return String(decoding: data, as: UTF8.self).split(separator: ":").map(String.init)
    }

    private static func report(_ title: String, _ text: String) {
        let a = NSAlert()
        a.messageText = title
        a.informativeText = text
        a.runModal()
    }

    static func noteRecent(_ url: URL) {
        NSDocumentController.shared.noteNewRecentDocumentURL(url)
    }
}

private enum InputSource {
    static func id(_ s: TISInputSource) -> String {
        guard let p = TISGetInputSourceProperty(s, kTISPropertyInputSourceID) else { return "" }
        return Unmanaged<CFString>.fromOpaque(p).takeUnretainedValue() as String
    }

    static func useASCII() {
        let cur = TISCopyCurrentKeyboardInputSource().takeRetainedValue()
        let ascii = TISCopyCurrentASCIICapableKeyboardLayoutInputSource().takeRetainedValue()
        if id(cur) != id(ascii) { TISSelectInputSource(ascii) }
    }
}
