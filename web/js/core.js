// Editor core: the CodeMirror instance plus the small runtime every feature
// module builds on — events, settings, commands, notifications, dirty state.
(() => {
  const cm = CodeMirror(document.body, {
    keyMap: 'vim',
    lineWrapping: true,
    showCursorWhenSelecting: true,
    matchBrackets: true,
    scrollbarStyle: null,
    cursorScrollMargin: 60,
    indentUnit: 4,
    tabSize: 4,
    autofocus: true,
    spellcheck: false,
    autocorrect: false,
    autocapitalize: false,
  });

  const handlers = {};

  const Paper = (window.Paper = {
    cm,

    /** Named actions; menus (via the host), the palette and ex commands run these. */
    commands: {},
    /** Command metadata for the palette, by name (see define()). */
    info: {},
    /** Display shortcuts by command name, from the host's menu (init). */
    shortcuts: {},

    /** The file being edited. Updated with setPath(); emits 'path'. */
    file: { path: '', name: '', dir: '' },

    /** Setting keys and defaults. The page owns these; the host only stores them. */
    defaults: { vim: true, fontSize: 15, fontFamily: '', textWidth: 'center', lineNumbers: false, syntax: false, theme: 'system',
      lightTheme: 'white', darkTheme: 'black', autosave: 'off', swapfile: true,
      exportFormat: 'png', exportTemplate: 'simple', exportTheme: 'light', exportDevice: 'mobile' },
    settings: {},

    on(event, fn) { (handlers[event] = handlers[event] || []).push(fn); },
    off(event, fn) { handlers[event] = (handlers[event] || []).filter((f) => f !== fn); },
    emit(event, ...args) { (handlers[event] || []).forEach((fn) => fn(...args)); },

    notify(msg) {
      if (cm.openNotification) cm.openNotification(msg, { bottom: true, duration: 3000 });
    },

    /**
     * Change a setting and apply it ('setting' event). Unless persist is
     * false, the host stores it and forwards it to the other windows.
     */
    set(key, value, { persist = true } = {}) {
      if (!(key in Paper.defaults)) return;
      Paper.settings[key] = value;
      Paper.emit('setting', key, value);
      if (persist) Host.post({ type: 'setting', key, value });
    },

    /**
     * Register a command. spec: { run, title?, group?, state?, choices?, when? }
     *   title    shown in the palette (commands without a title are hidden)
     *   state()  current value shown next to it, e.g. 'on' / 'dark' / '15px'
     *   choices() [{ title, current, run, preview?, font? }] — opens a second-level list;
     *            preview() runs as the selection moves onto a choice
     *   revert() undoes previews when the list is left without choosing
     *   ask      { label, run(text) } — that list also accepts free text
     *   load()   Promise of choices, for a list fetched from the host
     *   when()   only listed when this returns true
     *   order    sort key within the group (default 0)
     */
    define(name, spec) {
      if (typeof spec === 'function') spec = { run: spec };
      Paper.info[name] = { name, ...spec };
      // a command with only choices opens the palette at its list
      Paper.commands[name] = spec.run || (() => Paper.emit('palette', name));  // choices / ask
    },

    command(name) {
      const fn = Paper.commands[name];
      if (fn) fn();
      else Paper.notify('unknown command: ' + name);
    },

    setPath(path) {
      path = path || '';
      const i = path.lastIndexOf('/');
      Paper.file = {
        path,
        name: i >= 0 ? path.slice(i + 1) : path,
        dir: i >= 0 ? path.slice(0, i) : '',
      };
      Paper.emit('path');
    },
  });
  Paper.settings = { ...Paper.defaults };

  // ---- dirty state: clean = change generation at the last load / save ------
  let clean = cm.changeGeneration(true);
  let lastDirty = false;
  const reportDirty = () => {
    const d = Paper.isDirty();
    if (d !== lastDirty) { lastDirty = d; Host.post({ type: 'dirty', dirty: d }); }
  };
  Paper.isDirty = () => !cm.isClean(clean);
  /** Mark clean as of `gen` (default: now). */
  Paper.markClean = (gen = cm.changeGeneration(true)) => { clean = gen; reportDirty(); };
  cm.on('changes', reportDirty);

  // ---- vim mode: show it, and tell the host (it may switch input method) ----
  const modeEl = document.getElementById('mode');
  cm.on('vim-mode-change', (e) => {
    Host.post({ type: 'mode', mode: e.mode });
    if (e.mode === 'normal') { modeEl.textContent = ''; return; }
    const sub = e.subMode === 'linewise' ? ' LINE' : e.subMode === 'blockwise' ? ' BLOCK' : '';
    modeEl.textContent = (e.mode === 'replace' ? 'REPLACE' : e.mode.toUpperCase()) + sub;
  });
  // An Esc that an input method reports as composing (keyCode 229, e.g. right
  // after macOS switched input source) is dropped by CodeMirror: with no
  // composition actually under way, it is still vim's <Esc>.
  let composing = false;
  const input = cm.getInputField();
  input.addEventListener('compositionstart', () => { composing = true; });
  input.addEventListener('compositionend', () => { composing = false; });
  input.addEventListener('keydown', (e) => {
    if (composing || !(e.key === 'Escape' || e.code === 'Escape') || e.keyCode === 27) return;
    if (!Paper.settings.vim || !cm.state.vim) return;
    e.preventDefault();
    e.stopPropagation();
    CodeMirror.Vim.handleKey(cm, '<Esc>', 'user');
  }, true);

  // ---- request / reply with the host ---------------------------------------------
  // Paper.request('listDir', { path }) -> Promise of the data the host passes to
  // paper.reply(id, ok, data).
  let reqSeq = 0;
  const requests = new Map();
  Paper.request = (type, payload = {}) => new Promise((resolve, reject) => {
    const id = ++reqSeq;
    requests.set(id, { resolve, reject });
    Host.post({ ...payload, type, id });
  });
  Paper.reply = (id, ok, data) => {
    const r = requests.get(id);
    if (!r) return;
    requests.delete(id);
    if (ok) r.resolve(data); else r.reject(new Error(String(data || 'failed')));
  };

  /** Folder opened explicitly in this window ('' = none); emits 'folder'. */
  Paper.folder = '';
  Paper.setFolder = (path) => { Paper.folder = path || ''; Paper.emit('folder'); };

  /** 'insert' when typing goes straight into the text (vim off, or vim insert/replace). */
  Paper.inputMode = () => {
    const v = cm.state.vim;
    if (!Paper.settings.vim || !v) return 'insert';
    return v.insertMode ? 'insert' : 'normal';
  };
  /** In vim visual mode? */
  Paper.inVisual = () => !!(Paper.settings.vim && cm.state.vim && cm.state.vim.visualMode);

  // ---- helpers for ex commands ----------------------------------------------
  Paper.ex = {
    bang: (p) => (p.argString || '').trim().startsWith('!'),
    arg: (p) => (p.argString || '').replace(/^\s*!?\s*/, '').trim(),
    word: (p) => (p.argString || '').trim(),
  };
  Paper.E37 = 'E37: No write since last change (add ! to override)';
})();
