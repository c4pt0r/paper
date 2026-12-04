// The standalone preview window (preview.html): host-facing API.
(() => {
  const el = document.getElementById('md');
  const scroller = document.scrollingElement;
  wirePreviewLinks(el);

  const setting = (key, value) => {
    if (key === 'fontSize') document.documentElement.style.setProperty('--fs', value + 'px');
    else if (key === 'theme') Theme.set(value);
    else if (key === 'lightTheme') Theme.setPalette('light', value);
    else if (key === 'darkTheme') Theme.setPalette('dark', value);
  };

  window.preview = {
    init({ settings = {} } = {}) {
      for (const [k, v] of Object.entries(settings)) setting(k, v);
    },
    update: (text, dir) => renderMarkdown(el, text, dir),
    scroll: (ratio) => scrollToRatio(scroller, ratio),
    setting,
  };
  Host.post({ type: 'ready' });
})();
