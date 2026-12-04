# Paper

A text editor as plain as a blank sheet of paper — native macOS and Linux,
WebKit inside, vim keys.

![Paper: a coloured bonsai from the bundled plugin, a Hanshan poem, and the ⌘P command palette](docs/screenshot.png)

Ask AI for an introduction to the selected poem, translate it, save — no
toolbars, all from ⌘P (2.5× speed):

![Demo: select a poem, Ask AI for an introduction, translate it to Chinese, save](docs/demo.gif)

- **Blank paper**: no toolbars, one centred column (or fill the window),
  black-on-white / white-on-black, any installed font.
- **Vim** (CodeMirror 5's vim keymap), switchable off; the input method
  switches to ASCII in normal mode.
- **⌘P command palette**: every command and setting in one fuzzy list.
- **⌘O go to file**, **sidebar** when you open a folder (`paper ~/project`).
- **Markdown preview** for any file, side by side or in its own window.
- **AI**: Ask AI (with or without a selection) and your own templates, with
  OpenAI / Claude API / `claude` CLI providers — `~/.paper/ai.json`.
- **Plugins**: any program that reads stdin and writes stdout, e.g. the
  bundled `bonsai` (a coloured ASCII bonsai). See [docs/PLUGINS.md](docs/PLUGINS.md).
- **`paper` command** for the terminal; settings in `~/.paper/settings.json`.

## Build

### macOS

Requires macOS 13+ and the Xcode command-line tools (no Xcode project).

```sh
./build.sh             # -> build/Paper.app
./build.sh --install   # also copy to /Applications, link `paper`, install plugins
```

### Linux

GTK 4 + WebKitGTK 6.0, a small C++ shell in `linux/`. On Debian / Ubuntu 24.04+:

```sh
sudo apt install build-essential cmake ninja-build libgtk-4-dev libwebkitgtk-6.0-dev nlohmann-json3-dev
linux/build.sh             # -> linux/build/paper (runs from the source tree)
linux/build.sh --install   # ~/.local/bin/paper, ~/.local/share/paper, .desktop entry, icon
```

Packages (from CI and each release; the command is `paper-editor` there,
since libpaper already owns `/usr/bin/paper`):

```sh
linux/deb/build-deb.sh               # Debian / Ubuntu: paper-editor_<version>_<arch>.deb (needs dpkg-dev)
(cd linux/arch && makepkg -si)       # Arch: builds and installs paper-editor
```

`paper file.md` hands files to the running instance (one per session, over
D-Bus) and returns to the prompt; `paper -f` stays in the foreground.
Shortcuts are the macOS ones with Ctrl for ⌘ (Ctrl+P palette, Ctrl+O go to
file, Ctrl+S save …, F11 full screen); **F10** shows the menu. In vim normal
mode Ctrl+A / Ctrl+F / Ctrl+B are vim's (increment, page down / up) — use
the palette, `/` or `:` for select all, find and the sidebar there.
In vim normal mode the input method switches to ASCII through
`fcitx5-remote -c` or `ibus engine xkb:us::eng` (override with
`PAPER_IME_ASCII="<command>"`, empty to disable).

## Layout

The editor itself is `web/` (HTML/CSS/JS, host-agnostic); `Sources/` is the
macOS shell around it and `linux/` the Linux one (GTK 4 + WebKitGTK, C++) —
a new platform means a new shell, not a new editor. See
[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the page ↔ host protocol.

## Tests

```sh
tests/run.sh            # page tests in headless Chrome
tests/run.sh --webkit   # the same tests in WebKit (the engine Paper uses;
                        # WebKitGTK on Linux — needs a display, e.g. xvfb-run)
```

Bundled: [CodeMirror 5](https://codemirror.net/5/) with its vim keymap,
[marked](https://marked.js.org/), [DOMPurify](https://github.com/cure53/DOMPurify).

## License

MIT — see [LICENSE](LICENSE). Bundled libraries keep their own licenses
(CodeMirror and marked: MIT; DOMPurify: Apache-2.0 / MPL-2.0).
