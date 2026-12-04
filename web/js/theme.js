// Resolves the 'theme' setting ('system' | 'light' | 'dark') to
// data-theme="light|dark" on <html>, and the colour theme for that mode (the
// lightTheme / darkTheme settings) to data-palette; css/theme.css does the
// rest. Loaded in <head> so the first paint already has the right colours.
(() => {
  const mq = matchMedia('(prefers-color-scheme: dark)');
  // name -> title; the first of each is the default (no data-palette)
  const PALETTES = {
    light: { white: 'White', sepia: 'Sepia', newsprint: 'Newsprint', mist: 'Mist' },
    dark: { black: 'Black', graphite: 'Graphite', midnight: 'Midnight', forest: 'Forest' },
  };
  const first = (kind) => Object.keys(PALETTES[kind])[0];
  let setting = 'system';
  const palette = { light: first('light'), dark: first('dark') };
  let preview = null;   // { kind, name } while the palette list is browsing
  const resolved = () => (setting === 'system' ? (mq.matches ? 'dark' : 'light') : setting);
  const apply = () => {
    const kind = preview ? preview.kind : resolved();
    const name = preview ? preview.name : palette[kind];
    const root = document.documentElement;
    root.dataset.theme = kind;
    if (name === first(kind)) delete root.dataset.palette; else root.dataset.palette = name;
  };
  mq.addEventListener('change', apply);
  window.Theme = {
    set(value) { setting = value === 'light' || value === 'dark' ? value : 'system'; apply(); },
    isDark: () => resolved() === 'dark',
    palettes: PALETTES,
    /** The colour theme for 'light' or 'dark' mode; unknown names -> the default. */
    setPalette(kind, name) {
      if (!PALETTES[kind]) return;
      palette[kind] = name in PALETTES[kind] ? name : first(kind);
      apply();
    },
    palette: (kind) => palette[kind],
    defaultPalette: first,
    /** Show a colour theme without choosing it; preview(null) goes back. */
    preview(kind, name) { preview = kind ? { kind, name } : null; apply(); },
  };
  apply();
})();
