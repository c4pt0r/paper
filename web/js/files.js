// Loading and saving. The page decides *what* to write and reports the
// result; the host only does the file IO (and the save dialog).
(() => {
  const { cm } = Paper;
  const V = CodeMirror.Vim;
  const { bang, arg } = Paper.ex;

  // The write in flight: its text (for the message) and the change generation
  // it captured, so edits made while the host is writing stay "dirty".
  let saving = null;

  function save({ path = '', quit = false, saveAs = false } = {}) {
    const text = cm.getValue();
    saving = { text, gen: cm.changeGeneration(true) };
    Host.post({ type: 'save', text, path, quit, saveAs });
  }

  const unlessDirty = (p, fn) => {
    if (Paper.isDirty() && !bang(p)) Paper.notify(Paper.E37);
    else fn();
  };

  const host = (name) => () => Host.post({ type: 'command', name });
  Paper.define('new', { title: 'New Window', group: 'File', run: host('new') });
  Paper.define('open', { title: 'Open…', group: 'File', run: host('open') });
  Paper.define('save', { title: 'Save', group: 'File', run: () => save() });
  Paper.define('saveAs', { title: 'Save As…', group: 'File', run: () => save({ saveAs: true }) });
  Paper.define('close', { title: 'Close Window', group: 'File', run: host('close') });
  Paper.define('saveAndClose', () => save({ quit: true }));

  // ⌘A: the whole document — in vim normal mode too (vim then shows it as a
  // visual selection, ready for y / d / an AI template); a focused text box
  // (palette, search prompt) selects its own text instead
  Paper.define('selectAll', () => {
    const a = document.activeElement;
    const box = document.querySelector('#palette:not([hidden]) input')
      || (a && a.tagName === 'INPUT' && a)
      || document.querySelector('.CodeMirror-dialog input');
    if (box) { box.focus(); return box.select(); }
    cm.focus();
    cm.execCommand('selectAll');
  });
  Paper.define('installCLI', { title: 'Install ‘paper’ Command in PATH…', group: 'Settings', order: 1, run: host('installCLI') });

  V.defineEx('write', 'w', (cm, p) => save({ path: arg(p) }));
  V.defineEx('wq', 'wq', (cm, p) => save({ path: arg(p), quit: true }));
  V.defineEx('xit', 'x', (cm, p) => {
    if (Paper.isDirty()) save({ path: arg(p), quit: true });
    else Host.post({ type: 'quit' });
  });
  V.defineEx('quit', 'q', (cm, p) => unlessDirty(p, () => Host.post({ type: 'quit' })));

  // every window: the host runs one of these page commands in each of them
  Paper.define('saveIfDirty', () => { if (Paper.isDirty()) save(); });
  Paper.define('saveIfDirtyAndClose', () => {
    if (Paper.isDirty()) save({ quit: true });
    else Host.post({ type: 'quit' });
  });
  Paper.define('discardAndClose', () => Host.post({ type: 'quit' }));
  const every = (command) => () => Host.post({ type: 'everyWindow', command });
  V.defineEx('wall', 'wa', every('saveIfDirty'));
  V.defineEx('wqall', 'wqa', every('saveIfDirtyAndClose'));
  V.defineEx('xall', 'xa', every('saveIfDirtyAndClose'));
  // :qa asks about unsaved windows (the host's Quit); :qa! drops them
  V.defineEx('qall', 'qa', (cm, p) => (bang(p) ? every('discardAndClose')() : Host.post({ type: 'command', name: 'quit' })));
  V.defineEx('edit', 'e', (cm, p) => unlessDirty(p, () => Host.post({ type: 'open', path: arg(p) })));
  V.defineEx('new', 'new', () => Host.post({ type: 'new' }));

  // ---- called by the host -----------------------------------------------------
  Paper.load = (text, path) => {
    Paper.setPath(path);
    cm.setValue(text);
    cm.clearHistory();
    cm.setCursor(0, 0);
    Paper.markClean();
    cm.focus();
  };

  Paper.saved = (path) => {
    const s = saving || { text: cm.getValue(), gen: undefined };
    saving = null;
    Paper.setPath(path);
    Paper.markClean(s.gen);
    const lines = s.text === '' ? 0 : s.text.split('\n').length - (s.text.endsWith('\n') ? 1 : 0);
    const bytes = new TextEncoder().encode(s.text).length;
    Paper.notify(`"${Paper.file.name}" ${lines}L, ${bytes}B written`);
  };
})();
