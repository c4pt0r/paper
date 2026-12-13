# Paper

A text editor as plain as a blank sheet of paper — native macOS and Linux,
WebKit inside, vim keys.

![Paper: a coloured bonsai from the bundled plugin, a Hanshan poem, and the ⌘P command palette](docs/screenshot.png)

Ask AI for an introduction to the selected poem, translate it, save — no
toolbars, all from ⌘P (2.5× speed):

![Demo: select a poem, Ask AI for an introduction, translate it to Chinese, save](docs/demo.gif)

- **Blank paper**: no toolbars, one centred column (or fill the window),
  black-on-white / white-on-black or one of six colour themes (Sepia,
  Newsprint, Mist, Graphite, Midnight, Forest), any installed font.
- **Vim** (CodeMirror 5's vim keymap), switchable off; the input method
  switches to ASCII in normal mode. `:w` `:wq` `:x` `:q` `:q!` `:e` `:update`, and
  for every window `:wa` `:wqa` `:xa` `:qa` `:qa!`. Auto save the vim way:
  `:set autosave=edit` (or `focus`), or autocmds in `init.js`; swap files in
  `~/.paper/swap` recover unsaved text after a crash.
- **⌘P command palette** (Ctrl+P on Linux): every command and setting in one fuzzy list.
- **⌘O go to file**, **sidebar** when you open a folder (`paper ~/project`):
  right-click for new file / folder, rename, move to trash, reveal, copy path;
  it follows changes made elsewhere (another app, iCloud / Dropbox sync), and
  ⌘N in that window opens a new one on the same folder.
- **Markdown preview** for any file, side by side or in its own window.
- **Print** (File → Print…, Print Preview, `:hardcopy`): Markdown rendered,
  code syntax-coloured, always black on white; Print Preview opens a PDF.
- **Export** (File → Export…, `:export png`): an image, a PDF or a single-file
  web page to send to someone — three templates (Simple, Article, Card), black
  on white or white on black, laid out for a phone or a computer. Markdown is
  rendered, code coloured, local images embedded. With something selected,
  only that is exported (`:'<,'>export png` too).
- **AI**: Ask AI (with or without a selection) and your own templates, with
  OpenAI / Claude API / `claude` CLI providers — `~/.paper/ai.json`.
- **Plugins**: any program that reads stdin and writes stdout, e.g. the
  bundled `bonsai` (a coloured ASCII bonsai). See [docs/PLUGINS.md](docs/PLUGINS.md).
- **One config file**, `~/.paper/init.js` (like nvim's `init.lua`): settings,
  shortcuts, vim mappings and your own commands. See [docs/CONFIG.md](docs/CONFIG.md).
- **`paper` command** for the terminal; `paper --wait` makes Paper your
  `$EDITOR` (`git config --global core.editor "paper --wait"`): it returns
  when the window closes, with status 1 after `:cq` (git then aborts).

## Configure

**Edit Config (init.js)** in the palette opens `~/.paper/init.js` (created from
a commented template); saving it applies it to every window.

```js
paper.set('fontSize', 16);
paper.map('mod+k', 'palette');            // mod: ⌘ on macOS, Ctrl on Linux
paper.unmap('mod+q');
paper.vim.map('jj', '<Esc>', 'insert');
paper.command('insertDate', {
  title: 'Insert Date',
  run: () => paper.editor.replaceSelection(new Date().toISOString().slice(0, 10)),
});
```

Full API: [docs/CONFIG.md](docs/CONFIG.md).

## Install

macOS, with [Homebrew](https://brew.sh) (the app and the `paper` command):

```sh
brew install --cask c4pt0r/paper/paper
```

Or download from [Releases](https://github.com/c4pt0r/paper/releases):

| Platform | File | Install |
|---|---|---|
| macOS 13+ (universal) | `Paper-*-macOS.dmg` / `.zip` | drag **Paper** to Applications; first launch: right-click → Open (not notarized) |
| Debian / Ubuntu 24.04+ | `paper-editor_*.deb` | `sudo apt install ./paper-editor_*.deb` |
| Arch Linux | `paper-editor-*.pkg.tar.zst` | `sudo pacman -U paper-editor-*.pkg.tar.zst` |
| Other Linux | `Paper-*-linux-*.tar.gz` | unpack into `/usr/local` or `~/.local` (needs GTK 4 + WebKitGTK 6.0) |

The Linux packages install the command as **`paper-editor`**: libpaper (pulled
in by cups and ghostscript) already owns `/usr/bin/paper`. For a `paper`
command, run **Install ‘paper’ Command in PATH…** from the palette (links
`~/.local/bin/paper`).

## Build

### macOS

Requires macOS 13+ and the Xcode command-line tools (no Xcode project).

```sh
./build.sh             # -> build/Paper.app
./build.sh --install   # also copy to /Applications, link `paper`, install plugins
```

### Linux

GTK 4 + WebKitGTK 6.0, a small C++ shell in `linux/`. Dependencies:

```sh
sudo apt install build-essential cmake ninja-build libgtk-4-dev libwebkitgtk-6.0-dev nlohmann-json3-dev  # Debian / Ubuntu 24.04+
sudo pacman -S --needed base-devel cmake ninja gtk4 webkitgtk-6.0 nlohmann-json                         # Arch
sudo dnf install gcc-c++ cmake ninja-build gtk4-devel webkitgtk6.0-devel json-devel                     # Fedora
```

```sh
linux/build.sh             # -> linux/build/paper (runs from the source tree)
linux/build.sh --install   # ~/.local/bin/paper, ~/.local/share/paper, .desktop entry, icon
```

Packages (CI builds these on every push and attaches them to each release;
the command is `paper-editor`, see [Install](#install)):

```sh
linux/deb/build-deb.sh               # Debian / Ubuntu: paper-editor_<version>_<arch>.deb (needs dpkg-dev)
(cd linux/arch && makepkg -si)       # Arch: builds and installs paper-editor
```

`paper file.md` hands files to the running instance (one per session, over
D-Bus) and returns to the prompt; `paper -f` stays in the foreground, and
`paper -w` until the windows it opened have closed.
Shortcuts are the macOS ones with Ctrl for ⌘ (Ctrl+P palette, Ctrl+O go to
file, Ctrl+S save …, F11 full screen); **F10** shows the menu. In vim normal
mode Ctrl+A / Ctrl+F / Ctrl+B / Ctrl+W are vim's (increment, page down / up,
nothing) and in insert mode Ctrl+W / U / T / D (delete word, delete to line
start, indent) — use the palette, `/` or `:` for select all, find, the
sidebar and closing (`:q`) there.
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
tests/run.sh            # page tests in headless Chrome (CHROME=<binary> to pick one)
tests/run.sh --webkit   # the same tests in WebKit (the engine Paper uses;
                        # WebKitGTK on Linux — needs a display, e.g. xvfb-run)
```

Bundled: [CodeMirror 5](https://codemirror.net/5/) with its vim keymap,
[marked](https://marked.js.org/), [DOMPurify](https://github.com/cure53/DOMPurify).

## License

MIT — see [LICENSE](LICENSE). Bundled libraries keep their own licenses
(CodeMirror and marked: MIT; DOMPurify: Apache-2.0 / MPL-2.0).
