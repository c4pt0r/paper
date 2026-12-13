#include "app.hpp"
#include "exporter.hpp"
#include "platform.hpp"

static std::string str(const json& m, const char* k) {
    return m.contains(k) && m[k].is_string() ? m[k].get<std::string>() : "";
}
static bool flag(const json& m, const char* k) { return m.contains(k) && m[k].is_boolean() && m[k].get<bool>(); }
static int num(const json& m, const char* k) { return m.contains(k) && m[k].is_number() ? m[k].get<int>() : 0; }

EditorWindow::EditorWindow() {}

void EditorWindow::init() {
    std::weak_ptr<EditorWindow> weak = shared_from_this();
    web = makeWebView([weak](const json& m) { if (auto s = weak.lock()) s->message(m); });
    window = GTK_WINDOW(gtk_application_window_new(App::shared().gtk));
    gtk_window_set_default_size(window, 820, 900);
    gtk_window_set_child(window, GTK_WIDGET(web));
    g_object_set_data(G_OBJECT(window), "paper-editor", this);
    g_signal_connect(window, "close-request", G_CALLBACK(onCloseRequest), this);
    g_signal_connect(window, "notify::is-active", G_CALLBACK(+[](GObject* w, GParamSpec*, gpointer d) {
        if (!gtk_window_is_active(GTK_WINDOW(w))) return;
        auto* self = static_cast<EditorWindow*>(d);
        callJS(self->web, "paper.focus");
        callJS(self->web, "paper.windowFocused");
        // re-apply the IME rule for the current vim mode
        evalJS(self->web, "window.Paper && Paper.inputMode()", [](const json& r) {
            if (r.is_string()) Platform::vimModeChanged(r.get<std::string>());
        });
    }), this);
    updateTitle();
    loadPage(web, "index.html");
}

EditorWindow::~EditorWindow() {
    watch({});
    debugLog("EditorWindow freed");
}

void EditorWindow::show() {
    if (auto cur = App::shared().current(); cur && cur.get() != this) {
        int w, h;
        gtk_window_get_default_size(cur->window, &w, &h);
        int cw = gtk_widget_get_width(GTK_WIDGET(cur->window)), ch = gtk_widget_get_height(GTK_WIDGET(cur->window));
        if (cw > 0 && ch > 0) gtk_window_set_default_size(window, cw, ch);
    }
    gtk_window_present(window);
    gtk_widget_grab_focus(GTK_WIDGET(web));
}

void EditorWindow::command(const std::string& name) { callJS(web, "paper.command", {name}); }

void EditorWindow::setting(const std::string& key, const json& value) {
    callJS(web, "paper.setting", {key, value});
    if (preview) preview->setting(key, value);
}

// ---- files ----------------------------------------------------------------------

void EditorWindow::open(const fs::path& file) {
    debugLog("EditorWindow.open " + file.string());
    std::string text;
    try { text = Files::read(file); } catch (...) {
        return callJS(web, "paper.error", {"E484: Can't open file " + file.string()});
    }
    setURL(file);
    Platform::noteRecent(file);
    if (ready) callJS(web, "paper.load", {text, file.string()});
    else pendingText = text;
    checkSwap(file, text);
}

// ---- swap files -----------------------------------------------------------------

void EditorWindow::writeSwap(const json& m) {
    if (!url && untitledId.empty()) untitledId = Swap::newUntitledId();
    fs::path want = url ? Swap::forFile(*url) : Swap::forUntitled(untitledId);
    if (!swapPath || swapWant != want) {   // first write, or the file got a (new) name
        if (swapPath) Swap::remove(*swapPath);
        // another one there (another Paper, or one not recovered): leave it, use want.1, want.2 ...
        fs::path p = want;
        std::error_code ec;
        for (int i = 1; fs::exists(p, ec) && i < 100; i++) p = want.string() + "." + std::to_string(i);
        swapPath = p;
        swapWant = want;
    }
    json cursor = m.contains("cursor") ? m["cursor"] : json::object();
    Swap::write(*swapPath, {{"version", 1}, {"path", url ? url->string() : ""}, {"text", str(m, "text")},
                            {"cursor", cursor}, {"pid", getpid()}, {"time", g_get_real_time() / 1000}});
}

void EditorWindow::clearSwap() {
    if (swapPath) Swap::remove(*swapPath);
    swapPath.reset();
    swapWant.clear();
}

/// The page recovered from `swap`: it is this window's own from now on.
void EditorWindow::adoptSwap(const fs::path& swap) {
    if (!Swap::inDirectory(swap)) return;
    if (swapPath && *swapPath != swap) Swap::remove(*swapPath);
    if (!url) untitledId = Swap::untitledId(swap);
    swapPath = swap;
    swapWant = url ? Swap::forFile(*url) : Swap::forUntitled(untitledId);
}

void EditorWindow::checkSwap(const fs::path& file, const std::string& text) {
    fs::path swap = Swap::forFile(file);
    auto data = Swap::read(swap);
    if (!data) return;
    bool inUse = Swap::ownerRunning(*data);
    if (!inUse && (*data)["text"].get<std::string>() == text) { Swap::remove(swap); return; }   // nothing lost
    offerSwap(swap, *data, inUse);
}

void EditorWindow::offerSwap(const fs::path& swap, const json& data, bool inUse) {
    swapOffered = true;
    json info = {{"swap", swap.string()}, {"path", data.value("path", "")}, {"text", data["text"]},
                 {"cursor", data.contains("cursor") ? data["cursor"] : json::object()},
                 {"time", data.value("time", (int64_t)0)}, {"pid", data.value("pid", 0)}, {"inUse", inUse}};
    if (ready) callJS(web, "paper.swapFound", {info});
    else pendingSwap = info;
}

void EditorWindow::setFolder(const fs::path& dir) {
    folder = standardized(dir);
    updateTitle();
    if (ready) callJS(web, "paper.setFolder", {folder->string()});
}

std::string EditorWindow::baseTitle() const {
    if (url) return url->filename().string();
    if (folder) return folder->filename().string();
    return "Untitled";
}

void EditorWindow::updateTitle() {
    std::string t = baseTitle();
    gtk_window_set_title(window, ((isDirty ? "• " : "") + t).c_str());
    if (preview) preview->setTitle("Preview — " + t);
}

void EditorWindow::setURL(const std::optional<fs::path>& u) {
    url = u;
    updateTitle();
}

void EditorWindow::setDirty(bool d) {
    if (isDirty == d) return;
    isDirty = d;
    updateTitle();
}

void EditorWindow::save(const std::string& text, const std::optional<fs::path>& target, bool thenClose) {
    if (!target) {
        GtkFileDialog* dlg = gtk_file_dialog_new();
        gtk_file_dialog_set_initial_name(dlg, url ? url->filename().c_str() : "Untitled.txt");
        if (url || folder) {
            GFile* dir = g_file_new_for_path((url ? url->parent_path() : *folder).c_str());
            gtk_file_dialog_set_initial_folder(dlg, dir);
            g_object_unref(dir);
        }
        struct Ctx { std::weak_ptr<EditorWindow> self; std::string text; bool thenClose; };
        auto* ctx = new Ctx{weak_from_this(), text, thenClose};
        gtk_file_dialog_save(dlg, window, nullptr, [](GObject* src, GAsyncResult* res, gpointer d) {
            std::unique_ptr<Ctx> ctx(static_cast<Ctx*>(d));
            GFile* f = gtk_file_dialog_save_finish(GTK_FILE_DIALOG(src), res, nullptr);
            auto self = ctx->self.lock();
            gchar* p = f ? g_file_get_path(f) : nullptr;
            if (self && p) self->save(ctx->text, fs::path(p), ctx->thenClose);
            else if (self && !self->closing) callJS(self->web, "paper.saveCancelled", {});
            g_free(p);
            if (f) g_object_unref(f);
        }, ctx);
        g_object_unref(dlg);
        return;
    }
    try { Files::write(text, *target); } catch (const std::exception& e) {
        return callJS(web, "paper.error", {std::string("E212: Can't open file for writing: ") + e.what()});
    }
    setURL(*target);
    Platform::noteRecent(*target);
    callJS(web, "paper.saved", {target->string()});
    if (AIConfig::affectsExtensions(*target)) App::shared().reloadExtensions();
    if (standardized(*target) == standardized(Settings::path())) App::shared().reloadSettings();
    if (standardized(*target) == standardized(Config::path())) App::shared().reloadConfig();
    if (thenClose) { isDirty = false; forceClose(); }
}

// ---- page -> host ---------------------------------------------------------------


void EditorWindow::message(const json& m) {
    std::string type = m["type"];
    if (g_getenv("PAPER_DEBUG")) {
        json brief = m;
        brief.erase("text");
        brief.erase("input");
        debugLog("page→host " + jsonText(brief));
    }
    App& app = App::shared();
    if (type == "ready") {
        ready = true;
        json sc = json::object();
        for (auto& [k, v] : app.shortcuts) sc[k] = v;
        callJS(web, "paper.init", {{{"settings", Settings::all()}, {"shortcuts", sc},
                                    {"extensions", app.extensions.pageInfo()}, {"fonts", app.fonts()},
                                    {"keys", app.bindings()}, {"native", nativeCommandNames()}, {"platform", "linux"},
                                    {"config", Config::load()}}});
        if (folder) callJS(web, "paper.setFolder", {folder->string()});
        if (pendingText && url) { callJS(web, "paper.load", {*pendingText, url->string()}); pendingText.reset(); }
        if (pendingSwap) { callJS(web, "paper.swapFound", {*pendingSwap}); pendingSwap.reset(); }
    } else if (type == "mode") {
        if (gtk_window_is_active(window)) Platform::vimModeChanged(str(m, "mode"));
    } else if (type == "dirty") {
        setDirty(flag(m, "dirty"));
    } else if (type == "save") {
        std::string path = str(m, "path");
        std::optional<fs::path> target;
        if (!flag(m, "saveAs")) target = path.empty() ? url : std::optional<fs::path>(Files::resolve(path, url, folder));
        save(str(m, "text"), target, flag(m, "quit"));
    } else if (type == "quit") {
        if (m.contains("status") && m["status"].is_number()) exitStatus = num(m, "status");   // :cq
        isDirty = false;
        forceClose();
    } else if (type == "swap") {   // js/swap.js: the unsaved text
        writeSwap(m);
    } else if (type == "swapClear") {
        clearSwap();
    } else if (type == "swapAdopt") {
        adoptSwap(fs::path(str(m, "path")));
    } else if (type == "swapDelete") {
        Swap::remove(fs::path(str(m, "path")));
    } else if (type == "listSwaps") {   // :recover
        callJS(web, "paper.reply", {num(m, "id"), true, {{"swaps", Swap::list()}}});
    } else if (type == "swapOpen") {    // :recover: its file (or a new window), with the offer
        fs::path swap(str(m, "path"));
        auto data = Swap::inDirectory(swap) ? Swap::read(swap) : std::nullopt;
        if (!data) return;
        std::string file = data->value("path", "");
        App& app = App::shared();
        if (data->value("pid", 0) == getpid()) {   // a window of ours keeps it: just go there
            if (!file.empty()) app.openFile(file);
            return;
        }
        std::shared_ptr<EditorWindow> w;
        if (!file.empty()) w = app.openFile(file);
        else w = isPristine() ? shared_from_this() : app.newDocument();
        if (w) w->offerSwap(swap, *data, Swap::ownerRunning(*data));
    } else if (type == "print") {   // js/print.js has laid the document out for print media
        print(flag(m, "preview"));
    } else if (type == "export") {   // js/export.js has made the document and its pages
        exportDocument(m);
    } else if (type == "imageData") {
        try {
            callJS(web, "paper.reply", {num(m, "id"), true, {{"url", Exporter::imageDataURL(str(m, "path"))}}});
        } catch (const std::exception& e) {
            callJS(web, "paper.reply", {num(m, "id"), false, std::string(e.what())});
        }
    } else if (type == "everyWindow") {   // :wa :wqa :xa :qa!: a page command in each editor window
        auto all = app.editors;   // a copy: windows may close meanwhile
        for (auto& e : all) e->command(str(m, "command"));
    } else if (type == "open") {
        std::string path = str(m, "path");
        if (!path.empty()) open(Files::resolve(path, url, folder));
        else if (url) open(*url);
        else callJS(web, "paper.error", {"E32: No file name"});
    } else if (type == "new") {
        app.newDocument(folder);
    } else if (type == "listDir") {
        // path "" = the workspace root for `file` (or this window's file)
        std::string path = str(m, "path"), file = str(m, "file");
        fs::path dir = !path.empty() ? standardized(path)
            : folder ? *folder : Workspace::root(file.empty() ? url : std::optional<fs::path>(file));
        callJS(web, "paper.reply", {num(m, "id"), true, {{"path", dir.string()}, {"entries", Workspace::list(dir)}}});
    } else if (type == "listFiles") {
        struct Job { std::weak_ptr<EditorWindow> self; int id; fs::path root; json reply; };
        auto* job = new Job{weak_from_this(), num(m, "id"), fs::path(str(m, "root")), json()};
        GTask* task = g_task_new(nullptr, nullptr, [](GObject*, GAsyncResult*, gpointer d) {
            std::unique_ptr<Job> job(static_cast<Job*>(d));
            if (auto self = job->self.lock()) callJS(self->web, "paper.reply", {job->id, true, job->reply});
        }, job);
        g_task_set_task_data(task, job, nullptr);
        g_task_run_in_thread(task, [](GTask* t, gpointer, gpointer d, GCancellable*) {
            auto* job = static_cast<Job*>(d);
            auto [files, truncated] = Workspace::allFiles(job->root);
            job->reply = {{"root", job->root.string()}, {"files", files}, {"truncated", truncated}};
            g_task_return_boolean(t, TRUE);
        });
        g_object_unref(task);
    } else if (type == "runPlugin") {
        runPlugin(m);
    } else if (type == "reloadPlugins") {
        app.reloadExtensions();
    } else if (type == "reloadConfig") {
        app.reloadConfig();
    } else if (type == "keymap") {
        app.applyKeymap(m.contains("keys") ? m["keys"] : json());
    } else if (type == "command") {
        app.runHostCommand(str(m, "name"), window);
    } else if (type == "menu") {   // keys.js
        app.runMenuCommand(str(m, "command"), window);
    } else if (type == "setting") {
        app.settingChanged(str(m, "key"), m.contains("value") ? m["value"] : json(), this);
    } else if (type == "previewWindow") {
        flag(m, "open") ? openPreview() : closePreview();
    } else if (type == "preview") {
        if (preview) preview->update(str(m, "text"), str(m, "dir"));
    } else if (type == "previewScroll") {
        if (preview) preview->scroll(m.contains("ratio") && m["ratio"].is_number() ? m["ratio"].get<double>() : 0);
    } else if (type == "openLink") {
        Platform::openExternal(str(m, "url"));
    } else if (type == "openPath") {
        app.openFile(str(m, "path"), folder);
    } else if (type == "fileOp") {
        std::string op = str(m, "op"), path = str(m, "path");
        try {
            fs::path result = FileOps::run(op, path, str(m, "to"), folder);
            if (op == "rename") app.moved(standardized(path), result);
            callJS(web, "paper.reply", {num(m, "id"), true, {{"path", result.string()}}});
        } catch (const std::exception& e) {
            callJS(web, "paper.reply", {num(m, "id"), false, std::string(e.what())});
        }
    } else if (type == "reveal") {
        Platform::revealItem(str(m, "path"));
    } else if (type == "copyText") {
        gdk_clipboard_set_text(gtk_widget_get_clipboard(GTK_WIDGET(window)), str(m, "text").c_str());
    } else if (type == "watchDirs") {
        std::vector<std::string> paths;
        if (m.contains("paths") && m["paths"].is_array())
            for (auto& p : m["paths"]) if (p.is_string()) paths.push_back(p.get<std::string>());
        watch(paths);
    }
}

void EditorWindow::moved(const fs::path& from, const fs::path& to) {
    if (!url) return;
    std::string f = from.string(), p = standardized(*url).string();
    if (p != f && p.rfind(f + "/", 0) != 0) return;
    fs::path np = to.string() + p.substr(f.size());
    setURL(np);
    callJS(web, "paper.setPath", {np.string()});
}

// ---- watching the sidebar's directories -------------------------------------------

void EditorWindow::watch(const std::vector<std::string>& paths) {
    std::set<std::string> want(paths.begin(), paths.end());
    for (auto it = monitors.begin(); it != monitors.end();) {
        if (want.count(it->first)) { ++it; continue; }
        g_signal_handlers_disconnect_by_data(it->second, this);
        g_file_monitor_cancel(it->second);
        g_object_unref(it->second);
        it = monitors.erase(it);
    }
    if (want.empty() && flushSource) { g_source_remove(flushSource); flushSource = 0; changedDirs.clear(); }
    for (auto& p : want) {
        if (monitors.count(p)) continue;
        GFile* f = g_file_new_for_path(p.c_str());
        GFileMonitor* mon = g_file_monitor_directory(f, G_FILE_MONITOR_WATCH_MOVES, nullptr, nullptr);
        g_object_unref(f);
        if (!mon) continue;
        g_object_set_data_full(G_OBJECT(mon), "paper-dir", g_strdup(p.c_str()), g_free);
        g_signal_connect(mon, "changed", G_CALLBACK(+[](GFileMonitor* mon, GFile*, GFile*, GFileMonitorEvent ev, gpointer d) {
            // entries added, removed or renamed; content changes don't alter the list
            if (ev == G_FILE_MONITOR_EVENT_CHANGED || ev == G_FILE_MONITOR_EVENT_CHANGES_DONE_HINT ||
                ev == G_FILE_MONITOR_EVENT_ATTRIBUTE_CHANGED) return;
            static_cast<EditorWindow*>(d)->dirChanged(static_cast<const char*>(g_object_get_data(G_OBJECT(mon), "paper-dir")));
        }), this);
        monitors[p] = mon;
    }
}

/// Coalesce bursts (a sync writes many files) into one re-list per directory.
void EditorWindow::dirChanged(const std::string& dir) {
    if (std::find(changedDirs.begin(), changedDirs.end(), dir) == changedDirs.end()) changedDirs.push_back(dir);
    if (flushSource) return;
    flushSource = g_timeout_add_once(200, [](gpointer d) {
        auto* self = static_cast<EditorWindow*>(d);
        self->flushSource = 0;
        auto dirs = std::move(self->changedDirs);
        self->changedDirs.clear();
        if (self->ready) for (auto& p : dirs) callJS(self->web, "paper.dirChanged", {p});
    }, this);
}

// ---- plugins --------------------------------------------------------------------

void EditorWindow::extensionsChanged(const Extensions& ext) { callJS(web, "paper.setExtensions", {ext.pageInfo()}); }

void EditorWindow::reloadConfig(const json& config) {
    if (ready) callJS(web, "paper.reloadConfig", {config});
}

void EditorWindow::runPlugin(const json& m) {
    int id = num(m, "id");
    std::string pid = str(m, "plugin");
    const auto& plugins = App::shared().extensions.plugins;
    auto it = std::find_if(plugins.begin(), plugins.end(), [&](const Plugin& p) { return p.id == pid; });
    if (it == plugins.end()) return callJS(web, "paper.pluginResult", {id, false, "plugin not found: " + pid});
    std::optional<int> option;
    if (m.contains("option") && m["option"].is_number()) option = m["option"].get<int>();
    std::weak_ptr<EditorWindow> weak = weak_from_this();
    Plugins::run(*it, option, str(m, "prompt"), str(m, "input"), str(m, "file"),
                 {{"PAPER_AI_CONFIG", AIConfig::effectivePath().string()}}, [weak, id](PluginResult r) {
                     if (auto self = weak.lock()) callJS(self->web, "paper.pluginResult", {id, r.ok, r.output});
                 });
}

// ---- preview window ---------------------------------------------------------------

void EditorWindow::openPreview() {
    if (preview) { gtk_window_present(preview->window); return; }
    preview = std::make_unique<PreviewWindow>(window);
    preview->setTitle("Preview — " + baseTitle());
    std::weak_ptr<EditorWindow> weak = weak_from_this();
    preview->onReady = [weak] { if (auto s = weak.lock()) callJS(s->web, "paper.previewReady"); };
    preview->onUserClose = [weak] {
        auto s = weak.lock();
        if (!s) return;
        // destroyed after this handler returns
        g_idle_add_once([](gpointer p) { delete static_cast<PreviewWindow*>(p); }, s->preview.release());
        callJS(s->web, "paper.previewClosed");
    };
    preview->onMenu = [weak](const std::string& name) {
        if (auto s = weak.lock()) {
            if (name == "close" && s->preview) return gtk_window_close(s->preview->window);
            App::shared().runMenuCommand(name, s->window);
        }
    };
    gtk_window_present(window);  // keep typing in the editor
}

void EditorWindow::closePreview() {
    if (!preview) return;
    preview->close();
    preview.reset();
}

// ---- printing -------------------------------------------------------------------

/// The system print dialog, or (preview) a PDF in the temp folder opened in the
/// default viewer. The page is already laid out for print media (js/print.js).
void EditorWindow::print(bool preview) {
    WebKitPrintOperation* op = webkit_print_operation_new(web);
    std::weak_ptr<EditorWindow> weak = weak_from_this();
    struct Job { std::weak_ptr<EditorWindow> self; std::string uri; };
    auto* job = new Job{weak, ""};
    if (preview) {
        std::error_code ec;
        fs::path dir = fs::path(g_get_tmp_dir()) / ("paper-print-" + std::string(g_get_user_name()));
        fs::create_directories(dir, ec);
        fs::path pdf = dir / ((url ? url->stem().string() : std::string("Untitled")) + ".pdf");
        gchar* uri = g_filename_to_uri(pdf.c_str(), nullptr, nullptr);
        job->uri = uri ? uri : "";
        g_free(uri);
        GtkPrintSettings* s = gtk_print_settings_new();
        // the file backend's printer, by its (translated) name
        gtk_print_settings_set_printer(s, g_dgettext("gtk40", "Print to File"));
        gtk_print_settings_set(s, GTK_PRINT_SETTINGS_OUTPUT_FILE_FORMAT, "pdf");
        gtk_print_settings_set(s, GTK_PRINT_SETTINGS_OUTPUT_URI, job->uri.c_str());
        webkit_print_operation_set_print_settings(op, s);
        g_object_unref(s);
        GtkPageSetup* page = gtk_page_setup_new();
        webkit_print_operation_set_page_setup(op, page);
        g_object_unref(page);
    }
    g_signal_connect(op, "failed", G_CALLBACK(+[](WebKitPrintOperation*, GError* err, gpointer d) {
        auto* job = static_cast<Job*>(d);
        if (auto s = job->self.lock()) callJS(s->web, "paper.error", {std::string("Print failed: ") + (err ? err->message : "")});
        job->uri.clear();   // nothing to open
    }), job);
    g_signal_connect(op, "finished", G_CALLBACK(+[](WebKitPrintOperation* op, gpointer d) {
        std::unique_ptr<Job> job(static_cast<Job*>(d));
        if (!job->uri.empty()) g_app_info_launch_default_for_uri(job->uri.c_str(), nullptr, nullptr);
        g_object_unref(op);
    }), job);
    if (preview) {
        webkit_print_operation_print(op);
    } else if (webkit_print_operation_run_dialog(op, window) == WEBKIT_PRINT_OPERATION_RESPONSE_CANCEL) {
        g_signal_handlers_disconnect_by_data(op, job);   // cancelled: nothing printed, nothing to wait for
        delete job;
        g_object_unref(op);
    }
}

// ---- export ---------------------------------------------------------------------

/// Ask where to save, then write the files (exporter.cpp).
void EditorWindow::exportDocument(const json& m) {
    int id = num(m, "id");
    auto job = Exporter::Job::from(m);
    if (!job) return callJS(web, "paper.reply", {id, false, "bad export request"});
    GtkFileDialog* dlg = gtk_file_dialog_new();
    gtk_file_dialog_set_initial_name(dlg, str(m, "name").c_str());
    if (url || folder) {
        GFile* dir = g_file_new_for_path((url ? url->parent_path() : *folder).c_str());
        gtk_file_dialog_set_initial_folder(dlg, dir);
        g_object_unref(dir);
    }
    struct Ctx { std::weak_ptr<EditorWindow> self; int id; Exporter::Job job; };
    gtk_file_dialog_save(dlg, window, nullptr, [](GObject* src, GAsyncResult* res, gpointer d) {
        std::unique_ptr<Ctx> ctx(static_cast<Ctx*>(d));
        GFile* f = gtk_file_dialog_save_finish(GTK_FILE_DIALOG(src), res, nullptr);
        gchar* p = f ? g_file_get_path(f) : nullptr;
        auto reply = [weak = ctx->self, id = ctx->id](bool ok, const json& data) {
            auto self = weak.lock();
            if (self && !self->closing) callJS(self->web, "paper.reply", {id, ok, data});
        };
        if (!p) reply(true, {{"cancelled", true}});
        else Exporter::write(ctx->job, fs::path(p), [reply](const Exporter::Result& r) {
            if (r.error.empty()) reply(true, {{"files", r.files}}); else reply(false, r.error);
        });
        g_free(p);
        if (f) g_object_unref(f);
    }, new Ctx{weak_from_this(), id, *job});
    g_object_unref(dlg);
}

// ---- window ---------------------------------------------------------------------

void EditorWindow::forceClose() {
    closing = true;
    gtk_window_close(window);
}

void EditorWindow::requestClose() { gtk_window_close(window); }

gboolean EditorWindow::onCloseRequest(GtkWindow*, gpointer d) {
    auto* self = static_cast<EditorWindow*>(d);
    if (self->isDirty && !self->closing) {
        GtkAlertDialog* a = gtk_alert_dialog_new("Save changes to %s?", self->baseTitle().c_str());
        const char* buttons[] = {"Save", "Cancel", "Don't Save", nullptr};
        gtk_alert_dialog_set_buttons(a, buttons);
        gtk_alert_dialog_set_cancel_button(a, 1);
        gtk_alert_dialog_set_default_button(a, 0);
        auto* weak = new std::weak_ptr<EditorWindow>(self->weak_from_this());
        gtk_alert_dialog_choose(a, self->window, nullptr, [](GObject* src, GAsyncResult* res, gpointer d) {
            std::unique_ptr<std::weak_ptr<EditorWindow>> weak(static_cast<std::weak_ptr<EditorWindow>*>(d));
            int r = gtk_alert_dialog_choose_finish(GTK_ALERT_DIALOG(src), res, nullptr);
            auto s = weak->lock();
            if (!s) return;
            if (r == 0) s->command("saveAndClose");
            else if (r == 2) { s->isDirty = false; s->forceClose(); }
        }, weak);
        g_object_unref(a);
        return TRUE;
    }
    self->watch({});
    self->closePreview();
    self->clearSwap();   // closed on purpose: nothing to recover
    detachBridge(self->web);
    g_signal_handlers_disconnect_by_data(self->window, self);
    auto closed = std::move(self->onClosed);
    for (auto& f : closed) f(self->exitStatus);
    // the window goes away with this handler's FALSE; drop our object after
    App::shared().removeEditor(self);
    return FALSE;
}
