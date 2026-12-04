#pragma once
// Linux-specific behaviour that is not window plumbing (Sources/Platform.swift):
// input method, appearance, links, fonts, shortcut labels, CLI install.
#include "core.hpp"
#include <gtk/gtk.h>

namespace Platform {
/// The vim mode of the focused editor changed: outside insert/replace, switch
/// the input method to ASCII (fcitx5 / ibus) so it doesn't swallow vim keys.
void vimModeChanged(const std::string& mode);
/// GTK chrome (title bar, dialogs) and prefers-color-scheme follow `theme`.
void applyTheme(const json& theme);
/// Open an http(s)/mailto link in the default app; anything else is ignored.
void openExternal(const std::string& link);
/// Installed font families for the font picker: [{ name, mono }].
json fontFamilies();
/// "Ctrl+Shift+P" — GTK-style shortcut label.
std::string shortcutLabel(const std::vector<std::string>& mods, const std::string& key);
/// GTK accelerator string ("<Control><Shift>p") for menu labels.
std::string accelerator(const std::vector<std::string>& mods, const std::string& key);
/// keys.js binding: "ctrl+shift+p", "f11".
std::string keyCombo(const std::vector<std::string>& mods, const std::string& key);
/// Show a folder in the file manager.
void reveal(const fs::path& p);
/// Select a file or folder in the file manager (FileManager1 over D-Bus, else
/// open its folder).
void revealItem(const fs::path& p);
void noteRecent(const fs::path& p);
/// Symlink this binary as ~/.local/bin/paper, then report in `parent`.
void installCLI(GtkWindow* parent);
void alert(GtkWindow* parent, const std::string& title, const std::string& detail);
}
