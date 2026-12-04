// Paper for Linux — the GTK 4 / WebKitGTK shell around web/ (the editor).
//
//   core.cpp            files, settings, menu spec, plugins, workspace
//   platform.cpp        Linux specifics (IME, theme, links, fonts, CLI)
//   web.cpp             web view plumbing, navigation guard
//   editor_window.cpp   one editor window + page messages
//   preview_window.cpp  markdown preview window
//   app.cpp             lifecycle, menus, settings fan-out
//   ../keys.js          menu.json shortcuts, matched inside the page
//
// One process per user session (GApplication over D-Bus): `paper a.md` in a
// terminal hands the files to the running instance, like the macOS CLI.
// See docs/ARCHITECTURE.md for the page <-> host protocol.
#include "app.hpp"

#include <fcntl.h>
#include <unistd.h>
#include <cstring>

/// Started from a terminal: return the prompt right away (like `open -a`),
/// unless --foreground / PAPER_DEBUG.
static void detachFromTerminal(int argc, char** argv) {
    for (int i = 1; i < argc; i++)
        if (!strcmp(argv[i], "-f") || !strcmp(argv[i], "--foreground") || !strcmp(argv[i], "--help")
            || !strcmp(argv[i], "-h") || !strcmp(argv[i], "--version")) return;
    if (getenv("PAPER_DEBUG") || !isatty(STDIN_FILENO)) return;
    pid_t pid = fork();
    if (pid < 0) return;
    if (pid > 0) _exit(0);
    setsid();
    int null = open("/dev/null", O_RDWR);
    if (null >= 0) {
        dup2(null, STDIN_FILENO);
        dup2(null, STDOUT_FILENO);
        dup2(null, STDERR_FILENO);
        if (null > 2) close(null);
    }
}

int main(int argc, char** argv) {
    detachFromTerminal(argc, argv);
    const char* id = getenv("PAPER_APP_ID");
    GtkApplication* gtk = gtk_application_new(id && *id ? id : "io.github.c4pt0r.Paper", G_APPLICATION_HANDLES_OPEN);
    App::shared().gtk = gtk;
    g_application_add_main_option(G_APPLICATION(gtk), "foreground", 'f', G_OPTION_FLAG_NONE, G_OPTION_ARG_NONE,
                                  "Stay attached to the terminal", nullptr);
    g_application_add_main_option(G_APPLICATION(gtk), "version", 0, G_OPTION_FLAG_NONE, G_OPTION_ARG_NONE,
                                  "Print the version", nullptr);
    g_signal_connect(gtk, "handle-local-options", G_CALLBACK(+[](GApplication*, GVariantDict* o, gpointer) -> gint {
        if (g_variant_dict_contains(o, "version")) { g_print("Paper %s\n", PAPER_VERSION); return 0; }
        return -1;
    }), nullptr);
    g_signal_connect(gtk, "startup", G_CALLBACK(+[](GApplication*, gpointer) { App::shared().startup(); }), nullptr);
    g_signal_connect(gtk, "activate", G_CALLBACK(+[](GApplication*, gpointer) {
        App& app = App::shared();
        if (app.editors.empty()) app.newDocument();
        else gtk_window_present(app.current()->window);
        app.recoverUntitled();
    }), nullptr);
    g_signal_connect(gtk, "open", G_CALLBACK(+[](GApplication*, GFile** files, gint n, gchar*, gpointer) {
        for (gint i = 0; i < n; i++)
            if (gchar* p = g_file_get_path(files[i])) { App::shared().openFile(p); g_free(p); }
        if (App::shared().editors.empty()) App::shared().newDocument();
        App::shared().recoverUntitled();
    }), nullptr);
    int status = g_application_run(G_APPLICATION(gtk), argc, argv);
    App::shared().editors.clear();
    g_object_unref(gtk);
    return status;
}
