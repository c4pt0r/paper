// The only code that knows how the page talks to its native host.
//
// macOS WKWebView and Linux WebKitGTK both expose
// window.webkit.messageHandlers.<name>.postMessage, so they need nothing more.
// Another host (e.g. Tauri) only has to be added here.
//
// Page -> host: Host.post({ type, ... })      (see docs/ARCHITECTURE.md)
// Host -> page: the host calls window.paper.* / window.preview.* directly.
(() => {
  const NAME = 'paper';
  let send = null;
  if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers[NAME]) {
    const h = window.webkit.messageHandlers[NAME];
    send = (msg) => h.postMessage(msg);
  } else if (window.__TAURI__ && window.__TAURI__.core) {
    send = (msg) => window.__TAURI__.core.invoke('message', { msg });
  }
  window.Host = {
    available: !!send,
    post(msg) {
      if (!send) return;
      try { send(msg); } catch (e) { console.error('Host.post failed', e); }
    },
  };
})();
