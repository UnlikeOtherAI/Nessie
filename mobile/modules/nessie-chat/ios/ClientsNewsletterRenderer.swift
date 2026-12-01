import JavaScriptCore
import SwiftUI
import WebKit

struct ClientsRenderedForm {
  let preview: String
  let embedCode: String
  let assistantBrief: String
  let pageURL: String
}

@MainActor
enum ClientsOfflineRenderer {
  private static let context: JSContext? = {
    guard let context = JSContext(),
          let url = nativeStrings.url(forResource: "ClientsRenderer.generated", withExtension: "js"),
          let source = try? String(contentsOf: url, encoding: .utf8) else { return nil }
    let uuid: @convention(block) () -> String = { UUID().uuidString.lowercased() }
    let crypto = JSValue(newObjectIn: context)
    crypto?.setObject(uuid, forKeyedSubscript: "randomUUID" as NSString)
    context.setObject(crypto, forKeyedSubscript: "crypto" as NSString)
    // The contracts clone their JSON dictionaries of translated words. Bare
    // JavaScriptCore has no browser structuredClone global.
    context.evaluateScript("globalThis.structuredClone ??= value => JSON.parse(JSON.stringify(value))")
    context.evaluateScript(source, withSourceURL: url)
    return context.exception == nil ? context : nil
  }()

  static func call(_ name: String, _ args: [Any]) throws -> JSValue {
    guard let context else { throw ChatFailure(message: newsletterText("errors.notSaved")) }
    context.exception = nil
    let result = context.objectForKeyedSubscript("ClientsRenderer")?.invokeMethod(name, withArguments: args)
    guard context.exception == nil, let result, !result.isUndefined else {
      throw ChatFailure(message: newsletterText("errors.notSaved"))
    }
    return result
  }
  static func value(_ name: String, _ args: [Any] = []) throws -> ChatValue {
    guard let result = try call(name, args).toObject() else { throw ChatFailure(message: newsletterText("errors.notSaved")) }
    return try JSONDecoder().decode(ChatValue.self, from: JSONSerialization.data(withJSONObject: result))
  }

  static func form(_ name: String, _ form: ChatValue, _ api: URL, _ admin: URL) throws -> ClientsRenderedForm {
    func origin(_ url: URL) throws -> String {
      guard var parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
            ["https","http"].contains(parts.scheme ?? ""), parts.host != nil, parts.user == nil, parts.password == nil else {
        throw ChatFailure(message: newsletterText("forms.loadFailedOne"))
      }
      parts.path = ""
      parts.query = nil
      parts.fragment = nil
      guard let origin = parts.string else { throw ChatFailure(message: newsletterText("forms.loadFailedOne")) }
      return origin
    }
    let origins = ["api":try origin(api), "admin":try origin(admin)]
    let result = try value(name, [form.newsletterJSON, origins])
    return ClientsRenderedForm(preview: result["preview"].text, embedCode: result["embedCode"].text,
      assistantBrief: result["assistantBrief"].text, pageURL: result["pageURL"].text)
  }
}

@MainActor
func clientsRenderContactForm(_ form: ChatValue, apiOrigin: URL, adminOrigin: URL) throws -> ClientsRenderedForm {
  try ClientsOfflineRenderer.form("contact", form, apiOrigin, adminOrigin)
}

struct ClientsOfflinePreview: UIViewRepresentable {
  let html: String
  final class Coordinator: NSObject, WKNavigationDelegate {
    var source: String?
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
      decisionHandler(action.navigationType == .other && action.request.url?.absoluteString == "about:blank" ? .allow : .cancel)
    }
  }
  func makeCoordinator() -> Coordinator { Coordinator() }
  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.defaultWebpagePreferences.allowsContentJavaScript = false
    let web = WKWebView(frame: .zero, configuration: config)
    web.navigationDelegate = context.coordinator
    return web
  }
  func updateUIView(_ web: WKWebView, context: Context) {
    guard context.coordinator.source != html else { return }
    context.coordinator.source = html
    let policy = #"<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">"#
    let source: String
    if let start = html.range(of: "<head>", options: .caseInsensitive) {
      source = String(html[..<start.upperBound]) + policy + String(html[start.upperBound...])
    } else { source = policy + html }
    web.loadHTMLString(source, baseURL: nil)
  }
}
