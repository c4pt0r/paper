// Resolves the 'theme' setting ('system' | 'light' | 'dark') to
// data-theme="light|dark" on <html>; css/theme.css does the rest.
// Loaded in <head> so the first paint already has the right colours.
(() => {
  const mq = matchMedia('(prefers-color-scheme: dark)');
  let setting = 'system';
  const resolved = () => (setting === 'system' ? (mq.matches ? 'dark' : 'light') : setting);
  const apply = () => { document.documentElement.dataset.theme = resolved(); };
  mq.addEventListener('change', apply);
  window.Theme = {
    set(value) { setting = value === 'light' || value === 'dark' ? value : 'system'; apply(); },
    isDark: () => resolved() === 'dark',
  };
  apply();
})();
