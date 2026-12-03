# Paper

A text editor as plain as a blank sheet of paper — native macOS, WebKit inside,
vim keys.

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

Requires macOS 13+ and the Xcode command-line tools (no Xcode project).

```sh
./build.sh             # -> build/Paper.app
./build.sh --install   # also copy to /Applications, link `paper`, install plugins
```

## Layout

The editor itself is `web/` (HTML/CSS/JS, host-agnostic); `Sources/` is the
macOS shell around it. Porting to Linux means a new shell, not a new editor —
see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the page ↔ host
protocol and a porting checklist.

## Tests

```sh
tests/run.sh            # page tests in headless Chrome
tests/run.sh --webkit   # the same tests in WebKit (the engine Paper uses)
```

Bundled: [CodeMirror 5](https://codemirror.net/5/) with its vim keymap,
[marked](https://marked.js.org/), [DOMPurify](https://github.com/cure53/DOMPurify).

## License

MIT — see [LICENSE](LICENSE). Bundled libraries keep their own licenses
(CodeMirror and marked: MIT; DOMPurify: Apache-2.0 / MPL-2.0).
