import SwiftUI
import WebKit

/// The API's public signup frame owns the Meta SDK. Native retains the signed
/// attempt and the PIN. Neither is sent to a web view.
private struct AccountsSignupFrame: UIViewRepresentable {
  let url: URL
  let origin: URL
  let result: ([String: String]?) -> Void

  final class Coordinator: NSObject, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate {
    var owner: AccountsSignupFrame
    weak var main: WKWebView?
    private var popup: WKWebView?
    private var consumed = false

    init(_ owner: AccountsSignupFrame) { self.owner = owner }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
      guard !consumed, message.webView === main, message.frameInfo.isMainFrame,
        let value = message.body as? [String: String] else { return }
      consumed = true
      guard let code = value["code"], !code.isEmpty,
        [value["phoneId"], value["businessId"]].allSatisfy({ item in
          item?.range(of: #"^[0-9]{1,32}$"#, options: .regularExpression) != nil
        }) else { owner.result(nil); return }
      owner.result(value)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
      for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
      guard webView === main, popup == nil else { return nil }
      let child = WKWebView(frame: webView.bounds, configuration: configuration)
      child.uiDelegate = self
      child.navigationDelegate = self
      child.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      webView.addSubview(child)
      popup = child
      return child
    }

    func webViewDidClose(_ webView: WKWebView) {
      if webView === popup { webView.removeFromSuperview(); popup = nil }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
      decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
      guard action.targetFrame?.isMainFrame == true else { decisionHandler(.allow); return }
      let target = action.request.url
      if webView === popup {
        let host = target?.host?.lowercased() ?? ""
        let facebook = target?.scheme == "https" && (host == "facebook.com" || host.hasSuffix(".facebook.com"))
        decisionHandler(facebook || target?.absoluteString == "about:blank" ? .allow : .cancel)
      } else {
        decisionHandler(target == owner.origin || target?.absoluteString == "about:blank" ? .allow : .cancel)
      }
    }
  }

  func makeCoordinator() -> Coordinator { Coordinator(self) }
  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.userContentController.add(context.coordinator, name: "signup")
    let web = WKWebView(frame: .zero, configuration: config)
    web.uiDelegate = context.coordinator
    web.navigationDelegate = context.coordinator
    context.coordinator.main = web
    // Assign the frame URL through JSON, keeping it out of HTML attributes.
    func literal(_ text: String) -> String {
      guard let data = try? JSONEncoder().encode(text), let value = String(data: data, encoding: .utf8) else { return "\"\"" }
      return value.replacingOccurrences(of: "<", with: "\\u003c")
    }
    web.loadHTMLString("""
      <!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
      <iframe title="Meta" style="width:100%;height:100%;border:0"></iframe><script>
      const frame=document.querySelector('iframe'), url=new URL(\(literal(url.absoluteString)));
      window.addEventListener('message', e=>{
        if(e.source!==frame.contentWindow || e.origin!==url.origin || e.data?.type!=='nessie.whatsapp') return;
        if(e.data.ready) frame.contentWindow.postMessage({type:'nessie.whatsapp.label', label:\(literal(accountsText("whatsappSetup.meta")))},url.origin);
        else if(e.data.cancelled || e.data.failed) window.webkit.messageHandlers.signup.postMessage({});
        else if(e.data.result) window.webkit.messageHandlers.signup.postMessage(e.data.result);
      }); frame.src=url.href;
      </script>
      """, baseURL: origin)
    return web
  }
  func updateUIView(_ view: WKWebView, context: Context) { context.coordinator.owner = self }
  static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
    view.configuration.userContentController.removeScriptMessageHandler(forName: "signup")
    view.stopLoading()
  }
}

struct AccountsWhatsApp: View {
  let api: ChatAPI
  let audience: String?
  let navigate: (String) -> Void
  @State private var selected = "personal"
  @State private var attempt: ChatValue = .null
  @State private var number: ChatValue = .null
  @State private var pin = ""
  @StateObject private var action = AccountsAction()

  var body: some View {
    Group {
      if attempt == .null {
        if audience == nil {
          Picker(accountsText("audience.question"), selection: $selected) {
            Text(accountsText("audience.personal")).tag("personal")
            Text(accountsText("audience.team")).tag("team")
          }
        }
        Button(accountsText("whatsappSetup.meta")) {
          action.run {
            let data = try await api.get("/api/comms/whatsapp/start", "POST", [:])
            guard let url = URL(string: data["launchUrl"].text), url.scheme == "https",
              url.path == "/api/comms/whatsapp/signup", url.user == nil, url.password == nil,
              url.host == api.endpoint.host, url.port == api.endpoint.port else { throw URLError(.badURL) }
            attempt = data
          }
        }
      } else if number == .null, let url = URL(string: attempt["launchUrl"].text) {
        AccountsSignupFrame(url: url, origin: api.endpoint) { result in
          guard let result else { attempt = .null; action.error = accountsText("whatsappSetup.unavailable"); return }
          action.run {
            do {
              var body = result
              body["attempt"] = attempt["attempt"].text
              number = try await api.get("/api/comms/whatsapp/preview", "POST", body)
            } catch { attempt = .null; throw error }
          }
        }.frame(minHeight: 420)
      } else {
        Text(number["address"].text)
        if number["needsRegistration"].yes {
          SecureField(accountsText("whatsappSetup.pin"), text: $pin).keyboardType(.numberPad)
          Text(accountsText("whatsappSetup.pinHelp"))
        }
        Button(accountsText("accounts.add.connect")) {
          action.run {
            var body = ["proof": number["proof"].text, "audience": audience ?? selected]
            if !pin.isEmpty { body["pin"] = pin }
            pin = ""
            let result = try await api.get("/api/comms/whatsapp/complete", "POST", body)
            try Task.checkCancellation()
            navigate(accountsHome + "/" + result["endpointId"].text)
          }
        }.disabled(number["needsRegistration"].yes && pin.range(of: #"^[0-9]{6}$"#, options: .regularExpression) == nil)
        Button(accountsText("connect.startAgain")) { number = .null; attempt = .null; pin = "" }
      }
      if let error = action.error { Text(error) }
    }.disabled(action.busy)
  }
}
