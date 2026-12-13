
(async () => {
  const out = (window.__out = []);
  const ok = (cond, name) => out.push((cond ? 'PASS ' : 'FAIL ') + name);
  const posts = [];
  // fake host filesystem for listDir / listFiles requests
  const fakeFS = {
    '/r': [{ name: 'src', dir: true }, { name: 'README.md', dir: false }],
    '/r/src': [{ name: 'lib.rs', dir: false }, { name: 'main.rs', dir: false }],
  };
  Host.post = (m) => {
    posts.push(m);
    if (m.type === 'listDir') setTimeout(() => paper.reply(m.id, true, { path: m.path || '/r', entries: fakeFS[m.path || '/r'] || [] }));
    if (m.type === 'listSwaps') setTimeout(() => paper.reply(m.id, true, { swaps: [
      { swap: '/h/swap/%tmp%x%notes.md.swp', path: '/tmp/x/notes.md', time: Date.now() - 3 * 60000, pid: 11, inUse: false, mine: false, lines: 12 },
      { swap: '/h/swap/untitled-1.swp', path: '', time: Date.now() - 3 * 86400000, pid: 12, inUse: false, mine: false, lines: 1 },
      { swap: '/h/swap/%tmp%x%b.txt.swp', path: '/tmp/x/b.txt', time: Date.now(), pid: 13, inUse: true, mine: false, lines: 2 },
    ] }));
    if (m.type === 'imageData') setTimeout(() => (m.path.endsWith('/ok.png')
      ? paper.reply(m.id, true, { url: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' })
      : paper.reply(m.id, false, 'no such image')));
    if (m.type === 'export') setTimeout(() => paper.reply(m.id, true, window.__cancelExport ? { cancelled: true } : { files: ['/tmp/x/out.' + m.format] }));
    if (m.type === 'listFiles') setTimeout(() => paper.reply(m.id, true, { root: m.root, files: ['README.md', 'src/lib.rs', 'src/main.rs'], truncated: false }));
    if (m.type === 'fileOp') setTimeout(() => {
      const split = (p) => [p.slice(0, p.lastIndexOf('/')), p.slice(p.lastIndexOf('/') + 1)];
      const [dir, name] = split(m.path);
      const list = fakeFS[dir] || (fakeFS[dir] = []);
      if (m.op === 'newFile' || m.op === 'newFolder') {
        if (list.some((e) => e.name === name)) return paper.reply(m.id, false, `"${name}" already exists`);
        list.push({ name, dir: m.op === 'newFolder' });
        if (m.op === 'newFolder') fakeFS[m.path] = [];
        return paper.reply(m.id, true, { path: m.path });
      }
      const i = list.findIndex((e) => e.name === name);
      if (m.op === 'trash') { list.splice(i, 1); return paper.reply(m.id, true, { path: m.path }); }
      if (m.op === 'rename') {
        const [, to] = split(m.to);
        list[i] = { ...list[i], name: to };
        if (fakeFS[m.path]) { fakeFS[m.to] = fakeFS[m.path]; delete fakeFS[m.path]; }
        return paper.reply(m.id, true, { path: m.to });
      }
    });
  };
  const pal = document.getElementById('palette');
  const input = pal.querySelector('input');
  const key = (k, o = {}) => input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...o }));
  const type = (t) => { input.value = t; input.dispatchEvent(new Event('input')); };
  const rows = () => [...pal.querySelectorAll('.row')];
  const label = (r) => r.querySelector('.label').textContent;

  paper.init({ settings: { fontSize: 15 }, shortcuts: { save: '⌘S', lineNumbers: '⇧⌘L', toggleTheme: '⇧⌘D' } });

  // open + list
  Paper.command('palette');
  ok(!pal.hidden, 'palette opens');
  ok(rows().length >= 15, 'lists commands (' + rows().length + ')');
  ok(rows().some((r) => label(r).startsWith('Markdown Preview')), 'preview offered for any file (untitled here)');
  const lnRow = rows().find((r) => label(r) === 'Line Numbers');
  ok(lnRow && lnRow.querySelector('.state').textContent === 'off', 'line numbers state off');
  ok(lnRow && lnRow.querySelector('.keys').textContent === '⇧⌘L', 'shortcut label shown');

  // fuzzy filter + toggle
  type('lnum');
  ok(label(rows()[0]) === 'Line Numbers', 'fuzzy "lnum" -> Line Numbers (got ' + label(rows()[0]) + ')');
  key('Enter');
  ok(pal.hidden && Paper.settings.lineNumbers === true, 'Enter toggles line numbers on, closes');
  ok(posts.some((m) => m.type === 'setting' && m.key === 'lineNumbers' && m.value === true), 'setting posted to host');

  // choices level: appearance (the theme setting)
  Paper.command('palette'); type('appearance'); key('Enter');
  ok(!pal.hidden && rows().length === 3, 'Appearance opens 3 choices');
  ok(rows()[0].querySelector('.mark').textContent === '●', 'current choice marked');
  key('ArrowDown');
  ok(label(pal.querySelector('.row.sel')) === 'Light', 'ArrowDown moves inside a choices level');
  key('ArrowDown'); key('ArrowUp');
  ok(label(pal.querySelector('.row.sel')) === 'Light', 'ArrowUp moves back');
  type('dark'); key('Enter');
  ok(Paper.settings.theme === 'dark' && document.documentElement.dataset.theme === 'dark', 'theme -> dark applied');

  // menu "theme" command (choices-only) opens level directly; Esc goes back, Esc closes
  Paper.command('theme');
  ok(!pal.hidden && rows().length === 3, 'choices-only command opens its list');
  key('Escape'); ok(!pal.hidden && rows().length >= 15, 'Esc in level -> back to top');
  key('Escape'); ok(pal.hidden, 'Esc at top closes');

  // colour themes: lightTheme / darkTheme -> data-palette for the mode in effect
  {
    const root = document.documentElement;
    const bg = () => getComputedStyle(document.body).backgroundColor;
    ok(Paper.settings.theme === 'dark' && !root.dataset.palette && bg() === 'rgb(0, 0, 0)', 'default dark: Black, no palette');
    Paper.command('palette'); type('color theme'); key('Enter');
    ok(!pal.hidden && rows().length === 8, 'Color Theme lists 8 themes (got ' + rows().length + ')');
    ok(label(pal.querySelector('.row.sel')) === 'Black', 'starts on the current one');
    type('midnight');
    ok(root.dataset.palette === 'midnight' && bg() === 'rgb(15, 23, 36)', 'moving onto Midnight previews it (' + bg() + ')');
    key('Escape');
    ok(!root.dataset.palette && Paper.settings.darkTheme === 'black', 'Esc reverts the preview');
    key('Escape');
    Paper.command('colorTheme'); type('midnight'); key('Enter');
    ok(pal.hidden && Paper.settings.darkTheme === 'midnight' && root.dataset.palette === 'midnight', 'choose Midnight');
    ok(posts.some((m) => m.type === 'setting' && m.key === 'darkTheme' && m.value === 'midnight'), 'darkTheme posted to host');
    Paper.command('colorTheme'); type('sepia');
    ok(root.dataset.theme === 'light' && root.dataset.palette === 'sepia', 'previewing a light theme from dark mode shows it light');
    key('Enter');
    ok(Paper.settings.lightTheme === 'sepia' && Paper.settings.theme === 'light' && root.dataset.palette === 'sepia',
      'choosing a light theme in dark mode switches to light');
    Paper.command('toggleTheme');
    ok(root.dataset.theme === 'dark' && root.dataset.palette === 'midnight', 'toggle -> dark keeps its own theme');
    Paper.command('toggleTheme');
    ok(root.dataset.palette === 'sepia', 'and back to sepia');
    Paper.set('lightTheme', 'nosuch');
    ok(!root.dataset.palette && root.dataset.theme === 'light', 'unknown theme name -> the default');
    Paper.set('lightTheme', 'white'); Paper.set('darkTheme', 'black'); Paper.set('theme', 'dark');
  }

  // font size
  Paper.command('palette'); type('font size'); key('Enter'); type('20'); key('Enter');
  ok(Paper.settings.fontSize === 20 && document.documentElement.style.getPropertyValue('--fs') === '20px', 'font size 20 applied');

  // navigation with ctrl-n / arrows
  Paper.command('palette'); const first = label(pal.querySelector('.row.sel')); key('n', { ctrlKey: true });
  ok(label(pal.querySelector('.row.sel')) !== first, 'Ctrl-N moves selection'); key('Escape');

  // markdown: preview appears and works
  paper.load('# Hi\n\ntext', '/tmp/x/a.md');
  Paper.command('palette'); type('markdown');
  ok(rows().length && label(rows()[0]).startsWith('Markdown Preview'), 'preview listed for .md');
  key('Enter'); type('side'); key('Enter');
  ok(document.documentElement.classList.contains('split') && document.querySelector('#md h1').textContent === 'Hi', 'side-by-side preview renders');
  Paper.command('previewSplit');
  ok(!document.documentElement.classList.contains('split'), 'previewSplit toggles off');
  paper.load('# Plain\n\n*text*', '/tmp/x/notes.txt');
  Paper.command('previewSplit');
  ok(document.documentElement.classList.contains('split') && document.querySelector('#md h1') && document.querySelector('#md h1').textContent === 'Plain',
     'a .txt file renders as markdown');
  paper.load('## Other', '/tmp/x/data.log');
  await new Promise((r) => setTimeout(r, 200));
  ok(document.documentElement.classList.contains('split') && document.querySelector('#md h2') && document.querySelector('#md h2').textContent === 'Other',
     'switching to another non-.md file keeps the preview and re-renders');
  Paper.command('previewSplit');
  paper.load('# Hi\n\ntext', '/tmp/x/a.md');   // the document the next tests expect

  // host commands + save flow
  posts.length = 0;
  Paper.command('palette'); type('new window'); key('Enter');
  ok(posts.some((m) => m.type === 'command' && m.name === 'new'), 'New Window -> host command');
  Paper.cm.replaceRange('more', { line: 2, ch: 4 });
  ok(Paper.isDirty(), 'edit makes dirty');
  Paper.command('save');
  const sv = posts.find((m) => m.type === 'save');
  ok(sv && sv.text.endsWith('textmore'), 'save posts text');
  paper.saved('/tmp/x/a.md');
  ok(!Paper.isDirty(), 'saved -> clean');

  // ex commands still wired
  CodeMirror.Vim.handleEx(Paper.cm, 'set nonu');
  ok(Paper.settings.lineNumbers === false, ':set nonu');
  CodeMirror.Vim.handleEx(Paper.cm, 'syntax on');
  ok(Paper.settings.syntax === true && Paper.cm.getOption('mode') === 'gfm', ':syntax on -> gfm for .md');

  // XSS: markdown html is sanitized
  const md = document.createElement('div');
  renderMarkdown(md, '<img src=x onerror="window.pwned=1"><script>window.pwned=1</script>', '');
  ok(!md.innerHTML.includes('onerror') && !md.querySelector('script'), 'markdown sanitized');

  // ---- vim on / off -------------------------------------------------------------
  posts.length = 0;
  paper.load('alpha beta\nbeta gamma\nbeta', '/tmp/x/v.txt');
  ok(Paper.cm.getOption('keyMap') === 'vim' && Paper.inputMode() === 'normal', 'vim on by default, normal mode');
  Paper.command('palette'); type('vim mode');
  ok(rows()[0] && label(rows()[0]) === 'Vim Mode' && rows()[0].querySelector('.state').textContent === 'on', 'Vim Mode row shows on');
  key('Enter');
  ok(Paper.settings.vim === false && Paper.cm.getOption('keyMap') === 'default', 'toggle -> plain keymap');
  ok(Paper.inputMode() === 'insert', 'vim off -> input mode is insert');
  ok(posts.some((m) => m.type === 'mode' && m.mode === 'insert'), 'host told: insert (no ASCII switching)');
  ok(posts.some((m) => m.type === 'setting' && m.key === 'vim' && m.value === false), 'vim setting saved');
  ok(document.getElementById('mode').textContent === '', 'no vim mode indicator');
  // plain search
  Paper.cm.setCursor({ line: 0, ch: 0 });
  Paper.command('find');
  const dlg = document.querySelector('.CodeMirror-dialog input');
  ok(!!dlg, 'plain find prompt opens');
  dlg.value = 'BETA';
  dlg.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 13, bubbles: true }));
  ok(Paper.cm.getSelection() === 'beta' && Paper.cm.getCursor('from').line === 0, 'finds first match (case-insensitive)');
  ok(document.getElementById('count').textContent === '1/3', 'counter 1/3 (got ' + document.getElementById('count').textContent + ')');
  ok(document.querySelector('.cm-searching'), 'matches highlighted');
  Paper.command('findNext'); Paper.command('findNext');
  ok(Paper.cm.getCursor('from').line === 2 && document.getElementById('count').textContent === '3/3', 'find next x2 -> 3/3');
  Paper.command('findNext');
  ok(Paper.cm.getCursor('from').line === 0, 'wraps around');
  Paper.command('findPrev');
  ok(Paper.cm.getCursor('from').line === 2, 'find previous wraps back');
  Paper.command('clearSearch');
  ok(!document.querySelector('.cm-searching') && document.getElementById('count').textContent === '', 'clear search');
  // back on
  posts.length = 0;
  Paper.command('vim');
  ok(Paper.settings.vim === true && Paper.cm.getOption('keyMap') === 'vim' && Paper.inputMode() === 'normal', 'toggle back -> vim normal mode');
  ok(posts.some((m) => m.type === 'mode' && m.mode === 'normal'), 'host told: normal');
  paper.setting('vim', false);
  ok(Paper.cm.getOption('keyMap') === 'default', 'vim setting from settings.json applies');
  paper.setting('vim', true);

  // ---- folder sidebar + quick open --------------------------------------------------
  {
    const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
    const sb = () => document.getElementById('sidebar');
    const sbRows = () => [...sb().querySelectorAll('.sb-row')].map((r) => r.textContent.replace(/^[▸▾]/, ''));
    const html = document.documentElement;
    paper.load('fn main() {}', '/r/src/main.rs');
    await settle();
    ok(!html.classList.contains('sidebar'), 'no folder -> no sidebar');
    posts.length = 0;
    Paper.command('sidebar');
    ok(posts.some((m) => m.type === 'command' && m.name === 'openFolder'), 'Toggle Sidebar without a folder -> Open Folder');
    paper.setFolder('/r'); await settle();
    ok(html.classList.contains('sidebar'), 'folder opened -> sidebar shown');
    ok(sbRows().join('|') === 'src|lib.rs|main.rs|README.md', 'tree, current file revealed (got ' + sbRows().join('|') + ')');
    ok(sb().querySelector('.current') && sb().querySelector('.current').textContent.endsWith('main.rs'), 'current file highlighted');
    ok(Math.round(Paper.cm.getWrapperElement().getBoundingClientRect().left) === 230, 'editor starts after the sidebar');
    // click a file while clean -> open here; while dirty -> new window
    posts.length = 0;
    [...sb().querySelectorAll('.sb-row')].find((r) => r.textContent.endsWith('README.md')).click();
    ok(posts.some((m) => m.type === 'open' && m.path === '/r/README.md'), 'click file (clean) -> open in this window');
    Paper.cm.replaceRange('x', { line: 0, ch: 0 });
    posts.length = 0;
    [...sb().querySelectorAll('.sb-row')].find((r) => r.textContent.endsWith('lib.rs')).click();
    ok(posts.some((m) => m.type === 'openPath' && m.path === '/r/src/lib.rs'), 'click file (dirty) -> new window');
    // collapse folder
    [...sb().querySelectorAll('.sb-row')].find((r) => r.dataset.dir).click(); await settle();
    ok(sbRows().join('|') === 'src|README.md', 'click folder collapses it');
    // ⌘B hides / shows
    Paper.command('sidebar');
    ok(!html.classList.contains('sidebar') && Math.round(Paper.cm.getWrapperElement().getBoundingClientRect().left) === 0, '⌘B hides, editor full width');
    Paper.command('sidebar'); await settle();
    ok(html.classList.contains('sidebar'), '⌘B shows again');
    // quick open
    posts.length = 0;
    Paper.command('quickOpen');
    ok(!pal.hidden && pal.querySelector('.empty') && pal.querySelector('.empty').textContent === 'loading…', 'quick open: loading');
    await settle();
    ok(rows().length === 3 && posts.some((m) => m.type === 'listFiles' && m.root === '/r'), 'quick open lists the folder files');
    type('lib');
    ok(label(rows()[0]) === 'lib.rs' && rows()[0].querySelector('.state').textContent === 'src', 'fuzzy: lib -> src/lib.rs');
    type('srmain');
    ok(label(rows()[0]) === 'main.rs', 'path fuzzy: srmain -> src/main.rs');
    Paper.cm.setValue('fn main() {}'); Paper.markClean();
    posts.length = 0;
    type('readme'); key('Enter');
    ok(pal.hidden && posts.some((m) => m.type === 'open' && m.path === '/r/README.md'), 'Enter opens the file');
    // the host watches the folder and the expanded directories
    const lastWatch = () => posts.filter((m) => m.type === 'watchDirs').pop();
    posts.length = 0;
    paper.setFolder('/r'); await settle();   // reveals the current file: src expanded
    ok(lastWatch() && lastWatch().paths.join('|') === '/r|/r/src', 'watchDirs: the folder + expanded dirs (' + (lastWatch() && lastWatch().paths.join('|')) + ')');
    // a file appears elsewhere (another app, iCloud): dirChanged re-lists that dir
    fakeFS['/r/src'].push({ name: 'synced.rs', dir: false });
    paper.dirChanged('/r/src'); await settle();
    ok(sbRows().includes('synced.rs'), 'dirChanged -> new file shown');
    // context menu on a file
    const menu = document.getElementById('sb-menu');
    const items = () => [...menu.querySelectorAll('.item')].map((i) => i.textContent);
    const ctx = (row) => { row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 80 })); };
    const RV = Paper.platform === 'mac' ? 'Reveal in Finder' : 'Show in File Manager';
    const rowOf = (name) => [...sb().querySelectorAll('.sb-row')].find((r) => r.textContent.replace(/^[▸▾]/, '') === name);
    ctx(rowOf('lib.rs'));
    ok(!menu.hidden && items().join('|') === 'Open|Open in New Window|New File…|New Folder…|Rename…|Move to Trash|' + RV + '|Copy Path',
       'file context menu (' + items().join('|') + ')');
    ok(rowOf('lib.rs').classList.contains('target'), 'right-clicked row marked');
    const pick = (t) => [...menu.querySelectorAll('.item')].find((i) => i.textContent === t).click();
    posts.length = 0;
    pick('Copy Path');
    ok(menu.hidden && posts.some((m) => m.type === 'copyText' && m.text === '/r/src/lib.rs'), 'Copy Path -> copyText');
    ctx(rowOf('lib.rs')); pick(RV);
    ok(posts.some((m) => m.type === 'reveal' && m.path === '/r/src/lib.rs'), 'Reveal -> reveal');
    // empty area: the folder itself, no rename / trash
    sb().dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 400 }));
    ok(items().join('|') === 'New File…|New Folder…|' + RV + '|Copy Path|Refresh', 'empty-area menu (' + items().join('|') + ')');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    ok(menu.hidden, 'Esc closes the menu');
    // New File… in a folder: inline field, Enter creates and opens it
    ctx(rowOf('src')); pick('New File…'); await settle();
    let field = sb().querySelector('.sb-input');
    ok(field && document.activeElement === field && field.closest('.sb-row').style.paddingLeft === '26px', 'New File: inline field inside src');
    posts.length = 0;
    field.value = 'new.md';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle();
    ok(posts.some((m) => m.type === 'fileOp' && m.op === 'newFile' && m.path === '/r/src/new.md'), 'Enter -> fileOp newFile');
    ok(sbRows().includes('new.md') && !sb().querySelector('.sb-input'), 'new file listed, field gone');
    ok(posts.some((m) => m.type === 'open' && m.path === '/r/src/new.md'), 'new file opened (clean document)');
    // a name that exists: the host's error is shown
    ctx(rowOf('src')); pick('New File…'); await settle();
    field = sb().querySelector('.sb-input'); field.value = 'lib.rs';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle();
    ok(/already exists/.test(document.body.textContent), 'existing name -> error shown (' + [...document.querySelectorAll('.CodeMirror-notification')].map((n) => n.textContent).join(' / ') + ')');
    // Escape cancels
    ctx(rowOf('src')); pick('New Folder…'); await settle();
    posts.length = 0;
    sb().querySelector('.sb-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await settle();
    ok(!sb().querySelector('.sb-input') && !posts.some((m) => m.type === 'fileOp'), 'Esc cancels the field');
    // a host refresh while the field is open doesn't destroy it
    ctx(rowOf('src')); pick('New Folder…'); await settle();
    field = sb().querySelector('.sb-input'); field.value = 'do';
    paper.dirChanged('/r/src'); await settle();
    ok(sb().querySelector('.sb-input') === field && field.value === 'do', 'dirChanged keeps the open field');
    field.value = 'docs';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle();
    ok(sbRows().includes('docs') && lastWatch().paths.includes('/r/src/docs'), 'new folder listed, expanded and watched');
    // Rename…: field prefilled, stem selected
    ctx(rowOf('synced.rs')); pick('Rename…'); await settle();
    field = sb().querySelector('.sb-input');
    ok(field.value === 'synced.rs' && field.selectionStart === 0 && field.selectionEnd === 6, 'rename: name prefilled, stem selected');
    posts.length = 0;
    field.value = 'moved.rs';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await settle();
    ok(posts.some((m) => m.type === 'fileOp' && m.op === 'rename' && m.path === '/r/src/synced.rs' && m.to === '/r/src/moved.rs'), 'rename -> fileOp rename');
    ok(sbRows().includes('moved.rs') && !sbRows().includes('synced.rs'), 'renamed in the tree');
    // Move to Trash
    ctx(rowOf('moved.rs')); pick('Move to Trash'); await settle();
    ok(posts.some((m) => m.type === 'fileOp' && m.op === 'trash' && m.path === '/r/src/moved.rs') && !sbRows().includes('moved.rs'), 'trash -> gone');
    // palette: New File in Folder… only with a folder
    ok(Paper.info.newFile.when(), 'New File in Folder… offered with a folder');
    // without a folder: root from the host (git root / file folder)
    posts.length = 0;
    paper.setFolder(''); await settle();
    ok(lastWatch() && lastWatch().paths.length === 0, 'folder closed -> nothing watched');
    ok(!Paper.info.newFile.when(), 'New File in Folder… hidden without a folder');
    ok(!html.classList.contains('sidebar'), 'folder closed -> sidebar gone');
    posts.length = 0;
    Paper.command('quickOpen'); await settle();
    ok(posts.some((m) => m.type === 'listDir' && m.path === '' && m.file === '/r/src/main.rs') && rows().length === 3, 'no folder: quick open asks the host for a root');
    key('Escape');
  }

  // ---- ⌘A select all -----------------------------------------------------------
  {
    // close prompts earlier tests left open (Esc closes a CodeMirror dialog)
    document.querySelectorAll('.CodeMirror-dialog input').forEach((i) =>
      i.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 27, bubbles: true })));
    ok(!document.querySelector('.CodeMirror-dialog input'), 'no prompt open');
    while (!pal.hidden) key('Escape');   // and the palette
    paper.load('one\ntwo\nthree', '/tmp/x/a.txt');
    ok(Paper.inputMode() === 'normal', 'vim normal mode');
    Paper.command('selectAll');
    await new Promise((r) => setTimeout(r, 0));
    ok(Paper.cm.getSelection() === 'one\ntwo\nthree', '⌘A in normal mode selects everything (sel=' + JSON.stringify(Paper.cm.getSelection()) +
      ' active=' + (document.activeElement && document.activeElement.tagName + '.' + document.activeElement.className) +
      ' palette=' + !pal.hidden + ' insert=' + Paper.inputMode() + ')');
    ok(Paper.inVisual(), 'vim shows it as a visual selection');
    CodeMirror.Vim.handleKey(Paper.cm, 'd', 'user');
    ok(Paper.cm.getValue() === '' && !Paper.inVisual(), '…and d deletes it');
    paper.load('abc def', '/tmp/x/a.txt');
    Paper.command('palette'); type('some text');
    Paper.command('selectAll');
    const inp = pal.querySelector('input');
    ok(inp.selectionStart === 0 && inp.selectionEnd === 9 && Paper.cm.getSelection() === '', '⌘A in the palette selects its input only');
    key('Escape');
    Paper.command('vim');   // off
    Paper.command('selectAll');
    ok(Paper.cm.getSelection() === 'abc def', '⌘A with vim off');
    Paper.command('vim');   // back on
  }

  // ---- text width -----------------------------------------------------------------
  {
    paper.load('x', '/tmp/x/w.txt');
    paper.setting('fontSize', 12);   // 72 columns must fit the small test viewport
    // measure after layout has settled (two frames), not mid-change
    // (headless Chrome's virtual time may not run frames: then a timer)
    const settle = () => new Promise((r) => {
      let done = false;
      const go = () => { if (!done) { done = true; r(); } };
      requestAnimationFrame(() => requestAnimationFrame(go));
      setTimeout(go, 100);
    });
    await settle();
    const lineLeft = () => Math.round(document.querySelector('.CodeMirror-line').getBoundingClientRect().left
      + parseFloat(getComputedStyle(document.querySelector('.CodeMirror-line')).paddingLeft));
    const centered = lineLeft();
    ok(centered > 60, 'centered: text starts well inside (x=' + centered + ')');
    Paper.command('palette'); type('text width'); key('Enter');
    ok(rows().length === 2 && pal.querySelector('.row.sel .label').textContent.startsWith('Centered'), 'Text Width list opens on Centered');
    key('ArrowDown');
    await settle();
    ok(document.documentElement.classList.contains('fill') && lineLeft() < centered, 'preview: fill moves text to the left');
    key('Escape');
    ok(!document.documentElement.classList.contains('fill'), 'Esc reverts to centered');
    key('Escape');
    posts.length = 0;
    Paper.command('textWidth'); key('ArrowDown'); key('Enter');
    await settle();
    ok(Paper.settings.textWidth === 'fill' && lineLeft() === 28, 'fill: 28px margin (x=' + lineLeft() + ')');
    ok(posts.some((m) => m.type === 'setting' && m.key === 'textWidth' && m.value === 'fill'), 'textWidth saved');
    Paper.command('toggleTextWidth');
    await settle();
    ok(Paper.settings.textWidth === 'center' && lineLeft() === centered, 'toggle back to centered');
    Paper.command('textWidthFill');
    await settle();
    ok(Paper.settings.textWidth === 'fill' && lineLeft() === 28, 'View menu: Fill Window');
    Paper.command('textWidthCenter');
    await settle();
    ok(Paper.settings.textWidth === 'center' && lineLeft() === centered, 'View menu: Centered');
  }

  // ---- font picker --------------------------------------------------------------
  const fontVar = () => document.documentElement.style.getPropertyValue('--font-family');
  paper.init({ settings: {}, shortcuts: {}, extensions: {}, fonts: [
    { name: 'Helvetica', mono: false }, { name: 'Menlo', mono: true }, { name: 'Courier New', mono: true },
  ] });
  ok(fontVar() === '', 'default font: no override');
  Paper.command('palette'); type('font'); 
  ok(rows().some((r) => label(r).startsWith('Font') && r.querySelector('.state').textContent === 'default'), 'Font row shows "default"');
  type('Settings Font'); key('Enter');
  const fl = rows().map(label);
  ok(fl[0].startsWith('Default') && fl[1] === 'Courier New' && fl[2] === 'Menlo' && fl[3] === 'Helvetica', 'default, then mono A–Z, then others (got ' + fl.join(' | ') + ')');
  ok(rows()[2].querySelector('.label').style.fontFamily.includes('Menlo'), 'label drawn in its own font');
  ok(rows()[1].querySelector('.state').textContent === 'mono', 'mono fonts marked');
  posts.length = 0;
  key('ArrowDown');   // -> Courier New (preview)
  ok(fontVar().startsWith('"Courier New"'), 'moving the selection previews the font (got ' + fontVar() + ')');
  ok(!posts.some((m) => m.type === 'setting'), 'preview is not saved');
  key('Escape');      // back to top level: revert
  ok(fontVar() === '', 'Esc reverts the preview');
  key('Escape');
  Paper.command('fontFamily'); type('menlo'); key('Enter');
  ok(Paper.settings.fontFamily === 'Menlo' && fontVar().startsWith('"Menlo"'), 'Enter applies Menlo');
  ok(posts.some((m) => m.type === 'setting' && m.key === 'fontFamily' && m.value === 'Menlo'), 'fontFamily saved via host');
  Paper.command('fontFamily');
  ok(label(pal.querySelector('.row.sel')) === 'Menlo' && pal.querySelector('.row.sel .mark').textContent === '●', 'list opens on the current font');
  key('Escape'); key('Escape');
  ok(fontVar().startsWith('"Menlo"'), 'opening and leaving keeps the saved font');
  paper.setting('fontFamily', '');
  ok(fontVar() === '', 'setting from another window / settings.json applies');
  posts.length = 0;
  Paper.command('palette'); type('edit settings'); key('Enter');
  ok(posts.some((m) => m.type === 'command' && m.name === 'editSettings'), 'Edit Settings File -> host');

  // ---- extensions: plugins, AI templates ----------------------------------------
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const runs = () => posts.filter((m) => m.type === 'runPlugin');
  const lastRun = () => runs()[runs().length - 1];
  const status = () => document.getElementById('status').textContent;
  const ext = {
    plugins: [
      { id: 'ai', title: 'AI', role: 'ai', hidden: true, input: 'selection', output: 'insertAfter', options: [] },
      { id: 'sort-lines', title: 'Sort Lines', input: 'selection', output: 'replace', options: [] },
      { id: 'wc', title: 'Word Count', input: 'document', output: 'notify', options: [] },
      { id: 'case', title: 'Case', input: 'selection', output: 'insertAfter',
        options: [{ title: 'Upper', output: 'replace' }, { title: 'Lower' }] },
    ],
    templates: [
      { id: 'translate-zh', title: 'Translate → 中文', prompt: 'Translate the text into Simplified Chinese.' },
      { id: 'summarize', title: 'Summarize', prompt: 'Summarize {{file}}.' },
      { id: 'fix', title: 'Fix Grammar', prompt: 'Fix grammar.', output: 'replace' },
    ],
  };
  posts.length = 0;
  paper.setExtensions(ext);
  paper.load('first line\nHello world, this is a test.\nlast line', '/tmp/x/p.md');

  Paper.command('palette');
  ok(label(rows()[0]).startsWith('Ask AI'), 'Ask AI first in palette (got ' + label(rows()[0]) + ')');
  ok(!rows().some((r) => label(r) === 'AI'), 'AI engine plugin itself hidden');
  ok(!rows().some((r) => r.querySelector('.group') && r.querySelector('.group').textContent === 'Workflows'), 'no Workflows group');
  key('Escape');

  // template on a mid-line selection, user keeps typing elsewhere
  Paper.cm.setSelection({ line: 1, ch: 0 }, { line: 1, ch: 11 });
  Paper.command('palette'); type('中文'); key('Enter');
  let rp = lastRun();
  ok(rp && rp.plugin === 'ai' && rp.prompt === 'Translate the text into Simplified Chinese.' && rp.input === 'Hello world',
     'template -> ai plugin with its prompt + selection');
  ok(/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Translate → 中文$/.test(status()), 'spinner + title (got ' + status() + ')');
  const sp = document.querySelector('.CodeMirror .ext-spinner');
  ok(sp && /^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏] Translate → 中文$/.test(sp.textContent), 'inline spinner in the text (got ' + (sp && sp.textContent) + ')');
  ok(sp && sp.closest('.CodeMirror-line') && sp.closest('.CodeMirror-line').textContent.startsWith('Hello world, this is a test.'),
     'inline spinner sits at the end of the selected line');
  ok(document.documentElement.classList.contains('ext-busy'), 'busy pointer on');
  Paper.cm.replaceRange('!', { line: 2, ch: 9 });
  paper.pluginResult(rp.id, true, '你好世界\n'); await tick();
  ok(Paper.cm.getValue() === 'first line\nHello world, this is a test.\n你好世界\nlast line!', 'result on the next line');
  ok(status() === '', 'status cleared');
  ok(!document.querySelector('.ext-spinner') && !document.documentElement.classList.contains('ext-busy'), 'inline spinner + busy pointer removed');

  // {{file}} + Ask AI free text
  Paper.cm.setCursor({ line: 0, ch: 0 });
  Paper.command('ai:summarize');
  ok(lastRun().prompt === 'Summarize p.md.' && lastRun().input === 'first line', '{{file}} filled, current line as input');
  paper.pluginResult(lastRun().id, true, 'S'); await tick();
  Paper.command('palette'); type('ask'); key('Enter');
  ok(!pal.hidden && pal.querySelector('input').placeholder.startsWith('Ask AI'), 'Ask AI opens free-text level');
  type('make it rhyme');
  ok(rows().length === 1 && label(rows()[0]) === 'Ask AI: make it rhyme', 'typed text becomes the row');
  key('Enter');
  ok(lastRun().prompt === 'make it rhyme', 'free-text instruction sent');
  paper.pluginResult(lastRun().id, true, 'R'); await tick();

  // Ask AI with nothing selected: write from the instruction alone
  paper.load('Title\n\nend', '/tmp/x/s.md');
  Paper.cm.setCursor({ line: 1, ch: 0 });   // empty line
  posts.length = 0;
  Paper.command('ai:ask'); type('写一段科幻小说'); key('Enter');
  ok(lastRun() && lastRun().input === '' && lastRun().prompt === '写一段科幻小说', 'no selection: empty input, instruction only');
  paper.pluginResult(lastRun().id, true, '星舰在黎明前起飞。\n'); await tick();
  ok(Paper.cm.getValue() === 'Title\n星舰在黎明前起飞。\nend', 'written on the empty line (got ' + JSON.stringify(Paper.cm.getValue()) + ')');
  Paper.cm.setCursor({ line: 0, ch: 2 });   // non-empty line, no selection
  Paper.command('ai:ask'); type('add a subtitle'); key('Enter');
  ok(lastRun().input === '', 'cursor on text, no selection: still no input');
  paper.pluginResult(lastRun().id, true, 'Sub'); await tick();
  ok(Paper.cm.getValue() === 'Title\nSub\n星舰在黎明前起飞。\nend', 'written on a new line below');
  CodeMirror.Vim.handleEx(Paper.cm, 'ai a haiku');
  ok(lastRun().input === '' && lastRun().prompt === 'a haiku', ':ai <instruction> without a range writes from scratch');
  paper.pluginResult(lastRun().id, true, 'H'); await tick();
  ok(Paper.cm.getValue().includes('\nH\n') || Paper.cm.getValue().endsWith('\nH'), ':ai result inserted');
  Paper.cm.setCursor({ line: Paper.cm.getValue().split('\n').indexOf('Sub'), ch: 0 });
  Paper.command('ai:summarize');
  ok(lastRun().input === 'Sub', 'templates still use the current line (got ' + JSON.stringify(lastRun().input) + ')');
  paper.pluginResult(lastRun().id, true, 'S'); await tick();

  // replace-mode template
  paper.load('teh cat', '/tmp/x/a.txt');
  Paper.cm.setSelection({ line: 0, ch: 0 }, { line: 0, ch: 7 });
  Paper.command('ai:fix'); paper.pluginResult(lastRun().id, true, 'the cat'); await tick();
  ok(Paper.cm.getValue() === 'the cat', 'template output: replace');

  // plugin options with per-option output
  paper.load('Hi', '/tmp/x/a.txt');
  Paper.cm.setSelection({ line: 0, ch: 0 }, { line: 0, ch: 2 });
  Paper.command('plugin:case'); key('Enter');   // first option: Upper (replace)
  ok(lastRun().plugin === 'case' && lastRun().option === 0, 'plugin option index sent');
  paper.pluginResult(lastRun().id, true, 'HI'); await tick();
  ok(Paper.cm.getValue() === 'HI', 'per-option output override (replace)');

  // :ai on a line range, with a template id
  paper.load('one\ntwo\nthree', '/tmp/x/a.md');
  posts.length = 0;
  CodeMirror.Vim.handleEx(Paper.cm, '2,3ai summarize');
  ok(lastRun() && lastRun().input === 'two\nthree' && lastRun().prompt === 'Summarize a.md.', ':2,3ai <template>');
  paper.pluginResult(lastRun().id, true, 'sum'); await tick();
  ok(Paper.cm.getValue() === 'one\ntwo\nthree\nsum', ':ai inserts after the range');

  // a no-input plugin with options (bonsai): output at the cursor, leading spaces kept
  paper.setExtensions({ plugins: [{ id: 'bonsai', title: 'Bonsai', input: 'none', output: 'insertAfter',
    options: [{ title: 'Small' }, { title: 'Medium' }, { title: 'Large' }] }], templates: [] });
  paper.load('intro\n\nend', '/tmp/x/b.txt');
  Paper.cm.setCursor({ line: 1, ch: 0 });
  posts.length = 0;
  Paper.command('palette'); type('bonsai'); key('Enter');
  ok(rows().map(label).join('|') === 'Small|Medium|Large', 'bonsai options listed');
  key('ArrowDown'); key('Enter');
  ok(lastRun() && lastRun().plugin === 'bonsai' && lastRun().option === 1 && lastRun().input === '', 'runs with no input, option Medium');
  paper.pluginResult(lastRun().id, true, '   &&\n  /|\\\n:___:\n'); await tick();
  ok(Paper.cm.getValue() === 'intro\n   &&\n  /|\\\n:___:\nend', 'tree written on the empty line, indentation kept (got ' + JSON.stringify(Paper.cm.getValue()) + ')');
  // coloured (ANSI) plugin output: plain text inserted, colours painted
  paper.load('top\n\nend', '/tmp/x/b.txt');
  Paper.cm.setCursor({ line: 1, ch: 0 });
  Paper.command('palette'); type('bonsai'); key('Enter'); key('Enter');
  paper.pluginResult(lastRun().id, true,
    '  \x1b[38;2;46;125;50m&&\x1b[0m\n \x1b[38;5;130m/|\\\x1b[0m\n\x1b[90m:_:\x1b[0m\x1b[2K\n'); await tick();
  ok(Paper.cm.getValue() === 'top\n  &&\n /|\\\n:_:\nend', 'ANSI codes stripped (got ' + JSON.stringify(Paper.cm.getValue()) + ')');
  const colorAt = (line, ch) => {
    const m = Paper.cm.findMarksAt({ line, ch: ch + 1 }).find((x) => x.css);
    return m ? m.css : '';
  };
  ok(colorAt(1, 2) === 'color:rgb(46,125,50);', 'leaves green (24-bit) (got ' + colorAt(1, 2) + ')');
  ok(colorAt(2, 1).startsWith('color:rgb(175,95,0)'), 'trunk brown (256-colour) (got ' + colorAt(2, 1) + ')');
  ok(colorAt(3, 0) === 'color:#818383;', 'pot grey (bright black)');
  ok(document.querySelector('.CodeMirror-line span[style*="46, 125, 50"], .CodeMirror-line span[style*="46,125,50"]'), 'rendered in colour');
  ok(Paper.parseAnsi('plain').spans.length === 0, 'plain output: no marks');
  paper.setExtensions(ext);
  paper.load('one\ntwo\nthree\nsum', '/tmp/x/a.md');   // what the next test expects

  // without an AI engine, templates fail cleanly
  paper.setExtensions({ plugins: [], templates: ext.templates });
  posts.length = 0;
  Paper.command('ai:summarize'); await tick();
  ok(runs().length === 0 && Paper.cm.getValue() === 'one\ntwo\nthree\nsum', 'no AI engine: nothing sent, no change');
  ok(!Paper.info['plugin:sort-lines'] && Paper.info['ai:summarize'] && Paper.info.editAIConfig, 'reload replaces the lists');
  paper.setExtensions({ plugins: [], templates: [], provider: 'openai' });
  Paper.command('palette'); type('ai config');
  const cfgRow = rows().find((r) => label(r).startsWith('Edit AI Config'));
  ok(cfgRow && cfgRow.querySelector('.state').textContent === 'openai', 'Edit AI Config shows the provider');
  posts.length = 0; key('Enter');
  ok(posts.some((m) => m.type === 'command' && m.name === 'editAIConfig'), 'Edit AI Config -> host');

  // ---- :q :q! :wq and the every-window ones (:wa :wqa :xa :qa :qa!) ---------------
  {
    const ex = (c) => { posts.length = 0; CodeMirror.Vim.handleEx(Paper.cm, c); return posts.slice(); };
    const text0 = Paper.cm.getValue();
    Paper.cm.setValue('dirty');
    ok(Paper.isDirty(), 'buffer dirty');
    ok(!ex('q').some((m) => m.type === 'quit'), ':q refuses a dirty buffer');
    ok(ex('q!').some((m) => m.type === 'quit'), ':q! closes without saving');
    ok(ex('wq').some((m) => m.type === 'save' && m.quit === true && m.text === 'dirty'), ':wq saves, then closes');
    const every = (c) => (ex(c).find((m) => m.type === 'everyWindow') || {}).command;
    ok(every('wa') === 'saveIfDirty', ':wa -> every window saves');
    ok(every('wqa') === 'saveIfDirtyAndClose' && every('xa') === 'saveIfDirtyAndClose', ':wqa / :xa -> every window saves and closes');
    ok(every('qa!') === 'discardAndClose', ':qa! -> every window closes without saving');
    ok(ex('qa').some((m) => m.type === 'command' && m.name === 'quit'), ':qa -> Quit (asks about unsaved windows)');
    // what each window then does
    const run = (c) => { posts.length = 0; Paper.command(c); return posts.slice(); };
    ok(run('saveIfDirtyAndClose').some((m) => m.type === 'save' && m.quit), 'dirty window: save and close');
    ok(run('discardAndClose').some((m) => m.type === 'quit'), 'discard: close');
    paper.saved('/tmp/x/a.txt');
    ok(!Paper.isDirty(), 'saved -> clean');
    ok(run('saveIfDirty').length === 0, 'clean window: :wa writes nothing');
    ok(run('saveIfDirtyAndClose').some((m) => m.type === 'quit'), 'clean window: :wqa just closes');
    Paper.cm.setValue(text0);
  }

  // the tests below send their own focus / blur: keep the real window's (the
  // runner's window getting or losing focus meanwhile) from reaching the page
  const realFocus = (e) => { if (e.isTrusted) e.stopImmediatePropagation(); };
  window.addEventListener('focus', realFocus, true);
  window.addEventListener('blur', realFocus, true);

  // ---- auto save (js/autosave.js): the autosave setting, :update, autocmd events -----
  // visual mode: an Esc the input method reports as composing (keyCode 229) still leaves it
  {
    const V = CodeMirror.Vim, cm = Paper.cm;
    const text0 = cm.getValue(), vim0 = Paper.settings.vim;
    Paper.set('vim', true);
    cm.setValue('hello world'); cm.setCursor(0, 0);
    V.handleKey(cm, '<Esc>'); V.handleKey(cm, 'v'); V.handleKey(cm, 'l'); V.handleKey(cm, 'l');
    ok(cm.state.vim.visualMode && cm.getSelection() === 'hel', 'v l l selects');
    const esc = (o) => cm.getInputField().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true, ...o }));
    esc({ keyCode: 229 });
    ok(!cm.state.vim.visualMode && cm.getSelection() === '', 'IME-flagged Esc (229) leaves visual mode');
    V.handleKey(cm, 'v'); V.handleKey(cm, 'l');
    cm.getInputField().dispatchEvent(new CompositionEvent('compositionstart'));
    esc({ keyCode: 229 });
    ok(cm.state.vim.visualMode, 'during a real composition, Esc is the IME\'s');
    cm.getInputField().dispatchEvent(new CompositionEvent('compositionend'));
    V.handleKey(cm, '<Esc>');
    ok(!cm.state.vim.visualMode, 'plain <Esc> still leaves visual mode');
    Paper.set('vim', vim0); cm.setValue(text0);
  }
  {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const V = CodeMirror.Vim;
    const text0 = Paper.cm.getValue(), path0 = Paper.file.path, vim0 = Paper.settings.vim;
    const saves = () => posts.filter((m) => m.type === 'save');
    Paper.set('vim', true);
    paper.load('one two', '/tmp/x/auto.txt');
    V.handleKey(Paper.cm, '<Esc>');
    // off: edits stay unsaved
    posts.length = 0;
    Paper.cm.replaceRange('!', { line: 0, ch: 7 }, null, '+input');
    await sleep(350);
    ok(saves().length === 0 && Paper.isDirty(), 'autosave off: nothing written');
    // :update writes only when dirty
    posts.length = 0; V.handleEx(Paper.cm, 'update');
    ok(saves().length === 1 && saves()[0].text === 'one two!', ':update writes a dirty buffer');
    paper.saved('/tmp/x/auto.txt');
    posts.length = 0; V.handleEx(Paper.cm, 'up');
    ok(saves().length === 0, ':up on a clean buffer writes nothing');
    // :set autosave=edit
    V.handleEx(Paper.cm, 'set autosave=edit');
    ok(Paper.settings.autosave === 'edit', ':set autosave=edit');
    posts.length = 0; V.handleEx(Paper.cm, 'set autosave=sometimes');
    ok(Paper.settings.autosave === 'edit', 'a bad value is refused');
    // normal-mode change (TextChanged): written after a moment, quietly
    posts.length = 0;
    V.handleKey(Paper.cm, 'x');
    ok(saves().length === 0, 'not at once');
    await sleep(350);
    ok(saves().length === 1, 'normal-mode change -> written (TextChanged)');
    paper.saved('/tmp/x/auto.txt');
    ok(!Paper.isDirty(), 'clean after the write');
    // insert mode: nothing while typing, a write on InsertLeave
    posts.length = 0;
    V.handleKey(Paper.cm, 'A');
    Paper.cm.replaceRange('zz', Paper.cm.getCursor(), null, '+input');
    await sleep(350);
    ok(saves().length === 0, 'typing in insert mode: not yet');
    V.handleKey(Paper.cm, '<Esc>');
    ok(saves().length === 1 && saves()[0].text.endsWith('zz'), 'InsertLeave -> written');
    paper.saved('/tmp/x/auto.txt');
    // FocusLost
    window.dispatchEvent(new Event('focus'));
    Paper.cm.replaceRange('F', { line: 0, ch: 0 }, null, '+input');
    posts.length = 0;
    window.dispatchEvent(new Event('blur'));
    ok(saves().length === 1, 'FocusLost -> written');
    paper.saved('/tmp/x/auto.txt');
    window.dispatchEvent(new Event('focus'));
    // Save As… cancelled in the host's dialog: nothing is in flight, auto save goes on
    Paper.command('saveAs');
    Paper.cm.replaceRange('C', { line: 0, ch: 0 }, null, '+input');
    posts.length = 0;
    if (paper.saveCancelled) paper.saveCancelled();
    ok(Paper.isDirty(), 'Save As cancelled: still unsaved');
    window.dispatchEvent(new Event('blur'));
    ok(saves().length === 1 && !saves()[0].saveAs, 'Save As cancelled: auto save still writes');
    paper.saved('/tmp/x/auto.txt');
    window.dispatchEvent(new Event('focus'));
    // :q with auto save on: writes, then closes, instead of E37
    Paper.cm.replaceRange('Q', { line: 0, ch: 0 }, null, '+input');
    posts.length = 0; V.handleEx(Paper.cm, 'q');
    ok(saves().length === 1 && saves()[0].quit === true, ':q with autosave: write and close');
    paper.saved('/tmp/x/auto.txt');
    // Untitled: never automatically (no save dialog popping up)
    paper.load('', '');
    Paper.cm.replaceRange('new', { line: 0, ch: 0 }, null, '+input');
    posts.length = 0;
    window.dispatchEvent(new Event('blur'));
    await sleep(350);
    ok(saves().length === 0, 'Untitled: not auto-saved');
    window.dispatchEvent(new Event('focus'));
    // vim off: a second after typing
    Paper.set('vim', false);
    paper.load('plain', '/tmp/x/plain.txt');
    posts.length = 0;
    Paper.cm.replaceRange('!', { line: 0, ch: 5 }, null, '+input');
    await sleep(400);
    ok(saves().length === 0, 'vim off: not while typing');
    await sleep(800);
    ok(saves().length === 1, 'vim off: written a second after the last keystroke');
    paper.saved('/tmp/x/plain.txt');
    Paper.set('vim', true);
    // focus mode: no writes on edits, one on FocusLost
    V.handleEx(Paper.cm, 'set autosave=focus');
    paper.load('f', '/tmp/x/focus.txt');
    V.handleKey(Paper.cm, '<Esc>');
    posts.length = 0;
    V.handleKey(Paper.cm, 'x');
    await sleep(350);
    ok(saves().length === 0, 'focus mode: edits are not written');
    window.dispatchEvent(new Event('blur'));
    ok(saves().length === 1, 'focus mode: FocusLost writes');
    paper.saved('/tmp/x/focus.txt');
    window.dispatchEvent(new Event('focus'));
    // the palette
    Paper.command('palette'); type('auto save'); key('Enter');
    ok(rows().length === 3 && label(pal.querySelector('.row.sel')).startsWith('When the Window'), 'palette: Auto Save, on the current choice');
    key('Escape'); key('Escape');
    Paper.set('autosave', 'off');
    // init.js: paper.autocmd
    window.__ac = [];
    Paper.config.run({ path: '/h/.paper/init.js', source:
      "paper.autocmd(['InsertEnter', 'InsertLeave'], () => window.__ac.push('i'));\npaper.autocmd('BufWritePost', () => window.__ac.push('w'));" });
    ok(!Paper.config.error, 'autocmd in init.js (' + Paper.config.error + ')');
    V.handleKey(Paper.cm, 'i'); V.handleKey(Paper.cm, '<Esc>');
    paper.saved('/tmp/x/focus.txt');
    ok(window.__ac.join('') === 'iiw', 'autocmds run (got ' + window.__ac.join('') + ')');
    Paper.config.run({ path: '/h/.paper/init.js', source: "paper.autocmd('BufLeave', () => {});" });
    ok(/unknown event "BufLeave"/.test(Paper.config.error), 'unknown event -> error with the list');
    Paper.config.run({ path: '', source: '' });
    window.__ac = [];
    V.handleKey(Paper.cm, 'i'); V.handleKey(Paper.cm, '<Esc>');
    ok(window.__ac.length === 0, 'reload removes the autocmds');
    Paper.set('vim', vim0);
    paper.load(text0, path0 || '/tmp/x/a.txt');
  }

  // ---- :cq ------------------------------------------------------------------------------
  {
    const text0 = Paper.cm.getValue();
    Paper.cm.replaceRange('dirty', { line: 0, ch: 0 });
    posts.length = 0;
    CodeMirror.Vim.handleEx(Paper.cm, 'cq');
    const q = posts.filter((m) => m.type === 'quit');
    ok(q.length === 1 && q[0].status === 1 && !posts.some((m) => m.type === 'save'), ':cq -> quit with status 1, unsaved, no question');
    Paper.cm.setValue(text0);
  }

  // ---- swap files (js/swap.js) -----------------------------------------------------------
  {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const V = CodeMirror.Vim;
    const text0 = Paper.cm.getValue(), path0 = Paper.file.path;
    const of = (t) => posts.filter((m) => m.type === t);
    paper.load('saved text', '/tmp/x/sw.txt');
    V.handleKey(Paper.cm, '<Esc>');
    posts.length = 0;
    Paper.cm.replaceRange('!', { line: 0, ch: 10 }, null, '+input');
    await sleep(500);
    ok(of('swap').length === 0, 'swap: not on every keystroke');
    await sleep(700);
    ok(of('swap').length === 1 && of('swap')[0].text === 'saved text!' && of('swap')[0].cursor.line === 0,
      'swap: the unsaved text and cursor a moment after the edit');
    posts.length = 0;
    paper.saved('/tmp/x/sw.txt');
    ok(of('swapClear').length === 1, 'saved -> swap removed');
    // window loses focus: written at once
    window.dispatchEvent(new Event('focus'));
    Paper.cm.replaceRange('?', { line: 0, ch: 0 }, null, '+input');
    posts.length = 0;
    window.dispatchEvent(new Event('blur'));
    ok(of('swap').length === 1, 'FocusLost -> swap written now');
    window.dispatchEvent(new Event('focus'));
    // :set noswapfile
    posts.length = 0;
    V.handleEx(Paper.cm, 'set noswapfile');
    ok(Paper.settings.swapfile === false && of('swapClear').length === 1, ':set noswapfile -> removed');
    posts.length = 0;
    Paper.cm.replaceRange('x', { line: 0, ch: 0 }, null, '+input');
    await sleep(1200);
    ok(of('swap').length === 0, 'noswapfile: nothing written');
    V.handleEx(Paper.cm, 'set swapfile');
    ok(Paper.settings.swapfile === true && of('swap').length === 1 && of('setting').length === 1, ':set swapfile -> written again, setting stored once (' + JSON.stringify(posts.map((m) => m.type)) + ')');
    // recovery: the host found one for the file just opened
    paper.load('on disk', '/tmp/x/rec.txt');
    paper.swapFound({ swap: '/h/.paper/swap/%tmp%x%rec.txt.swp', path: '/tmp/x/rec.txt', text: 'on disk\nunsaved',
      cursor: { line: 1, ch: 3 }, time: Date.now() - 60000, pid: 4242, inUse: false });
    ok(!pal.hidden && rows().length === 3 && /Unsaved changes to rec\.txt/.test(pal.querySelector('input').placeholder),
      'swapFound -> the palette asks (recover / delete / later)');
    posts.length = 0;
    const notify0 = Paper.notify;
    let notified = '';
    Paper.notify = (m) => { notified = m; };
    key('Enter');
    Paper.notify = notify0;
    ok(/^Recovered rec\.txt/.test(notified), 'Recover: says so (' + notified + ')');
    ok(Paper.cm.getValue() === 'on disk\nunsaved' && Paper.isDirty() && Paper.cm.getCursor().line === 1, 'Recover: the unsaved text, dirty, cursor back');
    ok(of('swapAdopt').length === 1 && of('swapAdopt')[0].path.endsWith('rec.txt.swp'), 'Recover: the window adopts the swap file');
    V.handleKey(Paper.cm, '<Esc>'); V.handleKey(Paper.cm, 'u');
    ok(Paper.cm.getValue() === 'on disk', 'u undoes the recovery');
    paper.saved('/tmp/x/rec.txt');
    // delete
    paper.load('a', '/tmp/x/d.txt');
    paper.swapFound({ swap: '/h/.paper/swap/%tmp%x%d.txt.swp', path: '/tmp/x/d.txt', text: 'b', cursor: {}, time: 0, pid: 1, inUse: false });
    posts.length = 0;
    key('ArrowDown'); key('Enter');
    ok(Paper.cm.getValue() === 'a' && of('swapDelete').length === 1 && of('swapDelete')[0].path.endsWith('d.txt.swp'), 'Delete: the swap file goes, the text stays');
    ok(!Paper.info.recoverSwap.when(), 'nothing pending after a choice');
    // decide later: stays in the palette
    paper.swapFound({ swap: '/h/.paper/swap/%tmp%x%d.txt.swp', path: '/tmp/x/d.txt', text: 'b', cursor: {}, time: 0, pid: 1, inUse: false });
    key('ArrowDown'); key('ArrowDown'); key('Enter');
    ok(pal.hidden && Paper.info.recoverSwap.when(), 'Decide later: still offered');
    Paper.command('palette'); type('recover swap');
    ok(rows().some((r) => label(r).startsWith('Recover from Swap File')), 'listed in the palette (' + rows().map(label).join(' | ') + ')');
    key('Escape');
    // opening another file drops the offer
    paper.load('other', '/tmp/x/o.txt');
    ok(!Paper.info.recoverSwap.when(), 'another file: the offer is dropped');
    // in use by another Paper
    paper.swapFound({ swap: '/h/.paper/swap/%tmp%x%o.txt.swp', path: '/tmp/x/o.txt', text: 'zzz', cursor: {}, time: 0, pid: 777, inUse: true });
    ok(!pal.hidden && rows().length === 2 && /another Paper \(process 777\)/.test(pal.querySelector('input').placeholder),
      'in use: warned, edit anyway / close');
    posts.length = 0;
    key('Enter');
    ok(Paper.cm.getValue() === 'other' && of('swapAdopt').length === 0, 'Edit anyway: own text kept, their swap left alone');
    // :recover lists every swap file; choosing one asks the host to open it with the offer
    V.handleEx(Paper.cm, 'recover');
    await sleep(50);
    const r = rows().map((x) => x.textContent.replace(/\s+/g, " ").trim());
    ok(!pal.hidden && r.length === 3 && r[0].startsWith('notes.md') && /12 lines · 3 min ago/.test(r[0]) && r[1].startsWith('Untitled') && /3 days ago/.test(r[1])
      && /another Paper \(process 13\)/.test(r[2]), ':recover lists the swap files (' + r.join(' | ') + ')');
    posts.length = 0;
    type('untitled'); key('Enter');
    ok(of('swapOpen').length === 1 && of('swapOpen')[0].path === '/h/swap/untitled-1.swp', 'choosing one -> swapOpen');
    paper.load(text0, path0 || '/tmp/x/a.txt');
  }

  window.removeEventListener('focus', realFocus, true);
  window.removeEventListener('blur', realFocus, true);

  // ---- printing (js/print.js) ---------------------------------------------------------
  {
    const text0 = Paper.cm.getValue(), path0 = Paper.file.path, syn0 = Paper.settings.syntax;
    const root = document.getElementById('print');
    ok(root && getComputedStyle(root).display === 'none', '#print hidden on screen');
    paper.load('const x = 1; // one\n\tlet y = "two";', '/tmp/x/code.js');
    Paper.set('syntax', true);
    await Paper.print.prepare();
    const pre = root.querySelector('pre');
    ok(pre && pre.textContent === Paper.cm.getValue(), 'code: the whole text, as is');
    ok(pre.querySelector('.cm-keyword') && pre.querySelector('.cm-comment') && pre.querySelector('.cm-string'), 'code: syntax-coloured when syntax is on');
    Paper.set('syntax', false);
    await Paper.print.prepare();
    ok(!root.querySelector('pre span') && root.querySelector('pre').textContent === Paper.cm.getValue(), 'code: plain when syntax is off');
    const long = Array.from({ length: 400 }, (_, i) => 'line ' + i).join('\n');
    paper.load(long, '/tmp/x/long.txt');
    await Paper.print.prepare();
    ok(root.querySelector('pre').textContent.split('\n').length === 400, 'long file: every line (not only the rendered viewport)');
    paper.load('# Title\n\nSome *text*.\n\n- a\n- b', '/tmp/x/notes.md');
    await Paper.print.prepare();
    ok(root.querySelector('.md h1') && root.querySelector('.md em') && root.querySelectorAll('.md li').length === 2, 'markdown: rendered');
    posts.length = 0;
    Paper.command('print'); await tick(); await tick();
    ok(posts.some((m) => m.type === 'print' && m.preview === false), 'Print… -> host, system dialog');
    posts.length = 0;
    Paper.command('printPreview'); await tick(); await tick();
    ok(posts.some((m) => m.type === 'print' && m.preview === true), 'Print Preview -> host, PDF');
    posts.length = 0;
    CodeMirror.Vim.handleEx(Paper.cm, 'ha'); await tick(); await tick();
    ok(posts.some((m) => m.type === 'print' && m.preview === false), ':hardcopy prints');
    Paper.set('syntax', syn0);
    paper.load(text0, path0 || '/tmp/x/a.txt');
  }

  // ---- export (js/export.js) -----------------------------------------------------------
  if (!Paper.exporter) ok(false, 'Paper.exporter exists');
  else {
    const X = Paper.exporter;
    const text0 = Paper.cm.getValue(), path0 = Paper.file.path;
    const saved = ['exportFormat', 'exportTemplate', 'exportTheme', 'exportDevice'].map((k) => [k, Paper.settings[k]]);
    const parse = (h) => new DOMParser().parseFromString(h, 'text/html');
    const until = async (f) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 20)); return f(); };
    const base = { format: 'html', template: 'simple', theme: 'light', device: 'mobile' };

    // content
    paper.load('# Title\n\nSome *text* <script>bad()</script>\n\n![a](ok.png) ![gone](no.png)\n\n[web](https://e.com) [local](other.md)', '/tmp/x/notes.md');
    let job = await X.build(base);
    let d = parse(job.html);
    ok(job.html.startsWith('<!DOCTYPE html>') && d.title === 'notes' && !!d.querySelector('meta[name=viewport]'), 'export: a whole document with a title and viewport');
    ok(d.querySelector('h1') && d.querySelector('em') && !d.querySelector('script'), 'export: markdown rendered and sanitized');
    ok([...d.images].length === 1 && d.images[0].src.startsWith('data:'), 'export: local images are embedded, missing ones dropped');
    ok(d.body.textContent.includes('gone'), 'export: a missing image leaves its description');
    ok(!/file:\/\/|\/tmp\/x/.test(job.html), 'export: no local paths leak');
    ok([...d.querySelectorAll('a[href]')].length === 1, 'export: only web links stay links');
    const t0 = performance.now();
    d = parse((await X.build({ ...base, format: 'png' })).html);
    ok(d.images.length === 1 && d.images[0].style.width === '1px' && performance.now() - t0 < 4000,
       'export: an image is measured as soon as it has loaded (' + Math.round(performance.now() - t0) + ' ms)');
    paper.load('const x = "<b>";', '/tmp/x/code.js');
    d = parse((await X.build(base)).html);
    ok(d.querySelector('pre.code .cm-keyword') && d.querySelector('pre').textContent === 'const x = "<b>";', 'export: code, coloured');
    paper.load('床前明月光\n  # not a title', '/tmp/x/poem.txt');
    d = parse((await X.build(base)).html);
    ok(d.querySelector('pre.text') && d.querySelector('pre').textContent === '床前明月光\n  # not a title', 'export: plain text as is');

    // options
    for (const t of Object.keys(X.templates)) for (const theme of ['light', 'dark']) for (const device of ['mobile', 'desktop']) {
      const r = parse((await X.build({ format: 'html', template: t, theme, device })).html).documentElement.dataset;
      ok(r.template === t && r.theme === theme && r.device === device, `export: ${t} / ${theme} / ${device}`);
    }
    const m = await X.build({ ...base, format: 'png' }), w = await X.build({ ...base, format: 'png', device: 'desktop' });
    ok(m.width === 390 && w.width === 800 && m.scale === 3 && w.scale === 2, 'export: phone and computer widths');
    ok(m.pages.length === 1 && m.pages[0].y === 0 && m.pages[0].h > 50 && m.pages[0].h < 400, 'export: a short image is as tall as its text (' + m.pages[0].h + ')');

    // an Untitled document has no extension to go by: its text tells
    const kind = async (text, path = '') => { paper.load(text, path); return parse((await X.build(base)).html).querySelector('main').className || 'text'; };
    for (const t of ['# 事物的次序\n\n*我们把原因放在结果之前*', 'a\n\n## b', 'see [this](https://e.com)', 'some **bold** text', '```\nx\n```', '| a | b |\n|---|---|\n| 1 | 2 |'])
      ok(await kind(t) === 'md', 'export: Untitled, rendered as markdown: ' + JSON.stringify(t.slice(0, 20)));
    for (const t of ['床前明月光\n疑是地上霜', '- milk\n- eggs', '2 * 3 * 4 = 24', '#!/bin/sh\n# a comment\necho hi', 'a[0](x) ** 2'])
      ok(await kind(t) === 'text', 'export: Untitled, left as text: ' + JSON.stringify(t.slice(0, 20)));
    ok(await kind('# a\n\n**b**', '/tmp/x/a.txt') === 'text', 'export: a .txt file stays text');

    // long images: one if it can be, else of about the same height
    const article = (n) => Array.from({ length: n }, (_, i) => `第 ${i} 段。` + '一九四七年的冬天，我在一所市立图书馆任职。'.repeat(i % 4 + 1)).join('\n\n');
    for (const [n, device] of [[130, 'mobile'], [260, 'mobile'], [330, 'mobile'], [420, 'mobile'], [700, 'mobile'], [700, 'desktop']]) {
      paper.load(article(n), '/tmp/x/post.md');
      job = await X.build({ ...base, format: 'png', device });
      const hs = job.pages.map((q) => q.h), total = hs.reduce((x, y) => x + y, 0);
      ok(Math.max(...hs) * job.scale <= 30000 && hs.length <= Math.ceil(total / 15000) + 1 && (total > 15000 || hs.length === 1),
         `export: ${device} image of ${total} px: ${hs.length} file(s), x${job.scale}`);
      ok(Math.min(...hs) >= Math.max(...hs) * 0.7, `export: … of about the same height (${hs})`);
    }

    // pages: nothing is cut, nothing is lost
    const body = Array.from({ length: 60 }, (_, i) => `## Head ${i}\n\nParagraph **${i}** ` + '一段比较长的中文文字，with some English. '.repeat(i % 7 + 1) +
      `\n\n- item \`a${i}\`\n- item b\n\n| a | b |\n|---|---|\n| ${i} | x |\n\n\`\`\`\ncode ${i}\nmore\n\`\`\``).join('\n\n');
    const squash = (t) => t.replace(/\s+/g, '');
    for (const [name, text, opt] of [
      ['markdown', body, { format: 'pdf' }], ['markdown', body, { format: 'pdf', device: 'desktop', template: 'article' }],
      ['one paragraph', '很长的一段 **bold** `code` text. '.repeat(900), { format: 'pdf', template: 'card' }],
      ['plain text', Array.from({ length: 700 }, (_, i) => 'line ' + i).join('\n'), { format: 'pdf', ext: 'txt' }],
      ['long image', Array.from({ length: 700 }, (_, i) => 'line ' + i).join('\n'), { format: 'png', ext: 'txt' }],
    ]) {
      paper.load(text, '/tmp/x/long.' + (opt.ext || 'md'));
      const o = { ...base, ...opt };
      const whole = parse((await X.build({ ...o, format: 'html' })).html).querySelector('main').textContent;
      job = await X.build(o);
      const tag = `export ${o.format} ${name} (${o.template}, ${o.device})`;
      ok(job.pages.length > 1 && job.pages.every((p, i) => i === 0 || p.y === job.pages[i - 1].y + job.pages[i - 1].h), `${tag}: ${job.pages.length} pages, end to end`);
      ok(squash(parse(job.html).querySelector('main').textContent) === squash(whole), `${tag}: all the text`);
      // lay the result out again and look for text across a page edge
      const f = document.createElement('iframe');
      f.style.cssText = `position:fixed;left:-9999px;border:0;width:${job.width}px;height:800px`;
      document.body.appendChild(f);
      f.contentDocument.open(); f.contentDocument.write(job.html); f.contentDocument.close();
      const fd = f.contentDocument, tw = fd.createTreeWalker(fd.querySelector('main'), NodeFilter.SHOW_TEXT);
      const edges = job.pages.slice(1).map((p) => p.y);
      let cut = 0, late = 0;
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        const r = fd.createRange(); r.selectNodeContents(n);
        for (const q of r.getClientRects()) {
          if (!q.width) continue;
          if (edges.some((y) => q.top < y - 1 && q.bottom > y + 1)) cut++;
          if (q.bottom > job.pages.at(-1).y + job.pages.at(-1).h) late++;
        }
      }
      ok(cut === 0 && late === 0, `${tag}: no line is cut (${cut}) or past the end (${late})`);
      const orphans = [...fd.querySelectorAll('h2')].filter((h) => {
        const next = h.nextElementSibling; const pg = (e) => Math.floor(e.getBoundingClientRect().top / job.pages[0].h);
        return next && (next.classList.contains('gap') || pg(next) !== pg(h));
      });
      ok(orphans.length === 0, `${tag}: no heading left at the foot of a page (${orphans.length})`);
      const heads = [...fd.querySelectorAll('thead tr')].filter((h) => {
        const row = h.closest('table').querySelector('tbody tr');
        return Math.floor(row.getBoundingClientRect().top / job.pages[0].h) !== Math.floor(h.getBoundingClientRect().top / job.pages[0].h)
          || row.querySelector('.gap');
      });
      ok(heads.length === 0, `${tag}: no table head without a row (${heads.length})`);
      if (name === 'plain text' || name === 'long image') {
        const after = [...fd.querySelectorAll('.gap')].map((g) => g.nextSibling.textContent.slice(0, 5));
        ok(after.length === job.pages.length - 1 && after.every((t) => t === 'line '), `${tag}: a page starts with a whole line (${[...new Set(after)].join('|')})`);
      }
      f.remove();
    }

    // however the text ends, the foot of the page (a card's border) is on the last page
    let over = 0;
    for (let i = 14; i < 40; i++) {
      paper.load(Array.from({ length: i }, (_, k) => 'line ' + k).join('\n'), '/tmp/x/card.txt');
      job = await X.build({ ...base, format: 'pdf', template: 'card' });
      const f = document.createElement('iframe');
      f.style.cssText = `position:fixed;left:-9999px;border:0;width:${job.width}px;height:800px`;
      document.body.appendChild(f);
      f.contentDocument.open(); f.contentDocument.write(job.html); f.contentDocument.close();
      if (f.contentDocument.querySelector('.page').getBoundingClientRect().bottom > job.pages.at(-1).y + job.pages.at(-1).h) over++;
      f.remove();
    }
    ok(over === 0, `export: the end of a card is never cut off (${over} of 26 lengths)`);

    // the palette: options stay in the list, Enter exports with the last ones
    paper.load('# Hi', '/tmp/x/notes.md');
    for (const [k, v] of saved) Paper.set(k, v);
    Paper.command('export');
    ok(!pal.hidden && label(pal.querySelector('.row.sel')) === 'Export as Image (PNG)', 'export: opens on the last format, an image at first');
    type('color'); key('Enter');
    ok(!pal.hidden && Paper.settings.exportTheme === 'dark' && rows().some((r) => label(r).includes('Black')), 'export: black / white switches in place');
    type('layout'); key('Enter');
    ok(Paper.settings.exportDevice === 'desktop', 'export: phone / computer switches in place');
    type('template'); key('Enter');
    ok(!pal.hidden && rows().length === Object.keys(X.templates).length, 'export: the list of templates');
    type('article'); key('Enter');
    ok(!pal.hidden && Paper.settings.exportTemplate === 'article' && label(rows()[0]).startsWith('Export as'), 'export: back to the options after choosing one');
    posts.length = 0;
    type('pdf'); key('Enter');
    const sent = await until(() => posts.find((p) => p.type === 'export'));
    ok(pal.hidden && sent && sent.format === 'pdf' && sent.name === 'notes.pdf' && sent.width === 794 && sent.html.includes('data-template="article"'), 'export: sent to the host');
    ok(Paper.settings.exportFormat === 'pdf', 'export: the format is remembered');
    ok(await until(() => document.body.textContent.includes('Exported "out.pdf"')), 'export: says where it went');
    posts.length = 0;
    CodeMirror.Vim.handleEx(Paper.cm, 'export html');
    ok((await until(() => posts.find((p) => p.type === 'export')) || {}).format === 'html', ':export html');
    paper.load('<p>x', '/tmp/x/page.html');
    posts.length = 0; Paper.exporter.run('html');
    ok((await until(() => posts.find((p) => p.type === 'export')) || {}).name === 'page-export.html', 'export: never suggests the source file itself');

    // a part: what is selected
    const V = CodeMirror.Vim, vim0 = Paper.settings.vim;
    const doc = '# One\n\nfirst **bold** here\n\n- a\n    - deep\n    - er\n\n## Two\n\nlast';
    const sentBy = async (act) => {
      posts.length = 0; act();
      const e = await until(() => posts.find((p) => p.type === 'export'));
      await new Promise((r) => setTimeout(r, 30));   // the reply: no longer busy
      return e && { name: e.name, main: parse(e.html).querySelector('main') };
    };
    const contentRow = () => rows().find((r) => label(r).startsWith('Content:'));
    Paper.set('vim', false);
    paper.load(doc, '/tmp/x/notes.md');
    Paper.command('export');
    ok(!contentRow(), 'export part: nothing selected, nothing to choose');
    key('Escape'); key('Escape');
    Paper.cm.setSelection({ line: 2, ch: 0 }, { line: 2, ch: 14 });
    Paper.command('export');
    ok(contentRow() && label(contentRow()) === 'Content: Selection', 'export part: the selection, when there is one');
    key('Escape'); key('Escape');
    let part = await sentBy(() => Paper.exporter.run('html'));
    ok(part.main.textContent.trim() === 'first bold' && part.main.querySelector('strong'), 'export part: only the selection, rendered (' + part.main.textContent.trim() + ')');
    ok(part.name === 'notes-selection.html', 'export part: a name of its own');
    Paper.command('export'); type('content'); key('Enter');
    ok(!pal.hidden && label(contentRow()) === 'Content: Whole Document', 'export part: switches to the whole document in place');
    part = await sentBy(() => { type('web page'); key('Enter'); });
    ok(part.main.querySelectorAll('h1, h2').length === 2 && part.name === 'notes.html', 'export part: the whole document, though something is selected');
    ok(Paper.cm.getSelection() === 'first **bold**', 'export part: the selection stays');
    Paper.command('export');
    ok(label(contentRow()) === 'Content: Selection', 'export part: the next export starts from the selection again');
    key('Escape'); key('Escape');
    Paper.cm.setSelection({ line: 5, ch: 4 }, { line: 6, ch: 8 });
    part = await sentBy(() => Paper.exporter.run('html'));
    ok(part.main.querySelectorAll('li').length === 2 && !part.main.querySelector('pre'), 'export part: an indented list is still a list');
    Paper.cm.setSelection({ line: 1, ch: 0 }, { line: 2, ch: 0 });
    part = await sentBy(() => Paper.exporter.run('html'));
    ok(part.name === 'notes.html', 'export part: a blank selection does not count');
    paper.load('# Title\n\njust words\n\nmore', '');
    Paper.cm.setSelection({ line: 2, ch: 0 }, { line: 2, ch: 10 });
    part = await sentBy(() => Paper.exporter.run('html'));
    ok(part.main.className === 'md' && part.name === 'Untitled-selection.html', 'export part: Untitled, markdown going by the whole text');
    // vim: visual mode, and an ex range
    Paper.set('vim', true);
    paper.load(doc, '/tmp/x/notes.md');
    Paper.cm.focus(); V.handleKey(Paper.cm, '<Esc>');
    Paper.cm.setCursor(8, 0); V.handleKey(Paper.cm, 'V'); V.handleKey(Paper.cm, 'j'); V.handleKey(Paper.cm, 'j');
    part = await sentBy(() => Paper.exporter.run('html'));
    ok(part.main.textContent.replace(/\s+/g, ' ').trim() === 'Two last', 'export part: visual lines');
    V.handleKey(Paper.cm, '<Esc>');
    part = await sentBy(() => V.handleEx(Paper.cm, '1,3export html'));
    ok(part.main.textContent.replace(/\s+/g, ' ').trim() === 'One first bold here' && part.name === 'notes-selection.html', 'export part: :1,3export html');
    V.handleEx(Paper.cm, '9,11export');
    ok(!pal.hidden && contentRow() && label(contentRow()) === 'Content: Selection' && Paper.cm.getSelection() === '## Two\n\nlast', 'export part: :9,11export selects and opens the list');
    key('Escape'); key('Escape');
    V.handleKey(Paper.cm, '<Esc>');
    part = await sentBy(() => V.handleEx(Paper.cm, 'export html'));
    ok(part.name === 'notes.html', 'export part: :export html without a range is the whole document');
    Paper.set('vim', vim0);
    await new Promise((r) => setTimeout(r, 50));
    for (const [k, v] of saved) Paper.set(k, v);
    paper.load(text0, path0 || '/tmp/x/a.txt');
  }

  // ---- window focus returns to an open ":" line, not past it ------------------------
  {
    while (!pal.hidden) key('Escape');
    const vimWas = Paper.settings.vim;
    Paper.set('vim', true);
    Paper.cm.focus();
    CodeMirror.Vim.handleKey(Paper.cm, '<Esc>');
    CodeMirror.Vim.handleKey(Paper.cm, ':');
    const ex = document.querySelector('.CodeMirror-dialog input');
    ok(!!ex, '":" opens the ex line');
    // the window loses the focus (focusout without relatedTarget: the dialog stays) and gets it back
    ex.blur();
    paper.focus();
    ok(document.activeElement === ex, 'window focus -> the open ex line, not the editor');
    ex.value = 'set nu';
    ex.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
    ok(!document.querySelector('.CodeMirror-dialog input'), 'Enter then closes it');
    paper.focus();
    ok(document.activeElement === Paper.cm.getInputField(), 'no dialog: window focus -> the editor');
    Paper.set('vim', vimWas);
  }

  // ---- keymap (js/keymap.js) + init.js (js/config.js) -------------------------------
  const K = Paper.keymap;
  const savedPlatform = Paper.platform;
  Paper.platform = 'mac';
  ok(K.normalize('Mod+Shift+P') === 'shift+meta+p', 'mac: mod is ⌘ (got ' + K.normalize('Mod+Shift+P') + ')');
  ok(K.label('shift+meta+p') === '⇧⌘P', 'mac label ⇧⌘P');
  Paper.platform = 'linux';
  ok(K.normalize('Mod+Shift+P') === 'ctrl+shift+p', 'linux: mod is Ctrl');
  ok(K.normalize('cmd+=') === 'ctrl+=' && K.normalize('mod++') === 'ctrl++' && K.normalize('Esc') === 'escape', 'cmd alias, "+" key, key aliases');
  ok(K.label('ctrl+shift+p') === 'Ctrl+Shift+P' && K.label('ctrl++') === 'Ctrl++' && K.label('f5') === 'F5', 'linux labels');
  let threw = ''; try { K.normalize('hyper+x'); } catch (e) { threw = e.message; }
  ok(threw.includes('unknown modifier'), 'bad modifier rejected');

  K.setDefaults({ 'ctrl+b': 'sidebar', 'ctrl+shift+l': 'lineNumbers', 'ctrl+q': 'quit', 'ctrl+c': 'copy', 'ctrl+w': 'close' },
                { lineNumbers: 'Ctrl+Shift+L', quit: 'Ctrl+Q' }, ['quit', 'close']);
  const press = (k, o = {}) => {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o });
    Paper.cm.getInputField().dispatchEvent(ev);
    return ev.defaultPrevented;
  };
  Paper.cm.focus();
  const ln0 = Paper.settings.lineNumbers;
  ok(press('L', { ctrlKey: true, shiftKey: true }) && Paper.settings.lineNumbers === !ln0, 'default shortcut runs its command');
  posts.length = 0;
  press('q', { ctrlKey: true });
  ok(posts.some((m) => m.type === 'menu' && m.command === 'quit'), 'native command posted to the host');
  ok(!press('c', { ctrlKey: true }), 'copy on its default key stays native');
  ok(!press('b', { ctrlKey: true }), 'vim normal mode keeps ^B');
  // vim keeps ^W: delete word in insert mode, nothing in normal mode (not close)
  {
    const text0 = Paper.cm.getValue();
    Paper.cm.setValue('one two'); Paper.cm.setCursor({ line: 0, ch: 7 });
    CodeMirror.Vim.handleKey(Paper.cm, 'a');
    ok(Paper.inputMode() === 'insert', 'vim insert mode');
    posts.length = 0;
    const ev = new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'keyCode', { get: () => 87 });
    Paper.cm.getInputField().dispatchEvent(ev);
    ok(!posts.some((m) => m.command === 'close'), 'insert mode: ^W does not close the window');
    ok(Paper.cm.getValue() === 'one ', 'insert mode: ^W deletes the word before the cursor (got ' + JSON.stringify(Paper.cm.getValue()) + ')');
    CodeMirror.Vim.handleKey(Paper.cm, '<Esc>');
    posts.length = 0;
    ok(!press('w', { ctrlKey: true }) && !posts.some((m) => m.command === 'close'), 'normal mode: ^W does not close either');
    Paper.set('vim', false);
    posts.length = 0;
    ok(press('w', { ctrlKey: true }) && posts.some((m) => m.type === 'menu' && m.command === 'close'), 'vim off: ^W closes');
    Paper.set('vim', true);
    Paper.cm.setValue(text0);
  }

  posts.length = 0;
  window.__f5 = 0; window.__hello = false; window.__hi = false;
  Paper.config.run({ path: '/h/.paper/init.js', source: [
    "paper.set('fontSize', 18);",
    "paper.map('mod+k', 'lineNumbers');",
    "paper.unmap('ctrl+q');",
    "paper.map('f5', () => { window.__f5++; });",
    "paper.command('hello', { title: 'Say Hello', run: () => { window.__hello = true; } });",
    "paper.map('mod+shift+l', 'hello');",
    "paper.map('ctrl+b', 'hello');",
    "paper.vim.map('jj', '<Esc>', 'insert');",
    "paper.vim.ex('Hi', () => { window.__hi = true; });",
  ].join('\n') });
  ok(!Paper.config.error, 'init.js runs (' + Paper.config.error + ')');
  const km = posts.find((m) => m.type === 'keymap');
  ok(Paper.settings.fontSize === 18 && posts.some((m) => m.type === 'setting' && m.key === 'fontSize' && m.value === 18), 'paper.set applies and persists');
  const ln1 = Paper.settings.lineNumbers;
  press('k', { ctrlKey: true });
  ok(Paper.settings.lineNumbers === !ln1, 'paper.map: Ctrl+K -> lineNumbers');
  posts.length = 0;
  ok(!press('q', { ctrlKey: true }) && !posts.some((m) => m.type === 'menu'), 'paper.unmap removes a default');
  press('F5');
  ok(window.__f5 === 1, 'map to a function (F5)');
  press('L', { ctrlKey: true, shiftKey: true });
  ok(window.__hello, 'a default key remapped to a user command');
  window.__hello = false;
  ok(press('b', { ctrlKey: true }) && window.__hello, 'an explicit map beats vim\'s ^B');
  ok(Paper.shortcuts.lineNumbers === 'Ctrl+K' && Paper.shortcuts.hello === 'Ctrl+B' && !Paper.shortcuts.quit,
     'labels follow the maps (' + JSON.stringify(Paper.shortcuts) + ')');
  ok(km && km.keys.lineNumbers === 'ctrl+k' && km.keys.quit === '' && km.keys.sidebar === '' && km.keys.hello === 'ctrl+b',
     'keymap published to the host (' + JSON.stringify(km && km.keys) + ')');
  Paper.command('palette'); type('say hello');
  const helloRow = rows().find((r) => label(r) === 'Say Hello');
  ok(helloRow && helloRow.querySelector('.keys').textContent === 'Ctrl+B', 'user command in the palette with its key');
  key('Escape');
  Paper.cm.focus();
  CodeMirror.Vim.handleKey(Paper.cm, 'i');
  CodeMirror.Vim.handleKey(Paper.cm, 'j'); CodeMirror.Vim.handleKey(Paper.cm, 'j');
  ok(!Paper.cm.state.vim.insertMode, 'paper.vim.map: jj leaves insert mode');
  CodeMirror.Vim.handleEx(Paper.cm, 'Hi');
  ok(window.__hi, 'paper.vim.ex defines :Hi');

  Paper.config.run({ source: "\npaper.set('nope', 1);" });
  ok(Paper.config.error.startsWith('init.js:2: unknown setting'), 'error with its line (' + Paper.config.error + ')');
  Paper.config.run({ source: "// one\n// two\nfoo.bar();" });
  ok(Paper.config.error.startsWith('init.js:3: ') && Paper.config.error.includes('foo'), 'runtime error with its line (' + Paper.config.error + ')');
  Paper.config.run({ source: "paper.map('mod+k', 'noSuchCommand');" });
  ok(Paper.config.error.includes('unknown command'), 'unknown command reported');
  Paper.config.run({ source: '// one\npaper.map(;' });
  // macOS WebKit hides the line of a syntax error in a file:// page
  ok(/^init\.js(:2)?: /.test(Paper.config.error) && !Paper.config.error.includes('Script error'), 'syntax error with its message (' + Paper.config.error + ')');

  Paper.config.run({ source: '' });
  const ln2 = Paper.settings.lineNumbers;
  press('k', { ctrlKey: true });
  ok(Paper.settings.lineNumbers === ln2 && !Paper.info.hello && Paper.shortcuts.lineNumbers === 'Ctrl+Shift+L',
     're-run resets maps, commands and labels');
  CodeMirror.Vim.handleKey(Paper.cm, 'i');
  CodeMirror.Vim.handleKey(Paper.cm, 'j'); CodeMirror.Vim.handleKey(Paper.cm, 'j');
  ok(Paper.cm.state.vim.insertMode, 'vim maps cleared');
  CodeMirror.Vim.handleKey(Paper.cm, '<Esc>');
  Paper.platform = savedPlatform;

  const pre = document.createElement('pre'); pre.id = 'results'; pre.textContent = out.join('\n');
  document.body.appendChild(pre);
})().catch((e) => {
  const pre = document.getElementById('results') || document.body.appendChild(Object.assign(document.createElement('pre'), { id: 'results' }));
  pre.textContent += '\nFAIL exception: ' + (e && e.stack || e);
});
