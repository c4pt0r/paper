#include "core.hpp"

#include <gio/gio.h>
#include <glib.h>
#include <sys/stat.h>
#include <signal.h>
#include <cerrno>
#include <cstdio>
#include <unistd.h>

#include <algorithm>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <memory>
#include <set>
#include <sstream>

// ---- basics ---------------------------------------------------------------------

void debugLog(const std::string& s) {
    if (std::getenv("PAPER_DEBUG")) std::cerr << s << std::endl;
}

std::string jsonText(const json& j) {
    return j.dump(-1, ' ', false, json::error_handler_t::replace);
}

fs::path homeDir() { return fs::path(g_get_home_dir()); }

fs::path standardized(const fs::path& p) {
    fs::path a = fs::absolute(p).lexically_normal();
    std::string s = a.string();
    while (s.size() > 1 && s.back() == '/') s.pop_back();
    return fs::path(s);
}

static fs::path expandTilde(const std::string& p) {
    if (p == "~") return homeDir();
    if (p.rfind("~/", 0) == 0) return homeDir() / p.substr(2);
    return fs::path(p);
}

static bool hasResources(const fs::path& d) {
    std::error_code ec;
    return fs::exists(d / "web" / "index.html", ec);
}

const fs::path& resourceDir() {
    static const fs::path dir = [] {
        if (const char* e = std::getenv("PAPER_RESOURCES"); e && *e) return fs::path(e);
        std::error_code ec;
        fs::path exe = fs::read_symlink("/proc/self/exe", ec).parent_path();
        for (const fs::path& c : {exe / ".." / "share" / "paper", exe / "..", exe / ".." / "..", exe / ".." / ".." / ".."})
            if (hasResources(c)) return standardized(c);
        return standardized(exe / ".." / "share" / "paper");
    }();
    return dir;
}

static std::optional<json> readJSON(const fs::path& p, std::string* error = nullptr) {
    std::ifstream f(p);
    if (!f) return std::nullopt;
    try {
        return json::parse(f);
    } catch (const std::exception& e) {
        if (error) *error = p.filename().string() + ": " + e.what();
        return std::nullopt;
    }
}

// ---- Files ----------------------------------------------------------------------

std::string Files::read(const fs::path& p) {
    std::error_code ec;
    if (!fs::exists(p, ec)) return "";
    std::ifstream f(p, std::ios::binary);
    if (!f) throw std::runtime_error("can't read " + p.string());
    std::ostringstream ss;
    ss << f.rdbuf();
    std::string s = ss.str();
    if (!g_utf8_validate(s.data(), s.size(), nullptr)) {
        gchar* fixed = g_utf8_make_valid(s.data(), s.size());
        s = fixed;
        g_free(fixed);
    }
    return s;
}

void Files::write(const std::string& text, const fs::path& p) {
    GError* err = nullptr;
    if (!g_file_set_contents(p.c_str(), text.data(), text.size(), &err)) {
        std::string m = err ? err->message : "write failed";
        g_clear_error(&err);
        throw std::runtime_error(m);
    }
}

fs::path Files::resolve(const std::string& path, const std::optional<fs::path>& file,
                        const std::optional<fs::path>& folder) {
    fs::path e = expandTilde(path);
    if (e.is_absolute()) return standardized(e);
    fs::path base = file ? file->parent_path() : folder ? *folder : homeDir();
    return standardized(base / e);
}

// ---- FileOps --------------------------------------------------------------------

fs::path FileOps::run(const std::string& op, const std::string& raw, const std::string& rawTo,
                      const std::optional<fs::path>& folder) {
    using std::runtime_error;
    if (!folder) throw runtime_error("no folder is open in this window");
    std::string root = standardized(*folder).string();
    auto within = [&](const fs::path& p) { return p.string().rfind(root + "/", 0) == 0; };
    fs::path path = standardized(raw);
    if (!within(path)) throw runtime_error("not inside " + folder->filename().string() + ": " + raw);
    std::string name = path.filename().string();
    std::error_code ec;
    if (op == "newFile" || op == "newFolder") {
        if (fs::exists(fs::symlink_status(path, ec))) throw runtime_error("\"" + name + "\" already exists");
        if (op == "newFolder") {
            if (!fs::create_directories(path, ec) || ec) throw runtime_error("can't create \"" + name + "\": " + ec.message());
        } else {
            fs::create_directories(path.parent_path(), ec);
            if (ec) throw runtime_error("can't create \"" + name + "\": " + ec.message());
            std::ofstream f(path, std::ios::binary);
            if (!f) throw runtime_error("can't create \"" + name + "\"");
        }
        return path;
    }
    if (op == "rename") {
        fs::path to = standardized(rawTo);
        if (!within(to)) throw runtime_error("not inside " + folder->filename().string() + ": " + rawTo);
        if (fs::exists(fs::symlink_status(to, ec))) throw runtime_error("\"" + to.filename().string() + "\" already exists");
        fs::rename(path, to, ec);
        if (ec) throw runtime_error("can't rename \"" + name + "\": " + ec.message());
        return to;
    }
    if (op == "trash") {
        GFile* f = g_file_new_for_path(path.c_str());
        GError* err = nullptr;
        bool ok = g_file_trash(f, nullptr, &err);
        g_object_unref(f);
        if (!ok) {
            std::string msg = err ? err->message : "failed";
            g_clear_error(&err);
            throw runtime_error("can't move \"" + name + "\" to the Trash: " + msg);
        }
        return path;
    }
    throw runtime_error("unknown file operation: " + op);
}

// ---- Settings -------------------------------------------------------------------

fs::path Settings::path() { return Plugins::home() / "settings.json"; }

static void writeSettings(const json& s) {
    std::error_code ec;
    fs::create_directories(Plugins::home(), ec);
    try { Files::write(s.dump(2) + "\n", Settings::path()); } catch (...) {}
}

json Settings::all() {
    auto j = readJSON(path());
    return j && j->is_object() ? *j : json::object();
}

void Settings::set(const std::string& key, const json& value) {
    json s = all();
    if (value.is_null()) s.erase(key); else s[key] = value;
    writeSettings(s);
}

fs::path Settings::prepareForEditing() {
    std::error_code ec;
    if (!fs::exists(path(), ec)) writeSettings(all());
    return path();
}

// ---- Config (init.js) -----------------------------------------------------------

fs::path Config::path() { return Plugins::home() / "init.js"; }

json Config::load() {
    std::ifstream f(path());
    std::stringstream ss;
    if (f) ss << f.rdbuf();
    return {{"path", path().string()}, {"source", ss.str()}};
}

fs::path Config::prepareForEditing() {
    std::error_code ec;
    if (!fs::exists(path(), ec)) {
        fs::create_directories(Plugins::home(), ec);
        fs::copy_file(configDefaults() / "init.js", path(), ec);
    }
    return path();
}

// ---- MenuSpec -------------------------------------------------------------------

static std::vector<MenuSpec::Item> menuItems(const json& list) {
    std::vector<MenuSpec::Item> out;
    for (const auto& raw : list) {
        MenuSpec::Item i;
        if (!raw.is_object()) { i.separator = true; out.push_back(i); continue; }  // "-"
        i.title = raw.value("title", "");
        i.command = raw.value("command", "");
        i.key = raw.value("key", "");
        i.mods = raw.contains("mods") ? raw["mods"].get<std::vector<std::string>>() : std::vector<std::string>{"cmd"};
        i.hidden = raw.value("hidden", false);
        if (raw.contains("checked") && raw["checked"].is_object()) {
            const auto& c = raw["checked"];
            if (c.contains("setting") && c.contains("value"))
                i.check = MenuSpec::Check{c["setting"].get<std::string>(), c["value"], c.value("default", json())};
        }
        if (raw.contains("items")) i.submenu = menuItems(raw["items"]);
        out.push_back(std::move(i));
    }
    return out;
}

std::optional<MenuSpec> MenuSpec::load(const fs::path& p) {
    auto j = readJSON(p);
    if (!j) return std::nullopt;
    MenuSpec spec;
    for (const auto& m : (*j)["menus"])
        spec.menus.push_back({m.value("title", ""), menuItems(m.value("items", json::array()))});
    return spec;
}

std::map<std::string, std::string> MenuSpec::shortcuts(
    const std::function<std::string(const std::vector<std::string>&, const std::string&)>& format) const {
    std::map<std::string, std::string> out;
    std::function<void(const std::vector<Item>&)> visit = [&](const std::vector<Item>& items) {
        for (const auto& i : items) {
            if (i.separator) continue;
            if (i.submenu) { visit(*i.submenu); continue; }
            if (!i.key.empty() && !i.hidden && !out.count(i.command)) out[i.command] = format(i.mods, i.key);
        }
    };
    for (const auto& m : menus) visit(m.items);
    return out;
}

// ---- Plugins --------------------------------------------------------------------

json Plugin::pageInfo() const {
    json opts = json::array();
    for (const auto& o : options) {
        json d = {{"title", o.title}};
        if (o.output) d["output"] = *o.output;
        opts.push_back(d);
    }
    return {{"id", id}, {"title", title}, {"description", description}, {"input", input},
            {"output", output}, {"role", role}, {"prompt", prompt}, {"hidden", hidden}, {"options", opts}};
}

fs::path Plugins::home() {
    if (const char* h = std::getenv("PAPER_HOME"); h && *h) return standardized(expandTilde(h));
    return homeDir() / ".paper";
}

fs::path Plugins::directory() { return home() / "plugins"; }

std::vector<Plugin> Plugins::load() {
    std::vector<fs::path> dirs;
    std::error_code ec;
    for (const auto& e : fs::directory_iterator(directory(), ec)) dirs.push_back(e.path());
    std::sort(dirs.begin(), dirs.end(), [](auto& a, auto& b) { return a.filename() < b.filename(); });
    std::vector<Plugin> out;
    for (const auto& dir : dirs) {
        auto j = readJSON(dir / "plugin.json");
        if (!j || !j->is_object()) continue;
        std::string run = j->value("run", "");
        if (run.empty()) continue;
        Plugin p;
        p.id = dir.filename().string();
        p.dir = dir;
        p.title = j->value("title", p.id);
        p.description = j->value("description", "");
        p.input = j->value("input", "selection");
        p.output = j->value("output", "insertAfter");
        p.run = run;
        if (j->contains("args")) p.args = (*j)["args"].get<std::vector<std::string>>();
        for (const auto& o : j->value("options", json::array())) {
            Plugin::Option opt{o.value("title", "?"), {}, std::nullopt};
            if (o.contains("args")) opt.args = o["args"].get<std::vector<std::string>>();
            if (o.contains("output") && o["output"].is_string()) opt.output = o["output"].get<std::string>();
            p.options.push_back(opt);
        }
        p.timeout = j->value("timeout", 120.0);
        p.role = j->value("role", "");
        p.prompt = j->value("prompt", "");
        p.hidden = j->value("hidden", false);
        out.push_back(std::move(p));
    }
    return out;
}

void Plugins::installBundled(const fs::path& bundled) {
    std::error_code ec;
    fs::create_directories(directory(), ec);
    for (const auto& e : fs::directory_iterator(bundled, ec)) {
        if (!fs::exists(e.path() / "plugin.json")) continue;
        fs::path dst = directory() / e.path().filename();
        if (!fs::exists(dst)) fs::copy(e.path(), dst, fs::copy_options::recursive, ec);
    }
}

namespace {
struct PluginRun {
    GSubprocess* proc = nullptr;
    guint timer = 0;
    bool timedOut = false;
    double timeout = 0;
    std::function<void(PluginResult)> done;
};

void pluginFinished(GObject* src, GAsyncResult* res, gpointer data) {
    std::unique_ptr<PluginRun> r(static_cast<PluginRun*>(data));
    if (r->timer) g_source_remove(r->timer);
    gchar *out = nullptr, *err = nullptr;
    GError* e = nullptr;
    PluginResult result;
    if (!g_subprocess_communicate_utf8_finish(G_SUBPROCESS(src), res, &out, &err, &e)) {
        result = {false, e ? e->message : "plugin failed"};
    } else if (r->timedOut) {
        result = {false, "timed out after " + std::to_string(int(r->timeout)) + "s"};
    } else if (!g_subprocess_get_successful(r->proc)) {
        std::string msg = err ? err : "";
        msg.erase(0, msg.find_first_not_of(" \t\r\n"));
        msg.erase(msg.find_last_not_of(" \t\r\n") + 1);
        if (msg.empty()) {
            int st = g_subprocess_get_if_exited(r->proc) ? g_subprocess_get_exit_status(r->proc)
                                                         : g_subprocess_get_term_sig(r->proc);
            msg = "exit status " + std::to_string(st);
        }
        result = {false, msg};
    } else {
        result = {true, out ? out : ""};
    }
    g_clear_error(&e);
    g_free(out);
    g_free(err);
    g_object_unref(r->proc);
    r->done(result);
}
}  // namespace

void Plugins::run(const Plugin& plugin, std::optional<int> option, const std::string& prompt,
                  const std::string& input, const std::string& file,
                  const std::map<std::string, std::string>& extraEnv,
                  std::function<void(PluginResult)> done) {
    std::vector<std::string> args = plugin.args;
    std::string optionTitle;
    if (option && *option >= 0 && *option < int(plugin.options.size())) {
        const auto& o = plugin.options[*option];
        args.insert(args.end(), o.args.begin(), o.args.end());
        optionTitle = o.title;
    }
    std::error_code ec;
    std::string exe = plugin.run[0] == '/' ? plugin.run
        : fs::exists(plugin.dir / plugin.run, ec) ? (plugin.dir / plugin.run).string() : plugin.run;

    // through the user's login shell (PATH from their profile), after sourcing
    // $PAPER_HOME/env where API keys can live
    const char* us = std::getenv("SHELL");
    std::string userShell = us ? us : "";
    auto endsWith = [](const std::string& s, const char* t) {
        size_t n = strlen(t);
        return s.size() >= n && s.compare(s.size() - n, n, t) == 0;
    };
    bool login = endsWith(userShell, "zsh") || endsWith(userShell, "bash");
    std::string shell = login ? userShell : "/bin/sh";
    const char* script =
        "export PATH=\"$PATH:$HOME/.local/bin:/usr/local/bin:/home/linuxbrew/.linuxbrew/bin\"\n"
        "[ -f \"$PAPER_HOME/env\" ] && . \"$PAPER_HOME/env\"\n"
        "exec \"$@\"\n";
    std::vector<std::string> argv = {shell, login ? "-lc" : "-c", script, "paper-plugin", exe};
    argv.insert(argv.end(), args.begin(), args.end());
    std::vector<const char*> cargv;
    for (auto& a : argv) cargv.push_back(a.c_str());
    cargv.push_back(nullptr);

    GSubprocessLauncher* l = g_subprocess_launcher_new(GSubprocessFlags(
        G_SUBPROCESS_FLAGS_STDIN_PIPE | G_SUBPROCESS_FLAGS_STDOUT_PIPE | G_SUBPROCESS_FLAGS_STDERR_PIPE));
    g_subprocess_launcher_set_cwd(l, plugin.dir.c_str());
    g_subprocess_launcher_setenv(l, "PAPER_HOME", home().c_str(), TRUE);
    g_subprocess_launcher_setenv(l, "PAPER_PLUGIN_DIR", plugin.dir.c_str(), TRUE);
    g_subprocess_launcher_setenv(l, "PAPER_FILE", file.c_str(), TRUE);
    g_subprocess_launcher_setenv(l, "PAPER_OPTION", optionTitle.c_str(), TRUE);
    g_subprocess_launcher_setenv(l, "PAPER_PROMPT", prompt.c_str(), TRUE);
    for (const auto& [k, v] : extraEnv) g_subprocess_launcher_setenv(l, k.c_str(), v.c_str(), TRUE);
    GError* e = nullptr;
    GSubprocess* proc = g_subprocess_launcher_spawnv(l, cargv.data(), &e);
    g_object_unref(l);
    if (!proc) {
        std::string msg = "can't start " + exe + ": " + (e ? e->message : "?");
        g_clear_error(&e);
        done({false, msg});
        return;
    }
    auto* r = new PluginRun{proc, 0, false, plugin.timeout, std::move(done)};
    r->timer = g_timeout_add_seconds(guint(std::max(1.0, plugin.timeout)), [](gpointer d) -> gboolean {
        auto* r = static_cast<PluginRun*>(d);
        r->timer = 0;
        r->timedOut = true;
        g_subprocess_send_signal(r->proc, SIGTERM);
        return G_SOURCE_REMOVE;
    }, r);
    g_subprocess_communicate_utf8_async(proc, input.c_str(), nullptr, pluginFinished, r);
}

// ---- AI config ------------------------------------------------------------------

fs::path AIConfig::userPath() { return Plugins::home() / "ai.json"; }

fs::path AIConfig::effectivePath() {
    std::error_code ec;
    return fs::exists(userPath(), ec) ? userPath() : configDefaults() / "ai.json";
}

fs::path AIConfig::prepareForEditing() {
    std::error_code ec;
    if (!fs::exists(userPath(), ec)) {
        fs::create_directories(Plugins::home(), ec);
        fs::copy_file(configDefaults() / "ai.json", userPath(), ec);
    }
    chmod(userPath().c_str(), 0600);  // it holds API keys
    return userPath();
}

bool AIConfig::affectsExtensions(const fs::path& p) {
    std::string s = standardized(p).string();
    return s == standardized(userPath()).string()
        || s.rfind(standardized(Plugins::directory()).string() + "/", 0) == 0;
}

Extensions Extensions::load() {
    Extensions e;
    e.plugins = Plugins::load();
    std::string error;
    auto cfg = readJSON(AIConfig::effectivePath(), &error);
    if (cfg && cfg->is_object()) {
        if ((*cfg).contains("templates") && (*cfg)["templates"].is_array()) e.templates = (*cfg)["templates"];
        e.provider = cfg->value("provider", "auto");
    }
    if (!error.empty()) e.errors.push_back("ai.json: " + error);
    return e;
}

json Extensions::pageInfo() const {
    json ps = json::array();
    for (const auto& p : plugins) ps.push_back(p.pageInfo());
    return {{"plugins", ps}, {"templates", templates}, {"provider", provider}, {"errors", errors}};
}

// ---- Workspace ------------------------------------------------------------------

static const std::set<std::string> skipped = {"node_modules", "build", "dist", "target", "__pycache__", "Pods", "DerivedData"};

/// Finder-like natural order ("file2" < "file10"), case-insensitive.
static bool naturalLess(const std::string& a, const std::string& b) {
    gchar* ka = g_utf8_collate_key_for_filename(a.c_str(), -1);
    gchar* kb = g_utf8_collate_key_for_filename(b.c_str(), -1);
    bool r = strcmp(ka, kb) < 0;
    g_free(ka);
    g_free(kb);
    return r;
}

fs::path Workspace::root(const std::optional<fs::path>& file) {
    if (!file) return homeDir();
    fs::path dir = standardized(file->parent_path());
    std::error_code ec;
    for (fs::path d = dir; d != d.root_path() && !d.empty(); d = d.parent_path())
        if (fs::exists(d / ".git", ec)) return d;
    return dir;
}

json Workspace::list(const fs::path& dir) {
    std::vector<std::pair<std::string, bool>> items;
    std::error_code ec;
    for (const auto& e : fs::directory_iterator(dir, ec)) {
        std::string name = e.path().filename().string();
        if (name.empty() || name[0] == '.') continue;
        items.push_back({name, e.is_directory(ec)});
    }
    std::sort(items.begin(), items.end(), [](auto& a, auto& b) {
        return a.second != b.second ? a.second : naturalLess(a.first, b.first);
    });
    json out = json::array();
    for (auto& [n, d] : items) out.push_back({{"name", n}, {"dir", d}});
    return out;
}

std::pair<std::vector<std::string>, bool> Workspace::allFiles(const fs::path& root, size_t limit) {
    std::vector<std::string> files;
    bool truncated = false;
    std::error_code ec;
    std::string base = standardized(root).string();
    fs::recursive_directory_iterator it(root, fs::directory_options::skip_permission_denied, ec), end;
    for (; !ec && it != end; it.increment(ec)) {
        std::string name = it->path().filename().string();
        bool isDir = it->is_directory(ec);
        if (name.empty() || name[0] == '.' || (isDir && skipped.count(name))) {
            if (isDir) it.disable_recursion_pending();
            continue;
        }
        if (!it->is_regular_file(ec)) continue;
        std::string p = it->path().lexically_normal().string();
        files.push_back(p.rfind(base + "/", 0) == 0 ? p.substr(base.size() + 1) : p);
        if (files.size() >= limit) { truncated = true; break; }
    }
    std::sort(files.begin(), files.end(), naturalLess);
    return {files, truncated};
}

// ---- swap files -----------------------------------------------------------------

fs::path Swap::directory() { return Plugins::home() / "swap"; }

fs::path Swap::forFile(const fs::path& file) {
    // like nvim: the path with '/' as '%' ('%' doubled); a long one keeps its end + a hash
    std::string out;
    for (char c : standardized(file).string()) {
        if (c == '%') out += "%%";
        else if (c == '/') out += '%';
        else out += c;
    }
    if (out.size() > 200) {
        uint64_t hash = 1469598103934665603ull;   // FNV-1a: stable across runs (as on macOS)
        for (unsigned char c : out) hash = (hash ^ c) * 1099511628211ull;
        char h[17];
        snprintf(h, sizeof h, "%016llx", (unsigned long long)hash);
        out = out.substr(out.size() - 150) + "-" + h;
    }
    return directory() / (out + ".swp");
}

fs::path Swap::forUntitled(const std::string& id) { return directory() / ("untitled-" + id + ".swp"); }

std::string Swap::newUntitledId() {
    static int seq = 0;
    return std::to_string(getpid()) + "-" + std::to_string(g_get_real_time() / 1000) + "-" + std::to_string(++seq);
}

std::string Swap::untitledId(const fs::path& swap) {
    std::string n = swap.filename().string();
    const std::string pre = "untitled-", suf = ".swp";
    if (n.size() <= pre.size() + suf.size() || n.rfind(pre, 0) != 0 || n.substr(n.size() - suf.size()) != suf) return "";
    return n.substr(pre.size(), n.size() - pre.size() - suf.size());
}

bool Swap::inDirectory(const fs::path& p) {
    return standardized(p).parent_path() == standardized(directory());
}

std::optional<json> Swap::read(const fs::path& swap) {
    auto j = readJSON(swap);
    if (!j || !j->is_object() || !(*j).contains("text") || !(*j)["text"].is_string()) return std::nullopt;
    return j;
}

void Swap::write(const fs::path& swap, const json& data) {
    std::error_code ec;
    fs::create_directories(directory(), ec);
    std::string s = data.dump();
    GError* err = nullptr;
    if (!g_file_set_contents_full(swap.c_str(), s.data(), s.size(), G_FILE_SET_CONTENTS_CONSISTENT, 0600, &err)) {
        debugLog(std::string("swap write failed: ") + (err ? err->message : ""));
        g_clear_error(&err);
    }
}

void Swap::remove(const fs::path& swap) {
    std::error_code ec;
    if (inDirectory(swap)) fs::remove(swap, ec);
}

bool Swap::ownerRunning(const json& data) {
    int pid = data.contains("pid") && data["pid"].is_number_integer() ? data["pid"].get<int>() : 0;
    if (pid <= 0 || pid == getpid()) return false;
    if (kill(pid, 0) != 0 && errno != EPERM) return false;
    // a reused pid is some other program: only a Paper counts
    std::error_code ec;
    fs::path exe = fs::read_symlink("/proc/" + std::to_string(pid) + "/exe", ec);
    return ec || exe.filename().string().find("paper") != std::string::npos;
}

json Swap::list() {
    json out = json::array();
    std::error_code ec;
    for (const auto& e : fs::directory_iterator(directory(), ec)) {
        std::string n = e.path().filename().string();
        if (n.find(".swp") == std::string::npos) continue;   // also .swp.1 ...
        auto d = read(e.path());
        if (!d) continue;
        const std::string& text = (*d)["text"].get_ref<const std::string&>();
        int pid = d->value("pid", 0);
        out.push_back({{"swap", e.path().string()}, {"path", d->value("path", "")}, {"time", d->value("time", (int64_t)0)},
                       {"pid", pid}, {"inUse", ownerRunning(*d)}, {"mine", pid == getpid()},
                       {"lines", (int)std::count(text.begin(), text.end(), '\n') + (text.empty() || text.back() == '\n' ? 0 : 1)}});
    }
    std::sort(out.begin(), out.end(), [](const json& a, const json& b) { return a["time"].get<int64_t>() > b["time"].get<int64_t>(); });
    return out;
}

void Swap::cleanStale() {
    std::error_code ec;
    std::vector<fs::path> gone;
    for (const auto& e : fs::directory_iterator(directory(), ec)) {
        auto d = read(e.path());
        if (!d || ownerRunning(*d) || (*d)["pid"] == getpid()) continue;
        std::string path = d->value("path", "");
        if (path.empty() || !fs::is_regular_file(path, ec)) continue;   // Untitled, or a file that is gone: keep
        try {
            if (Files::read(path) == (*d)["text"].get<std::string>()) gone.push_back(e.path());
        } catch (...) {}
    }
    for (const auto& p : gone) Swap::remove(p);
}

std::vector<fs::path> Swap::strayUntitled() {
    std::vector<fs::path> out;
    std::error_code ec;
    for (const auto& e : fs::directory_iterator(directory(), ec)) {
        if (untitledId(e.path()).empty()) continue;
        auto d = read(e.path());
        if (d && !ownerRunning(*d)) out.push_back(e.path());
    }
    std::sort(out.begin(), out.end());
    return out;
}
