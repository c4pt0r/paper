#include "app.hpp"
#include "platform.hpp"

PreviewWindow::PreviewWindow(GtkWindow* editor) {
    web = makeWebView([this](const json& m) { message(m); });
    window = GTK_WINDOW(gtk_application_window_new(App::shared().gtk));
    int w = gtk_widget_get_width(GTK_WIDGET(editor)), h = gtk_widget_get_height(GTK_WIDGET(editor));
    gtk_window_set_default_size(window, w > 0 ? w : 820, h > 0 ? h : 900);
    gtk_window_set_child(window, GTK_WIDGET(web));
    g_signal_connect(window, "close-request", G_CALLBACK(+[](GtkWindow*, gpointer d) -> gboolean {
        auto* self = static_cast<PreviewWindow*>(d);
        detachBridge(self->web);
        if (auto cb = self->onUserClose) { self->onUserClose = nullptr; cb(); }
        return FALSE;
    }), this);
    loadPage(web, "preview.html");
    gtk_window_present(window);
}

PreviewWindow::~PreviewWindow() {}

void PreviewWindow::close() {
    onUserClose = nullptr;
    detachBridge(web);
    gtk_window_destroy(window);
}

void PreviewWindow::setTitle(const std::string& t) { gtk_window_set_title(window, t.c_str()); }

void PreviewWindow::update(const std::string& text, const std::string& dir) {
    if (!ready) { pending = {{text, dir}}; return; }
    callJS(web, "preview.update", {text, dir});
}

void PreviewWindow::scroll(double ratio) {
    if (!ready) { pendingRatio = ratio; return; }
    callJS(web, "preview.scroll", {ratio});
}

void PreviewWindow::setting(const std::string& key, const json& value) {
    if (!ready) return;  // init() on ready sends everything
    callJS(web, "preview.setting", {key, value});
}

void PreviewWindow::message(const json& m) {
    std::string type = m["type"];
    auto str = [&](const char* k) { return m.contains(k) && m[k].is_string() ? m[k].get<std::string>() : ""; };
    if (type == "ready") {
        ready = true;
        callJS(web, "preview.init", {{{"settings", Settings::all()}}});
        if (pending) { auto p = *pending; pending.reset(); update(p.first, p.second); }
        if (pendingRatio) { double r = *pendingRatio; pendingRatio.reset(); scroll(r); }
        if (onReady) onReady();
    } else if (type == "openLink") {
        Platform::openExternal(str("url"));
    } else if (type == "openPath") {
        App::shared().openFile(str("path"));
    } else if (type == "menu") {
        if (onMenu) onMenu(str("command"));
    }
}
