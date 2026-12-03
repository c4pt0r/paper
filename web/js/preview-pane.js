// Markdown preview from the editor's side: 'off' | 'split' (right half of
// this page) | 'window' (a separate host window running preview.html).
(() => {
  const { cm } = Paper;
  const mdEl = document.getElementById('md');
  const paneEl = document.getElementById('preview');
  let mode = 'off';
  let timer = 0;

  wirePreviewLinks(mdEl);

  const scrollRatio = () => {
    const i = cm.getScrollInfo();
    return i.height > i.clientHeight ? i.top / (i.height - i.clientHeight) : 0;
  };

  function refresh() {
    if (mode === 'split') renderMarkdown(mdEl, cm.getValue(), Paper.file.dir);
    else if (mode === 'window') Host.post({ type: 'preview', text: cm.getValue(), dir: Paper.file.dir });
  }

  let scrollQueued = false;
  function syncScroll() {
    if (mode === 'off' || scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(() => {
      scrollQueued = false;
      const r = scrollRatio();
      if (mode === 'split') scrollToRatio(paneEl, r);
      else if (mode === 'window') Host.post({ type: 'previewScroll', ratio: r });
    });
  }

  function setMode(want) {
    const prev = mode;
    mode = want;
    document.documentElement.classList.toggle('split', want === 'split');
    if (prev === 'window' && want !== 'window') Host.post({ type: 'previewWindow', open: false });
    if (want === 'window' && prev !== 'window') Host.post({ type: 'previewWindow', open: true });
    cm.refresh();
    refresh();
    syncScroll();
  }
  const toggle = (kind) => setMode(mode === kind ? 'off' : kind);

  cm.on('changes', () => {
    if (mode === 'off') return;
    clearTimeout(timer);
    timer = setTimeout(refresh, 120);
  });
  cm.on('scroll', syncScroll);
  // any file can be previewed as markdown, whatever its extension
  Paper.on('path', refresh);

  const labels = { off: 'off', split: 'side by side', window: 'window' };
  const choice = (m, title) => ({ title, current: mode === m, run: () => setMode(m) });
  Paper.define('preview', {
    title: 'Markdown Preview', group: 'Settings',
    state: () => labels[mode],
    choices: () => [choice('off', 'Off'), choice('split', 'Side by Side'), choice('window', 'New Window')],
  });
  Paper.define('previewSplit', { run: () => toggle('split') });
  Paper.define('previewWindow', { run: () => toggle('window') });
  // :preview (side by side) | :preview win | :preview off
  CodeMirror.Vim.defineEx('preview', 'prev', (cm, p) => {
    const a = Paper.ex.word(p);
    if (a === 'off') setMode('off');
    else if (a.startsWith('w')) toggle('window');
    else toggle('split');
  });

  // called by the host
  Paper.previewReady = () => { refresh(); syncScroll(); };
  Paper.previewClosed = () => { if (mode === 'window') setMode('off'); };
})();
