#include "app.hpp"
#include "platform.hpp"

#include <fstream>
#include <set>
#include <sstream>

App& App::shared() {
    static App app;
    return app;
}

static const std::set<std::string> nativeCommands = {
    "about", "new", "open", "openFolder", "close", "quit", "minimize", "zoom", "fullscreen",
    "installCLI", "editSettings", "editAIConfig", "editConfig", "openPluginsFolder", "$menu"};

bool isNativeCommand(const std::string& name) { return nativeCommands.count(name) > 0; }
json nativeCommandNames() { return json(std::vector<std::string>(nativeCommands.begin(), nativeCommands.end())); }

/// Menu items that make no sense on Linux.
static bool macOnly(const MenuSpec::Item& i) { return i.command == "hide" || i.command == "hideOthers"; }

// ---- lifecycle ------------------------------------------------------------------

void App::startup() {
    menuSpec = MenuSpec::load(webRoot() / "menu.json");
    if (menuSpec) shortcuts = menuSpec->shortcuts(Platform::shortcutLabel);
    Plugins::installBundled(resourceDir() / "plugins");
    extensions = Extensions::load();
    setUserScript(keyScript());
    Platform::applyTheme(Settings::all().value("theme", json()));

    GSimpleAction* cmd = g_simple_action_new("cmd", G_VARIANT_TYPE_STRING);
    g_signal_connect(cmd, "activate", G_CALLBACK(+[](GSimpleAction*, GVariant* p, gpointer) {
        App& app = App::shared();
        app.runMenuCommand(g_variant_get_string(p, nullptr), gtk_application_get_active_window(app.gtk));
    }), nullptr);
    g_action_map_add_action(G_ACTION_MAP(gtk), G_ACTION(cmd));
    g_object_unref(cmd);

    rebuildMenu();
}

const json& App::fonts() {
    if (!fontList) fontList = Platform::fontFamilies();
    return *fontList;
}

json App::bindings() const {
    json bindings = {{"f10", "$menu"}};
    std::function<void(const std::vector<MenuSpec::Item>&)> visit = [&](const std::vector<MenuSpec::Item>& items) {
        for (const auto& i : items) {
            if (i.separator || macOnly(i)) continue;
            if (i.submenu) { visit(*i.submenu); continue; }
            if (i.key.empty()) continue;
            std::string c = Platform::keyCombo(i.mods, i.key);
            if (!bindings.contains(c)) bindings[c] = i.command;
        }
    };
    if (menuSpec) for (const auto& m : menuSpec->menus) visit(m.items);
    return bindings;
}

std::string App::keyScript() const {
    std::ifstream f(resourceDir() / "linux" / "keys.js");
    std::stringstream ss;
    ss << f.rdbuf();
    std::string src = ss.str();
    auto replace = [&](const std::string& from, const std::string& to) {
        if (auto p = src.find(from); p != std::string::npos) src.replace(p, from.size(), to);
    };
    replace("__BINDINGS__", jsonText(bindings()));
    replace("__NATIVE__", jsonText(nativeCommandNames()));
    return src;
}

// ---- windows --------------------------------------------------------------------

std::shared_ptr<EditorWindow> App::current() {
    GtkWindow* key = gtk_application_get_active_window(gtk);
    for (auto& e : editors)
        if (e->window == key || (e->preview && e->preview->window == key)) return e;
    return editors.empty() ? nullptr : editors.back();
}

std::shared_ptr<EditorWindow> App::newDocument(const std::optional<fs::path>& folder) {
    auto e = std::make_shared<EditorWindow>();
    e->init();
    editors.push_back(e);
    if (folder) e->setFolder(*folder);
    e->show();
    return e;
}

void App::moved(const fs::path& from, const fs::path& to) {
    for (auto& e : editors) e->moved(from, to);
}

void App::removeEditor(EditorWindow* e) {
    // keep it alive until the close-request handler has returned
    for (auto it = editors.begin(); it != editors.end(); ++it)
        if (it->get() == e) {
            auto* keep = new std::shared_ptr<EditorWindow>(*it);
            editors.erase(it);
            g_idle_add_once([](gpointer p) { delete static_cast<std::shared_ptr<EditorWindow>*>(p); }, keep);
            return;
        }
}

std::shared_ptr<EditorWindow> App::openFile(const fs::path& raw, const std::optional<fs::path>& folder) {
    fs::path u = standardized(raw);
    debugLog("openFile " + u.string() + " folder=" + (folder ? folder->string() : "-"));
    std::error_code ec;
    if (fs::is_directory(u, ec)) return openFolder(u);
    for (auto& e : editors)
        if (e->url && standardized(*e->url) == u) { gtk_window_present(e->window); return e; }
    auto cur = current();
    auto target = cur && cur->isPristine() ? cur : newDocument();
    if (folder && !target->folder) target->setFolder(*folder);
    target->open(u);
    gtk_window_present(target->window);
    return target;
}

void App::recoverUntitled() {
    static bool done = false;
    if (done) return;
    done = true;
    Swap::cleanStale();
    for (const auto& swap : Swap::strayUntitled()) {
        auto data = Swap::read(swap);
        if (!data) continue;
        if ((*data)["text"].get<std::string>().empty()) { Swap::remove(swap); continue; }
        auto cur = current();
        auto target = cur && cur->isPristine() && !cur->hasSwapOffer() ? cur : newDocument();
        target->offerSwap(swap, *data, false);
    }
}

std::shared_ptr<EditorWindow> App::openFolder(const fs::path& dir) {
    fs::path d = standardized(dir);
    for (auto& e : editors)
        if (e->folder == d) { gtk_window_present(e->window); return e; }
    auto cur = current();
    auto target = cur && cur->isPristine() && !cur->folder ? cur : newDocument();
    target->setFolder(d);
    Platform::noteRecent(d);
    gtk_window_present(target->window);
    return target;
}

void App::chooseFolder(GtkWindow* parent) {
    GtkFileDialog* dlg = gtk_file_dialog_new();
    gtk_file_dialog_set_title(dlg, "Open Folder");
    gtk_file_dialog_select_folder(dlg, parent, nullptr, [](GObject* src, GAsyncResult* res, gpointer) {
        GFile* f = gtk_file_dialog_select_folder_finish(GTK_FILE_DIALOG(src), res, nullptr);
        if (!f) return;
        if (gchar* p = g_file_get_path(f)) { App::shared().openFolder(p); g_free(p); }
        g_object_unref(f);
    }, nullptr);
    g_object_unref(dlg);
}

void App::openDocument(GtkWindow* parent) {
    GtkFileDialog* dlg = gtk_file_dialog_new();
    gtk_file_dialog_open_multiple(dlg, parent, nullptr, [](GObject* src, GAsyncResult* res, gpointer) {
        GListModel* files = gtk_file_dialog_open_multiple_finish(GTK_FILE_DIALOG(src), res, nullptr);
        if (!files) return;
        for (guint i = 0; i < g_list_model_get_n_items(files); i++) {
            GFile* f = G_FILE(g_list_model_get_item(files, i));
            if (gchar* p = g_file_get_path(f)) { App::shared().openFile(p); g_free(p); }
            g_object_unref(f);
        }
        g_object_unref(files);
    }, nullptr);
    g_object_unref(dlg);
}

void App::quit() {
    for (auto& e : editors)
        if (e->isDirty) {   // ask about it; quitting again moves on
            gtk_window_present(e->window);
            e->requestClose();
            return;
        }
    g_application_quit(G_APPLICATION(gtk));
}

// ---- settings -------------------------------------------------------------------

void App::settingChanged(const std::string& key, const json& value, EditorWindow* source) {
    if (key.empty()) return;
    Settings::set(key, value);
    if (key == "theme") Platform::applyTheme(value);
    for (auto& e : editors) {
        if (e.get() == source) { if (e->preview) e->preview->setting(key, value); }
        else e->setting(key, value);
    }
    refreshChecks();
}

void App::reloadSettings() {
    json s = Settings::all();
    Platform::applyTheme(s.value("theme", json()));
    for (auto& e : editors)
        for (auto& [k, v] : s.items()) e->setting(k, v);
    refreshChecks();
}

void App::reloadExtensions() {
    extensions = Extensions::load();
    for (auto& e : editors) e->extensionsChanged(extensions);
}

void App::reloadConfig() {
    json config = Config::load();
    for (auto& e : editors) e->reloadConfig(config);
}

void App::applyKeymap(const json& keys) {
    std::map<std::string, std::string> next;
    if (keys.is_object())
        for (auto& [cmd, combo] : keys.items())
            if (combo.is_string()) next[cmd] = combo.get<std::string>();
    if (next == keyOverrides) return;   // every window publishes the same map
    keyOverrides = std::move(next);
    rebuildMenu();
}

// ---- commands -------------------------------------------------------------------

void App::runHostCommand(const std::string& name, GtkWindow* window) {
    if (name == "new") {
        auto* e = window ? static_cast<EditorWindow*>(g_object_get_data(G_OBJECT(window), "paper-editor")) : nullptr;
        if (!e) if (auto cur = current()) e = cur.get();
        newDocument(e ? e->folder : std::nullopt);
    }
    else if (name == "open") openDocument(window);
    else if (name == "close") {
        auto* e = window ? static_cast<EditorWindow*>(g_object_get_data(G_OBJECT(window), "paper-editor")) : nullptr;
        if (e) e->requestClose(); else if (window) gtk_window_close(window);
    }
    else if (name == "minimize") { if (window) gtk_window_minimize(window); }
    else if (name == "zoom") {
        if (window) gtk_window_is_maximized(window) ? gtk_window_unmaximize(window) : gtk_window_maximize(window);
    }
    else if (name == "fullscreen") {
        if (window) gtk_window_is_fullscreen(window) ? gtk_window_unfullscreen(window) : gtk_window_fullscreen(window);
    }
    else if (name == "quit") quit();
    else if (name == "installCLI") Platform::installCLI(window);
    else if (name == "openFolder") chooseFolder(window);
    else if (name == "editSettings") openFile(Settings::prepareForEditing());
    else if (name == "editAIConfig") openFile(AIConfig::prepareForEditing());
    else if (name == "editConfig") openFile(Config::prepareForEditing());
    else if (name == "openPluginsFolder") {
        std::error_code ec;
        fs::create_directories(Plugins::directory(), ec);
        Platform::reveal(Plugins::directory());
    }
    else if (name == "about") {
        GtkAboutDialog* a = GTK_ABOUT_DIALOG(gtk_about_dialog_new());
        gtk_about_dialog_set_program_name(a, "Paper");
        gtk_about_dialog_set_version(a, PAPER_VERSION);
        gtk_about_dialog_set_comments(a, "A text editor as plain as a blank sheet of paper.");
        gtk_about_dialog_set_website(a, "https://github.com/c4pt0r/paper");
        gtk_about_dialog_set_license_type(a, GTK_LICENSE_MIT_X11);
        gtk_about_dialog_set_logo_icon_name(a, "io.github.c4pt0r.Paper");
        if (window) gtk_window_set_transient_for(GTK_WINDOW(a), window);
        gtk_window_present(GTK_WINDOW(a));
    }
    else if (name == "$menu") showMenu(window);
}

void App::runMenuCommand(const std::string& name, GtkWindow* window) {
    auto* editor = window ? static_cast<EditorWindow*>(g_object_get_data(G_OBJECT(window), "paper-editor")) : nullptr;
    auto web = [&]() -> WebKitWebView* {
        if (!window) return nullptr;
        GtkWidget* c = gtk_window_get_child(window);
        return c && WEBKIT_IS_WEB_VIEW(c) ? WEBKIT_WEB_VIEW(c) : nullptr;
    };
    if (isNativeCommand(name)) return runHostCommand(name, window);
    if (name == "cut" || name == "copy" || name == "paste") {
        if (auto* w = web())
            webkit_web_view_execute_editing_command(w, name == "cut" ? WEBKIT_EDITING_COMMAND_CUT
                                                     : name == "copy" ? WEBKIT_EDITING_COMMAND_COPY
                                                                      : WEBKIT_EDITING_COMMAND_PASTE);
        return;
    }
    if (name == "selectAll" && !editor) {   // a preview window
        if (auto* w = web()) webkit_web_view_execute_editing_command(w, WEBKIT_EDITING_COMMAND_SELECT_ALL);
        return;
    }
    if (editor) return editor->command(name);
    if (auto c = current()) c->command(name);
}

// ---- menu (web/menu.json), shown with F10 ----------------------------------------

/// keymap.js combo ("ctrl+shift+p", "f5") -> GTK accelerator ("<Control><Shift>p").
static std::string comboAccelerator(const std::string& combo) {
    static const std::map<std::string, std::string> mods = {
        {"ctrl", "<Control>"}, {"alt", "<Alt>"}, {"shift", "<Shift>"}, {"meta", "<Super>"}};
    static const std::map<std::string, std::string> keys = {
        {"=", "equal"}, {"+", "plus"}, {"-", "minus"}, {"[", "bracketleft"}, {"]", "bracketright"},
        {";", "semicolon"}, {"'", "apostrophe"}, {",", "comma"}, {".", "period"}, {"/", "slash"},
        {"\\", "backslash"}, {"`", "grave"}, {"enter", "Return"}, {"escape", "Escape"}, {"tab", "Tab"},
        {"space", "space"}, {"backspace", "BackSpace"}, {"delete", "Delete"}, {"insert", "Insert"},
        {"home", "Home"}, {"end", "End"}, {"pageup", "Page_Up"}, {"pagedown", "Page_Down"},
        {"arrowup", "Up"}, {"arrowdown", "Down"}, {"arrowleft", "Left"}, {"arrowright", "Right"}};
    std::string out, rest = combo;
    for (size_t p; (p = rest.find('+')) != std::string::npos && p > 0;) {   // "ctrl++": the key is '+'
        auto it = mods.find(rest.substr(0, p));
        if (it == mods.end()) break;
        out += it->second;
        rest = rest.substr(p + 1);
    }
    if (auto it = keys.find(rest); it != keys.end()) return out + it->second;
    if (rest.size() > 1 && rest[0] == 'f') return out + "F" + rest.substr(1);   // f5 -> F5
    return out + rest;
}

void App::rebuildMenu() {
    GMenu* model = g_menu_new();
    checks.clear();
    if (menuSpec)
        for (const auto& m : menuSpec->menus) {
            GMenu* sub = buildMenu(m.items);
            g_menu_append_submenu(model, m.title == "$app" ? "Paper" : m.title.c_str(), G_MENU_MODEL(sub));
            g_object_unref(sub);
        }
    for (auto& e : editors)   // popovers already made
        if (auto* pop = g_object_get_data(G_OBJECT(e->window), "paper-menu"))
            gtk_popover_menu_set_menu_model(GTK_POPOVER_MENU(pop), G_MENU_MODEL(model));
    if (menuModel) g_object_unref(menuModel);
    menuModel = model;
    refreshChecks();
}

GMenu* App::buildMenu(const std::vector<MenuSpec::Item>& items) {
    GMenu* menu = g_menu_new();
    GMenu* section = g_menu_new();
    auto flush = [&] {
        if (g_menu_model_get_n_items(G_MENU_MODEL(section)))
            g_menu_append_section(menu, nullptr, G_MENU_MODEL(section));
        g_object_unref(section);
        section = g_menu_new();
    };
    for (const auto& i : items) {
        if (i.separator) { flush(); continue; }
        if (i.hidden || macOnly(i)) continue;
        if (i.submenu) {
            GMenu* sub = buildMenu(*i.submenu);
            g_menu_append_submenu(section, i.title.c_str(), G_MENU_MODEL(sub));
            g_object_unref(sub);
            continue;
        }
        GMenuItem* mi = g_menu_item_new(i.title.c_str(), nullptr);
        if (i.check) {
            // a checkmark bound to a setting: a stateful action per item
            std::string action = "check" + std::to_string(checks.size());
            checks.push_back({action, *i.check});
            GSimpleAction* a = g_simple_action_new_stateful(action.c_str(), nullptr, g_variant_new_boolean(FALSE));
            g_signal_connect_data(a, "activate", G_CALLBACK(+[](GSimpleAction*, GVariant*, gpointer d) {
                App& app = App::shared();
                app.runMenuCommand(static_cast<const char*>(d), gtk_application_get_active_window(app.gtk));
            }), g_strdup(i.command.c_str()), [](gpointer d, GClosure*) { g_free(d); }, GConnectFlags(0));
            g_action_map_add_action(G_ACTION_MAP(gtk), G_ACTION(a));
            g_object_unref(a);
            g_menu_item_set_detailed_action(mi, ("app." + action).c_str());
        } else {
            g_menu_item_set_action_and_target_value(mi, "app.cmd", g_variant_new_string(i.command.c_str()));
        }
        if (auto o = keyOverrides.find(i.command); o != keyOverrides.end()) {
            if (!o->second.empty())
                g_menu_item_set_attribute(mi, "accel", "s", comboAccelerator(o->second).c_str());
        } else if (!i.key.empty()) {
            g_menu_item_set_attribute(mi, "accel", "s", Platform::accelerator(i.mods, i.key).c_str());
        }
        g_menu_append_item(section, mi);
        g_object_unref(mi);
    }
    flush();
    g_object_unref(section);
    return menu;
}

void App::refreshChecks() {
    json s = Settings::all();
    for (auto& [action, c] : checks) {
        const json& cur = s.contains(c.key) ? s[c.key] : c.fallback;
        GAction* a = g_action_map_lookup_action(G_ACTION_MAP(gtk), action.c_str());
        if (a) g_simple_action_set_state(G_SIMPLE_ACTION(a), g_variant_new_boolean(cur == c.value));
    }
}

void App::showMenu(GtkWindow* window) {
    if (!window || !menuModel) return;
    refreshChecks();
    auto* pop = GTK_WIDGET(g_object_get_data(G_OBJECT(window), "paper-menu"));
    if (!pop) {
        pop = gtk_popover_menu_new_from_model_full(G_MENU_MODEL(menuModel), GTK_POPOVER_MENU_NESTED);
        gtk_widget_set_parent(pop, gtk_window_get_child(window));
        gtk_popover_set_position(GTK_POPOVER(pop), GTK_POS_BOTTOM);
        gtk_widget_set_halign(pop, GTK_ALIGN_START);
        GdkRectangle r = {12, 0, 1, 1};
        gtk_popover_set_pointing_to(GTK_POPOVER(pop), &r);
        gtk_popover_set_has_arrow(GTK_POPOVER(pop), FALSE);
        g_object_set_data(G_OBJECT(window), "paper-menu", pop);
        // unparent with the window
        g_signal_connect(window, "destroy", G_CALLBACK(+[](GtkWidget*, gpointer p) {
            gtk_widget_unparent(GTK_WIDGET(p));
        }), pop);
    }
    gtk_popover_popup(GTK_POPOVER(pop));
}
