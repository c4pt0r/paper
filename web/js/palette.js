// ⌘P command palette: the single place to find and change everything.
// It lists every command registered with a title (Paper.define), shows its
// current state and shortcut, and opens a second level for commands with
// choices (theme, font size, ...). Pure page code — no host support needed
// beyond the shortcut labels passed in init().
(() => {
  const { cm } = Paper;

  const root = document.createElement('div');
  root.id = 'palette';
  root.hidden = true;
  root.innerHTML = '<div class="box"><input spellcheck="false" autocomplete="off"><div class="list"></div></div>';
  document.body.appendChild(root);
  const box = root.querySelector('.box');
  const input = root.querySelector('input');
  const list = root.querySelector('.list');

  let level = null;   // null = all commands; else { title, items } for a choices list
  let shown = [];     // rows currently rendered
  let sel = 0;

  // ---- data -------------------------------------------------------------------------
  const groupOrder = ['AI', 'Plugins', 'Settings', 'File', 'Search', 'View', 'Window'];
  const rank = (g) => { const i = groupOrder.indexOf(g); return i < 0 ? groupOrder.length : i; };

  function topRows() {
    return Object.values(Paper.info)
      .filter((c) => c.title && (!c.when || c.when()))
      .sort((a, b) => rank(a.group) - rank(b.group) || (a.order || 0) - (b.order || 0))
      .map((c) => ({
        label: c.title,
        group: c.group || '',
        state: c.state ? c.state() : '',
        keys: Paper.shortcuts[c.keys || c.name] || '',
        more: !!(c.choices || c.ask || c.load),
        pick: () => (c.choices || c.ask || c.load ? openLevel(c) : finish(c.run)),
      }));
  }

  function levelRows() {
    return level.items.map((ch) => ({
      label: ch.title, group: '', state: ch.note || '', keys: '', current: !!ch.current, more: false,
      font: ch.font, preview: ch.preview, match: ch.match, pick: () => finish(ch.run),
    }));
  }

  // subsequence match; consecutive letters and word starts score higher
  function score(query, text) {
    if (!query) return 0;
    const q = query.toLowerCase(), s = text.toLowerCase();
    let qi = 0, total = 0, last = -2;
    for (let i = 0; i < s.length && qi < q.length; i++) {
      if (s[i] !== q[qi]) continue;
      total += (i === last + 1 ? 3 : 1) + (i === 0 || ' :/-'.includes(s[i - 1]) ? 2 : 0);
      last = i;
      qi++;
    }
    return qi === q.length ? total - s.length * 0.01 : -1;
  }

  // ---- render -----------------------------------------------------------------------
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  function render() {
    const rows = level ? levelRows() : topRows();
    const q = input.value.trim();
    // rows with `match` (e.g. a file path) match on it, with a bonus when the
    // label alone (the file name) matches too
    const rank = (r) => {
      if (!r.match) return score(q, (r.group ? r.group + ' ' : '') + r.label);
      const s = score(q, r.match);
      return s < 0 ? s : s + (score(q, r.label) >= 0 ? 10 : 0);
    };
    shown = q
      ? rows.map((r) => ({ r, s: rank(r) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).map((x) => x.r)
      : rows;
    // a level that takes free text: the typed text itself is the last row
    if (level && level.ask && q) {
      const ask = level.ask;  // finish() clears `level` before running
      shown = shown.concat([{ label: ask.label + ': ' + q, group: '', state: '', keys: '↵',
        more: false, ask: true, pick: () => finish(() => ask.run(q)) }]);
    }
    sel = Math.min(Math.max(sel, 0), Math.max(shown.length - 1, 0));
    const MAX = 200;   // big lists (quick open): render the best matches only
    if (shown.length > MAX) shown = shown.slice(0, MAX);
    list.innerHTML = shown.length
      ? shown.map((r, i) => `
        <div class="row${i === sel ? ' sel' : ''}" data-i="${i}">
          <span class="mark">${r.current ? '●' : r.ask ? '›' : ''}</span>
          ${r.group ? `<span class="group">${esc(r.group)}</span>` : ''}
          <span class="label"${r.font ? ` style="font-family: &quot;${esc(r.font)}&quot;, var(--mono)"` : ''}>${esc(r.label)}${r.more ? ' …' : ''}</span>
          <span class="state">${esc(r.state)}</span>
          <span class="keys">${esc(r.keys)}</span>
        </div>`).join('')
      : `<div class="empty">${level && level.loading ? 'loading…' : level && level.ask ? 'type an instruction, then Enter' : 'no match'}</div>`;
    const cur = list.querySelector('.sel');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
    // live preview of the highlighted choice (e.g. a font)
    const row = shown[sel];
    if (level && row && row.preview && row !== previewed) { previewed = row; row.preview(); }
  }
  let previewed = null;

  // leaving a list without choosing undoes its previews
  function leaveLevel() {
    if (level && level.revert && previewed) level.revert();
    previewed = null;
  }

  // ---- open / close -------------------------------------------------------------------
  function open() {
    leaveLevel();
    level = null;
    input.value = '';
    input.placeholder = 'Type a command or setting…';
    sel = 0;
    root.hidden = false;
    render();
    input.focus();
  }

  function openLevel(cmd) {
    level = { title: cmd.title, items: cmd.choices ? cmd.choices() : [], ask: cmd.ask || null, revert: cmd.revert || null };
    previewed = null;
    if (cmd.load) {   // async list, e.g. every file in the folder
      const mine = level;
      mine.loading = true;
      cmd.load().then((items) => {
        if (level !== mine) return;
        mine.items = items;
        mine.loading = false;
        render();
      }, (e) => {
        if (level !== mine) return;
        mine.loading = false;
        render();
        Paper.notify(cmd.title + ': ' + e.message);
      });
    }
    input.value = '';
    input.placeholder = cmd.ask
      ? (level.items.length ? cmd.ask.label + ' — type an instruction or choose…' : cmd.ask.label + ' — type an instruction…')
      : cmd.placeholder || cmd.title + ' — choose…';
    sel = Math.max(0, level.items.findIndex((c) => c.current));  // start on the current choice
    if (root.hidden) { root.hidden = false; }
    render();
    input.focus();
  }

  function close() {
    leaveLevel();
    root.hidden = true;
    level = null;
    cm.focus();
  }

  function finish(run) {
    previewed = null;   // a choice was made: keep it, no revert
    close();
    if (run) run();
  }

  // ---- input --------------------------------------------------------------------------
  input.addEventListener('input', () => { sel = 0; render(); });
  input.addEventListener('keydown', (e) => {
    const k = e.key, ctrl = e.ctrlKey && !e.metaKey;
    if (k === 'ArrowDown' || (ctrl && (k === 'n' || k === 'j'))) { sel++; render(); }
    else if (k === 'ArrowUp' || (ctrl && (k === 'p' || k === 'k'))) { sel--; render(); }
    else if (k === 'Enter') { if (shown[sel]) shown[sel].pick(); }
    else if (k === 'Escape' || (ctrl && k === '[')) { level ? open() : close(); }
    else if (k === 'Backspace' && level && input.value === '') { open(); }
    else return;
    e.preventDefault();
  });
  list.addEventListener('mousemove', (e) => {
    const row = e.target.closest('.row');
    if (row && +row.dataset.i !== sel) { sel = +row.dataset.i; render(); }
  });
  list.addEventListener('click', (e) => {
    const row = e.target.closest('.row');
    if (row && shown[+row.dataset.i]) shown[+row.dataset.i].pick();
  });
  root.addEventListener('mousedown', (e) => { if (!box.contains(e.target)) { e.preventDefault(); close(); } });

  // ⌘P toggles; a choices-only command (e.g. menu → Theme) opens at its list
  Paper.define('palette', () => (root.hidden ? open() : close()));
  Paper.on('palette', (name) => { const c = Paper.info[name]; if (c && (c.choices || c.ask || c.load)) openLevel(c); });
})();
