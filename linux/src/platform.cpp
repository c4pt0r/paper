#include "platform.hpp"

#include <pango/pangocairo.h>
#include <cstring>
#include <algorithm>
#include <cstdlib>

namespace {
/// How to switch the input method to ASCII: $PAPER_IME_ASCII, else by the
/// framework in use ($GTK_IM_MODULE / $XMODIFIERS; GNOME runs ibus); "" = none.
std::string asciiCommand() {
    static const std::string cmd = [] {
        if (const char* c = std::getenv("PAPER_IME_ASCII")) return std::string(c);
        auto env = [](const char* k) { return std::string(g_getenv(k) ?: ""); };
        std::string im = env("GTK_IM_MODULE") + " " + env("XMODIFIERS") + " " + env("QT_IM_MODULE");
        auto has = [](const char* prog) {
            gchar* p = g_find_program_in_path(prog);
            g_free(p);
            return p != nullptr;
        };
        if (im.find("fcitx") != std::string::npos && has("fcitx5-remote")) return std::string("fcitx5-remote -c");
        if ((im.find("ibus") != std::string::npos || env("XDG_CURRENT_DESKTOP").find("GNOME") != std::string::npos)
            && has("ibus")) return std::string("ibus engine xkb:us::eng");
        return std::string();
    }();
    return cmd;
}

bool systemPrefersDark() {
    GSettingsSchemaSource* src = g_settings_schema_source_get_default();
    GSettingsSchema* schema = src ? g_settings_schema_source_lookup(src, "org.gnome.desktop.interface", TRUE) : nullptr;
    if (!schema) return false;
    bool dark = false;
    if (g_settings_schema_has_key(schema, "color-scheme")) {
        GSettings* s = g_settings_new("org.gnome.desktop.interface");
        gchar* v = g_settings_get_string(s, "color-scheme");
        dark = g_strcmp0(v, "prefer-dark") == 0;
        g_free(v);
        g_object_unref(s);
    }
    g_settings_schema_unref(schema);
    return dark;
}

std::pair<std::vector<std::string>, std::string> linuxKey(const std::vector<std::string>& mods, const std::string& key) {
    auto has = [&](const char* m) { return std::find(mods.begin(), mods.end(), m) != mods.end(); };
    // ⌃⌘F (macOS full screen) is F11 here; ⌘ and ⌃ are both Ctrl
    if (has("cmd") && has("ctrl")) return {{}, "F11"};
    std::vector<std::string> out;
    for (const char* m : {"ctrl", "shift", "alt"})
        if (has(m) || (std::string(m) == "ctrl" && has("cmd"))) out.push_back(m);
    return {out, key};
}
}  // namespace

void Platform::vimModeChanged(const std::string& mode) {
    if (mode == "insert" || mode == "replace") return;
    std::string cmd = asciiCommand();
    if (cmd.empty()) return;
    gchar** argv = nullptr;
    if (!g_shell_parse_argv(cmd.c_str(), nullptr, &argv, nullptr)) return;
    g_spawn_async(nullptr, argv, nullptr,
                  GSpawnFlags(G_SPAWN_SEARCH_PATH | G_SPAWN_STDOUT_TO_DEV_NULL | G_SPAWN_STDERR_TO_DEV_NULL),
                  nullptr, nullptr, nullptr, nullptr);
    g_strfreev(argv);
}

void Platform::applyTheme(const json& theme) {
    std::string t = theme.is_string() ? theme.get<std::string>() : "";
    bool dark = t == "dark" ? true : t == "light" ? false : systemPrefersDark();
    g_object_set(gtk_settings_get_default(), "gtk-application-prefer-dark-theme", dark, nullptr);
}

void Platform::openExternal(const std::string& link) {
    gchar* scheme = g_uri_parse_scheme(link.c_str());
    std::string s = scheme ? g_ascii_strdown(scheme, -1) : "";
    g_free(scheme);
    if (s != "http" && s != "https" && s != "mailto") return;
    g_app_info_launch_default_for_uri(link.c_str(), nullptr, nullptr);
}

json Platform::fontFamilies() {
    PangoFontMap* map = pango_cairo_font_map_get_default();
    PangoFontFamily** families = nullptr;
    int n = 0;
    pango_font_map_list_families(map, &families, &n);
    std::vector<std::pair<std::string, bool>> list;
    for (int i = 0; i < n; i++) {
        const char* name = pango_font_family_get_name(families[i]);
        if (!name || name[0] == '.') continue;
        list.push_back({name, bool(pango_font_family_is_monospace(families[i]))});
    }
    g_free(families);
    std::sort(list.begin(), list.end());
    json out = json::array();
    for (auto& [name, mono] : list) out.push_back({{"name", name}, {"mono", mono}});
    return out;
}

std::string Platform::shortcutLabel(const std::vector<std::string>& mods, const std::string& key) {
    auto [m, k] = linuxKey(mods, key);
    std::string out;
    for (auto& x : m) out += x == "ctrl" ? "Ctrl+" : x == "shift" ? "Shift+" : "Alt+";
    if (k.size() == 1) k[0] = g_ascii_toupper(k[0]);
    return out + k;
}

std::string Platform::accelerator(const std::vector<std::string>& mods, const std::string& key) {
    auto [m, k] = linuxKey(mods, key);
    std::string out;
    for (auto& x : m) out += x == "ctrl" ? "<Control>" : x == "shift" ? "<Shift>" : "<Alt>";
    static const std::map<std::string, std::string> names = {
        {"=", "equal"}, {"+", "plus"}, {"-", "minus"}, {"0", "0"}, {"[", "bracketleft"}, {"]", "bracketright"}};
    auto it = names.find(k);
    return out + (it != names.end() ? it->second : k);
}

std::string Platform::keyCombo(const std::vector<std::string>& mods, const std::string& key) {
    auto [m, k] = linuxKey(mods, key);
    std::string out;
    for (auto& x : m) out += x + "+";
    for (auto& ch : k) ch = g_ascii_tolower(ch);
    return out + k;
}

void Platform::reveal(const fs::path& p) {
    gchar* uri = g_filename_to_uri(p.c_str(), nullptr, nullptr);
    if (uri) g_app_info_launch_default_for_uri(uri, nullptr, nullptr);
    g_free(uri);
}

void Platform::revealItem(const fs::path& p) {
    gchar* uri = g_filename_to_uri(p.c_str(), nullptr, nullptr);
    if (!uri) return;
    GDBusConnection* bus = g_bus_get_sync(G_BUS_TYPE_SESSION, nullptr, nullptr);
    if (!bus) { g_free(uri); return reveal(p.parent_path()); }
    const gchar* uris[] = {uri, nullptr};
    auto* parent = new fs::path(p.parent_path());
    g_dbus_connection_call(bus, "org.freedesktop.FileManager1", "/org/freedesktop/FileManager1",
                           "org.freedesktop.FileManager1", "ShowItems", g_variant_new("(^ass)", uris, ""),
                           nullptr, G_DBUS_CALL_FLAGS_NONE, 3000, nullptr,
                           [](GObject* src, GAsyncResult* res, gpointer d) {
                               std::unique_ptr<fs::path> parent(static_cast<fs::path*>(d));
                               GVariant* r = g_dbus_connection_call_finish(G_DBUS_CONNECTION(src), res, nullptr);
                               if (r) g_variant_unref(r);
                               else reveal(*parent);   // no FileManager1 service
                           }, parent);
    g_object_unref(bus);
    g_free(uri);
}

void Platform::noteRecent(const fs::path& p) {
    gchar* uri = g_filename_to_uri(p.c_str(), nullptr, nullptr);
    if (uri) gtk_recent_manager_add_item(gtk_recent_manager_get_default(), uri);
    g_free(uri);
}

void Platform::alert(GtkWindow* parent, const std::string& title, const std::string& detail) {
    GtkAlertDialog* a = gtk_alert_dialog_new("%s", title.c_str());
    gtk_alert_dialog_set_detail(a, detail.c_str());
    gtk_alert_dialog_show(a, parent);
    g_object_unref(a);
}

void Platform::installCLI(GtkWindow* parent) {
    std::error_code ec;
    fs::path source = fs::read_symlink("/proc/self/exe", ec);
    fs::path dir = homeDir() / ".local" / "bin";
    fs::path target = dir / "paper";
    if (fs::exists(fs::symlink_status(target, ec)) && !fs::is_symlink(target, ec))
        return alert(parent, "Can't install", target.string() + " exists and isn't Paper's link; remove it first.");
    fs::create_directories(dir, ec);
    fs::remove(target, ec);
    fs::create_symlink(source, target, ec);
    if (ec) return alert(parent, "Can't install", ec.message());
    std::string path = g_getenv("PATH") ?: "";
    std::string note = (":" + path + ":").find(":" + dir.string() + ":") == std::string::npos
        ? "\n\n" + dir.string() + " is not on your PATH yet." : "";
    alert(parent, "Installed the paper command",
          target.string() + " → " + source.string() + "\n\nOpen a new terminal and run:  paper notes.md" + note);
}
