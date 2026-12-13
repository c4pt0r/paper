#pragma once
// Editor and preview windows (Sources/EditorWindow.swift, PreviewWindow.swift).
#include "core.hpp"
#include "web.hpp"
#include <gtk/gtk.h>
#include <map>
#include <memory>
#include <set>

/// Standalone markdown preview (web/preview.html) for one editor.
class PreviewWindow {
public:
    explicit PreviewWindow(GtkWindow* editor);
    ~PreviewWindow();
    GtkWindow* window = nullptr;
    void update(const std::string& text, const std::string& dir);
    void scroll(double ratio);
    void setting(const std::string& key, const json& value);
    void setTitle(const std::string& t);
    /// Close without reporting back (the editor closed it).
    void close();
    std::function<void()> onReady, onUserClose;
    /// A shortcut from keys.js: native commands here, the rest to the editor.
    std::function<void(const std::string&)> onMenu;
    WebKitWebView* web = nullptr;

private:
    bool ready = false;
    std::optional<std::pair<std::string, std::string>> pending;
    std::optional<double> pendingRatio;
    void message(const json& m);
};

/// One editor window: a web view running web/index.html, plus its file.
class EditorWindow : public std::enable_shared_from_this<EditorWindow> {
public:
    EditorWindow();
    ~EditorWindow();
    void init();   // after construction (needs shared_from_this)
    void show();

    GtkWindow* window = nullptr;
    WebKitWebView* web = nullptr;
    std::optional<fs::path> url;
    std::optional<fs::path> folder;
    std::unique_ptr<PreviewWindow> preview;
    bool isDirty = false;
    bool isPristine() const { return !url && !isDirty; }

    void command(const std::string& name);
    void setting(const std::string& key, const json& value);
    void open(const fs::path& file);
    void setFolder(const fs::path& dir);
    void extensionsChanged(const Extensions& ext);
    /// A file or folder was renamed (sidebar): follow it if it is, or holds, this file.
    void moved(const fs::path& from, const fs::path& to);
    void reloadConfig(const json& config);
    /// Ask to save if dirty, else close.
    void requestClose();
    /// Called once when the window closes, with its exit status (1 after :cq): `paper --wait`.
    std::vector<std::function<void(int)>> onClosed;
    int exitStatus = 0;
    /// Offer the page a swap file to recover (js/swap.js), now or once it is ready.
    void offerSwap(const fs::path& swap, const json& data, bool inUse);
    bool hasSwapOffer() const { return swapOffered; }

private:
    bool ready = false;
    bool closing = false;
    std::optional<std::string> pendingText;
    // swap file (core.hpp Swap): the one this window writes, and what it was named for
    std::optional<fs::path> swapPath;
    fs::path swapWant;
    std::string untitledId;
    std::optional<json> pendingSwap;
    bool swapOffered = false;
    void writeSwap(const json& m);
    void clearSwap();
    void adoptSwap(const fs::path& swap);
    void checkSwap(const fs::path& file, const std::string& text);
    /// Directories the sidebar shows (`watchDirs`), watched for added / removed entries.
    std::map<std::string, GFileMonitor*> monitors;
    std::vector<std::string> changedDirs;
    guint flushSource = 0;
    void watch(const std::vector<std::string>& paths);
    void dirChanged(const std::string& dir);
    void setURL(const std::optional<fs::path>& u);
    void setDirty(bool d);
    void updateTitle();
    std::string baseTitle() const;
    void save(const std::string& text, const std::optional<fs::path>& target, bool thenClose);
    void message(const json& m);
    void runPlugin(const json& m);
    void openPreview();
    void closePreview();
    void forceClose();
    void print(bool preview);
    void exportDocument(const json& m);
    static gboolean onCloseRequest(GtkWindow*, gpointer);
};
