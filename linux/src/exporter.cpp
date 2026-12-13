#include "exporter.hpp"
#include <gtk/gtk.h>
#include <webkit/webkit.h>
#include <cmath>
#include <memory>

namespace Exporter {

std::optional<Job> Job::from(const json& m) {
    auto num = [](const json& j, const char* k) { return j.is_object() && j.contains(k) && j[k].is_number() ? j[k].get<double>() : 0.0; };
    Job job;
    if (!m.contains("format") || !m["format"].is_string() || !m.contains("html") || !m["html"].is_string()) return std::nullopt;
    job.format = m["format"];
    job.html = m["html"];
    if (job.format == "html") return job;
    if (job.format != "pdf" && job.format != "png") return std::nullopt;
    job.width = num(m, "width");
    job.scale = std::max(1.0, num(m, "scale"));
    if (m.contains("pages") && m["pages"].is_array())
        for (auto& p : m["pages"]) job.pages.push_back({num(p, "y"), num(p, "h")});
    if (job.width < 1 || job.pages.empty()) return std::nullopt;
    for (auto& p : job.pages) if (p.h < 1) return std::nullopt;
    return job;
}

std::vector<fs::path> numbered(const fs::path& target, size_t count) {
    for (int attempt = 1;; attempt++) {
        std::string base = target.stem().string() + (attempt == 1 ? "" : " " + std::to_string(attempt));
        std::vector<fs::path> files;
        bool taken = false;
        for (size_t i = 1; i <= count; i++) {
            files.push_back(target.parent_path() / (base + "-" + std::to_string(i) + target.extension().string()));
            std::error_code ec;
            taken = taken || fs::exists(files.back(), ec);
        }
        if (!taken) return files;
    }
}

std::string imageDataURL(const fs::path& path) {
    std::string name = path.filename().string();
    gchar* type = g_content_type_guess(path.c_str(), nullptr, 0, nullptr);
    gchar* mime = type ? g_content_type_get_mime_type(type) : nullptr;
    std::string m = mime ? mime : "";
    g_free(mime);
    g_free(type);
    if (m.rfind("image/", 0) != 0) throw std::runtime_error("not an image: " + name);
    std::error_code ec;
    auto size = fs::file_size(path, ec);
    if (ec) throw std::runtime_error("can't read " + name);
    if (size > 50'000'000) throw std::runtime_error("too large: " + name);
    gchar* data = nullptr;
    gsize len = 0;
    if (!g_file_get_contents(path.c_str(), &data, &len, nullptr)) throw std::runtime_error("can't read " + name);
    gchar* b64 = g_base64_encode(reinterpret_cast<const guchar*>(data), len);
    std::string out = "data:" + m + ";base64," + b64;
    g_free(b64);
    g_free(data);
    return out;
}

namespace {
/// One export under way: a web view in a window that is never shown.
struct Run : std::enable_shared_from_this<Run> {
    Job job;
    fs::path target;
    std::function<void(Result)> done;
    std::vector<fs::path> files;
    GtkWindow* window = nullptr;
    WebKitWebView* web = nullptr;
    guint timer = 0;
    bool loaded = false;
    std::shared_ptr<Run> self;   // alive until finish()

    void start() {
        self = shared_from_this();
        WebKitSettings* s = webkit_settings_new();
        webkit_settings_set_enable_javascript_markup(s, FALSE);   // only our own calls below
        webkit_settings_set_print_backgrounds(s, TRUE);
        WebKitNetworkSession* session = webkit_network_session_new_ephemeral();
        web = WEBKIT_WEB_VIEW(g_object_new(WEBKIT_TYPE_WEB_VIEW, "settings", s, "network-session", session, nullptr));
        g_object_unref(s);
        g_object_unref(session);
        bool image = job.format == "png";
        int w = std::lround(job.width * (image ? job.scale : 1));
        if (image) webkit_web_view_set_zoom_level(web, job.scale);
        window = GTK_WINDOW(gtk_window_new());
        gtk_window_set_decorated(window, FALSE);
        gtk_window_set_child(window, GTK_WIDGET(web));
        // never shown, so nobody gives it a size: do it here
        gtk_widget_realize(GTK_WIDGET(window));
        gtk_widget_realize(GTK_WIDGET(web));
        gtk_widget_measure(GTK_WIDGET(web), GTK_ORIENTATION_HORIZONTAL, -1, nullptr, nullptr, nullptr, nullptr);
        gtk_widget_allocate(GTK_WIDGET(web), w, 800, -1, nullptr);

        g_signal_connect(web, "decide-policy", G_CALLBACK(+[](WebKitWebView*, WebKitPolicyDecision* d, WebKitPolicyDecisionType t, gpointer) -> gboolean {
            if (t == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) return FALSE;
            // only the document itself: no frames, no redirects
            bool ok = false;
            if (t == WEBKIT_POLICY_DECISION_TYPE_NAVIGATION_ACTION) {
                auto* a = webkit_navigation_policy_decision_get_navigation_action(WEBKIT_NAVIGATION_POLICY_DECISION(d));
                ok = g_strcmp0(webkit_uri_request_get_uri(webkit_navigation_action_get_request(a)), "about:blank") == 0;
            }
            ok ? webkit_policy_decision_use(d) : webkit_policy_decision_ignore(d);
            return TRUE;
        }), nullptr);
        g_signal_connect(web, "load-changed", G_CALLBACK(+[](WebKitWebView*, WebKitLoadEvent e, gpointer d) {
            if (e == WEBKIT_LOAD_FINISHED) static_cast<Run*>(d)->ready();
        }), this);
        g_signal_connect(web, "web-process-terminated", G_CALLBACK(+[](WebKitWebView*, WebKitWebProcessTerminationReason, gpointer d) {
            static_cast<Run*>(d)->finish("the page could not be rendered");
        }), this);
        // a web image that never arrives must not hang the export
        timer = g_timeout_add_seconds(20, [](gpointer d) -> gboolean {
            auto* r = static_cast<Run*>(d);
            r->timer = 0;
            r->ready();
            return G_SOURCE_REMOVE;
        }, this);
        webkit_web_view_load_html(web, job.html.c_str(), nullptr);
    }

    void ready() {
        if (loaded) return;
        loaded = true;
        if (timer) { g_source_remove(timer); timer = 0; }
        if (job.format == "pdf") return pdf();
        files = job.pages.size() == 1 ? std::vector<fs::path>{target} : numbered(target, job.pages.size());
        image(0);
    }

    void finish(const std::string& error = "") {
        if (!done) return;
        auto cb = std::move(done);
        done = nullptr;
        if (timer) { g_source_remove(timer); timer = 0; }
        g_signal_handlers_disconnect_by_data(web, this);
        Result r;
        r.error = error;
        if (error.empty()) for (auto& f : files) r.files.push_back(f.string());
        cb(r);
        // not inside one of the web view's own signals
        g_idle_add_once([](gpointer d) {
            auto keep = std::move(static_cast<Run*>(d)->self);
            gtk_window_destroy(keep->window);
        }, this);
    }

    // ---- PDF: printed to a file; the document's own page breaks and margins ----------
    void pdf() {
        // WebKitGTK lays a page out 1.25 px wide per point of paper; with 0.75
        // points per px that is 0.9375 of the width the pages were made for
        std::string js = "document.querySelector('.page').style.cssText = 'zoom: 0.9375; width: "
            + std::to_string((int)std::lround(job.width)) + "px';";
        webkit_web_view_evaluate_javascript(web, js.c_str(), -1, nullptr, nullptr, nullptr,
            [](GObject* src, GAsyncResult* res, gpointer d) {
                std::unique_ptr<std::shared_ptr<Run>> run(static_cast<std::shared_ptr<Run>*>(d));
                if (JSCValue* v = webkit_web_view_evaluate_javascript_finish(WEBKIT_WEB_VIEW(src), res, nullptr)) g_object_unref(v);
                if ((*run)->done) (*run)->printPDF();
            }, new std::shared_ptr<Run>(self));
    }

    void printPDF() {
        files = {target};
        const double k = 0.75;   // CSS px -> points (794 px = A4)
        WebKitPrintOperation* op = webkit_print_operation_new(web);
        GtkPrintSettings* s = gtk_print_settings_new();
        gtk_print_settings_set_printer(s, g_dgettext("gtk40", "Print to File"));
        gtk_print_settings_set(s, GTK_PRINT_SETTINGS_OUTPUT_FILE_FORMAT, "pdf");
        gchar* uri = g_filename_to_uri(target.c_str(), nullptr, nullptr);
        gtk_print_settings_set(s, GTK_PRINT_SETTINGS_OUTPUT_URI, uri);
        g_free(uri);
        GtkPaperSize* paper = gtk_paper_size_new_custom("paper-export", "Paper", job.width * k, job.pages[0].h * k, GTK_UNIT_POINTS);
        GtkPageSetup* page = gtk_page_setup_new();
        gtk_page_setup_set_paper_size(page, paper);
        gtk_page_setup_set_top_margin(page, 0, GTK_UNIT_POINTS);
        gtk_page_setup_set_bottom_margin(page, 0, GTK_UNIT_POINTS);
        gtk_page_setup_set_left_margin(page, 0, GTK_UNIT_POINTS);
        gtk_page_setup_set_right_margin(page, 0, GTK_UNIT_POINTS);
        gtk_print_settings_set_paper_size(s, paper);
        webkit_print_operation_set_print_settings(op, s);
        webkit_print_operation_set_page_setup(op, page);
        gtk_paper_size_free(paper);
        g_object_unref(page);
        g_object_unref(s);
        g_signal_connect(op, "failed", G_CALLBACK(+[](WebKitPrintOperation*, GError* e, gpointer d) {
            static_cast<Run*>(d)->finish(e ? e->message : "can't create the PDF");
        }), this);
        g_signal_connect(op, "finished", G_CALLBACK(+[](WebKitPrintOperation* op, gpointer d) {
            static_cast<Run*>(d)->finish();   // no effect after "failed"
            g_object_unref(op);
        }), this);
        webkit_print_operation_print(op);
    }

    // ---- images: the document is moved up and cropped to one page at a time ------------
    void image(size_t i) {
        if (i == job.pages.size()) return finish();
        struct Step { std::shared_ptr<Run> run; size_t i; };
        std::string js = "(() => { const d = document.documentElement, b = document.body;"
            "d.style.overflow = b.style.overflow = 'hidden'; b.style.height = '" + std::to_string((int)std::lround(job.pages[i].h)) + "px';"
            "const p = b.firstElementChild; p.style.position = 'relative';"
            "p.style.top = '" + std::to_string(-(int)std::lround(job.pages[i].y)) + "px'; return d.offsetHeight; })()";
        webkit_web_view_evaluate_javascript(web, js.c_str(), -1, nullptr, nullptr, nullptr,
            [](GObject* src, GAsyncResult* res, gpointer d) {
                if (JSCValue* v = webkit_web_view_evaluate_javascript_finish(WEBKIT_WEB_VIEW(src), res, nullptr)) g_object_unref(v);
                webkit_web_view_get_snapshot(WEBKIT_WEB_VIEW(src), WEBKIT_SNAPSHOT_REGION_FULL_DOCUMENT,
                    WEBKIT_SNAPSHOT_OPTIONS_NONE, nullptr, [](GObject* src, GAsyncResult* res, gpointer d) {
                        std::unique_ptr<Step> step(static_cast<Step*>(d));
                        auto run = step->run;
                        GError* err = nullptr;
                        GdkTexture* t = webkit_web_view_get_snapshot_finish(WEBKIT_WEB_VIEW(src), res, &err);
                        if (!t) {
                            std::string msg = err ? err->message : "can't create the image";
                            g_clear_error(&err);
                            return run->finish(msg);
                        }
                        bool ok = gdk_texture_save_to_png(t, run->files[step->i].c_str());
                        g_object_unref(t);
                        if (!ok) return run->finish("can't write " + run->files[step->i].string());
                        run->image(step->i + 1);
                    }, d);
            }, new Step{self, i});
    }
};
}  // namespace

void write(const Job& job, const fs::path& target, std::function<void(Result)> done) {
    if (job.format == "html") {
        try { Files::write(job.html, target); } catch (const std::exception& e) { return done({{}, e.what()}); }
        return done({{target.string()}, ""});
    }
    auto run = std::make_shared<Run>();
    run->job = job;
    run->target = target;
    run->done = std::move(done);
    run->start();
}
}  // namespace Exporter
