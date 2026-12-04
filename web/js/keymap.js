// Keyboard shortcuts of the editor page, the same on every host: the defaults
// from web/menu.json (the host passes them in init as { combo: command }) plus
// the user's own (paper.map in ~/.paper/init.js, js/config.js).
//
// Combos are written "mod+shift+p": mod is the primary modifier (⌘ on macOS,
// Ctrl on Linux), plus ctrl, alt, shift, super. Internally they are normalized
// to physical modifiers in a fixed order: "ctrl+alt+shift+meta+key".
//
// On macOS the menu bar claims its key equivalents before the page sees them,
// so the page dispatches only the rest; publish() tells the host which menu
// shortcuts the user changed, so menus and the palette show the real keys.
(() => {
  const ORDER = ['ctrl', 'alt', 'shift', 'meta'];
  const KEY_ALIAS = {
    esc: 'escape', return: 'enter', cr: 'enter', up: 'arrowup', down: 'arrowdown', left: 'arrowleft',
    right: 'arrowright', del: 'delete', bs: 'backspace', plus: '+', minus: '-', pgup: 'pageup', pgdn: 'pagedown',
  };
  const NAMED = new Set(['escape', 'enter', 'tab', 'space', 'backspace', 'delete', 'insert', 'home', 'end',
    'pageup', 'pagedown', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright']);
  // run by the host's editing commands, not the page; left alone on their default keys
  const EDITING = new Set(['cut', 'copy', 'paste']);
  // vim keeps these unless the user maps them explicitly, even where Paper has
  // a default (^W close): in normal / visual mode ^A ^F ^B and ^W (vim's window
  // prefix: a reflex for vim users, not a reason to close the window); in
  // insert mode its editing keys (^W delete word, ^U delete to line start,
  // ^T / ^D indent)
  const VIM = new Set(['ctrl+a', 'ctrl+f', 'ctrl+b', 'ctrl+w']);
  const VIM_INSERT = new Set(['ctrl+w', 'ctrl+u', 'ctrl+t', 'ctrl+d']);
  // text fields (the palette, find) keep these: editing and list navigation
  const FIELD = new Set(['ctrl+a', 'ctrl+n', 'ctrl+p', 'ctrl+j', 'ctrl+k', 'ctrl+z', 'ctrl+shift+z', 'ctrl+y']);

  const primary = () => (Paper.platform === 'mac' ? 'meta' : 'ctrl');
  const modName = (m) => ({
    mod: primary(), cmd: primary(), command: primary(), primary: primary(),
    ctrl: 'ctrl', control: 'ctrl', alt: 'alt', option: 'alt', opt: 'alt',
    shift: 'shift', super: 'meta', meta: 'meta', win: 'meta',
  })[m];

  /** "Mod+Shift+P" -> "ctrl+shift+p" (Linux) / "shift+meta+p" (macOS). Throws on nonsense. */
  function normalize(combo) {
    const s = String(combo).trim().toLowerCase();
    let parts, key;
    if (s === '+' || s.endsWith('++')) { key = '+'; parts = s.slice(0, -1).split('+'); }
    else { parts = s.split('+'); key = parts.pop(); }
    const mods = new Set();
    for (const p of parts) {
      if (!p) continue;
      const m = modName(p);
      if (!m) throw new Error(`unknown modifier "${p}" in "${combo}"`);
      mods.add(m);
    }
    key = KEY_ALIAS[key] || key;
    if (!key || (key.length > 1 && !NAMED.has(key) && !/^f([1-9]|1[0-9]|2[0-4])$/.test(key)))
      throw new Error(`unknown key "${key}" in "${combo}"`);
    return ORDER.filter((m) => mods.has(m)).concat(key).join('+');
  }

  const eventKey = (e) => {
    let k = e.key;
    // non-Latin layouts and macOS ⌥ produce other characters: use the physical key
    if (k.length === 1 && /[^\x20-\x7e]/.test(k)) {
      const m = /^(?:Key([A-Z])|Digit(\d))$/.exec(e.code || '');
      if (m) k = m[1] || m[2];
    }
    k = k.toLowerCase();
    return k === ' ' ? 'space' : k;
  };
  const eventCombo = (e, shift = e.shiftKey) =>
    [e.ctrlKey && 'ctrl', e.altKey && 'alt', shift && 'shift', e.metaKey && 'meta']
      .filter(Boolean).concat(eventKey(e)).join('+');

  /** Display label: "⌃⌥⇧⌘P" on macOS, "Ctrl+Alt+Shift+Super+P" elsewhere. */
  function label(combo) {
    const parts = combo.split('+');
    let key = parts.pop();
    if (key === '') { parts.pop(); key = '+'; }   // "ctrl++"
    const mac = Paper.platform === 'mac';
    const names = {
      arrowup: mac ? '↑' : 'Up', arrowdown: mac ? '↓' : 'Down', arrowleft: mac ? '←' : 'Left', arrowright: mac ? '→' : 'Right',
      enter: mac ? '↩' : 'Enter', escape: mac ? '⎋' : 'Esc', backspace: mac ? '⌫' : 'Backspace', delete: mac ? '⌦' : 'Delete',
      tab: mac ? '⇥' : 'Tab', space: 'Space', pageup: 'PgUp', pagedown: 'PgDn', home: 'Home', end: 'End', insert: 'Insert',
    };
    key = names[key] || key.toUpperCase();
    if (mac) {
      const glyph = { ctrl: '⌃', alt: '⌥', shift: '⇧', meta: '⌘' };
      return parts.map((m) => glyph[m]).join('') + key;
    }
    const word = { ctrl: 'Ctrl+', alt: 'Alt+', shift: 'Shift+', meta: 'Super+' };
    return parts.map((m) => word[m]).join('') + key;
  }

  let defaults = new Map();   // combo -> command, from the host
  let hostLabels = {};        // command -> label, from the host (menu.json)
  let native = new Set();     // commands the host runs (posted as { type: 'menu' })
  const user = new Map();     // combo -> command | function | null (unmapped)

  const lookup = (combo) => (user.has(combo) ? user.get(combo) : defaults.get(combo));

  /** The combo to show for a command: the user's latest, else a default still bound to it. */
  function preferred(cmd) {
    let found = null;
    for (const [c, t] of user) if (t === cmd) found = c;
    if (found) return found;
    for (const [c, t] of defaults) if (t === cmd && lookup(c) === cmd) return c;
    return null;
  }

  /** Commands whose shortcut the user's maps changed. */
  function touched() {
    const out = new Set();
    for (const [c, t] of user) {
      if (typeof t === 'string') out.add(t);
      if (defaults.has(c)) out.add(defaults.get(c));
    }
    return out;
  }

  function refreshLabels() {
    const out = { ...hostLabels };
    for (const cmd of touched()) {
      const c = preferred(cmd);
      if (c) out[cmd] = label(c); else delete out[cmd];
    }
    Paper.shortcuts = out;
  }

  function run(target) {
    if (typeof target === 'function') {
      try { target(); } catch (err) { Paper.notify('keymap: ' + (err && err.message || err)); console.error(err); }
    } else if (native.has(target) || EDITING.has(target)) {
      Host.post({ type: 'menu', command: target });
    } else {
      Paper.command(target);
    }
  }

  Paper.keymap = {
    normalize, label, lookup, preferred,

    /** From the host's init: { combo: command }, labels by command, native commands. */
    setDefaults(keys = {}, labels = {}, nativeCommands = []) {
      defaults = new Map();
      for (const [c, cmd] of Object.entries(keys)) {
        try { const n = normalize(c); if (!defaults.has(n)) defaults.set(n, cmd); } catch (e) { /* not for this platform */ }
      }
      hostLabels = { ...labels };
      native = new Set(nativeCommands);
      refreshLabels();
    },

    /** Bind combo to a command name or a function. */
    map(combo, target) {
      const c = normalize(combo);
      if (typeof target === 'string') {
        if (!Paper.commands[target] && !native.has(target) && !EDITING.has(target))
          throw new Error(`map("${combo}"): unknown command "${target}"`);
      } else if (typeof target !== 'function') {
        throw new Error(`map("${combo}"): expected a command name or a function`);
      }
      user.set(c, target);
      refreshLabels();
    },

    /** Remove a binding (a default or the user's own). */
    unmap(combo) {
      user.set(normalize(combo), null);
      refreshLabels();
    },

    /** Forget the user's maps (before re-running init.js). */
    reset() {
      user.clear();
      refreshLabels();
    },

    /** Effective bindings, { combo: command name | '(function)' }, for inspection. */
    list() {
      const out = {};
      for (const c of new Set([...defaults.keys(), ...user.keys()])) {
        const t = lookup(c);
        if (t) out[c] = typeof t === 'function' ? '(function)' : t;
      }
      return out;
    },

    /** Tell the host which menu shortcuts changed: { command: combo | '' }; '' = none. */
    publish() {
      const keys = {};
      for (const cmd of touched()) keys[cmd] = preferred(cmd) || '';
      Host.post({ type: 'keymap', keys });
    },

    /** keydown -> bound command; returns true when handled. */
    handle(e) {
      if (e.isComposing || e.defaultPrevented || ['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return false;
      let c = eventCombo(e);
      let t = lookup(c);
      // '+', '?' and the like are typed with Shift
      if (t === undefined && e.shiftKey && !/^[a-z]$/.test(eventKey(e))) { c = eventCombo(e, false); t = lookup(c); }
      if (!t) return false;
      const mine = user.has(c);
      if (!mine && EDITING.has(t)) return false;   // native cut / copy / paste

      const el = document.activeElement;
      const editor = el && el.tagName === 'TEXTAREA' && el.closest('.CodeMirror');
      const field = !editor && el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
      if (field && FIELD.has(c)) return false;
      if (!mine && editor && Paper.settings.vim) {
        const insert = Paper.inputMode() === 'insert';
        if ((insert ? VIM_INSERT : VIM).has(c)) return false;
      }

      e.preventDefault();
      e.stopImmediatePropagation();
      run(t);
      return true;
    },
  };

  Paper.platform = /Mac/.test(navigator.platform) ? 'mac' : 'linux';
  addEventListener('keydown', (e) => Paper.keymap.handle(e), true);
})();
