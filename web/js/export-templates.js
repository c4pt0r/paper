// The looks an exported document can have (js/export.js). An export is one
// self-contained HTML file, so its styles live here as text: BASE, plus the
// rules of one template. A new template is a new entry here, nothing else.
//
// <html> carries data-template, data-theme (light | dark) and data-device
// (mobile | desktop); the page is <div class="page"><main class="md|text|code">.
// --top is the blank space above and below the text; export.js repeats it at
// every page edge.
(() => {
  const SANS = '-apple-system, "PingFang SC", "Helvetica Neue", "Noto Sans CJK SC", sans-serif';
  const SERIF = 'Georgia, "Songti SC", "Noto Serif CJK SC", "Noto Serif", serif';
  const MONO = 'ui-monospace, "SF Mono", Menlo, "DejaVu Sans Mono", "PingFang SC", "Noto Sans Mono CJK SC", monospace';

  const PHONE = '--fs: 17px; --side: 24px; --top: 36px;';
  const BASE = `
:root {
  color-scheme: light;
  --paper: #ffffff; --ink: #000000; --faint: #8a8a8a; --line: rgba(0, 0, 0, 0.14); --soft: rgba(0, 0, 0, 0.045);
  --k: #7a3e9d; --s: #2f7d4f; --c: #8a8a8a; --n: #b5531e; --d: #1f5fa8; --t: #8a6d00; --m: #a33b3b;
  --body: ${SANS}; --plain: var(--mono); --mono: ${MONO};
  --fs: 16px; --side: 72px; --top: 72px;
}
:root[data-theme="dark"] {
  color-scheme: dark;
  --paper: #000000; --ink: #ffffff; --faint: #8a8a8a; --line: rgba(255, 255, 255, 0.24); --soft: rgba(255, 255, 255, 0.10);
  --k: #c79bea; --s: #a6d49f; --c: #8a8a8a; --n: #f0a375; --d: #8db4ff; --t: #e6c47f; --m: #f08080;
}
:root[data-device="mobile"] { ${PHONE} }
* { box-sizing: border-box; }
html { background: var(--paper); -webkit-text-size-adjust: 100%; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; }
.page { max-width: 50em; margin: 0 auto; padding: var(--top) var(--side); font-size: var(--fs); }
:root[data-device="mobile"] .page { max-width: 430px; }
main {
  display: flow-root; color: var(--ink); font-family: var(--body); line-height: 1.75;
  overflow-wrap: anywhere; -webkit-font-smoothing: antialiased;
}
pre { margin: 0; white-space: pre-wrap; tab-size: 4; font-family: var(--mono); }
pre.text { font-family: var(--plain); font-size: 0.94em; }
pre.code { font-size: 0.82em; line-height: 1.6; }
.md > :first-child { margin-top: 0; }
.md > :last-child { margin-bottom: 0; }
h1, h2, h3, h4, h5, h6 { font-weight: 600; line-height: 1.35; margin: 1.7em 0 0.6em; }
h1 { font-size: 1.7em; } h2 { font-size: 1.35em; } h3 { font-size: 1.15em; } h4, h5, h6 { font-size: 1em; }
.md p, .md ul, .md ol, .md blockquote, .md pre, .md table, .md dl { margin: 0 0 1em; }
.md ul, .md ol { padding-left: 1.6em; }
.md li > ul, .md li > ol { margin: 0; }
.md li:has(> input[type=checkbox]) { list-style: none; margin-left: -1.4em; }
.md input[type=checkbox] { margin: 0 0.5em 0 0; }
a { color: inherit; text-decoration: underline; text-decoration-color: var(--faint); text-underline-offset: 0.2em; }
strong { font-weight: 600; }
.md code { font: 0.86em var(--mono); background: var(--soft); padding: 0.12em 0.35em; border-radius: 3px; }
.md pre { background: var(--soft); padding: 14px 16px; border-radius: 6px; line-height: 1.6; }
.md pre code { background: none; padding: 0; font-size: 0.8em; }
blockquote { padding-left: 1em; border-left: 2px solid var(--line); opacity: 0.72; }
img { max-width: 100%; height: auto; }
table { border-collapse: collapse; max-width: 100%; }
th, td { border: 1px solid var(--line); padding: 0.35em 0.7em; }
th { font-weight: 600; }
hr { border: 0; border-top: 1px solid var(--line); margin: 2.2em 0; }
.missing { color: var(--faint); }
.cm-keyword { color: var(--k); } .cm-string, .cm-string-2 { color: var(--s); }
.cm-comment { color: var(--c); font-style: italic; } .cm-number, .cm-atom { color: var(--n); }
.cm-def, .cm-variable-2, .cm-link { color: var(--d); }
.cm-type, .cm-variable-3, .cm-attribute, .cm-builtin { color: var(--t); }
.cm-meta, .cm-tag, .cm-qualifier, .cm-error { color: var(--m); }
.cm-header { font-weight: 700; } .cm-quote, .cm-hr, .cm-bracket { color: var(--c); }
/* the space around a page edge (export.js paginate) */
.gap, .gap > i, .gap > b { display: block; }
.gap { padding: 0 !important; border: 0 !important; text-indent: 0; }
td.gap { display: table-cell; }
.gap > i { height: var(--foot); }
`;
  // a web page made for a computer still reads well on a phone
  const ADAPT = `@media (max-width: 600px) { :root { ${PHONE} } }\n`;

  const TEMPLATES = {
    simple: { title: 'Simple', css: '' },
    article: {
      title: 'Article',
      css: `
:root { --body: ${SERIF}; --plain: var(--body); }
main { line-height: 1.9; }
pre.text { font-size: 1em; }
.md > h1:first-child { font-size: 2em; line-height: 1.3; margin-bottom: 1em; padding-bottom: 0.7em; border-bottom: 1px solid var(--line); }
.md > p { text-align: justify; }
`,
    },
    card: {
      title: 'Card',
      css: `
:root { --body: ${SERIF}; --plain: var(--body); --back: #ececea; }
:root[data-theme="dark"] { --back: #000000; --paper: #1b1b1c; }
html { background: var(--back); }
main { line-height: 2; background: var(--paper); border: 1px solid var(--line); border-radius: 14px; padding: 44px 36px; }
pre.text { font-size: 1.05em; }
:root[data-device="mobile"] .page { padding-left: 16px; padding-right: 16px; }
:root[data-device="mobile"] main { padding: 32px 24px; }
`,
    },
  };

  Paper.exportTemplates = { BASE, ADAPT, TEMPLATES, MONO };
})();
