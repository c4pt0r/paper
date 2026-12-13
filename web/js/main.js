// The editor page's host-facing API and startup. Every function the native
// host may call is listed here; see docs/ARCHITECTURE.md for the protocol.
(() => {
  const { cm } = Paper;
  // focus the editor — or the input of what is open: the palette, or a
  // CodeMirror dialog (vim's ":" line, find), which stays open while the
  // window is away and would be stranded if the editor took the focus back
  const focus = () => {
    const pal = document.getElementById('palette');
    const dialog = document.querySelector('.CodeMirror-dialog input');
    if (pal && !pal.hidden) pal.querySelector('input').focus();
    else if (dialog) dialog.focus();
    else cm.focus();
  };

  window.paper = {
    /**
     * After 'ready'. settings: stored { key: value }. shortcuts: display
     * strings by command name, from the host's menu (e.g. { save: '⌘S' }).
     * keys: default bindings { combo: command } (menu.json); native: commands
     * the host runs; platform: 'mac' | 'linux'; config: init.js { path, source }.
     */
    init({ settings = {}, shortcuts = {}, extensions = {}, fonts = [], keys = {}, native = [], platform, config } = {}) {
      if (platform) Paper.platform = platform;
      Paper.keymap.setDefaults(keys, shortcuts, native);
      Paper.fonts = fonts;   // [{ name, mono }] for the font picker
      Paper.setExtensions(extensions);
      for (const [k, v] of Object.entries(settings)) Paper.set(k, v, { persist: false });
      if (config) Paper.config.run(config);
    },
    /** init.js was saved / reloaded: { path, source }. */
    reloadConfig: (config) => Paper.config.run(config || {}),
    load: (text, path) => Paper.load(text, path),
    setPath: (path) => Paper.setPath(path),
    saved: (path) => Paper.saved(path),
    error: (msg) => { Paper.saveFailed(); Paper.notify(msg); },
    /** The save dialog was cancelled: nothing was written. */
    saveCancelled: () => Paper.saveFailed(),
    /** A swap file was found for this window: offer to recover it (js/swap.js). */
    swapFound: (info) => Paper.swapFound(info),
    /** A setting changed in another window. */
    setting: (key, value) => Paper.set(key, value, { persist: false }),
    /** Menu item / shortcut, by command name (see web/menu.json). */
    command: (name) => Paper.command(name),
    /** Plugins / AI templates changed: { plugins, templates, provider, errors }. */
    setExtensions: (ext) => Paper.setExtensions(ext),
    /** Result of a runPlugin request. */
    pluginResult: (id, ok, output) => Paper.pluginResult(id, ok, output),
    previewReady: () => Paper.previewReady(),
    previewClosed: () => Paper.previewClosed(),
    focus,
    /** Reply to a Paper.request(). */
    reply: (id, ok, data) => Paper.reply(id, ok, data),
    /** A folder was opened in this window: show it in the sidebar. */
    setFolder: (path) => Paper.setFolder(path),
    windowFocused: () => Paper.emit('windowFocused'),
    /** A watched directory (see the watchDirs message) changed: re-list it. */
    dirChanged: (path) => Paper.dirChanged(path),
  };

  // apply defaults so the page is consistent before the host's init()
  for (const [k, v] of Object.entries(Paper.defaults)) Paper.emit('setting', k, v);

  window.addEventListener('focus', focus);
  Host.post({ type: 'ready' });
  Host.post({ type: 'mode', mode: 'normal' });
})();
