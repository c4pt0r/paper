// Markdown -> sanitized HTML, shared by split view (editor page) and the
// preview window (preview.html).
// The page has a native message bridge, so the HTML is always run through
// DOMPurify: a markdown file must never be able to run script here.
(() => {
  const post = (msg) => Host.post(msg);

  const isRelative = (u) => u && !/^([a-z][a-z0-9+.-]*:|#|\/\/)/i.test(u);
  const fileBase = (dir) => dir ? 'file://' + dir.split('/').map(encodeURIComponent).join('/') + '/' : '';

  window.renderMarkdown = (el, text, dir) => {
    const html = marked.parse(text || '', { gfm: true });
    el.innerHTML = DOMPurify.sanitize(html);
    const base = fileBase(dir);
    if (!base) return;
    el.querySelectorAll('img[src]').forEach((img) => {
      const src = img.getAttribute('src');
      if (src.startsWith('/') && !src.startsWith('//')) img.src = 'file://' + encodeURI(src);
      else if (isRelative(src)) img.src = new URL(src, base).href;
    });
    el.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href');
      if (isRelative(href)) a.dataset.local = new URL(href, base).href;
    });
  };

  // Never let a click navigate the page itself.
  window.wirePreviewLinks = (el) => {
    el.addEventListener('click', (e) => {
      const a = e.target.closest('a[href]');
      if (!a) return;
      e.preventDefault();
      const href = a.getAttribute('href');
      if (href.startsWith('#')) {
        const t = el.querySelector('[id="' + CSS.escape(decodeURIComponent(href.slice(1))) + '"]');
        if (t) t.scrollIntoView();
      } else if (a.dataset.local) {
        post({ type: 'openPath', path: decodeURIComponent(new URL(a.dataset.local).pathname) });
      } else if (/^(https?|mailto):/i.test(href)) {
        post({ type: 'openLink', url: href });
      }
    });
  };

  window.scrollToRatio = (scroller, r) => {
    scroller.scrollTop = r * Math.max(0, scroller.scrollHeight - scroller.clientHeight);
  };
})();
