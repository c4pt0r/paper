// Printing. The page lays the document out for paper in #print, which only
// print media shows (css/editor.css): Markdown rendered, anything else as
// monospaced text, syntax-coloured when syntax highlighting is on; always
// black on white. Then the host prints the page: the system print dialog
// (print), or a PDF opened in the default viewer (printPreview).
(() => {
  const { cm } = Paper;
  const root = document.createElement('div');
  root.id = 'print';
  document.body.appendChild(root);

  const isMarkdown = () => /\.(md|markdown|mdown|mkd|mkdn)$/i.test(Paper.file.name || '');

  /** Colour `text` with a CodeMirror mode into `out` (what addon/runmode does). */
  function highlight(text, spec, out) {
    const mode = CodeMirror.getMode(cm.options, spec);
    const state = CodeMirror.startState(mode);
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      if (!line && mode.blankLine) mode.blankLine(state);
      const stream = new CodeMirror.StringStream(line, cm.getOption('tabSize'));
      while (!stream.eol()) {
        const style = mode.token(stream, state);
        if (stream.pos === stream.start) stream.next();   // a mode that does not advance
        const piece = stream.current();
        stream.start = stream.pos;
        if (style) {
          const span = document.createElement('span');
          span.className = style.split(/\s+/).map((s) => 'cm-' + s).join(' ');
          span.textContent = piece;
          out.appendChild(span);
        } else {
          out.appendChild(document.createTextNode(piece));
        }
      }
      if (i < lines.length - 1) out.appendChild(document.createTextNode('\n'));
    });
  }

  /** Fill #print with the document; resolves when its images have loaded. */
  function prepare() {
    root.textContent = '';
    const text = cm.getValue();
    if (isMarkdown()) {
      const md = document.createElement('div');
      md.className = 'md';
      renderMarkdown(md, text, Paper.file.dir);
      root.appendChild(md);
    } else {
      const pre = document.createElement('pre');
      pre.className = 'cm-s-default';
      if (Paper.settings.syntax) highlight(text, cm.getOption('mode'), pre);
      else pre.textContent = text;
      root.appendChild(pre);
    }
    const images = [...root.querySelectorAll('img')].filter((img) => !img.complete);
    const loaded = images.map((img) => new Promise((done) => { img.onload = img.onerror = done; }));
    const timeout = new Promise((done) => setTimeout(done, 3000));
    return Promise.race([Promise.all(loaded), timeout]);
  }

  const print = (preview) => async () => {
    await prepare();
    Host.post({ type: 'print', preview });
  };
  Paper.print = { prepare, root, isMarkdown, highlight };
  Paper.define('print', { title: 'Print…', group: 'File', order: 10, run: print(false) });
  Paper.define('printPreview', { title: 'Print Preview', group: 'File', order: 11, run: print(true) });
  // :hardcopy, vim's own print command
  CodeMirror.Vim.defineEx('hardcopy', 'ha', () => Paper.command('print'));
})();
