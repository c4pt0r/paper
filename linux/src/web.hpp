#pragma once
// Web view plumbing shared by editor and preview windows (Sources/Web.swift).
#include "core.hpp"
#include <webkit/webkit.h>

using MessageHandler = std::function<void(const json&)>;

/// Script injected into every page before its own (Linux shortcuts, keys.js).
void setUserScript(const std::string& source);
/// A web view whose page -> host channel ("paper") calls `onMessage`, with
/// navigation locked to our own pages.
WebKitWebView* makeWebView(MessageHandler onMessage);
void loadPage(WebKitWebView* web, const std::string& page);
/// Stop delivering messages (the window is closing).
void detachBridge(WebKitWebView* web);
/// `fn(args...)` in the page, arguments as JSON literals.
void callJS(WebKitWebView* web, const std::string& fn, std::initializer_list<json> args = {});
/// Evaluate `expr`, get its value as JSON.
void evalJS(WebKitWebView* web, const std::string& expr, std::function<void(const json&)> done);
