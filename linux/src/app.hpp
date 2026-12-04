#pragma once
// App lifecycle, window list, menus (from web/menu.json) and settings fan-out
// (Sources/AppDelegate.swift).
#include "windows.hpp"

class App {
public:
    static App& shared();
    GtkApplication* gtk = nullptr;
    std::vector<std::shared_ptr<EditorWindow>> editors;
    std::map<std::string, std::string> shortcuts;
    Extensions extensions;
    const json& fonts();

    void startup();
    /// Editor that menu commands go to (the active window's, else the last).
    std::shared_ptr<EditorWindow> current();
    /// `folder`: the folder of the window it was asked from (its sidebar too).
    std::shared_ptr<EditorWindow> newDocument(const std::optional<fs::path>& folder = std::nullopt);
    /// A sidebar renamed `from`: windows editing it (or a file inside it) follow.
    void moved(const fs::path& from, const fs::path& to);
    /// The window showing it (nullptr: not opened).
    std::shared_ptr<EditorWindow> openFile(const fs::path& p, const std::optional<fs::path>& folder = std::nullopt);
    std::shared_ptr<EditorWindow> openFolder(const fs::path& dir);
    void removeEditor(EditorWindow* e);

    void settingChanged(const std::string& key, const json& value, EditorWindow* source);
    void reloadSettings();
    void reloadExtensions();
    /// init.js changed: run it again in every editor.
    void reloadConfig();
    /// Shortcuts the user's init.js changed, { command: combo | "" } (keymap.js
    /// publish): shown in the F10 menu.
    void applyKeymap(const json& keys);
    /// Default bindings for the page, { combo: command } (menu.json + F10).
    json bindings() const;
    /// A shell command requested by a page (palette / ex / shortcut) for `window`.
    void runHostCommand(const std::string& name, GtkWindow* window);
    /// A menu item / shortcut: native commands here, others to the current page.
    void runMenuCommand(const std::string& name, GtkWindow* window);
    void showMenu(GtkWindow* window);
    void quit();
    /// Once, at launch: a window for each Untitled swap file a crashed Paper left.
    void recoverUntitled();

private:
    std::optional<MenuSpec> menuSpec;
    std::optional<json> fontList;
    GMenu* menuModel = nullptr;
    std::map<std::string, std::string> keyOverrides;  // command -> combo ("" = none), from init.js
    void rebuildMenu();
    std::vector<std::pair<std::string, MenuSpec::Check>> checks;  // action name -> setting
    GMenu* buildMenu(const std::vector<MenuSpec::Item>& items);
    void refreshChecks();
    std::string keyScript() const;
    void chooseFolder(GtkWindow* parent);
    void openDocument(GtkWindow* parent);
};

/// Commands a page may ask the shell to run (Host.post({type:'command'})) and
/// menu items that are handled natively rather than by the page.
bool isNativeCommand(const std::string& name);
json nativeCommandNames();
