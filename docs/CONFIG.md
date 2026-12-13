# Configuring Paper: `~/.paper/init.js`

One file for settings, shortcuts, vim mappings and your own commands — like
nvim's `init.lua`, but JavaScript (the editor is a web page, so that is its
native language). Open it with **Edit Config (init.js)** from the palette
(⌘P / Ctrl+P); the first time, it is created from a commented template.

It runs in every editor window when the window opens, and again in all of them
when you save it from Paper (or run **Reload Config**). An error is shown at
the bottom of the window with its line (`init.js:12: unknown setting "fontsize"`)
and the rest of the file is skipped; **Edit Config** then shows `error`.

`$PAPER_HOME` moves the whole folder (default `~/.paper`).

## Example

```js
// settings: the same keys as settings.json
paper.set('fontSize', 16);
paper.set('theme', 'dark');
paper.set('darkTheme', 'midnight');   // the colour theme used in dark mode

// shortcuts: "mod" is ⌘ on macOS, Ctrl on Linux
paper.map('mod+k', 'palette');
paper.map('mod+e', 'sidebar');
paper.map('f5', () => paper.run('previewSplit'));
paper.unmap('mod+q');                 // no more accidental quits

// vim
paper.vim.map('jj', '<Esc>', 'insert');
paper.vim.noremap('H', '^');
paper.vim.ex('W', () => paper.run('save'));

// a command of your own: in the palette (group "User"), mappable
paper.command('insertDate', {
  title: 'Insert Date',
  run: () => paper.editor.replaceSelection(new Date().toISOString().slice(0, 10)),
});
paper.map('mod+shift+;', 'insertDate');
```

## API

| | |
|---|---|
| `paper.set(key, value)` | A setting: `vim`, `fontSize`, `fontFamily`, `textWidth` (`center` / `fill`), `lineNumbers`, `syntax`, `theme` (`system` / `light` / `dark`), `lightTheme` (`white` / `sepia` / `newsprint` / `mist`), `darkTheme` (`black` / `graphite` / `midnight` / `forest`), `autosave` (`off` / `focus` / `edit`, see below), `swapfile` (`true`, see below), and the last choices in Export…: `exportFormat` (`png` / `pdf` / `html`), `exportTemplate` (`simple` / `article` / `card`), `exportTheme` (`light` / `dark`), `exportDevice` (`mobile` / `desktop`). |
| `paper.get(key)` | Its current value. |
| `paper.map(keys, command)` | Bind a shortcut to a command name or a function. |
| `paper.unmap(keys)` | Remove a binding, a default one included. |
| `paper.keymap()` | Every binding in effect, `{ combo: command }`. |
| `paper.command(name, { title, run, state? })` | Define a command (or `paper.command(name, fn)`); with a title it is listed in the palette. |
| `paper.run(name)` | Run a command. |
| `paper.autocmd(events, fn)` | vim's `autocmd`: run `fn` on these events (a name or a list): `FocusGained`, `FocusLost`, `InsertEnter`, `InsertLeave`, `TextChanged` (outside insert mode), `TextChangedI` (insert mode, or vim off), `BufWritePost`. |
| `paper.commands()` | All command names. |
| `paper.notify(text)` | A message at the bottom of the window. |
| `paper.vim.map(lhs, rhs, mode?)` / `noremap` / `unmap` | CodeMirror vim's `:map`; mode `normal`, `insert` or `visual` (default: normal and visual). |
| `paper.vim.ex(name, fn)` | An ex command: `:name args` calls `fn(args, params)`. |
| `paper.editor` | The CodeMirror 5 instance, for anything else. |
| `paper.platform` | `'mac'` or `'linux'`. |
| `paper.file` | `{ path, name, dir }` of the file in the window. |

### Auto save

vim has no built-in auto save; Paper offers both of the usual vim ways.

The `autosave` setting (`:set autosave=edit`, the palette's **Auto Save**, or
`paper.set('autosave', 'edit')`):

| | |
|---|---|
| `off` | the default |
| `focus` | write when the window loses focus (`autocmd FocusLost * wall`); `:q` writes first instead of refusing (`'autowriteall'`) |
| `edit` | also on leaving insert mode and after each normal-mode change (like vim-auto-save); with vim off, a second after you stop typing |

Or your own rules with `paper.autocmd` and `:update` (write only if changed):

```js
paper.autocmd(['InsertLeave', 'TextChanged'], () => paper.run('update'));
paper.autocmd('BufWritePost', () => paper.notify('saved'));
```

Automatic writes are quiet and only for files that have a name (an Untitled
window never pops up a save dialog by itself).

### Swap files

Like vim, Paper keeps each window's unsaved text in a swap file, a second
after you stop editing (and when the window loses focus), so a crash loses
nothing. They live together in `~/.paper/swap/` (`$PAPER_HOME/swap`), not next
to your files: `/home/me/notes.md` -> `%home%me%notes.md.swp`, an Untitled
window `untitled-<id>.swp`. Saving or closing the window removes it.

- Opening a file with a swap file whose text differs (Paper crashed, or was
  killed): the palette asks — **Recover** the unsaved text (undo with `u`;
  `:w` to keep it), **Delete** the swap file, or **Decide later** (then
  *Recover from Swap File* stays in the palette).
- Untitled windows: at the next launch, each left-over one comes back in a
  window with the same question.
- The file open in another running Paper: a warning (vim's E325); editing
  anyway writes a separate swap file (`.swp.1`).
- `:recover` (or *Swap Files…* in the palette) lists every swap file, with
  its folder, size and age; choosing one opens it with the same question.
- `:set noswapfile` (or `paper.set('swapfile', false)`) turns them off.

At launch Paper removes the swap files that hold nothing unsaved (their file
has the same text). The others stay until you recover or delete them.

### Keys

`mod` is the primary modifier (⌘ / Ctrl); also `ctrl`, `alt` (`option`),
`shift`, `super`. Keys: letters, digits, punctuation (`mod+=`, `mod++`,
`mod+shift+;`), `f1`–`f24`, `enter`, `esc`, `tab`, `space`, `backspace`,
`delete`, `insert`, `home`, `end`, `pageup`, `pagedown`, `up`, `down`, `left`,
`right`. Case doesn't matter.

### Commands

Anything in the palette, by name: `save`, `saveAs`, `new`, `open`, `quickOpen`,
`openFolder`, `newFile`, `newFolder`, `close`, `quit`, `palette`, `sidebar`, `find`, `findNext`,
`findPrev`, `previewSplit`, `previewWindow`, `fontBigger`, `fontSmaller`,
`fontReset`, `lineNumbers`, `syntax`, `vim`, `toggleTheme`, `theme`, `fullscreen`,
plugin commands (`plugin:<id>`), AI templates (`ai:<id>`) … `paper.commands()`
lists them all.

## How it fits together

- **Defaults** come from `web/menu.json`; your maps are layered on top. The
  palette shows the shortcut in effect, and so do the menus (the macOS menu bar,
  the F10 menu on Linux).
- **Settings** set here are also stored in `settings.json`, like a change made
  from the palette; `init.js` runs again at every start, so it wins. Change a
  setting from the palette and it stays until the next start.
- **Explicit maps win.** Without a map, vim keeps some Ctrl keys on Linux:
  Ctrl+A / F / B / W in normal mode, and Ctrl+W / U / T / D in insert mode
  (Ctrl+W deletes a word there; it never closes the window while vim is on:
  use `:q`, or `paper.map('ctrl+w', 'close')`); with
  `paper.map('ctrl+b', …)` the map gets it.
- **The preview window** keeps the default shortcuts.
- The file is code run in the editor page, like a plugin you installed
  yourself: Paper never writes or downloads it.
