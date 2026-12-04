#include "web.hpp"

static const char* bridgeName = "paper";
static std::string userScript;

void setUserScript(const std::string& source) { userScript = source; }

namespace {
/// The pages must never navigate away from our bundled HTML.
gboolean decidePolicy(WebKitWebView*, WebKitPolicyDecision* d, WebKitPolicyDecisionType type, gpointer) {
    if (type == WEBKIT_POLICY_DECISION_TYPE_RESPONSE) return FALSE;  // default handling
    if (type == WEBKIT_POLICY_DECISION_TYPE_NEW_WINDOW_ACTION) {
        webkit_policy_decision_ignore(d);
        return TRUE;
    }
    auto* action = webkit_navigation_policy_decision_get_navigation_action(WEBKIT_NAVIGATION_POLICY_DECISION(d));
    const char* uri = webkit_uri_request_get_uri(webkit_navigation_action_get_request(action));
    bool allow = false;
    if (uri && g_str_has_prefix(uri, "file://")
        && webkit_navigation_action_get_navigation_type(action) == WEBKIT_NAVIGATION_TYPE_OTHER) {
        gchar* path = g_filename_from_uri(uri, nullptr, nullptr);
        allow = path && standardized(path).string().rfind(standardized(webRoot()).string() + "/", 0) == 0;
        g_free(path);
    }
    if (allow) webkit_policy_decision_use(d); else webkit_policy_decision_ignore(d);
    return TRUE;
}

/// Right-click menu: editing items only (no Back / Reload / Open Link …).
gboolean contextMenu(WebKitWebView*, WebKitContextMenu* menu, WebKitHitTestResult*, gpointer) {
    static const WebKitContextMenuAction keep[] = {
        WEBKIT_CONTEXT_MENU_ACTION_CUT, WEBKIT_CONTEXT_MENU_ACTION_COPY, WEBKIT_CONTEXT_MENU_ACTION_PASTE,
        WEBKIT_CONTEXT_MENU_ACTION_PASTE_AS_PLAIN_TEXT, WEBKIT_CONTEXT_MENU_ACTION_SELECT_ALL,
        WEBKIT_CONTEXT_MENU_ACTION_SPELLING_GUESS, WEBKIT_CONTEXT_MENU_ACTION_IGNORE_SPELLING,
        WEBKIT_CONTEXT_MENU_ACTION_LEARN_SPELLING, WEBKIT_CONTEXT_MENU_ACTION_INPUT_METHODS,
        WEBKIT_CONTEXT_MENU_ACTION_UNICODE, WEBKIT_CONTEXT_MENU_ACTION_INSERT_EMOJI};
    bool debug = g_getenv("PAPER_DEBUG");
    GList* items = g_list_copy(webkit_context_menu_get_items(menu));
    for (GList* l = items; l; l = l->next) {
        auto* item = WEBKIT_CONTEXT_MENU_ITEM(l->data);
        auto a = webkit_context_menu_item_get_stock_action(item);
        bool ok = std::find(std::begin(keep), std::end(keep), a) != std::end(keep)
            || (debug && a == WEBKIT_CONTEXT_MENU_ACTION_INSPECT_ELEMENT);
        if (!ok) webkit_context_menu_remove(menu, item);
    }
    g_list_free(items);
    // drop separators left at the edges
    while (auto* first = webkit_context_menu_first(menu)) {
        if (!webkit_context_menu_item_is_separator(first)) break;
        webkit_context_menu_remove(menu, first);
    }
    while (auto* last = webkit_context_menu_last(menu)) {
        if (!webkit_context_menu_item_is_separator(last)) break;
        webkit_context_menu_remove(menu, last);
    }
    return webkit_context_menu_get_n_items(menu) == 0;  // TRUE = show nothing
}

void messageReceived(WebKitUserContentManager*, JSCValue* value, gpointer data) {
    auto* handler = static_cast<MessageHandler*>(data);
    gchar* text = jsc_value_to_json(value, 0);
    if (!text) return;
    json m = json::parse(text, nullptr, false);
    g_free(text);
    if (m.is_object() && m.contains("type") && m["type"].is_string()) (*handler)(m);
}
}  // namespace

WebKitWebView* makeWebView(MessageHandler onMessage) {
    WebKitUserContentManager* ucm = webkit_user_content_manager_new();
    webkit_user_content_manager_register_script_message_handler(ucm, bridgeName, nullptr);
    auto* handler = new MessageHandler(std::move(onMessage));
    g_signal_connect_data(ucm, (std::string("script-message-received::") + bridgeName).c_str(),
                          G_CALLBACK(messageReceived), handler,
                          [](gpointer d, GClosure*) { delete static_cast<MessageHandler*>(d); }, GConnectFlags(0));
    if (!userScript.empty()) {
        WebKitUserScript* s = webkit_user_script_new(userScript.c_str(), WEBKIT_USER_CONTENT_INJECT_TOP_FRAME,
                                                     WEBKIT_USER_SCRIPT_INJECT_AT_DOCUMENT_START, nullptr, nullptr);
        webkit_user_content_manager_add_script(ucm, s);
        webkit_user_script_unref(s);
    }

    WebKitSettings* settings = webkit_settings_new();
    // the markdown preview shows images next to the file (any local path);
    // rendered markdown is sanitized and navigation is locked, so the page
    // only ever runs our own code
    webkit_settings_set_allow_file_access_from_file_urls(settings, TRUE);
    webkit_settings_set_enable_developer_extras(settings, g_getenv("PAPER_DEBUG") != nullptr);
    webkit_settings_set_enable_back_forward_navigation_gestures(settings, FALSE);
    webkit_settings_set_javascript_can_access_clipboard(settings, TRUE);

    auto* web = WEBKIT_WEB_VIEW(g_object_new(WEBKIT_TYPE_WEB_VIEW, "user-content-manager", ucm,
                                             "settings", settings, nullptr));
    g_object_unref(ucm);
    g_object_unref(settings);
    g_signal_connect(web, "decide-policy", G_CALLBACK(decidePolicy), nullptr);
    g_signal_connect(web, "context-menu", G_CALLBACK(contextMenu), nullptr);
    gtk_widget_set_hexpand(GTK_WIDGET(web), TRUE);
    gtk_widget_set_vexpand(GTK_WIDGET(web), TRUE);
    return web;
}

void loadPage(WebKitWebView* web, const std::string& page) {
    gchar* uri = g_filename_to_uri((webRoot() / page).c_str(), nullptr, nullptr);
    webkit_web_view_load_uri(web, uri);
    g_free(uri);
}

void detachBridge(WebKitWebView* web) {
    WebKitUserContentManager* ucm = webkit_web_view_get_user_content_manager(web);
    g_signal_handlers_disconnect_matched(ucm, G_SIGNAL_MATCH_FUNC, 0, 0, nullptr, (gpointer)messageReceived, nullptr);
    webkit_user_content_manager_unregister_script_message_handler(ucm, bridgeName, nullptr);
}

void callJS(WebKitWebView* web, const std::string& fn, std::initializer_list<json> args) {
    std::string script = fn + "(";
    bool first = true;
    for (const auto& a : args) {
        if (!first) script += ", ";
        script += jsonText(a);
        first = false;
    }
    script += ")";
    webkit_web_view_evaluate_javascript(web, script.c_str(), -1, nullptr, nullptr, nullptr, nullptr, nullptr);
}

void evalJS(WebKitWebView* web, const std::string& expr, std::function<void(const json&)> done) {
    auto* cb = new std::function<void(const json&)>(std::move(done));
    std::string script = "JSON.stringify((() => " + expr + ")() ?? null)";
    webkit_web_view_evaluate_javascript(web, script.c_str(), -1, nullptr, nullptr, nullptr,
        [](GObject* src, GAsyncResult* res, gpointer data) {
            std::unique_ptr<std::function<void(const json&)>> cb(static_cast<std::function<void(const json&)>*>(data));
            JSCValue* v = webkit_web_view_evaluate_javascript_finish(WEBKIT_WEB_VIEW(src), res, nullptr);
            json out;
            if (v && jsc_value_is_string(v)) {
                gchar* s = jsc_value_to_string(v);
                out = json::parse(s, nullptr, false);
                g_free(s);
            }
            if (v) g_object_unref(v);
            (*cb)(out.is_discarded() ? json() : out);
        }, cb);
}
