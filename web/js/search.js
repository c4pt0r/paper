// Search. Vim on: find / findNext / findPrev drive vim's own / n N. Vim off:
// a plain search (bottom prompt, highlight, wraps). Either way a "3/12" match
// counter is shown bottom right.
(() => {
  const { cm } = Paper;
  const key = (k) => CodeMirror.Vim.handleKey(cm, k, 'user');
  const toNormal = () => { if (Paper.inputMode() === 'insert') key('<Esc>'); };
  const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // ---- plain search (vim off) ----------------------------------------------------
  let plain = null;          // { text, re } of the current plain search
  let overlay = null;
  function setPlain(text) {
    if (overlay) { cm.removeOverlay(overlay); overlay = null; }
    plain = text ? { text, re: new RegExp(escapeRe(text), 'gi') } : null;
    if (plain) {
      const re = new RegExp(plain.re.source, 'gi');
      overlay = {
        token(stream) {
          re.lastIndex = stream.pos;
          const m = re.exec(stream.string);
          if (m && m.index === stream.pos) { stream.pos += m[0].length || 1; return 'searching'; }
          if (m) stream.pos = m.index; else stream.skipToEnd();
          return null;
        },
      };
      cm.addOverlay(overlay);
    }
    updateCount();
  }
  function plainStep(dir) {
    if (!plain) return;
    const from = dir > 0 ? cm.getCursor('to') : cm.getCursor('from');
    let c = cm.getSearchCursor(plain.text, from, { caseFold: true });
    let found = dir > 0 ? c.findNext() : c.findPrevious();
    if (!found) {   // wrap around
      const edge = dir > 0 ? { line: cm.firstLine(), ch: 0 } : { line: cm.lastLine(), ch: cm.getLine(cm.lastLine()).length };
      c = cm.getSearchCursor(plain.text, edge, { caseFold: true });
      found = dir > 0 ? c.findNext() : c.findPrevious();
    }
    if (!found) return Paper.notify('no match: ' + plain.text);
    cm.setSelection(c.from(), c.to());
    cm.scrollIntoView({ from: c.from(), to: c.to() }, 80);
  }
  function plainFind() {
    cm.openDialog('<span>Find:</span> <input type="text" spellcheck="false">', (text) => {
      setPlain(text);
      plainStep(1);
    }, { bottom: true, value: plain ? plain.text : '', selectValueOnOpen: true });
  }
  Paper.on('vim', () => setPlain(null));

  Paper.define('find', {
    title: 'Find…', group: 'Search',
    run: () => { cm.focus(); if (Paper.settings.vim) { toNormal(); key('/'); } else plainFind(); },
  });
  Paper.define('findNext', {
    title: 'Find Next', group: 'Search',
    run: () => { cm.focus(); if (Paper.settings.vim) { toNormal(); key('n'); } else plainStep(1); },
  });
  Paper.define('findPrev', {
    title: 'Find Previous', group: 'Search',
    run: () => { cm.focus(); if (Paper.settings.vim) { toNormal(); key('N'); } else plainStep(-1); },
  });
  Paper.define('clearSearch', {
    title: 'Clear Search Highlight', group: 'Search',
    run: () => { cm.focus(); if (Paper.settings.vim) CodeMirror.Vim.handleEx(cm, 'nohlsearch'); else setPlain(null); },
  });

  const countEl = document.getElementById('count');
  const updateCount = () => {
    let q = null;
    if (Paper.settings.vim) {
      const st = cm.state.vim && cm.state.vim.searchState_;
      q = st && st.getOverlay && st.getOverlay() && st.getQuery && st.getQuery();
    } else if (plain) {
      q = plain.re;
    }
    const text = q ? cm.getValue() : '';
    if (!q || text.length > 2e6) { countEl.textContent = ''; return; }
    const re = new RegExp(q.source, q.flags.includes('g') ? q.flags : q.flags + 'g');
    const at = cm.indexFromPos(cm.getCursor());
    let total = 0, cur = 0, m;
    while ((m = re.exec(text))) {
      total++;
      if (m.index <= at) cur = total;
      if (m[0] === '') re.lastIndex++;
      if (total > 99999) break;
    }
    countEl.textContent = total ? (cur || total) + '/' + total : 'no match';
  };
  cm.on('cursorActivity', updateCount);
  // :noh only removes the overlay; re-check once the command has run
  cm.on('vim-command-done', () => setTimeout(updateCount, 0));
})();
