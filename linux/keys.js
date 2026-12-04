// Linux shortcuts — injected by the GTK shell before the page's own scripts.
//
// On macOS the ⌘ menu shortcuts never reach the page. Here they are Ctrl keys,
// which vim, CodeMirror and text fields also use, and WebKitGTK sees keys
// before GTK does. So menu.json shortcuts are matched in the page, where we
// can tell who should get the key: vim in normal mode keeps ^A ^F ^B, the
// palette keeps ^N ^P ^J ^K, cut / copy / paste stay native.
//
// The editor page has its own keymap (web/js/keymap.js: these defaults plus
// the user's init.js), so this only serves pages without one (the preview).
(() => {
  const BINDINGS = __BINDINGS__;          // { 'ctrl+s': 'save', 'f11': 'fullscreen', ... }
  const NATIVE = new Set(__NATIVE__);     // run by the shell, not the page
  const EDITING = new Set(['cut', 'copy', 'paste']);
  const VIM = new Set(['ctrl+a', 'ctrl+f', 'ctrl+b']);
  const FIELD = new Set(['ctrl+a', 'ctrl+n', 'ctrl+p', 'ctrl+j', 'ctrl+k', 'ctrl+z', 'ctrl+shift+z', 'ctrl+y']);

  const keyName = (e) => {
    let k = e.key;
    // non-Latin layouts: fall back to the physical key
    if (k.length === 1 && /[^\x20-\x7e]/.test(k) && /^Key[A-Z]$/.test(e.code)) k = e.code.slice(3);
    return k.toLowerCase();
  };
  const combo = (e, shift = e.shiftKey) =>
    (e.ctrlKey ? 'ctrl+' : '') + (shift ? 'shift+' : '') + (e.altKey ? 'alt+' : '') + keyName(e);

  const post = (msg) => window.webkit.messageHandlers.paper.postMessage(msg);

  addEventListener('keydown', (e) => {
    if (e.isComposing || e.metaKey) return;
    if (window.Paper && window.Paper.keymap) return;   // the editor page: js/keymap.js
    let c = combo(e);
    let cmd = BINDINGS[c];
    // '+' and the like are typed with Shift
    if (!cmd && e.shiftKey && !/^[a-z]$/.test(keyName(e))) { c = combo(e, false); cmd = BINDINGS[c]; }
    if (!cmd || EDITING.has(cmd)) return;

    const t = document.activeElement;
    const editor = t && t.tagName === 'TEXTAREA' && t.closest('.CodeMirror');
    const field = !editor && t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
    if (field && FIELD.has(c)) return;
    const P = window.Paper;
    if (editor && P && P.settings && P.settings.vim && P.inputMode() !== 'insert' && VIM.has(c)) return;
    if (!P && cmd === 'selectAll') return;   // the preview page: native select all

    e.preventDefault();
    e.stopImmediatePropagation();
    if (P && !NATIVE.has(cmd)) P.command(cmd);
    else post({ type: 'menu', command: cmd });
  }, true);
})();
