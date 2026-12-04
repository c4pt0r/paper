// Auto save, the vim way. vim has no built-in auto save: people use an option
// ('autowriteall') or autocmds (`autocmd InsertLeave,TextChanged * update`,
// `autocmd FocusLost * wall`). Paper has both:
//   - the events, named as in vim, for init.js's paper.autocmd() and for the
//     setting below: FocusGained FocusLost InsertEnter InsertLeave
//     TextChanged (outside insert mode) TextChangedI (in insert mode, or vim
//     off) BufWritePost;
//   - the 'autosave' setting (:set autosave=edit, the palette's Auto Save):
//       off    nothing
//       focus  write when the window loses focus, and :q writes first
//       edit   also on leaving insert mode and after each normal-mode change
//              (like vim-auto-save); with vim off, after a second of no typing
// Automatic writes are quiet and only for files that have a name.
(() => {
  const { cm } = Paper;
  const S = Paper.settings;
  const EVENTS = ['FocusGained', 'FocusLost', 'InsertEnter', 'InsertLeave', 'TextChanged', 'TextChangedI', 'BufWritePost'];
  const MODES = ['off', 'focus', 'edit'];
  Paper.autocmdEvents = EVENTS;
  const fire = (ev, ...args) => Paper.emit('autocmd:' + ev, ...args);

  // ---- events ---------------------------------------------------------------------
  // the window, not focus moving inside the page (editor <-> palette)
  let focused = document.hasFocus();
  addEventListener('blur', () => { if (focused) { focused = false; fire('FocusLost'); } });
  addEventListener('focus', () => { if (!focused) { focused = true; fire('FocusGained'); } });

  let inserting = false;
  cm.on('vim-mode-change', (e) => {
    const now = e.mode === 'insert' || e.mode === 'replace';
    if (now !== inserting) { inserting = now; fire(now ? 'InsertEnter' : 'InsertLeave'); }
  });

  cm.on('changes', (_cm, changes) => {
    if (changes.every((c) => c.origin === 'setValue')) return;   // a file loaded, not an edit
    fire(Paper.inputMode() === 'insert' ? 'TextChangedI' : 'TextChanged');
  });

  // ---- the setting -------------------------------------------------------------------
  const mode = () => (MODES.includes(S.autosave) ? S.autosave : 'off');
  let timer = 0;
  const later = (ms) => { clearTimeout(timer); timer = setTimeout(() => Paper.autosave(), ms); };
  const now = () => { clearTimeout(timer); Paper.autosave(); };

  Paper.on('autocmd:FocusLost', () => { if (mode() !== 'off') now(); });
  Paper.on('autocmd:InsertLeave', () => { if (mode() === 'edit') now(); });
  Paper.on('autocmd:TextChanged', () => { if (mode() === 'edit') later(300); });
  Paper.on('autocmd:TextChangedI', () => { if (mode() === 'edit' && !S.vim) later(1000); });
  // edits made while a write was in flight: write them too
  Paper.on('autocmd:BufWritePost', () => {
    if (mode() === 'edit' && Paper.isDirty() && Paper.inputMode() !== 'insert') later(300);
  });
  Paper.on('setting', (key) => { if (key === 'autosave' && mode() !== 'off') now(); });

  // :set autosave=edit | focus | off   (:set autosave? shows it)
  CodeMirror.Vim.defineOption('autosave', 'off', 'string', ['as'], (value) => {
    if (value === undefined) return mode();
    if (!MODES.includes(value)) { Paper.notify(`E474: Invalid argument: autosave=${value} (off, focus or edit)`); return; }
    if (value !== mode()) Paper.set('autosave', value);   // vim calls this once per scope
  });

  const choice = (value, title) => ({ title, current: mode() === value, run: () => Paper.set('autosave', value) });
  Paper.define('autosave', {
    title: 'Auto Save', group: 'Settings',
    state: mode,
    choices: () => [
      choice('off', 'Off'),
      choice('focus', 'When the Window Loses Focus'),
      choice('edit', 'After Edits (leaving insert mode, normal-mode changes)'),
    ],
  });
})();
