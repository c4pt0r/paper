// Runs tests/page.test.js in WebKitGTK, the engine Paper uses on Linux.
// Usage: tests/run.sh --webkit   (built by linux/CMakeLists.txt)
#include <gtk/gtk.h>
#include <webkit/webkit.h>
#include <cstdio>
#include <string>

static WebKitWebView* web;
static int tries = 0;

static void finish(const std::string& out, bool failed) {
    printf("%s\n", out.c_str());
    fflush(stdout);
    _exit(failed ? 1 : 0);
}

static void poll();

static void evaluated(GObject* src, GAsyncResult* res, gpointer) {
    JSCValue* v = webkit_web_view_evaluate_javascript_finish(WEBKIT_WEB_VIEW(src), res, nullptr);
    if (v && jsc_value_is_string(v)) {
        gchar* s = jsc_value_to_string(v);
        std::string out = s;
        g_free(s);
        finish(out, out.find("FAIL") != std::string::npos);
    }
    if (v) g_object_unref(v);
    if (++tries > 300) {
        webkit_web_view_evaluate_javascript(web,
            "(window.__errors || []).concat(['--- last results:'], (window.__out || []).slice(-4)).join('\\n')",
            -1, nullptr, nullptr, nullptr, [](GObject* src, GAsyncResult* res, gpointer) {
                JSCValue* v = webkit_web_view_evaluate_javascript_finish(WEBKIT_WEB_VIEW(src), res, nullptr);
                gchar* s = v ? jsc_value_to_string(v) : g_strdup("");
                finish(std::string("FAIL no results after 30s (page crashed?)\n") + s, true);
            }, nullptr);
        return;
    }
    g_timeout_add_once(100, [](gpointer) { poll(); }, nullptr);
}

static void poll() {
    webkit_web_view_evaluate_javascript(web,
        "(() => { const r = document.getElementById('results'); return r ? r.textContent : null })()",
        -1, nullptr, nullptr, nullptr, evaluated, nullptr);
}

int main(int argc, char** argv) {
    if (argc < 2) { fprintf(stderr, "usage: %s page.html\n", argv[0]); return 2; }
    gtk_init();
    WebKitSettings* settings = webkit_settings_new();
    webkit_settings_set_allow_file_access_from_file_urls(settings, TRUE);
    web = WEBKIT_WEB_VIEW(g_object_new(WEBKIT_TYPE_WEB_VIEW, "settings", settings, nullptr));
    // a mapped window: hidden pages get their timers throttled
    GtkWidget* win = gtk_window_new();
    gtk_window_set_default_size(GTK_WINDOW(win), 900, 700);
    gtk_window_set_child(GTK_WINDOW(win), GTK_WIDGET(web));
    gtk_window_present(GTK_WINDOW(win));
    GFile* f = g_file_new_for_commandline_arg(argv[1]);
    gchar* uri = g_file_get_uri(f);
    webkit_web_view_load_uri(web, uri);
    g_free(uri);
    g_object_unref(f);
    poll();
    while (true) g_main_context_iteration(nullptr, TRUE);
}
