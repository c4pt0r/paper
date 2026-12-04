// The user's config, ~/.paper/init.js: JavaScript run in this page with one
// argument, `paper` — settings, shortcuts, vim mappings and commands in one
// file (like nvim's init.lua). The host passes { path, source } in init and
// again (paper.reloadConfig) after the file is saved. See docs/CONFIG.md.
(() => {
  const { cm } = Paper;
  const Vim = () => CodeMirror.Vim;
  let userCommands = [];
  let userAutocmds = [];   // [event, handler]

  const vimMode = (mode) => {
    if (mode === undefined || mode === 'normal' || mode === 'insert' || mode === 'visual') return mode;
    throw new Error(`unknown vim mode "${mode}" (normal, insert or visual)`);
  };

  /** What init.js sees as `paper`. */
  const api = {
    /** A setting from Paper.defaults (vim, fontSize, theme, ...). */
    set(key, value) {
      if (!(key in Paper.defaults)) throw new Error(`unknown setting "${key}" (${Object.keys(Paper.defaults).join(', ')})`);
      if (Paper.settings[key] !== value) Paper.set(key, value);
    },
    get: (key) => Paper.settings[key],
    /** Shortcut: combo ("mod+k") -> command name or function. */
    map: (combo, target) => Paper.keymap.map(combo, target),
    unmap: (combo) => Paper.keymap.unmap(combo),
    keymap: () => Paper.keymap.list(),
    /** A command for the palette (group "User"), shortcuts and paper.run. */
    command(name, spec) {
      if (typeof spec === 'function') spec = { run: spec };
      if (!spec || typeof spec.run !== 'function') throw new Error(`command("${name}"): needs a run function`);
      Paper.define(name, { group: 'User', ...spec });
      userCommands.push(name);
    },
    run: (name) => Paper.command(name),
    /** vim's autocmd: run fn on these events (a name or a list), e.g. ['InsertLeave', 'TextChanged']. */
    autocmd(events, fn) {
      const list = Array.isArray(events) ? events : String(events).split(',').map((e) => e.trim());
      if (typeof fn !== 'function') throw new Error('autocmd: needs a function');
      for (const ev of list) {
        if (!Paper.autocmdEvents.includes(ev))
          throw new Error(`autocmd: unknown event "${ev}" (${Paper.autocmdEvents.join(', ')})`);
        const handler = (...args) => {
          try { fn(...args); } catch (e) { Paper.notify(`init.js autocmd ${ev}: ${(e && e.message) || e}`); console.error(e); }
        };
        Paper.on('autocmd:' + ev, handler);
        userAutocmds.push([ev, handler]);
      }
    },
    commands: () => Object.keys(Paper.commands).sort(),
    notify: (msg) => Paper.notify(String(msg)),
    vim: {
      map: (lhs, rhs, mode) => Vim().map(lhs, rhs, vimMode(mode)),
      noremap: (lhs, rhs, mode) => Vim().noremap(lhs, rhs, vimMode(mode)),
      unmap: (lhs, mode) => { try { Vim().unmap(lhs, vimMode(mode)); } catch (e) { /* not mapped */ } },
      /** :name [args] -> fn(args, params) */
      ex: (name, fn) => Vim().defineEx(name, name, (_cm, p) => fn(p.args || [], p)),
    },
    get editor() { return cm; },
    get platform() { return Paper.platform; },
    get file() { return { ...Paper.file }; },
  };

  // init.js runs as an inline script (synchronous, unlike a src= one), its
  // first line on the script's first line, so error lines are the file's:
  // V8 names the frame "init.js:12" (sourceURL), WebKit "init@<page>:12".
  // Syntax errors arrive as an 'error' event with the line — except where
  // WebKit hides it ("Script error.", macOS file:// pages): then compiling
  // with new Function gives the message, without a line.
  function where(e) {
    const stack = (e && e.stack) || '';
    const m = /init\.js:(\d+):\d+/.exec(stack) || /(?:^|\n)init@[^\n]*?:(\d+):\d+/.exec(stack);
    return m ? ':' + m[1] : '';
  }
  function evaluate(source) {
    const box = (window.__paperConfig = { api, error: null, line: 0 });
    const onError = (ev) => {
      box.error = ev.error || new SyntaxError(ev.message);
      box.line = ev.lineno;
      if (!ev.error) {   // hidden
        box.line = 0;
        try { new Function('paper', source); } catch (e) { box.error = e; }   // eslint-disable-line no-new-func
      }
      ev.preventDefault();
    };
    addEventListener('error', onError);
    const script = document.createElement('script');
    script.textContent = 'try { (function init(paper) {' + source +
      '\n})(__paperConfig.api); } catch (e) { __paperConfig.error = e; }\n//# sourceURL=init.js';
    document.head.appendChild(script);
    script.remove();
    removeEventListener('error', onError);
    delete window.__paperConfig;
    if (!box.error) return '';
    const e = box.error;
    const msg = String((e && e.message) || e).replace(/^Uncaught /, '').replace(/^Failed to execute .*?: /, '');
    const line = box.line ? ':' + box.line : where(e);
    if (e && e.stack) console.error(e);
    return `init.js${line}: ${msg}`;
  }

  function reset() {
    Paper.keymap.reset();
    try { Vim().mapclear(); } catch (e) { /* nothing mapped */ }
    for (const n of userCommands) { delete Paper.commands[n]; delete Paper.info[n]; }
    userCommands = [];
    for (const [ev, handler] of userAutocmds) Paper.off('autocmd:' + ev, handler);
    userAutocmds = [];
  }

  Paper.config = {
    path: '',
    error: '',
    api,
    /** Run (or re-run) init.js: { path, source }. */
    run({ path = '', source = '' } = {}) {
      Paper.config.path = path;
      Paper.config.error = '';
      reset();
      if (source.trim()) {
        Paper.config.error = evaluate(source);
        if (Paper.config.error) Paper.notify(Paper.config.error);
      }
      Paper.keymap.publish();
    },
  };

  Paper.define('editConfig', {
    title: 'Edit Config (init.js)', group: 'Settings', order: 0,
    state: () => (Paper.config.error ? 'error' : ''),
    run: () => Host.post({ type: 'command', name: 'editConfig' }),
  });
  Paper.define('reloadConfig', {
    title: 'Reload Config', group: 'Settings', order: 0.5,
    run: () => Host.post({ type: 'reloadConfig' }),
  });
})();
