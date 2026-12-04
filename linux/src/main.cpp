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
#include <set>

/// Started from a terminal: return the prompt right away (like `open -a`),
/// unless --foreground / PAPER_DEBUG.
static void detachFromTerminal(int argc, char** argv) {
    for (int i = 1; i < argc; i++)
        if (!strcmp(argv[i], "-f") || !strcmp(argv[i], "--foreground") || !strcmp(argv[i], "--help")
            || !strcmp(argv[i], "-w") || !strcmp(argv[i], "--wait")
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

/// `paper --wait a b`: the caller returns once every window it opened has closed,
/// with status 1 if any of them was left with :cq (like vim), else 0. One
/// reference on the command line keeps the caller waiting (the GApplication
/// D-Bus protocol), dropped when the last window goes.
static int localWaitStatus = 0;   // GLib ignores a local command line's status set after its handler

struct Waiter {
    GApplicationCommandLine* cl;
    int status = 0;
    explicit Waiter(GApplicationCommandLine* c) : cl(G_APPLICATION_COMMAND_LINE(g_object_ref(c))) {}
    ~Waiter() {
        g_application_command_line_set_exit_status(cl, status);
        if (!g_application_command_line_get_is_remote(cl) && status) localWaitStatus = status;
        g_object_unref(cl);   // the last reference: the caller returns
    }
};

static int commandLine(GApplication*, GApplicationCommandLine* cl) {
    App& app = App::shared();
    bool wait = false, files = true;
    std::vector<std::shared_ptr<EditorWindow>> opened;
    // the options were parsed by the calling process and travel in this dict (not argv)
    GVariantDict* opts = g_application_command_line_get_options_dict(cl);
    wait = g_variant_dict_contains(opts, "wait");
    gint argc = 0;
    gchar** argv = g_application_command_line_get_arguments(cl, &argc);
    for (gint i = 1; i < argc; i++) {
        std::string a = argv[i];
        if (files && a == "--") { files = false; continue; }
        if (files && (a == "-w" || a == "--wait")) { wait = true; continue; }
        if (files && a.size() > 1 && a[0] == '-') continue;   // -f, --foreground: for the local process
        GFile* f = g_application_command_line_create_file_for_arg(cl, argv[i]);   // relative to the caller's cwd
        if (gchar* p = g_file_get_path(f)) {
            if (auto e = app.openFile(p)) opened.push_back(e);
            g_free(p);
        }
        g_object_unref(f);
    }
    g_strfreev(argv);
    if (opened.empty()) {
        if (wait || app.editors.empty()) opened.push_back(app.editors.empty() || wait ? app.newDocument() : app.current());
        else gtk_window_present(app.current()->window);
    }
    app.recoverUntitled();
    if (wait) {
        auto w = std::make_shared<Waiter>(cl);
        std::set<EditorWindow*> seen;   // a file given twice: one window
        for (auto& e : opened)
            if (seen.insert(e.get()).second) e->onClosed.push_back([w](int status) { if (status) w->status = status; });
        // each window holds the Waiter until it closes (or goes with the app):
        // it is destroyed, and the caller returns, after the last one
    }
    return 0;
}

int main(int argc, char** argv) {
    detachFromTerminal(argc, argv);
    const char* id = getenv("PAPER_APP_ID");
    GtkApplication* gtk = gtk_application_new(id && *id ? id : "io.github.c4pt0r.Paper", GApplicationFlags(G_APPLICATION_HANDLES_OPEN | G_APPLICATION_HANDLES_COMMAND_LINE));
    App::shared().gtk = gtk;
    g_application_add_main_option(G_APPLICATION(gtk), "foreground", 'f', G_OPTION_FLAG_NONE, G_OPTION_ARG_NONE,
                                  "Stay attached to the terminal", nullptr);
    g_application_add_main_option(G_APPLICATION(gtk), "wait", 'w', G_OPTION_FLAG_NONE, G_OPTION_ARG_NONE,
                                  "Return once the windows opened have closed (for $EDITOR)", nullptr);
    g_application_add_main_option(G_APPLICATION(gtk), "version", 0, G_OPTION_FLAG_NONE, G_OPTION_ARG_NONE,
                                  "Print the version", nullptr);
    g_signal_connect(gtk, "handle-local-options", G_CALLBACK(+[](GApplication*, GVariantDict* o, gpointer) -> gint {
        if (g_variant_dict_contains(o, "version")) { g_print("Paper %s\n", PAPER_VERSION); return 0; }
        return -1;
    }), nullptr);
    g_signal_connect(gtk, "command-line", G_CALLBACK(commandLine), nullptr);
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
    return status ? status : localWaitStatus;
}
