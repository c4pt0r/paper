# Paper architecture

Paper is a web editor (CodeMirror 5 + vim keys) inside a thin native shell.
Almost all behaviour lives in `web/` and is host-agnostic; the shell only does
what a page cannot: windows, menus, file IO, persistence, and a few OS hooks.
Porting to another platform means rewriting the shell, not the editor.

```
web/                         portable — identical on every host
  index.html                 editor page
  preview.html               standalone markdown preview page
  menu.json                  menus + shortcuts for every host
  css/theme.css              colour themes (data-theme / data-palette on <html>)
  css/editor.css, preview.css
  js/bridge.js               ONLY place that knows how to reach the host
  js/theme.js                'theme' -> data-theme; lightTheme / darkTheme -> data-palette
  js/core.js                 Paper runtime: events, settings, commands, dirty state
  js/keymap.js               shortcuts on every host: menu.json defaults + init.js maps, dispatch, labels
  js/files.js                load/save, :w :q :e ..., :wa :wqa :xa :qa (every window)
  js/swap.js                 swap files: unsaved text to the host, recovery prompt, 'swapfile'
  js/autosave.js             vim-style events (FocusLost, InsertLeave, TextChanged, ...), 'autosave'
  js/print.js                the document laid out for paper (#print), Print… / Print Preview
  js/export-templates.js     the looks of an exported document (CSS text; a new template is one entry)
  js/export.js               Export…: self-contained HTML, and where the pages of a PDF / image end
  js/view.js                 font size, line numbers, syntax, theme
  js/search.js               ⌘F / n / N + match counter
  js/preview-pane.js         markdown preview (split / window)
  js/palette.js              ⌘P command palette (also ⌘O quick open lists)
  js/sidebar.js              folder sidebar (⌘B): right-click menu, new / rename / trash, live refresh; quick open (⌘O)
  js/extensions.js           plugins and AI templates in the palette (docs/PLUGINS.md)
  js/config.js               runs ~/.paper/init.js, the user's config (docs/CONFIG.md)
  js/markdown.js             marked + DOMPurify renderer (shared)
  js/main.js                 window.paper — host-facing API, startup
  js/preview-page.js         window.preview — API of preview.html
Sources/                     macOS shell (Swift, AppKit, WebKit)
  Core.swift                 Foundation-only: Files, FileOps, Settings (~/.paper/settings.json), OpenRequest, MenuSpec, Plugins, AIConfig, Workspace
  Platform.swift             macOS-only hooks: IME, appearance, links, shortcut labels
  Web.swift                  web view + window plumbing, NavGuard, PageMessage
  EditorWindow.swift         one editor window; handles page messages
  PreviewWindow.swift        preview window
  Exporter.swift             export: renders the page's HTML out of sight, writes PDF / PNG
  AppDelegate.swift          lifecycle, menus from menu.json, settings fan-out
linux/                       Linux shell (C++, GTK 4, WebKitGTK 6.0) — same structure
  src/core.cpp               Files, FileOps, Settings, MenuSpec, Plugins, AIConfig, Workspace (std + GLib)
  src/platform.cpp           IME (fcitx5 / ibus), GTK dark preference, links, fonts (Pango), CLI install
  src/web.cpp                web view, navigation guard, context menu, callJS
  src/editor_window.cpp      one editor window; handles page messages
  src/preview_window.cpp     preview window
  src/exporter.cpp           export: renders the page's HTML out of sight, writes PDF / PNG
  src/app.cpp                lifecycle, F10 menu from menu.json, settings fan-out
  src/main.cpp               GtkApplication: single instance over D-Bus, `paper file` forwards
  keys.js                    menu.json shortcuts, matched inside the page (see below)
  tests/webkit-run.cpp       page tests in WebKitGTK
bin/paper                    macOS CLI: paper://open?path=... (works for new files); --wait adds
                             &wait=<fifo> and reads the exit status Paper writes there (Waiter)
plugins/                     bundled plugins (installed to ~/.paper/plugins)
config/ai.json               default AI config: provider, templates (bundled)
config/init.js               template for ~/.paper/init.js (Edit Config)
tests/run.sh                 page tests in headless Chrome
```

## Rules

- **Features go in `web/`.** A new feature is a JS module that calls
  `Paper.define(name, { title, group, run | choices, state })`. That makes it
  available from the ⌘P palette, from menus (add it to `menu.json`) and from
  ex commands, with no native code.
- **Settings are page-owned.** Keys and defaults live in `Paper.defaults`
  (`core.js`). The host stores them as an opaque key/value map in
  `~/.paper/settings.json` (hand-editable; saving it from Paper re-applies it
  everywhere) and forwards changes to the other windows. Only `theme` also has a native effect
  (window chrome).
- **The page never navigates.** Rendered markdown is sanitized (DOMPurify)
  and the host blocks every navigation except loading its own pages, because
  the page has a native message channel.

## Protocol

Page → host: `Host.post({ type, ... })` (WebKit: `window.webkit.messageHandlers.paper`).

| type | fields | host does |
|---|---|---|
| `ready` | | call `paper.init({ settings, shortcuts, extensions, fonts, keys, native, platform, config })`, then `paper.load` if a file is pending |
| `dirty` | `dirty` | mark window edited |
| `mode` | `mode` (vim) | IME hook (switch to ASCII outside insert mode) |
| `save` | `text, path, quit, saveAs` | resolve path (relative: to the file's folder, else the window's folder; or ask, starting in that folder), write, then `paper.saved(path)`, `paper.error(msg)` or, if the dialog was cancelled, `paper.saveCancelled()`; close if `quit` |
| `quit` | `status`? | close window without asking; `status` (1 for `:cq`) is what `paper --wait` returns for it |
| `print` | `preview` | print the page (laid out for print media): the system print dialog, or (`preview`) a PDF in the temp folder opened in the default viewer |
| `export` | `id, format, name, html, width, scale, pages` | ask where to save (suggest `name`), then write `html` as is (`html`), or lay it out `width` CSS px wide in a web view of its own (no scripts, no bridge, no navigation) and capture `pages` (`[{ y, h }]`, CSS px): one PDF at 0.75 pt per px (`pdf`), or an image each at `scale` pixels per px (`png`; several are numbered `name-1.png` …, never over existing files). `paper.reply(id, true, { files })`, `{ cancelled: true }`, or an error |
| `imageData` | `id, path` | a local image to embed in an export: `paper.reply(id, true, { url })`, a `data:` URL; image files only |
| `everyWindow` | `command` | run that page command in every editor window (`:wa` `:wqa` `:xa` `:qa!`) |
| `open` | `path` ('' = reload) | read file, `paper.load(text, path)` |
| `new` | | new editor window, on this window's folder if it has one (also the `new` menu command) |
| `command` | `name` | shell command: `new open close minimize zoom fullscreen quit openPluginsFolder editAIConfig editSettings editConfig installCLI openFolder` |
| `menu` | `command` | a native command from the page's keymap (one of `init.native`): run it like its menu item |
| `keymap` | `keys` | `{ command: combo \| "" }` for the commands whose shortcut init.js changed: re-key those menu items (`""` = none), restore the others |
| `reloadConfig` | | re-read init.js, `paper.reloadConfig({ path, source })` in every editor (also after saving init.js) |
| `listDir` | `id, path, file` | `paper.reply(id, true, { path, entries: [{ name, dir }] })`; `path` "" = the window's folder, else the git root / folder of `file` |
| `listFiles` | `id, root` | every file under `root` (relative, skips dotfiles / node_modules / build …, max 20000), off the main thread: `paper.reply(id, true, { root, files, truncated })` |
| `runPlugin` | `id, plugin, option, prompt, input, file` | run the plugin (stdin = input, `PAPER_AI_CONFIG` = AI config path), then `paper.pluginResult(id, ok, output)` |
| `reloadPlugins` | | reload plugins + AI config, `paper.setExtensions({plugins, templates, provider})` in every window — never keys (also after saving ai.json or a plugin file) |
| `setting` | `key, value` | persist; forward to other windows (`paper.setting`) and previews |
| `previewWindow` | `open` | open/close the preview window |
| `preview` | `text, dir` | forward to preview window: `preview.update` |
| `previewScroll` | `ratio` | `preview.scroll` |
| `openLink` | `url` | open http(s)/mailto externally |
| `openPath` | `path` | open a local file in Paper |
| `fileOp` | `id, op, path, to` | sidebar file operation, only inside the window's folder: `newFile` / `newFolder` (fails if it exists; creates missing parents), `rename` to `to` (fails if `to` exists), `trash`; `paper.reply(id, true, { path })` (the resulting path) or `paper.reply(id, false, message)`. After a rename, every window editing that file (or a file inside a renamed folder) gets `paper.setPath(newPath)` |
| `reveal` | `path` | select the file / folder in Finder (Linux: FileManager1 over D-Bus, else open its folder) |
| `copyText` | `text` | put `text` on the clipboard |
| `swap` | `text, cursor` | the window's unsaved text (js/swap.js, a moment after edits): write it to its swap file in `$PAPER_HOME/swap` (`%a%b.txt.swp` for `/a/b.txt`, `untitled-<id>.swp` without a file; if that name is taken by another Paper's or an unrecovered one, `.swp.1`, `.swp.2` …) as JSON `{ version, path, text, cursor, pid, time }`; a new file name moves it |
| `swapClear` | | remove the window's swap file (saved, or swapfile off); also when the window is closed |
| `swapAdopt` | `path` | the page recovered from that swap file: it is the window's own from now on |
| `swapDelete` | `path` | remove that swap file (only inside the swap folder) |
| `listSwaps` | `id` | `paper.reply(id, true, { swaps: [{ swap, path, time, pid, inUse, mine, lines }] })`, newest first (`:recover`) |
| `swapOpen` | `path` | open that swap file's file (or, Untitled, this window if pristine, else a new one) and `paper.swapFound` it there; one this process writes: just show its window. At launch the host also removes swap files whose file has the same text, unless their Paper is running |
| `watchDirs` | `paths` | the directories the sidebar shows (replaces the previous set; `[]` = none): watch each, non-recursively, for entries added / removed / renamed, and call `paper.dirChanged(dir)` (coalesced, ~200 ms). Stop when the window closes |

`init` fields: `keys` — default bindings `{ combo: command }` from menu.json
(combos like `cmd+shift+p`, `ctrl+shift+p`; the page normalizes them, `cmd` =
the primary modifier); `native` — commands the page posts as `menu`;
`platform` — `mac` / `linux`; `config` — `{ path, source }` of init.js.

Host → editor page (`window.paper`): `init({settings, shortcuts, ...})`, `reloadConfig(config)`,
`load(text, path)`, `setPath(path)`, `saved(path)`, `saveCancelled()`, `error(msg)`,
`setting(key, value)`, `command(name)`, `setExtensions(ext)`,
`pluginResult(id, ok, output)`, `reply(id, ok, data)` (answer to a `listDir` / `listFiles` request), `setFolder(path)` (a folder was opened in this window: show the sidebar), `dirChanged(path)` (a watched directory changed), `swapFound({ swap, path, text, cursor, time, pid, inUse })` (after `load`, when the file has a swap file whose text differs, or another running Paper writes it — `inUse`; at launch, once, an Untitled window for each `untitled-*.swp` a gone process left), `windowFocused()`, `previewReady()`, `previewClosed()`, `focus()`.

Host → preview page (`window.preview`): `init({settings})`,
`update(text, dir)`, `scroll(ratio)`, `setting(key, value)`; it posts
`ready`, `openLink`, `openPath`.

## menu.json

Each item: `title`, `command`, optional `key`, `mods` (default `["cmd"]`;
`cmd` = ⌘ on macOS, Ctrl on Linux), `hidden`. `"-"` is a separator, `$app`
the macOS application menu. The shell handles these commands natively:
`about hide hideOthers quit close cut copy paste selectAll minimize zoom
fullscreen new open`; everything else is sent to the page as
`paper.command(name)`. The shell also sends shortcut labels per command
(`init.shortcuts`) and the bindings themselves (`init.keys`) to the page.

## Shortcuts and init.js

`js/keymap.js` holds the editor page's keymap on every host: the menu.json
defaults plus the user's `paper.map` / `paper.unmap` from `~/.paper/init.js`
(`js/config.js`, docs/CONFIG.md). It dispatches the keys that reach the page
and computes the palette's labels. On macOS the menu bar claims its key
equivalents first, so after init.js runs the page posts `keymap` — the
commands whose shortcut changed — and the shell re-keys those menu items;
the page then gets every other key. On Linux nothing is claimed before the
page (see below), and `keymap` only updates the F10 menu's labels.

## The Linux shell

`linux/` follows the checklist below. Differences from macOS:

- **Shortcuts.** ⌘ is Ctrl, which vim, CodeMirror and text fields also want,
  and WebKitGTK sees keys before GTK. So no GTK accelerators: the editor page
  dispatches them itself (`js/keymap.js`, with the user's init.js), and
  `linux/keys.js`, injected into every page, does the same for pages without
  that keymap (the preview). Both decide per key
  press — vim keeps ^A ^F ^B ^W in normal / visual mode and ^W ^U ^T ^D in insert
  mode (the editor page only), the palette and other
  text fields keep ^A ^N ^P ^J ^K ^Z ^Y, cut / copy / paste stay native.
  Everything else runs `Paper.command(name)`, or posts
  `{ type: 'menu', command }` for shell commands. ⌃⌘F is F11; F10 shows the
  menus as a popover (no menu bar — blank paper).
- **CLI.** The binary is the CLI: GApplication forwards `paper a.md dir/` to
  the running instance over D-Bus; from a terminal it detaches unless `-f`.
  `-w` / `--wait` (`G_APPLICATION_HANDLES_COMMAND_LINE`): the instance keeps
  the caller's command line object until every window it opened has closed,
  then sets its exit status (1 if one was closed with `:cq`) and drops it.
- **Settings** stay in `~/.paper` (`$PAPER_HOME`) so plugins and the AI
  config work unchanged on both platforms.
- Window placement (cascade, preview beside the editor) is up to the window
  manager; `hide` / `hideOthers` are dropped.

## Porting checklist (e.g. another toolkit)

WebKitGTK exposes the same `window.webkit.messageHandlers` API, so `web/`
runs unchanged. The new shell needs:

1. A window per editor with a web view loading `web/index.html` (file access
   to `/` for preview images), message handler named `paper`, and a
   navigation policy that only allows our own pages.
2. Message handling per the table above (port `EditorWindow.swift`).
3. Menus built from `menu.json`; map `cmd` to Ctrl; forward unknown commands
   with `paper.command(name)`; pass shortcut labels in `init`.
4. Settings store (the same `settings.json` format, e.g. `~/.config/paper/settings.json`)
   and fan-out of `setting` messages to other windows.
5. Font list for the picker (`fonts: [{ name, mono }]` in `init`; fontconfig
   `fc-list` on Linux).
6. Plugins: port `Plugins` from `Core.swift` (scan `~/.paper/plugins`, run
   through the login shell with stdin/stdout, timeout) — see docs/PLUGINS.md.
7. Platform hooks: IME (`fcitx5-remote -c` / ibus) on `mode`; `xdg-open` for
   `openLink`; GTK `prefer-dark` for `theme`.
8. CLI: pass file paths to a running instance (D-Bus / socket) instead of
   the `paper://` scheme. Press-and-hold and the drag strip are macOS-only.

For Tauri, add a branch in `js/bridge.js` (already stubbed) and implement
the same message table in Rust.

## Testing the page without a host

`Host.post` is a no-op without a host, so the page runs in any browser.
Drive it through `window.paper` / `Paper.command(...)` and stub `Host.post`
to capture messages.
