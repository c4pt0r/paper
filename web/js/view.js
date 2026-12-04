// View settings: font size, line numbers, syntax highlighting, theme.
// All of them are plain settings (see Paper.set), so the host just stores
// and forwards them — no per-feature native code.
(() => {
  const { cm } = Paper;
  const V = CodeMirror.Vim;
  const rootStyle = document.documentElement.style;
  const clampFont = (n) => Math.min(48, Math.max(9, n));

  // ---- line numbers -------------------------------------------------------------
  // --gw must equal the sizer's left margin (= gutter width) for the CSS that
  // pulls numbers next to the centred column. It is only final after layout
  // (and grows at 100 / 1000 lines or with font size), so re-sync on update.
  function syncGutter() {
    const gw = cm.getOption('lineNumbers')
      ? (parseFloat(cm.display.sizer.style.marginLeft) || 0) + 'px'
      : '0px';
    if (rootStyle.getPropertyValue('--gw') !== gw) {
      rootStyle.setProperty('--gw', gw);
      cm.refresh();
    }
  }
  cm.on('update', syncGutter);

  // ---- syntax highlighting: mode picked from the file name ---------------------
  const modeFor = (name) => {
    const info = name && CodeMirror.findModeByFileName(name);
    if (!info) return 'text/plain';
    if (info.mode === 'markdown') return 'gfm';
    return info.mime || info.mode;
  };
  const applyMode = () =>
    cm.setOption('mode', Paper.settings.syntax ? modeFor(Paper.file.name) : 'text/plain');
  Paper.on('path', applyMode);

  // ---- apply settings -------------------------------------------------------------
  Paper.on('setting', (key, value) => {
    switch (key) {
      case 'fontSize':
        rootStyle.setProperty('--fs', value + 'px');
        cm.refresh();
        syncGutter();
        break;
      case 'lineNumbers':
        cm.setOption('lineNumbers', !!value);
        cm.getWrapperElement().classList.toggle('ln', !!value);
        syncGutter();
        cm.refresh();
        break;
      case 'syntax':
        applyMode();
        break;
      case 'fontFamily':
        applyFont(value);
        break;
      case 'theme':
        Theme.set(value);
        break;
      case 'lightTheme':
        Theme.setPalette('light', value);
        break;
      case 'darkTheme':
        Theme.setPalette('dark', value);
        break;
      case 'vim':
        applyVim(value);
        break;
      case 'textWidth':
        applyWidth(value);
        break;
    }
  });

  // ---- text width: 'center' (72-column column) | 'fill' (whole pane) ----------
  function applyWidth(w) {
    document.documentElement.classList.toggle('fill', w === 'fill');
    cm.refresh();
    syncGutter();
  }

  // ---- vim on/off: off = a plain editor (thin caret, typing inserts) -----------
  const modeEl = document.getElementById('mode');
  function applyVim(on) {
    on = on !== false;
    if ((cm.getOption('keyMap') === 'vim') === on) return;
    cm.setOption('keyMap', on ? 'vim' : 'default');
    if (!on) modeEl.textContent = '';
    // tell the host: only vim normal/visual mode wants an ASCII input source
    Host.post({ type: 'mode', mode: on ? 'normal' : 'insert' });
    Paper.emit('vim', on);
  }

  // ---- font family: '' = the default monospace stack ------------------------------
  function applyFont(family) {
    if (family) rootStyle.setProperty('--font-family', `"${String(family).replace(/"/g, '')}", var(--mono)`);
    else rootStyle.removeProperty('--font-family');
    cm.refresh();
    syncGutter();
  }

  // ---- commands ----------------------------------------------------------------------
  const onOff = (key) => () => (Paper.settings[key] ? 'on' : 'off');
  const choice = (key, value, title) => ({
    title, current: Paper.settings[key] === value, run: () => Paper.set(key, value),
  });
  const S = Paper.settings;

  Paper.define('theme', {
    title: 'Appearance', group: 'Settings', keys: 'toggleTheme',
    state: () => S.theme === 'system' ? 'system (' + (Theme.isDark() ? 'dark' : 'light') + ')' : S.theme,
    choices: () => [
      choice('theme', 'system', 'Follow System'),
      choice('theme', 'light', 'Light'),
      choice('theme', 'dark', 'Dark'),
    ],
  });
  // ⌘P → Color Theme…: every light and dark colour theme; moving the selection
  // previews it, Esc reverts. Choosing one of the other mode switches to it.
  const paletteKey = (kind) => kind + 'Theme';
  Paper.define('colorTheme', {
    title: 'Color Theme', group: 'Settings',
    state: () => {
      const kind = Theme.isDark() ? 'dark' : 'light';
      return Theme.palettes[kind][Theme.palette(kind)];
    },
    choices: () => ['light', 'dark'].flatMap((kind) =>
      Object.entries(Theme.palettes[kind]).map(([name, title]) => ({
        title, note: kind + (name === Theme.defaultPalette(kind) ? ', default' : ''),
        current: (Theme.isDark() ? 'dark' : 'light') === kind && Theme.palette(kind) === name,
        preview: () => Theme.preview(kind, name),
        run: () => {
          Theme.preview(null);
          Paper.set(paletteKey(kind), name);
          if ((Theme.isDark() ? 'dark' : 'light') !== kind) Paper.set('theme', kind);
        },
      }))),
    revert: () => Theme.preview(null),
  });
  // ⌘P → Font…: installed fonts (from the host), monospaced first, each label
  // drawn in its own font; moving the selection previews it, Esc reverts.
  Paper.define('fontFamily', {
    title: 'Font', group: 'Settings',
    state: () => S.fontFamily || 'default',
    choices: () => {
      const fonts = (Paper.fonts || []).slice().sort((a, b) =>
        (b.mono - a.mono) || a.name.localeCompare(b.name));
      const pick = (family, title, extra = {}) => ({
        title, font: family, current: (S.fontFamily || '') === family,
        preview: () => applyFont(family),
        run: () => Paper.set('fontFamily', family),
        ...extra,
      });
      return [pick('', 'Default (system monospace)')]
        .concat(fonts.map((f) => pick(f.name, f.name, { note: f.mono ? 'mono' : '' })));
    },
    revert: () => applyFont(S.fontFamily),
  });
  Paper.define('editSettings', {
    title: 'Edit Settings File', group: 'Settings', order: 1,
    run: () => Host.post({ type: 'command', name: 'editSettings' }),
  });
  Paper.define('fontSize', {
    title: 'Font Size', group: 'Settings',
    state: () => S.fontSize + 'px',
    choices: () => [11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 28, 32].map((n) =>
      choice('fontSize', n, n + 'px' + (n === Paper.defaults.fontSize ? '  (default)' : ''))),
  });
  Paper.define('textWidth', {
    title: 'Text Width', group: 'Settings',
    state: () => (S.textWidth === 'fill' ? 'fill' : 'centered'),
    choices: () => [
      { title: 'Centered (72 columns)', current: S.textWidth !== 'fill',
        preview: () => applyWidth('center'), run: () => Paper.set('textWidth', 'center') },
      { title: 'Fill Window', current: S.textWidth === 'fill',
        preview: () => applyWidth('fill'), run: () => Paper.set('textWidth', 'fill') },
    ],
    revert: () => applyWidth(S.textWidth),
  });
  Paper.define('toggleTextWidth', () => Paper.set('textWidth', S.textWidth === 'fill' ? 'center' : 'fill'));
  Paper.define('textWidthCenter', () => Paper.set('textWidth', 'center'));
  Paper.define('textWidthFill', () => Paper.set('textWidth', 'fill'));
  Paper.define('vim', {
    title: 'Vim Mode', group: 'Settings', state: onOff('vim'),
    run: () => Paper.set('vim', !S.vim),
  });
  Paper.define('lineNumbers', {
    title: 'Line Numbers', group: 'Settings', state: onOff('lineNumbers'),
    run: () => Paper.set('lineNumbers', !S.lineNumbers),
  });
  Paper.define('syntax', {
    title: 'Syntax Highlighting', group: 'Settings', state: onOff('syntax'),
    run: () => Paper.set('syntax', !S.syntax),
  });
  Paper.define('fontBigger', { title: 'Font Bigger', group: 'View', run: () => Paper.set('fontSize', clampFont(S.fontSize + 1)) });
  Paper.define('fontSmaller', { title: 'Font Smaller', group: 'View', run: () => Paper.set('fontSize', clampFont(S.fontSize - 1)) });
  Paper.define('fontReset', { title: 'Font Actual Size', group: 'View', run: () => Paper.set('fontSize', Paper.defaults.fontSize) });
  Paper.define('toggleTheme', () => Paper.set('theme', Theme.isDark() ? 'light' : 'dark'));
  // window commands handled by the host
  const host = (name) => () => Host.post({ type: 'command', name });
  Paper.define('fullscreen', { title: 'Toggle Full Screen', group: 'Window', run: host('fullscreen') });
  Paper.define('minimize', { title: 'Minimize', group: 'Window', run: host('minimize') });

  // :set number / :set nu / :set nonu
  V.defineOption('number', false, 'boolean', ['nu'], (value) => {
    if (value === undefined) return !!Paper.settings.lineNumbers;
    Paper.set('lineNumbers', !!value);
  });
  // :syntax on | :syntax off | :syntax (toggle)
  V.defineEx('syntax', 'syn', (cm, p) => {
    const a = Paper.ex.word(p);
    Paper.set('syntax', a === 'on' ? true : a === 'off' ? false : !Paper.settings.syntax);
    Paper.notify('syntax ' + (Paper.settings.syntax ? 'on' : 'off'));
  });
  V.defineEx('theme', 'theme', () => Paper.command('toggleTheme'));
})();
