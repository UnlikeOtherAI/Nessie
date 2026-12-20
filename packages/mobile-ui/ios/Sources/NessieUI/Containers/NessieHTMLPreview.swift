import SwiftUI
import WebKit

/// Displays an authored document in a scrollable viewport. The caller supplies its size.
public struct NessieHTMLPreview: View {
  private let html: String

  public init(html: String) {
    self.html = html
  }

  public var body: some View {
    HTMLDocumentView(html: html)
  }
}

private struct HTMLDocumentView: UIViewRepresentable {
  let html: String

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIView(context: Context) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.defaultWebpagePreferences.allowsContentJavaScript = false
    let view = WKWebView(frame: .zero, configuration: configuration)
    view.navigationDelegate = context.coordinator
    return view
  }

  func updateUIView(_ view: WKWebView, context: Context) {
    guard context.coordinator.html != html else { return }
    context.coordinator.html = html
    view.loadHTMLString(
      "<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; "
        + "style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\">"
        + "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">" + html,
      baseURL: nil
    )
  }

  final class Coordinator: NSObject, WKNavigationDelegate {
    fileprivate var html: String?

    func webView(
      _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
      decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
      let document = action.navigationType == .other && action.request.url?.absoluteString == "about:blank"
      decisionHandler(document ? .allow : .cancel)
    }
  }
}
