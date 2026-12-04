// Paper config: ~/.paper/init.js — like nvim's init.lua, but JavaScript.
//
// Runs in every editor window when it opens, and again in all of them when
// you save this file from Paper (or run "Reload Config" from the palette).
// Errors are shown at the bottom of the window. Everything is optional:
// uncomment what you want.
//
// Keys: "mod" is ⌘ on macOS and Ctrl on Linux; also ctrl, alt (option),
// shift, super. Keys are letters, digits, punctuation, f1–f12, enter, esc,
// tab, space, backspace, delete, up, down, left, right, home, end,
// pageup, pagedown. Examples: "mod+k", "mod+shift+p", "alt+x", "f5".
//
// Commands are the names in the palette's menus: save, saveAs, quickOpen,
// palette, sidebar, newFile, newFolder, find, findNext, previewSplit, previewWindow, toggleTheme,
// fontBigger, fontSmaller, lineNumbers, syntax, vim, new, close, quit, ...
// (paper.commands() lists them all.)

// ---- settings (the same keys as settings.json; set here, they win at startup)
// paper.set('vim', true);
// paper.set('fontSize', 16);
// paper.set('fontFamily', 'JetBrains Mono');
// paper.set('textWidth', 'center');    // or 'fill'
// paper.set('theme', 'system');        // 'light' | 'dark' | 'system'
// paper.set('lightTheme', 'sepia');    // white | sepia | newsprint | mist
// paper.set('darkTheme', 'midnight');   // black | graphite | midnight | forest
// paper.set('autosave', 'edit');       // off | focus (window loses focus) | edit (also after edits)
// paper.set('swapfile', false);        // no swap files in ~/.paper/swap (crash recovery)
// paper.set('lineNumbers', false);
// paper.set('syntax', false);

// ---- shortcuts (on top of the defaults; the palette and menus show them)
// paper.map('mod+k', 'palette');               // a command by name
// paper.map('mod+e', 'sidebar');
// paper.map('mod+shift+t', 'toggleTheme');
// paper.map('f5', () => paper.notify('hello'));  // or a function
// paper.unmap('mod+q');                         // remove a default

// ---- vim (CodeMirror's vim: :map / :noremap, ex commands)
// paper.vim.map('jj', '<Esc>', 'insert');
// paper.vim.noremap('H', '^');
// paper.vim.noremap('L', '$');
// paper.vim.ex('W', () => paper.run('save'));    // :W

// ---- autocmds (vim's events: FocusLost, InsertLeave, TextChanged, BufWritePost, ...)
// paper.autocmd(['InsertLeave', 'TextChanged'], () => paper.run('update'));   // save as you go

// ---- your own commands (listed in the palette under "User")
// paper.command('insertDate', {
//   title: 'Insert Date',
//   run: () => paper.editor.replaceSelection(new Date().toISOString().slice(0, 10)),
// });
// paper.map('mod+shift+;', 'insertDate');
