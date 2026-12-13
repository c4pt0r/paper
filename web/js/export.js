// Export: the document as a file to give to someone — a web page (HTML), a PDF
// or an image — in one of the templates of js/export-templates.js, black on
// white or white on black, laid out for a phone or a computer.
//
// All three start as the same self-contained HTML (styles and local images
// inside, no local paths). For PDF and images the page also decides where the
// pages end, so every host gives the same result: it lays the HTML out in a
// hidden iframe, pushes whatever would be cut onto the next page, and posts
// { html, width, scale, pages: [{ y, h }] }. The host only asks where to save,
// renders the HTML at that width and captures those strips.
(() => {
  const { cm } = Paper;
  const S = Paper.settings;
  const { BASE, ADAPT, TEMPLATES, MONO } = Paper.exportTemplates;
  const FORMATS = { png: 'Image (PNG)', pdf: 'PDF', html: 'Web Page (HTML)' };
  const THEMES = { light: 'White', dark: 'Black' };
  const DEVICES = { mobile: 'Phone', desktop: 'Computer' };
  // CSS px. An image is one strip, cut only when it gets too tall for other
  // apps to open (30000 pixels at 2x); a short one is sharper on a phone.
  // PDF pages are phone-shaped, or A4.
  const SIZES = {
    png: { mobile: { width: 390, scale: 2, page: 15000, sharp: { scale: 3, upTo: 5000 } }, desktop: { width: 800, scale: 2, page: 15000 } },
    pdf: { mobile: { width: 390, scale: 1, page: 844 }, desktop: { width: 794, scale: 1, page: 1123 } },
  };

  const pick = (value, from, fallback) => (Object.hasOwn(from, value) ? value : fallback);
  const options = () => ({
    format: pick(S.exportFormat, FORMATS, 'png'),
    template: pick(S.exportTemplate, TEMPLATES, 'simple'),
    theme: pick(S.exportTheme, THEMES, 'light'),
    device: pick(S.exportDevice, DEVICES, 'mobile'),
  });

  // ---- content --------------------------------------------------------------------
  const codeMode = () => {
    const info = Paper.file.name && CodeMirror.findModeByFileName(Paper.file.name);
    return info && info.mode !== 'null' ? info.mime || info.mode : '';
  };

  /**
   * Markdown by its extension; an Untitled document, which has none, by its
   * text: marks that plain text rarely has (a "- " list alone doesn't count).
   */
  const isMarkdown = (text) => Paper.print.isMarkdown() || (!Paper.file.name && (
    /^\s*# \S/.test(text)                                        // starts with a title
    || /^(#{2,6} \S|```|~~~)/m.test(text)                         // headings, code
    || /^\|?\s*:?-{3,}:?\s*\|[\s:|-]*$/m.test(text)               // a table
    || /(^|[^*\w])\*\*[^\s*][^*\n]*\*\*/m.test(text)               // bold
    || /\[[^\]\n]+\]\((https?:|mailto:|\.{0,2}\/)[^)\s]*\)|!\[[^\]\n]*\]\([^)\n]+\)/.test(text)));   // links, images

  /** Without the indentation all its lines share: a nested list on its own is a list, not code. */
  function dedent(text) {
    const indents = text.split('\n').filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)[0]);
    let common = indents[0] || '';
    for (const i of indents) while (!i.startsWith(common)) common = common.slice(0, -1);
    return common ? text.split('\n').map((l) => l.slice(common.length)).join('\n') : text;
  }

  /** The selected text, or '' (nothing but blanks doesn't count). */
  function selection() {
    const text = cm.getSelection();
    if (!text.trim()) return '';
    // from the middle of the first line's indentation: take all of it, like the other lines
    const from = cm.getCursor('from');
    const before = cm.listSelections().length === 1 ? cm.getLine(from.line).slice(0, from.ch) : '';
    return dedent(before.trim() ? text : before + text);
  }

  /** `part` of the document, or all of it, as a <main>: rendered Markdown, coloured code, or text. */
  async function content(part) {
    const whole = cm.getValue();
    const text = part || whole;
    const main = document.createElement('main');
    if (!isMarkdown(whole)) {
      const pre = document.createElement('pre');
      const mode = codeMode();
      pre.className = mode ? 'code' : 'text';
      if (mode) Paper.print.highlight(text, mode, pre); else pre.textContent = text;
      main.appendChild(pre);
      return main;
    }
    main.className = 'md';
    renderMarkdown(main, text, Paper.file.dir);
    // links to local files mean nothing to someone else, and tell them your folders
    main.querySelectorAll('a').forEach((a) => {
      delete a.dataset.local;
      if (!/^(https?:|mailto:|#)/i.test(a.getAttribute('href') || '')) a.removeAttribute('href');
    });
    const loads = new Map();   // path -> Promise of a data: URL
    const load = (path) => {
      if (!loads.has(path)) loads.set(path, Paper.request('imageData', { path }).then((r) => r.url));
      return loads.get(path);
    };
    main.querySelectorAll('[srcset]').forEach((e) => e.removeAttribute('srcset'));
    main.querySelectorAll('video, audio').forEach((e) => e.remove());
    await Promise.all([...main.querySelectorAll('img')].map(async (img) => {
      const src = img.getAttribute('src') || '';
      if (/^(https?|data):/i.test(src)) return;
      try {
        if (!src.startsWith('file:')) throw new Error('no such image');
        img.src = await load(decodeURIComponent(new URL(src).pathname));
      } catch (e) { missing(img); }
    }));
    return main;
  }

  /** An image that can't be shown leaves its description. */
  function missing(img) {
    const span = img.ownerDocument.createElement('span');
    span.className = 'missing';
    span.textContent = img.alt ? `[${img.alt}]` : '';
    img.replaceWith(span);
  }

  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const stem = () => (Paper.file.name || 'Untitled').replace(/(.)\.[^.]*$/, '$1');

  function documentFor(main, { format, template, theme, device }) {
    const font = String(S.fontFamily || '').replace(/["\\<>{};]/g, '');   // the editor's, for text and code
    let css = BASE + TEMPLATES[template].css;
    if (font) css += `:root { --mono: "${font}", ${MONO}; }\n`;
    if (format === 'html') css += ADAPT;
    else css += '::-webkit-scrollbar { display: none; }\n.page { max-width: none !important; }\n' +
      // each gap starts a new page by itself when a host prints (a little short, so rounding never adds one)
      `@page { margin: 0; size: ${SIZES[format][device].width}px ${SIZES[format][device].page}px; }\n` +
      '@media print { .gap > i { height: calc(var(--foot) - 6px); } .gap > b { break-before: page; } .page { padding-bottom: 0 !important; } }\n';
    return '<!DOCTYPE html>\n' +
      `<html data-template="${template}" data-theme="${theme}" data-device="${device}">\n<head>\n<meta charset="utf-8">\n` +
      '<meta name="viewport" content="width=device-width, initial-scale=1">\n' +
      `<title>${esc(stem())}</title>\n<style>${css}</style>\n</head>\n` +
      `<body><div class="page">${main.outerHTML}</div></body>\n</html>\n`;
  }

  // ---- pages --------------------------------------------------------------------------
  /** Lay `html` out `width` wide and call fn(document) once its images are there. */
  async function withLayout(html, width, fn) {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-same-origin');   // no scripts
    frame.style.cssText = `position:fixed;left:-20000px;top:0;border:0;visibility:hidden;width:${width}px;height:800px`;
    document.body.appendChild(frame);
    try {
      const doc = frame.contentDocument;
      doc.open(); doc.write(html); doc.close();
      // polled: WebKit sends no load events in a frame without scripts
      const until = Date.now() + 8000;
      while ([...doc.images].some((i) => !i.complete) && Date.now() < until) await new Promise((done) => setTimeout(done, 20));
      return await fn(doc);
    } finally { frame.remove(); }
  }

  const ATOMS = 'img, tr, hr, h1, h2, h3, h4, h5, h6';   // never cut in two
  const isHeading = (n) => n && n.nodeType === 1 && /^H[1-6]$/.test(n.tagName);
  const isBlank = (n) => n.nodeType === 8 || (n.nodeType === 3 && !n.data.trim());

  /**
   * Put space into `doc` so that no line, image or table row crosses a multiple
   * of `page`. Returns the pages, [{ y, h }]; the last one is as tall as its
   * content, or (full) a whole page.
   */
  function paginate(doc, page, full) {
    const root = doc.querySelector('main');
    const win = doc.defaultView;
    const top = parseFloat(win.getComputedStyle(doc.querySelector('.page')).paddingTop);
    doc.querySelectorAll('img').forEach((img) => {
      if (!img.complete || !img.naturalWidth) return missing(img);
      const r = img.getBoundingClientRect();
      const fit = Math.min(1, (page - 2 * top - 20) / r.height);   // taller than a page: shrink
      img.style.cssText += `;width:${r.width * fit}px;height:${r.height * fit}px`;   // and the host lays it out alike
    });

    const range = doc.createRange();
    const rectAt = (node, i) => {
      range.setStart(node, i); range.setEnd(node, i + 1);
      // the last one: WebKitGTK gives the first character of a line an empty box on the line before too
      const r = [...range.getClientRects()].pop();
      return r && r.height ? r : null;
    };
    // [index, rect] of the first character from i on that has a box (collapsed spaces don't)
    const charFrom = (node, i, end) => {
      for (; i < end; i++) { const r = rectAt(node, i); if (r) return [i, r]; }
      return null;
    };
    /** First character of `node` that ends below `limit`, or null. */
    const below = (node, limit) => {
      let lo = 0, hi = node.length, found = null;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const c = charFrom(node, mid, hi);
        if (!c) hi = mid;
        else if (c[1].bottom > limit) { found = { node, index: c[0], rect: c[1] }; hi = mid; }
        else lo = c[0] + 1;
      }
      return found;
    };
    /** In document order, the first thing that ends below `limit`. */
    const firstBelow = (limit) => {
      const walker = doc.createTreeWalker(root, 5 /* elements, text */, (n) => (
        n.nodeType === 1 && n.classList.contains('gap') ? 2
          : n.nodeType === 1 && n.getBoundingClientRect().bottom <= limit && win.getComputedStyle(n).display !== 'inline' ? 2 : 1));
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.nodeType === 1) {
          if (!n.matches(ATOMS)) continue;
          const rect = n.getBoundingClientRect();
          if (rect.height && rect.bottom > limit) return { node: n, index: 0, rect };
        } else if (!isBlank(n)) {
          const hit = below(n, limit);
          if (hit) return hit;
        }
      }
      return null;
    };

    const gap = (node, foot) => {
      const cell = doc.createElement(node.nodeName === 'TR' ? 'td' : 'span');
      let el = cell;
      if (node.nodeName === 'TR') {
        cell.colSpan = 100;
        el = doc.createElement('tr');
        el.appendChild(cell);
      }
      cell.className = 'gap';
      cell.style.setProperty('--foot', foot + 'px');
      cell.append(doc.createElement('i'), doc.createElement('b'));   // the foot of this page, the top of the next
      node.before(el);
      return cell;
    };

    let n = 1;
    for (; n < 2000; n++) {
      const start = (n - 1) * page, end = n * page;
      let hit = firstBelow(end - top);
      if (!hit) break;
      // the first thing on that line: in "text `code` text" the code is a little shorter
      hit = firstBelow(hit.rect.top + Math.min(hit.rect.height, 40) / 2) || hit;
      let { node } = hit;
      if (hit.index) {
        const low = /[\uDC00-\uDFFF]/.test(node.data[hit.index]) ? 1 : 0;   // not inside an emoji
        node = node.splitText(hit.index - low);
      } else {
        // at the very start of its blocks: move those (a list item with its bullet)
        for (;;) {
          let prev = node.previousSibling;
          while (prev && isBlank(prev)) prev = prev.previousSibling;
          if (isHeading(prev)) { node = prev; continue; }   // a heading goes with what follows it
          // a table's first row goes with its head
          if (prev || node.parentNode === root) break;
          node = node.parentNode;
          if (node.nodeName === 'TBODY' && node.previousElementSibling?.nodeName === 'THEAD') node = node.parentNode;
        }
        // a table is moved whole only if that helps: one that starts its page is cut at the row
        if (hit.node.nodeName === 'TR' && node.getBoundingClientRect().top <= start + top + 4) node = hit.node;
      }
      const topOf = () => {
        if (node.nodeType === 1) return node.getBoundingClientRect().top;
        const c = charFrom(node, 0, node.length);
        return c ? c[1].top : hit.rect.top;
      };
      const y = topOf();
      if (y <= start + top + 4) continue;   // taller than a page: it has to be cut
      const cell = gap(node, Math.max(0, end - y));
      // margins collapse and such: measure where it ended up, and correct
      const [foot, head] = cell.children;
      cell.style.setProperty('--foot', Math.max(0, end - foot.getBoundingClientRect().top) + 'px');
      head.style.height = top + 'px';
      head.style.height = Math.max(0, top + end + top - topOf()) + 'px';
    }
    const y = (n - 1) * page;
    // the text fits, but the space below it (a card's own, and the page's) may not: squeeze that
    const sheet = doc.querySelector('.page');
    const over = sheet.getBoundingClientRect().bottom - (n * page - 4);
    if (over > 0) {
      const pads = [root, sheet].map((e) => [e, parseFloat(win.getComputedStyle(e).paddingBottom)]);
      const sum = pads.reduce((t, [, p]) => t + p, 0);
      for (const [e, p] of pads) e.style.paddingBottom = p * Math.max(0, 1 - over / sum) + 'px';
    }
    const bottom = Math.ceil(sheet.getBoundingClientRect().bottom);
    const last = full ? page : Math.min(page, Math.max(1, bottom - y));
    return Array.from({ length: n }, (_, k) => ({ y: k * page, h: k < n - 1 ? page : last }));
  }

  /** Too tall for one image: the height that cuts it into about equal ones, not a last one of two lines. */
  function evenly(height, max) {
    if (height <= max) return max;
    const ROOM = 250;   // blank space added at each cut
    const n = Math.ceil(height / (max - ROOM));
    return Math.min(max, Math.ceil(height / n) + ROOM);
  }

  /** The export, ready for the host: { format, html, width, scale, pages }. part: only this text. */
  async function build(opt = options(), part = '') {
    const html = documentFor(await content(part), opt);
    if (opt.format === 'html') return { format: 'html', html, width: 0, scale: 1, pages: [] };
    const { width, scale: normal, page, sharp } = SIZES[opt.format][opt.device];
    return withLayout(html, width, (doc) => {
      const height = doc.querySelector('.page').getBoundingClientRect().height;
      const scale = sharp && height <= sharp.upTo ? sharp.scale : normal;
      const pages = paginate(doc, opt.format === 'png' ? evenly(height, page) : page, opt.format === 'pdf');
      return { format: opt.format, html: '<!DOCTYPE html>\n' + doc.documentElement.outerHTML, width, scale, pages };
    });
  }

  // ---- commands --------------------------------------------------------------------------
  // Something selected: that is what is exported, unless the list was switched to
  // the whole document — for this selection and one export, not from then on.
  let wholeFor = '';
  const selectionKey = () => JSON.stringify([Paper.file.path, cm.listSelections()]);
  const wantsWhole = () => wholeFor === selectionKey();

  let busy = false;
  async function run(format, part = wantsWhole() ? '' : selection()) {
    if (busy) return Paper.notify('An export is already running');
    busy = true;
    wholeFor = '';
    try {
      const ext = new RegExp(`\\.${format}$`, 'i').test(Paper.file.name) ? '-export.' : '.';   // not over the source
      const name = stem() + (part ? '-selection.' : ext) + format;
      Paper.notify('Exporting…');
      const job = await build({ ...options(), format }, part);
      const r = await Paper.request('export', { ...job, name });
      if (r.cancelled) return;
      const first = r.files[0].split('/').pop();
      Paper.notify(`Exported "${first}"` + (r.files.length > 1 ? ` and ${r.files.length - 1} more: the text is too long for one image` : ''));
    } catch (e) {
      Paper.notify('Export failed: ' + e.message);
    } finally { busy = false; }
  }

  const again = () => Paper.emit('palette', 'export');   // an option changed: back to the list
  const other = (value, from) => Object.keys(from).find((k) => k !== value);
  Paper.define('export', {
    title: 'Export…', group: 'File', order: 9,
    placeholder: 'Export — Enter exports, or change how it looks…',
    choices: () => {
      const o = options();
      return [
        ...Object.entries(FORMATS).map(([f, title]) => ({
          title: 'Export as ' + title, current: f === o.format, run: () => { Paper.set('exportFormat', f); run(f); },
        })),
        ...(selection() ? [{
          title: 'Content: ' + (wantsWhole() ? 'Whole Document' : 'Selection'),
          note: 'switch to ' + (wantsWhole() ? 'Selection' : 'Whole Document'),
          run: () => { wholeFor = wantsWhole() ? '' : selectionKey(); again(); },
        }] : []),
        { title: 'Template: ' + TEMPLATES[o.template].title + ' …', run: () => Paper.emit('palette', 'exportTemplate') },
        { title: 'Color: ' + THEMES[o.theme], note: 'switch to ' + THEMES[other(o.theme, THEMES)],
          run: () => { Paper.set('exportTheme', other(o.theme, THEMES)); again(); } },
        { title: 'Layout: ' + DEVICES[o.device], note: 'switch to ' + DEVICES[other(o.device, DEVICES)],
          run: () => { Paper.set('exportDevice', other(o.device, DEVICES)); again(); } },
      ];
    },
  });
  Paper.define('exportTemplate', {   // no title: reached from Export…
    placeholder: 'Export template — choose…',
    choices: () => Object.entries(TEMPLATES).map(([id, t]) => ({
      title: t.title, current: id === options().template, run: () => { Paper.set('exportTemplate', id); again(); },
    })),
  });
  // :export — the list; :export html | pdf | png — with the last options.
  // With a range (:'<,'>export png), those lines; without one, the whole document.
  CodeMirror.Vim.defineEx('export', 'exp', (_cm, p) => {
    const f = Paper.ex.word(p).toLowerCase();
    let range = null;
    if (p.line !== undefined) {
      const last = Math.min(p.lineEnd !== undefined ? p.lineEnd : p.line, cm.lastLine());
      range = [{ line: p.line, ch: 0 }, { line: last, ch: cm.getLine(last).length }];
    }
    if (!f) {
      if (range) cm.setSelection(...range);
      Paper.command('export');
    } else if (Object.hasOwn(FORMATS, f)) run(f, range ? dedent(cm.getRange(...range)) : '');
    else Paper.notify(`E474: Invalid argument: ${f} (html, pdf or png)`);
  });

  Paper.exporter = { build, run, templates: TEMPLATES };
})();
