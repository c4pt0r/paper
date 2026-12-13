#pragma once
// Export (Sources/Exporter.swift): write the document made by web/js/export.js
// as HTML, PDF or PNG files.
#include "core.hpp"
#include <functional>

namespace Exporter {
struct Page { double y, h; };
struct Job {
    std::string format;  // html | pdf | png
    std::string html;
    double width = 0;    // CSS px
    double scale = 1;    // image pixels per CSS px
    std::vector<Page> pages;
    static std::optional<Job> from(const json& m);
};
/// The files written, or an error.
struct Result { std::vector<std::string> files; std::string error; };

/// Renders out of sight; `done` runs once, on the main loop.
void write(const Job& job, const fs::path& target, std::function<void(Result)> done);

/// "a.png" -> "a-1.png", "a-2.png" …, avoiding names that are taken: "a 2-1.png" …
std::vector<fs::path> numbered(const fs::path& target, size_t count);

/// A local image as a data: URL, for the page to embed. Images only; throws.
std::string imageDataURL(const fs::path& path);
}
