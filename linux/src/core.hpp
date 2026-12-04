#pragma once
// Portable shell logic (no GTK widgets): files, settings, menu spec, plugins,
// AI config, workspace. Mirrors Sources/Core.swift.
#include <nlohmann/json.hpp>
#include <filesystem>
#include <functional>
#include <optional>
#include <string>
#include <vector>

using json = nlohmann::json;
namespace fs = std::filesystem;

/// Where web/, config/, plugins/ live (installed share/paper or the source tree).
const fs::path& resourceDir();
inline fs::path webRoot() { return resourceDir() / "web"; }
inline fs::path configDefaults() { return resourceDir() / "config"; }

void debugLog(const std::string& s);
/// JSON text for a JS literal; invalid UTF-8 is replaced, not thrown.
std::string jsonText(const json& j);
fs::path homeDir();
/// Absolute, normalised, without trailing "/".
fs::path standardized(const fs::path& p);

namespace Files {
/// A missing file reads as empty, like vim editing a new file.
std::string read(const fs::path& p);           // throws std::runtime_error
void write(const std::string& text, const fs::path& p);  // atomic; throws
/// `~` expands; relative paths are relative to `file`'s folder (else
/// `folder`, else home).
fs::path resolve(const std::string& path, const std::optional<fs::path>& file,
                 const std::optional<fs::path>& folder = std::nullopt);
}

/// The sidebar's file operations (`fileOp` messages), confined to `folder`.
namespace FileOps {
/// op: newFile | newFolder | rename (to `to`) | trash. Returns the resulting
/// path; throws std::runtime_error with a message for the page.
fs::path run(const std::string& op, const std::string& path, const std::string& to,
             const std::optional<fs::path>& folder);
}

/// Page settings in $PAPER_HOME/settings.json; the page owns keys and defaults.
namespace Settings {
fs::path path();
json all();
void set(const std::string& key, const json& value);
fs::path prepareForEditing();
}

/// The user's config script, $PAPER_HOME/init.js (web/js/config.js runs it).
namespace Config {
fs::path path();
/// { path, source } for the page; source "" when there is no file.
json load();
/// Create it from the bundled template (config/init.js) if missing.
fs::path prepareForEditing();
}

/// web/menu.json, decoded.
struct MenuSpec {
    struct Check { std::string key; json value; json fallback; };
    struct Item {
        bool separator = false;
        std::string title, command, key;
        std::vector<std::string> mods;
        bool hidden = false;
        std::optional<Check> check;
        std::optional<std::vector<Item>> submenu;
    };
    struct Menu { std::string title; std::vector<Item> items; };
    std::vector<Menu> menus;

    static std::optional<MenuSpec> load(const fs::path& p);
    /// First visible shortcut per command, formatted by `format`.
    std::map<std::string, std::string> shortcuts(
        const std::function<std::string(const std::vector<std::string>&, const std::string&)>& format) const;
};

struct Plugin {
    struct Option { std::string title; std::vector<std::string> args; std::optional<std::string> output; };
    std::string id;
    fs::path dir;
    std::string title, description, input, output, run;
    std::vector<std::string> args;
    std::vector<Option> options;
    double timeout = 120;
    std::string role, prompt;
    bool hidden = false;
    /// What the page needs to list and run it (no paths or commands).
    json pageInfo() const;
};

struct PluginResult { bool ok; std::string output; };

/// Swap files, $PAPER_HOME/swap: a window's unsaved text (written by the page a
/// moment after edits, removed once saved or closed), to recover after a crash.
/// One per file, named after its path (/a/b.txt -> %a%b.txt.swp), or
/// untitled-<id>.swp. JSON: { version, path, text, cursor, pid, time }.
namespace Swap {
fs::path directory();
fs::path forFile(const fs::path& file);
fs::path forUntitled(const std::string& id);
std::string newUntitledId();
/// The id in an untitled-<id>.swp name, or "".
std::string untitledId(const fs::path& swap);
bool inDirectory(const fs::path& p);
std::optional<json> read(const fs::path& swap);
void write(const fs::path& swap, const json& data);
void remove(const fs::path& swap);
/// Written by another Paper process that is still running?
bool ownerRunning(const json& data);
/// untitled-*.swp left by Paper processes that are gone (after a crash).
std::vector<fs::path> strayUntitled();
/// Every swap file, newest first: [{ swap, path, time, pid, inUse, mine, lines }] (for :recover).
json list();
/// At launch: remove swap files that hold nothing unsaved (the file on disk has
/// the same text) and whose Paper is gone. The rest stay until recovered or deleted.
void cleanStale();
}

namespace Plugins {
fs::path home();       // $PAPER_HOME, default ~/.paper
fs::path directory();  // home/plugins
std::vector<Plugin> load();
/// Copy bundled plugins into directory() unless already there.
void installBundled(const fs::path& bundled);
/// Run through the login shell with `input` on stdin; `done` on the main loop.
void run(const Plugin& plugin, std::optional<int> option, const std::string& prompt,
         const std::string& input, const std::string& file,
         const std::map<std::string, std::string>& extraEnv,
         std::function<void(PluginResult)> done);
}

namespace AIConfig {
fs::path userPath();
fs::path effectivePath();
fs::path prepareForEditing();
bool affectsExtensions(const fs::path& p);
}

/// Everything the page needs about plugins and templates — never keys.
struct Extensions {
    std::vector<Plugin> plugins;
    json templates = json::array();
    std::string provider = "auto";
    std::vector<std::string> errors;
    static Extensions load();
    json pageInfo() const;
};

namespace Workspace {
/// The git repository containing `file`, else its folder; home for none.
fs::path root(const std::optional<fs::path>& file);
/// One directory: folders first, then files, natural order, no dotfiles.
json list(const fs::path& dir);
/// Every file under root (relative, sorted), skipping dotfiles and build dirs.
std::pair<std::vector<std::string>, bool> allFiles(const fs::path& root, size_t limit = 20000);
}
