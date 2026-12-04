// Swap files, like vim's: the unsaved text, kept by the host in
// $PAPER_HOME/swap a moment after each edit and removed once the window is
// saved or closed, so a crash loses nothing. When a file (or, at launch, an
// Untitled window) has one left over, the host calls paper.swapFound and the
// palette offers to recover it. :set noswapfile turns it off.
(() => {
  const { cm } = Paper;
  const S = Paper.settings;
  const DELAY = 1000;   // vim's 'updatetime' (4s there)
  const enabled = () => S.swapfile !== false;

  // ---- writing -------------------------------------------------------------------
  let timer = 0;
  let written = false;   // a swap file of ours exists (as far as the page knows)
  const clear = () => {
    clearTimeout(timer);
    if (written) { written = false; Host.post({ type: 'swapClear' }); }
  };
  const flush = () => {
    clearTimeout(timer);
    if (!enabled() || !Paper.isDirty()) return clear();
    const { line, ch } = cm.getCursor();
    Host.post({ type: 'swap', text: cm.getValue(), cursor: { line, ch } });
    written = true;
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(flush, DELAY); };

  cm.on('changes', later);
  Paper.on('autocmd:BufWritePost', flush);   // saved: gone, unless edited meanwhile
  Paper.on('autocmd:FocusLost', () => { if (Paper.isDirty() || written) flush(); });
  Paper.on('setting', (key) => { if (key === 'swapfile') flush(); });
  Paper.swapFlush = flush;

  // :set swapfile / :set noswapfile (:set swf)
  CodeMirror.Vim.defineOption('swapfile', true, 'boolean', ['swf'], (value) => {
    if (value === undefined) return enabled();
    if (!!value !== enabled()) Paper.set('swapfile', !!value);   // vim calls this once per scope
  });

  // ---- recovering ----------------------------------------------------------------
  let found = null;   // { swap, path, text, cursor, time, pid, inUse } from the host
  const when = (ms) => (ms ? new Date(ms).toLocaleString() : 'an earlier session');
  const name = () => (found.path ? found.path.split('/').pop() : 'Untitled');

  Paper.define('recoverSwap', {
    title: 'Recover from Swap File', group: 'File', order: 20,
    when: () => !!found,
    state: () => (found ? when(found.time) : ''),
    choices: () => {
      if (!found) return [];
      const f = found;
      if (f.inUse) {
        return [
          { title: 'Edit anyway (its changes and yours may collide)', run: () => { found = null; } },
          { title: 'Close this window', run: () => { found = null; Host.post({ type: 'quit' }); } },
        ];
      }
      return [
        { title: 'Recover the unsaved text (then :w to keep it)', run: () => {
          found = null;
          Host.post({ type: 'swapAdopt', path: f.swap });
          written = true;
          cm.setValue(f.text);   // undoable: u shows the file as saved
          cm.setCursor(f.cursor && typeof f.cursor.line === 'number' ? f.cursor : { line: 0, ch: 0 });
          Paper.notify(`Recovered ${name()}: review it, then :w to keep it (u to undo)`);
        } },
        { title: 'Delete the swap file (keep the file as it is)', run: () => {
          found = null;
          Host.post({ type: 'swapDelete', path: f.swap });
        } },
        { title: 'Decide later (Recover from Swap File stays in the palette)', run: () => {} },
      ];
    },
  });

  // another file in this window: an offer for the previous one no longer applies
  const load = Paper.load;
  Paper.load = (...args) => { found = null; written = false; clearTimeout(timer); load(...args); };

  /** From the host: a swap file for this window's file (or an Untitled one at launch). */
  Paper.swapFound = (info) => {
    found = info;
    Paper.info.recoverSwap.placeholder = info.inUse
      ? `${name()} is open in another Paper (process ${info.pid})`
      : `Unsaved changes to ${name()} (${when(info.time)}): recover?`;
    Paper.emit('palette', 'recoverSwap');
  };
})();
