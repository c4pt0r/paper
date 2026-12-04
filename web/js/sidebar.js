// Sidebar: the files of the folder opened in this window (open a folder with
// ⌘⇧O / "Open Folder…" / `paper <dir>`). Hidden when no folder is open; ⌘B
// hides / shows it. Click a file to open it here (a new window when there
// are unsaved changes, or with ⌘-click, Ctrl-click on Linux), click a folder to expand it.
// Right-click: new file / folder, rename, move to trash, reveal, copy path.
// The host watches the listed directories and calls paper.dirChanged(dir),
// so files added elsewhere (another app, iCloud sync) show up by themselves.
(() => {
  const { cm } = Paper;
  const el = document.getElementById('sidebar');
  const cache = new Map();   // dir -> [{ name, dir }]
  const expanded = new Set();
  let hidden = false;
  // inline name field: { mode: 'new', dir, isDir } | { mode: 'rename', path, isDir }
  let editing = null;
  let stale = false;         // a render was skipped while the field was open
  let watched = '';          // the directories last sent to the host (joined)

  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const visible = () => !!Paper.folder && !hidden;
  const inside = (p) => p && Paper.folder && p.startsWith(Paper.folder + '/');
  const parentOf = (p) => p.slice(0, p.lastIndexOf('/')) || '/';
  const baseName = (p) => p.slice(p.lastIndexOf('/') + 1);
  const under = (p, dir) => p === dir || p.startsWith(dir + '/');

  async function load(dir) {
    const r = await Paper.request('listDir', { path: dir });
    cache.set(dir, r.entries || []);
  }
  // a directory that can no longer be listed (deleted, renamed) is forgotten
  const loadOrForget = (d) => load(d).catch(() => { cache.delete(d); expanded.delete(d); });

  // expand the folders down to `file` and highlight it
  async function reveal(file) {
    if (!inside(file)) return;
    const parts = file.slice(Paper.folder.length + 1).split('/');
    parts.pop();
    let d = Paper.folder;
    for (const p of parts) {
      d += '/' + p;
      expanded.add(d);
      if (!cache.has(d)) await load(d);
    }
  }

  // the host watches the folder and every expanded directory
  function syncWatch() {
    const dirs = visible() ? [Paper.folder, ...[...expanded].filter((d) => cache.has(d))].sort() : [];
    const key = dirs.join('\n');
    if (key === watched) return;
    watched = key;
    Host.post({ type: 'watchDirs', paths: dirs });
  }

  const editRow = (depth, isDir) =>
    `<div class="sb-row sb-edit${isDir ? ' dir' : ''}" style="padding-left:${12 + depth * 14}px">` +
    `<span class="sb-twisty">${isDir ? '▸' : ''}</span><input class="sb-input" spellcheck="false" autocomplete="off"></div>`;

  function render() {
    if (editing && editing.shown) { stale = true; return; }
    document.documentElement.classList.toggle('sidebar', visible());
    cm.refresh();
    syncWatch();
    if (!visible()) { el.innerHTML = ''; editing = null; return; }
    const rows = [];
    const newHere = (dir, depth) => {
      if (editing && editing.mode === 'new' && editing.dir === dir) rows.push(editRow(depth, editing.isDir));
    };
    const walk = (dir, depth) => {
      newHere(dir, depth);
      for (const e of cache.get(dir) || []) {
        const p = dir + '/' + e.name;
        if (editing && editing.mode === 'rename' && editing.path === p) rows.push(editRow(depth, e.dir));
        else {
          const cls = 'sb-row' + (e.dir ? ' dir' : '') + (p === Paper.file.path ? ' current' : '');
          rows.push(`<div class="${cls}" data-path="${esc(p)}"${e.dir ? ' data-dir="1"' : ''} title="${esc(p)}"` +
            ` style="padding-left:${12 + depth * 14}px"><span class="sb-twisty">${e.dir ? (expanded.has(p) ? '▾' : '▸') : ''}</span>${esc(e.name)}</div>`);
        }
        if (e.dir && expanded.has(p)) walk(p, depth + 1);
      }
    };
    walk(Paper.folder, 0);
    el.innerHTML = `<div class="sb-head" title="${esc(Paper.folder)}">${esc(Paper.folder.split('/').pop() || '/')}</div>` + rows.join('');
    const input = el.querySelector('.sb-input');
    if (editing && input) {
      editing.shown = true;
      startInput(input);
    } else {
      editing = null;
      const cur = el.querySelector('.current');
      if (cur) cur.scrollIntoView({ block: 'nearest' });
    }
  }

  async function refresh() {
    if (!Paper.folder) return render();
    await Promise.all([Paper.folder, ...expanded].map(loadOrForget));
    render();
  }

  /** Open a file from the folder: here when the document is clean, else in a new window. */
  function openPath(path, newWindow = false) {
    if (path === Paper.file.path) return cm.focus();
    if (newWindow || Paper.isDirty()) Host.post({ type: 'openPath', path });
    else Host.post({ type: 'open', path });
  }
  Paper.openFromFolder = openPath;

  // ---- file operations (host: fileOp) -----------------------------------------------
  const fileOp = (op, path, to = '') => Paper.request('fileOp', { op, path, to });
  const fail = (e) => Paper.notify(String(e && e.message || e));

  /** Show an inline name field: a new entry in `dir`, or renaming `path`. */
  async function startNew(dir, isDir) {
    if (!Paper.folder) return;
    if (hidden) hidden = false;
    if (dir !== Paper.folder) {
      await reveal(dir + '/x');
      expanded.add(dir);
      if (!cache.has(dir)) await loadOrForget(dir);
    }
    editing = { mode: 'new', dir, isDir };
    render();
  }
  function startRename(path, isDir) {
    editing = { mode: 'rename', path, isDir };
    render();
  }

  function startInput(input) {
    const ed = editing;
    let done = false;
    input.placeholder = ed.mode === 'new' ? (ed.isDir ? 'folder name' : 'file name') : '';
    if (ed.mode === 'rename') {
      const name = baseName(ed.path);
      input.value = name;
      const dot = ed.isDir ? -1 : name.lastIndexOf('.');
      input.setSelectionRange(0, dot > 0 ? dot : name.length);
    }
    const finish = (commit) => {
      if (done) return;
      done = true;
      editing = null;
      const name = input.value.trim();
      const go = commit && name && !(ed.mode === 'rename' && name === baseName(ed.path));
      stale = false;
      render();
      if (go) commitEdit(ed, name).catch(fail);
      else cm.focus();
    };
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
      e.stopPropagation();
    });
    input.addEventListener('blur', () => finish(false));   // clicking elsewhere cancels
    input.scrollIntoView({ block: 'nearest' });
    input.focus();
  }

  async function commitEdit(ed, name) {
    if (ed.mode === 'new') {
      if (name.startsWith('/') || name.split('/').includes('..')) throw new Error('invalid name: ' + name);
      const r = await fileOp(ed.isDir ? 'newFolder' : 'newFile', ed.dir + '/' + name);
      await reveal(r.path);
      if (ed.isDir) expanded.add(r.path);
      await refresh();
      if (!ed.isDir) openPath(r.path);
    } else {
      if (name.includes('/')) throw new Error('a name cannot contain "/"');
      const r = await fileOp('rename', ed.path, parentOf(ed.path) + '/' + name);
      // keep renamed folders (and the folders inside them) expanded
      for (const d of [...expanded]) {
        if (under(d, ed.path)) { expanded.delete(d); expanded.add(r.path + d.slice(ed.path.length)); }
      }
      for (const d of [...cache.keys()]) if (under(d, ed.path)) cache.delete(d);
      await refresh();
    }
  }

  async function trash(path) {
    try {
      await fileOp('trash', path);
      for (const d of [...expanded]) if (under(d, path)) expanded.delete(d);
      Paper.notify(`moved "${baseName(path)}" to the Trash`);
      await refresh();
    } catch (e) { fail(e); }
  }

  function copyPath(path) {
    Host.post({ type: 'copyText', text: path });
    Paper.notify('copied ' + path);
  }

  // ---- context menu ---------------------------------------------------------------------
  const menu = document.createElement('div');
  menu.id = 'sb-menu';
  menu.hidden = true;
  document.body.appendChild(menu);
  let menuItems = [];

  function menuFor(t) {
    const dir = t.dir ? t.path : parentOf(t.path);
    const revealTitle = Paper.platform === 'mac' ? 'Reveal in Finder' : 'Show in File Manager';
    return [
      !t.dir && { title: 'Open', run: () => openPath(t.path) },
      !t.dir && { title: 'Open in New Window', run: () => openPath(t.path, true) },
      !t.dir && '-',
      { title: 'New File…', run: () => startNew(dir, false) },
      { title: 'New Folder…', run: () => startNew(dir, true) },
      '-',
      !t.root && { title: 'Rename…', run: () => startRename(t.path, t.dir) },
      !t.root && { title: 'Move to Trash', run: () => trash(t.path) },
      !t.root && '-',
      { title: revealTitle, run: () => Host.post({ type: 'reveal', path: t.path }) },
      { title: 'Copy Path', run: () => copyPath(t.path) },
      t.root && { title: 'Refresh', run: refresh },
    ].filter(Boolean);
  }

  function openMenu(t, x, y) {
    menuItems = menuFor(t);
    menu.innerHTML = menuItems.map((it, i) => (it === '-' ? '<div class="sep"></div>'
      : `<div class="item" data-i="${i}">${esc(it.title)}</div>`)).join('');
    menu.hidden = false;
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.max(0, Math.min(x, innerWidth - r.width - 4)) + 'px';
    menu.style.top = Math.max(0, Math.min(y, innerHeight - r.height - 4)) + 'px';
    el.querySelectorAll('.sb-row.target').forEach((r) => r.classList.remove('target'));
    if (t.row) t.row.classList.add('target');
  }
  function closeMenu() {
    if (menu.hidden) return;
    menu.hidden = true;
    el.querySelectorAll('.sb-row.target').forEach((r) => r.classList.remove('target'));
  }
  Paper.sidebarMenu = { open: openMenu, close: closeMenu, element: menu };

  menu.addEventListener('mousedown', (e) => e.preventDefault());   // keep the focus where it is
  menu.addEventListener('click', (e) => {
    const item = e.target.closest('.item');
    if (!item) return;
    const it = menuItems[+item.dataset.i];
    closeMenu();
    if (it) it.run();
  });
  addEventListener('mousedown', (e) => { if (!menu.contains(e.target)) closeMenu(); }, true);
  addEventListener('keydown', (e) => { if (!menu.hidden && e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeMenu(); } }, true);
  addEventListener('blur', closeMenu);
  addEventListener('resize', closeMenu);
  el.addEventListener('scroll', closeMenu);

  el.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!Paper.folder || editing) return;
    const row = e.target.closest('.sb-row[data-path]');
    const t = row ? { path: row.dataset.path, dir: !!row.dataset.dir, row }
      : { path: Paper.folder, dir: true, root: true };
    openMenu(t, e.clientX, e.clientY);
  });

  el.addEventListener('click', async (e) => {
    const row = e.target.closest('.sb-row[data-path]');
    if (!row) return;
    const p = row.dataset.path;
    if (row.dataset.dir) {
      if (expanded.has(p)) expanded.delete(p);
      else { expanded.add(p); if (!cache.has(p)) await load(p); }
      render();
    } else {
      openPath(p, e.metaKey || e.ctrlKey);   // ⌘-click (Ctrl-click on Linux): new window
    }
  });

  // ---- host events --------------------------------------------------------------------
  /** The host saw `dir` change (an entry added, removed or renamed). */
  Paper.dirChanged = async (dir) => {
    if (!visible() || !cache.has(dir)) return;
    await loadOrForget(dir);
    render();
  };

  Paper.on('folder', async () => {
    cache.clear();
    expanded.clear();
    hidden = false;
    editing = null;
    if (!Paper.folder) return render();
    await load(Paper.folder);
    await reveal(Paper.file.path);
    render();
  });
  Paper.on('path', async () => { if (visible()) { await reveal(Paper.file.path); render(); } });
  Paper.on('windowFocused', () => { if (visible()) refresh(); });

  Paper.define('sidebar', {
    title: 'Toggle Sidebar', group: 'View',
    state: () => (Paper.folder ? (hidden ? 'hidden' : 'shown') : 'no folder'),
    run: () => {
      if (!Paper.folder) return Host.post({ type: 'command', name: 'openFolder' });
      hidden = !hidden;
      render();
      if (!hidden) refresh();
    },
  });
  Paper.define('openFolder', {
    title: 'Open Folder…', group: 'File',
    run: () => Host.post({ type: 'command', name: 'openFolder' }),
  });
  // in the folder of the current file when it is inside the opened folder, else the top
  const newDir = () => (inside(Paper.file.path) ? Paper.file.dir : Paper.folder);
  Paper.define('newFile', {
    title: 'New File in Folder…', group: 'File', when: () => !!Paper.folder,
    run: () => startNew(newDir(), false),
  });
  Paper.define('newFolder', {
    title: 'New Folder in Folder…', group: 'File', when: () => !!Paper.folder,
    run: () => startNew(newDir(), true),
  });

  // ⌘O: every file under the folder (or, without one, the current file's
  // git repository / folder), fuzzy-matched on the path
  Paper.define('quickOpen', {
    title: 'Go to File…', group: 'File', placeholder: 'Go to file…',
    load: async () => {
      let root = Paper.folder;
      if (!root) root = (await Paper.request('listDir', { path: '', file: Paper.file.path })).path;
      const r = await Paper.request('listFiles', { root });
      if (r.truncated) Paper.notify('quick open: showing the first ' + r.files.length + ' files');
      return r.files.map((rel) => {
        const i = rel.lastIndexOf('/');
        const abs = root.replace(/\/$/, '') + '/' + rel;
        return {
          title: rel.slice(i + 1), note: i >= 0 ? rel.slice(0, i) : '', match: rel,
          current: abs === Paper.file.path, run: () => openPath(abs),
        };
      });
    },
  });
})();
