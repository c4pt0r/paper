// Sidebar: the files of the folder opened in this window (open a folder with
// ⌘⇧O / "Open Folder…" / `paper <dir>`). Hidden when no folder is open; ⌘B
// hides / shows it. Click a file to open it here (a new window when there
// are unsaved changes, or with ⌘-click, Ctrl-click on Linux), click a folder to expand it.
(() => {
  const { cm } = Paper;
  const el = document.getElementById('sidebar');
  const cache = new Map();   // dir -> [{ name, dir }]
  const expanded = new Set();
  let hidden = false;

  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const visible = () => !!Paper.folder && !hidden;
  const inside = (p) => p && Paper.folder && p.startsWith(Paper.folder + '/');

  async function load(dir) {
    const r = await Paper.request('listDir', { path: dir });
    cache.set(dir, r.entries || []);
  }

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

  function render() {
    document.documentElement.classList.toggle('sidebar', visible());
    cm.refresh();
    if (!visible()) { el.innerHTML = ''; return; }
    const rows = [];
    const walk = (dir, depth) => {
      for (const e of cache.get(dir) || []) {
        const p = dir + '/' + e.name;
        const cls = 'sb-row' + (e.dir ? ' dir' : '') + (p === Paper.file.path ? ' current' : '');
        rows.push(`<div class="${cls}" data-path="${esc(p)}"${e.dir ? ' data-dir="1"' : ''} title="${esc(p)}"` +
          ` style="padding-left:${12 + depth * 14}px"><span class="sb-twisty">${e.dir ? (expanded.has(p) ? '▾' : '▸') : ''}</span>${esc(e.name)}</div>`);
        if (e.dir && expanded.has(p)) walk(p, depth + 1);
      }
    };
    walk(Paper.folder, 0);
    el.innerHTML = `<div class="sb-head" title="${esc(Paper.folder)}">${esc(Paper.folder.split('/').pop() || '/')}</div>` + rows.join('');
    const cur = el.querySelector('.current');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  }

  async function refresh() {
    if (!Paper.folder) return render();
    await Promise.all([Paper.folder, ...expanded].map((d) => load(d).catch(() => cache.delete(d))));
    render();
  }

  /** Open a file from the folder: here when the document is clean, else in a new window. */
  function openPath(path, newWindow = false) {
    if (path === Paper.file.path) return cm.focus();
    if (newWindow || Paper.isDirty()) Host.post({ type: 'openPath', path });
    else Host.post({ type: 'open', path });
  }
  Paper.openFromFolder = openPath;

  el.addEventListener('click', async (e) => {
    const row = e.target.closest('.sb-row');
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

  Paper.on('folder', async () => {
    cache.clear();
    expanded.clear();
    hidden = false;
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
