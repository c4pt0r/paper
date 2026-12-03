// Extensions in the ⌘P palette — docs/PLUGINS.md
//
//   plugins    external programs in ~/.paper/plugins, run by the host
//   templates  AI templates: an instruction for the plugin whose role is "ai"
// Templates come from the AI config (~/.paper/ai.json), which also holds the
// provider and keys — the page only ever sees the provider name.
//
// Layers: exec() = one host call as a promise; runJob() = capture input, run
// it, apply output; setExtensions() = register everything as commands.
(() => {
  const { cm } = Paper;
  const statusEl = document.getElementById('status');
  let plugins = [];
  let templates = [];
  let provider = 'auto';

  // ---- exec: one plugin run through the host -----------------------------------
  let seq = 0;
  const pending = new Map();
  function exec(pluginId, { option = null, prompt = '', input = '' } = {}) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      Host.post({ type: 'runPlugin', id, plugin: pluginId, option, prompt, input, file: Paper.file.path });
    });
  }
  Paper.pluginResult = (id, ok, output) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    if (ok) p.resolve(String(output == null ? '' : output));
    else p.reject(new Error(String(output || 'failed').split('\n')[0]));
  };

  // ---- steps: (text) => Promise<text> -----------------------------------------------
  const aiEngine = () => plugins.find((p) => p.role === 'ai');
  const fill = (prompt) => String(prompt).replace(/\{\{file\}\}/g, Paper.file.name || 'untitled');

  const aiStep = (instruction) => (text) => {
    const ai = aiEngine();
    if (!ai) return Promise.reject(new Error('no AI plugin installed (role "ai")'));
    return exec(ai.id, { prompt: fill(instruction), input: text });
  };
  const pluginStep = (p, option, prompt = '') => (text) => exec(p.id, { option, prompt, input: text });

  // ---- ANSI colours in plugin output --------------------------------------------------
  // "\x1b[38;2;r;g;bm…\x1b[0m" etc. -> plain text + [{ from, to, css }] ranges, so a
  // plugin can return coloured text (e.g. bonsai). Colours live in the editor
  // session only; the file keeps plain text.
  const BASIC = ['#000000', '#c23621', '#25bc24', '#adad27', '#492ee1', '#d338d3', '#33bbc8', '#cbcccd',
    '#818383', '#fc391f', '#31e722', '#eaec23', '#5833ff', '#f935f8', '#14f0f0', '#e9ebeb'];
  function xterm256(n) {
    if (n < 16) return BASIC[n];
    if (n >= 232) { const v = 8 + (n - 232) * 10; return `rgb(${v},${v},${v})`; }
    n -= 16;
    const c = (v) => (v ? 55 + v * 40 : 0);
    return `rgb(${c(Math.floor(n / 36))},${c(Math.floor(n / 6) % 6)},${c(n % 6)})`;
  }
  function parseAnsi(raw) {
    const s = raw.replace(/\x1b\[[0-9;?]*[A-Za-ln-z]/g, '');   // drop non-colour sequences
    const re = /\x1b\[([0-9;]*)m/g;
    let text = '', last = 0, m, color = null, bold = false, open = null;
    const spans = [];
    const close = () => { if (open && text.length > open.from) spans.push({ ...open, to: text.length }); open = null; };
    while ((m = re.exec(s))) {
      text += s.slice(last, m.index);
      last = re.lastIndex;
      close();
      const codes = m[1] === '' ? [0] : m[1].split(';').map(Number);
      for (let i = 0; i < codes.length; i++) {
        const c = codes[i];
        if (c === 0) { color = null; bold = false; }
        else if (c === 1) bold = true;
        else if (c === 22) bold = false;
        else if (c === 39) color = null;
        else if (c >= 30 && c <= 37) color = BASIC[c - 30];
        else if (c >= 90 && c <= 97) color = BASIC[c - 90 + 8];
        else if (c === 38 && codes[i + 1] === 5) { color = xterm256(codes[i + 2] || 0); i += 2; }
        else if (c === 38 && codes[i + 1] === 2) { color = `rgb(${codes[i + 2] || 0},${codes[i + 3] || 0},${codes[i + 4] || 0})`; i += 4; }
      }
      if (color || bold) open = { from: text.length, css: (color ? `color:${color};` : '') + (bold ? 'font-weight:600;' : '') };
    }
    text += s.slice(last);
    close();
    return { text, spans };
  }
  Paper.parseAnsi = parseAnsi;

  // ---- jobs: input -> steps -> output ----------------------------------------------
  const jobs = new Set();

  function capture(mode, range) {
    const cur = cm.getCursor();
    const lineEnd = (l) => ({ line: l, ch: cm.getLine(l).length });
    if (range) return { text: cm.getRange(range.from, range.to), from: range.from, to: range.to };
    if (mode === 'none') return { text: '', from: cur, to: cur };
    if (mode === 'optional' && !cm.somethingSelected()) return { text: '', from: cur, to: cur };
    if (mode === 'document') {
      return { text: cm.getValue(), from: { line: 0, ch: 0 }, to: lineEnd(cm.lastLine()) };
    }
    if (cm.somethingSelected()) {
      const from = cm.getCursor('from'), to = cm.getCursor('to');
      return { text: cm.getRange(from, to), from, to };
    }
    return { text: cm.getLine(cur.line), from: { line: cur.line, ch: 0 }, to: lineEnd(cur.line) };
  }

  async function runJob({ title, input = 'selection', output = 'insertAfter', steps, range = null }) {
    input = input || 'selection';
    output = output || 'insertAfter';
    if (!steps || !steps.length) return Paper.notify(title + ': no steps');
    const c = capture(input, range);
    if (input !== 'none' && input !== 'optional' && !c.text.trim()) return Paper.notify(title + ': nothing to work on');
    // nothing selected (Ask AI): the result is written at the cursor — on
    // this line if it is empty, else on a new line below it
    const fresh = !c.text && c.from.line === c.to.line && c.from.ch === c.to.ch;
    const blank = fresh && cm.getLine(c.from.line).trim() === '';

    // output goes on a new line after the input's last line (a linewise
    // selection ends at ch 0 of the following line); marks survive edits
    let endLine = c.to.line;
    if (c.to.ch === 0 && c.to.line > c.from.line) endLine--;
    const mark = cm.markText(c.from, c.to, { className: 'plugin-busy', clearWhenEmpty: false });
    const at = blank
      ? cm.setBookmark({ line: endLine, ch: 0 }, { insertLeft: true })
      : cm.setBookmark({ line: endLine, ch: cm.getLine(endLine).length }, { insertLeft: true });
    if (Paper.inVisual()) CodeMirror.Vim.handleKey(cm, '<Esc>', 'user');

    // an animated spinner in the text, where the result will appear
    const spinner = document.createElement('span');
    spinner.className = 'ext-spinner';
    const spinPos = output === 'replace' ? c.to : { line: endLine, ch: cm.getLine(endLine).length };
    const spinMark = cm.setBookmark(spinPos, { widget: spinner, insertLeft: true });

    const job = { title, step: 0, total: steps.length, spinner };
    jobs.add(job);
    updateStatus();
    let text = c.text;
    let error = null;
    try {
      for (let i = 0; i < steps.length; i++) {
        job.step = i + 1;
        updateStatus();
        text = await steps[i](text);
      }
    } catch (e) {
      error = e;
    }
    jobs.delete(job);
    updateStatus();
    const r = mark.find(), pos = at.find();
    mark.clear();
    at.clear();
    spinMark.clear();

    if (error) {
      const where = steps.length > 1 ? ` failed at step ${job.step}/${steps.length}: ` : ' failed: ';
      return Paper.notify(title + where + error.message);
    }
    const styled = parseAnsi(String(text));
    text = styled.text.replace(/\s+$/, '');
    if (!text && output !== 'none') return Paper.notify(title + ': no output');
    // colour the inserted text: ranges are offsets into `text`, starting at `start`
    const paint = (start) => {
      const base = cm.indexFromPos(start);
      cm.operation(() => {
        for (const sp of styled.spans) {
          const to = Math.min(sp.to, text.length);
          if (to > sp.from) cm.markText(cm.posFromIndex(base + sp.from), cm.posFromIndex(base + to), { css: sp.css });
        }
      });
    };
    if (output === 'replace') { if (r) { cm.replaceRange(text, r.from, r.to, '+ext'); paint(r.from); } }
    else if (output === 'notify') Paper.notify(title + ': ' + text.replace(/\n+/g, '  '));
    else if (output !== 'none' && pos) {
      if (blank && cm.getLine(pos.line).trim() === '') {
        const start = { line: pos.line, ch: 0 };
        cm.replaceRange(text, start, { line: pos.line, ch: cm.getLine(pos.line).length }, '+ext');
        paint(start);
      } else {
        cm.replaceRange('\n' + text, pos, undefined, '+ext');
        paint({ line: pos.line + 1, ch: 0 });
      }
    }
  }
  Paper.runJob = runJob;

  // ---- status line: "⠹ Summarize" ---------------------------------------------
  const frames = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
  let frame = 0, spinTimer = 0;
  const label = (j) => j.title + (j.total > 1 ? ` ${j.step}/${j.total}` : '');
  function paintStatus() {
    const f = frames[frame % frames.length];
    statusEl.textContent = jobs.size ? f + ' ' + [...jobs].map(label).join(', ') : '';
    for (const j of jobs) j.spinner.textContent = f + ' ' + label(j);
    // busy mouse pointer while anything runs
    document.documentElement.classList.toggle('ext-busy', jobs.size > 0);
  }
  function updateStatus() {
    if (jobs.size && !spinTimer) spinTimer = setInterval(() => { frame++; paintStatus(); }, 80);
    else if (!jobs.size && spinTimer) { clearInterval(spinTimer); spinTimer = 0; }
    paintStatus();
  }

  // ---- registration ----------------------------------------------------------------------
  const PREFIXES = ['plugin:', 'ai:'];

  function setExtensions(ext = {}) {
    for (const name of Object.keys(Paper.info)) {
      if (PREFIXES.some((p) => name.startsWith(p))) { delete Paper.info[name]; delete Paper.commands[name]; }
    }
    plugins = ext.plugins || [];
    provider = ext.provider || 'auto';
    templates = (ext.templates || []).filter((t) => t && t.id && t.prompt);

    // plugins (an engine such as "ai" is hidden; templates use it)
    for (const p of plugins) {
      if (p.hidden) continue;
      const options = (p.options || []).map((o) => (typeof o === 'string' ? { title: o } : o));
      const job = (option, prompt, out) => () =>
        runJob({ title: p.title, input: p.input, output: out || p.output, steps: [pluginStep(p, option, prompt)] });
      const spec = { title: p.title, group: 'Plugins' };
      if (options.length || p.prompt) {
        spec.choices = () => options.map((o, i) => ({ title: o.title, run: job(i, '', o.output) }));
        if (p.prompt) spec.ask = { label: p.prompt, run: (text) => job(null, text)() };
      } else {
        spec.run = job(null, '');
      }
      Paper.define('plugin:' + p.id, spec);
    }

    // AI: free-text + templates
    Paper.define('ai:ask', {
      title: 'Ask AI…', group: 'AI', order: -1,
      choices: () => [],
      // works on the selection, or with nothing selected writes from the instruction alone
      ask: { label: 'Ask AI', run: (text) => runJob({ title: 'AI', input: 'optional', steps: [aiStep(text)] }) },
    });
    for (const t of templates) {
      Paper.define('ai:' + t.id, {
        title: t.title || t.id, group: 'AI',
        run: () => runJob({ title: t.title || t.id, input: t.input, output: t.output, steps: [aiStep(t.prompt)] }),
      });
    }

    if (ext.errors && ext.errors.length) Paper.notify(ext.errors.join('; '));
  }
  Paper.setExtensions = setExtensions;

  // management commands (always present)
  const host = (name) => () => Host.post({ type: 'command', name });
  Paper.define('editAIConfig', {
    title: 'Edit AI Config (provider, keys, templates)', group: 'AI', order: 1,
    state: () => provider, run: host('editAIConfig'),
  });
  Paper.define('reloadPlugins', {
    title: 'Reload Plugins & Templates', group: 'Plugins', order: 1,
    run: () => Host.post({ type: 'reloadPlugins' }),
  });
  Paper.define('openPluginsFolder', { title: 'Open Plugins Folder', group: 'Plugins', order: 1, run: host('openPluginsFolder') });

  // :ai <instruction | template id> — on a visual range ('<,'>); a template
  // without a range uses the current line, an instruction writes at the cursor
  CodeMirror.Vim.defineEx('ai', 'ai', (cm, p) => {
    const arg = (p.argString || '').trim();
    if (!arg) return Paper.command('ai:ask');
    let range = null;
    if (p.line !== undefined) {
      const last = p.lineEnd !== undefined ? p.lineEnd : p.line;
      range = { from: { line: p.line, ch: 0 }, to: { line: last, ch: cm.getLine(last).length } };
    }
    const t = templates.find((x) => x.id === arg);
    runJob({
      title: t ? t.title || t.id : 'AI', input: t ? t.input : 'optional', output: t && t.output,
      steps: [aiStep(t ? t.prompt : arg)], range,
    });
  });
})();
