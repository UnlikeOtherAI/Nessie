import SwiftUI
import UIKit
import WebKit

/// Privacy-fenced email HTML viewer backed by `WKContentRuleListStore` so external tracking pixels,
/// remote images, fonts, media, and scripts are blocked locally until explicitly enabled by the user.
struct MailHTMLMessageView: View {
  @EnvironmentObject private var palette: ChatPalette
  let html: String
  let allowRemoteImages: Bool
  let lightPaperOverride: Bool
  let onMailto: (String, String?, String?) -> Void

  @State private var measuredHeight: CGFloat = 120

  var body: some View {
    MailWKWebViewRepresentable(
      html: html,
      allowRemoteImages: allowRemoteImages,
      lightPaperOverride: lightPaperOverride,
      palette: palette,
      height: $measuredHeight,
      onMailto: onMailto
    )
    .frame(height: max(48, measuredHeight))
    .frame(maxWidth: .infinity, alignment: .leading)
    .clipShape(RoundedRectangle(cornerRadius: 8))
  }
}

private enum MailContentRuleList {
  static let identifier = "works.nessie.mail.blockRemoteMedia.v1"
  static let rulesJSON = """
  [
    {
      "trigger": {
        "url-filter": "^https?://",
        "resource-type": ["image", "media", "font", "style-sheet", "raw", "svg-document", "popup"]
      },
      "action": { "type": "block" }
    }
  ]
  """

  @MainActor static func compiled() async -> WKContentRuleList? {
    let maybeStore: WKContentRuleListStore? = WKContentRuleListStore.default()
    guard let store = maybeStore else { return nil }
    if let existing = try? await lookup(in: store, identifier: identifier) {
      return existing
    }
    return try? await compile(in: store, identifier: identifier, rules: rulesJSON)
  }

  private static func lookup(in store: WKContentRuleListStore, identifier: String) async throws -> WKContentRuleList? {
    try await withCheckedThrowingContinuation { continuation in
      store.lookUpContentRuleList(forIdentifier: identifier) { list, error in
        if let list {
          continuation.resume(returning: list)
        } else if let error {
          continuation.resume(throwing: error)
        } else {
          continuation.resume(returning: nil)
        }
      }
    }
  }

  private static func compile(in store: WKContentRuleListStore, identifier: String, rules: String) async throws -> WKContentRuleList? {
    try await withCheckedThrowingContinuation { continuation in
      store.compileContentRuleList(forIdentifier: identifier, encodedContentRuleList: rules) { list, error in
        if let list {
          continuation.resume(returning: list)
        } else if let error {
          continuation.resume(throwing: error)
        } else {
          continuation.resume(returning: nil)
        }
      }
    }
  }
}

private struct MailWKWebViewRepresentable: UIViewRepresentable {
  let html: String
  let allowRemoteImages: Bool
  let lightPaperOverride: Bool
  let palette: ChatPalette
  @Binding var height: CGFloat
  let onMailto: (String, String?, String?) -> Void

  func makeCoordinator() -> Coordinator {
    Coordinator(height: $height, onMailto: onMailto)
  }

  func makeUIView(context: Context) -> WKWebView {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    config.defaultWebpagePreferences.allowsContentJavaScript = false
    config.suppressesIncrementalRendering = false

    let webView = WKWebView(frame: .zero, configuration: config)
    webView.navigationDelegate = context.coordinator
    webView.isOpaque = false
    webView.backgroundColor = .clear
    webView.scrollView.isScrollEnabled = false
    webView.scrollView.bounces = false
    webView.scrollView.scrollsToTop = false
    webView.scrollView.showsVerticalScrollIndicator = false
    webView.scrollView.showsHorizontalScrollIndicator = false

    context.coordinator.observeContentSize(of: webView)
    context.coordinator.render(
      html: html,
      allowRemoteImages: allowRemoteImages,
      lightPaperOverride: lightPaperOverride,
      palette: palette,
      in: webView
    )
    return webView
  }

  func updateUIView(_ webView: WKWebView, context: Context) {
    context.coordinator.onMailto = onMailto
    context.coordinator.render(
      html: html,
      allowRemoteImages: allowRemoteImages,
      lightPaperOverride: lightPaperOverride,
      palette: palette,
      in: webView
    )
  }

  static func dismantleUIView(_ webView: WKWebView, coordinator: Coordinator) {
    coordinator.stopObserving()
    webView.navigationDelegate = nil
    webView.stopLoading()
  }

  @MainActor
  final class Coordinator: NSObject, WKNavigationDelegate {
    private var heightBinding: Binding<CGFloat>
    var onMailto: (String, String?, String?) -> Void
    private var lastSignature = ""
    private var contentSizeObservation: NSKeyValueObservation?
    private var renderTask: Task<Void, Never>?

    init(height: Binding<CGFloat>, onMailto: @escaping (String, String?, String?) -> Void) {
      self.heightBinding = height
      self.onMailto = onMailto
    }

    func observeContentSize(of webView: WKWebView) {
      contentSizeObservation = webView.scrollView.observe(\.contentSize, options: [.new]) { [weak self, weak webView] _, change in
        guard let newSize = change.newValue, newSize.height > 1 else { return }
        DispatchQueue.main.async {
          guard let self, let webView, webView.bounds.width > 0 else { return }
          self.applyHeight(newSize.height)
        }
      }
    }

    func stopObserving() {
      renderTask?.cancel()
      renderTask = nil
      contentSizeObservation?.invalidate()
      contentSizeObservation = nil
    }

    func render(
      html: String,
      allowRemoteImages: Bool,
      lightPaperOverride: Bool,
      palette: ChatPalette,
      in webView: WKWebView
    ) {
      let darkText = palette.contentScheme == .dark && !lightPaperOverride
      let sig = "\(html.hashValue)|\(allowRemoteImages)|\(darkText)|\(lightPaperOverride)"
      guard sig != lastSignature else { return }
      lastSignature = sig
      renderTask?.cancel()

      let wrapped = Self.wrapHTML(
        html,
        allowRemoteImages: allowRemoteImages,
        darkText: darkText,
        lightPaperOverride: lightPaperOverride
      )

      renderTask = Task { @MainActor [weak self, weak webView] in
        guard let self, let webView else { return }
        let controller = webView.configuration.userContentController
        controller.removeAllContentRuleLists()
        if !allowRemoteImages, let ruleList = await MailContentRuleList.compiled() {
          guard !Task.isCancelled else { return }
          controller.add(ruleList)
        }
        guard !Task.isCancelled else { return }
        webView.loadHTMLString(wrapped, baseURL: nil)
      }
    }

    private func applyHeight(_ candidate: CGFloat) {
      let clamped = min(20_000, max(48, ceil(candidate) + 8))
      if abs(heightBinding.wrappedValue - clamped) > 1 {
        heightBinding.wrappedValue = clamped
      }
    }

    private func measure(_ webView: WKWebView) {
      let script = "Math.max(document.body ? document.body.scrollHeight : 0, document.documentElement ? document.documentElement.scrollHeight : 0)"
      webView.evaluateJavaScript(script, in: nil, in: .defaultClient) { [weak self] result in
        guard let self else { return }
        if case .success(let value) = result {
          if let number = value as? NSNumber {
            let measured = CGFloat(number.doubleValue)
            if measured > 1 { self.applyHeight(measured) }
          }
        }
      }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
      measure(webView)
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self, weak webView] in
        guard let self, let webView else { return }
        self.measure(webView)
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { [weak self, weak webView] in
        guard let self, let webView else { return }
        self.measure(webView)
      }
    }

    func webView(
      _ webView: WKWebView,
      decidePolicyFor navigationAction: WKNavigationAction,
      decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
      guard let url = navigationAction.request.url else {
        decisionHandler(.cancel)
        return
      }
      if navigationAction.navigationType == .other, url.scheme == "about" {
        decisionHandler(.allow)
        return
      }
      if navigationAction.navigationType == .linkActivated {
        let scheme = url.scheme?.lowercased()
        if scheme == "mailto" {
          let components = URLComponents(url: url, resolvingAgainstBaseURL: false)
          let to = components?.path ?? ""
          let subject = components?.queryItems?.first(where: { $0.name.lowercased() == "subject" })?.value
          let body = components?.queryItems?.first(where: { $0.name.lowercased() == "body" })?.value
          onMailto(to, subject, body)
        } else if scheme == "https" || scheme == "http" {
          UIApplication.shared.open(url)
        }
      }
      decisionHandler(.cancel)
    }

    private static func wrapHTML(
      _ body: String,
      allowRemoteImages: Bool,
      darkText: Bool,
      lightPaperOverride: Bool
    ) -> String {
      let imgSrc = allowRemoteImages ? "* data: cid:" : "data: cid:"
      let styleSrc = allowRemoteImages ? "* 'unsafe-inline'" : "'unsafe-inline'"
      let csp = "default-src 'none'; img-src \(imgSrc); media-src \(allowRemoteImages ? "* data:" : "none"); font-src \(allowRemoteImages ? "* data:" : "data:"); style-src \(styleSrc); script-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none';"
      let fg = lightPaperOverride ? "#111827" : (darkText ? "#e5e7eb" : "#111827")
      let bg = lightPaperOverride ? "#ffffff" : "transparent"
      let link = darkText && !lightPaperOverride ? "#60a5fa" : "#2563eb"
      return """
      <!doctype html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=3.0">
        <meta http-equiv="Content-Security-Policy" content="\(csp)">
        <style>
          :root { color-scheme: \(darkText ? "dark" : "light"); }
          html, body {
            margin: 0;
            padding: \(lightPaperOverride ? "10px" : "2px");
            background: \(bg);
            color: \(fg);
            font: -apple-system-body;
            font-size: 15px;
            line-height: 1.48;
            word-wrap: break-word;
            overflow-wrap: anywhere;
            -webkit-text-size-adjust: 100%;
          }
          a { color: \(link); }
          img { max-width: 100% !important; height: auto !important; }
          table { max-width: 100% !important; }
          pre, code { white-space: pre-wrap; word-break: break-word; max-width: 100%; }
          blockquote {
            margin: 8px 0;
            padding-left: 10px;
            border-left: 2px solid rgba(128,128,128,0.4);
            opacity: 0.85;
          }
        </style>
      </head>
      <body>\(body)</body>
      </html>
      """
    }
  }
}

/// Native SwiftUI plain-text email renderer with interactive data detection and collapsible quoted history.
struct MailPlainTextMessageView: View {
  @EnvironmentObject private var palette: ChatPalette
  let text: String
  @State private var showQuoted = false

  private var split: (primary: String, quoted: String?) {
    let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    for (idx, line) in lines.enumerated() {
      let trimmed = line.trimmingCharacters(in: .whitespaces)
      let isQuoteMarker = trimmed.hasPrefix(">")
      let isReplyHeader = trimmed.hasPrefix("On ") && trimmed.hasSuffix("wrote:")
      let isOutlookSep = trimmed.hasPrefix("-----Original Message-----") || trimmed.hasPrefix("________________________________")
      if idx > 0 && (isQuoteMarker || isReplyHeader || isOutlookSep) {
        let head = lines[..<idx].joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        let tail = lines[idx...].joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        if !head.isEmpty && !tail.isEmpty {
          return (head, tail)
        }
      }
    }
    return (text, nil)
  }

  var body: some View {
    let parts = split
    VStack(alignment: .leading, spacing: 8) {
      detectedText(parts.primary)
        .font(.body)
        .foregroundStyle(palette.text)
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
      if let quoted = parts.quoted {
        Button {
          withAnimation(.easeInOut(duration: 0.2)) { showQuoted.toggle() }
        } label: {
          HStack(spacing: 4) {
            Text("•••")
              .font(.caption.bold())
            Text(L(showQuoted ? "Hide quoted text" : "Show quoted text"))
              .font(.caption)
          }
          .foregroundStyle(palette.textMuted)
          .padding(.horizontal, 10)
          .padding(.vertical, 4)
          .background(palette.controlSurface, in: Capsule())
        }
        .buttonStyle(.plain)
        if showQuoted {
          detectedText(quoted)
            .font(.subheadline)
            .foregroundStyle(palette.textMuted)
            .textSelection(.enabled)
            .padding(.leading, 10)
            .overlay(alignment: .leading) {
              Rectangle().fill(palette.divider).frame(width: 2)
            }
        }
      }
    }
  }

  private func detectedText(_ raw: String) -> Text {
    guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue
      | NSTextCheckingResult.CheckingType.phoneNumber.rawValue
      | NSTextCheckingResult.CheckingType.date.rawValue
      | NSTextCheckingResult.CheckingType.address.rawValue)
    else {
      return Text(verbatim: raw)
    }
    var attributed = AttributedString(raw)
    let range = NSRange(location: 0, length: (raw as NSString).length)
    for match in detector.matches(in: raw, options: [], range: range) {
      guard let swiftRange = Range(match.range, in: raw),
            let attrRange = Range(swiftRange, in: attributed) else { continue }
      if let url = match.url {
        attributed[attrRange].link = url
        attributed[attrRange].underlineStyle = .single
      } else if let phone = match.phoneNumber,
                let tel = URL(string: "tel:" + phone.filter { $0.isNumber || $0 == "+" }) {
        attributed[attrRange].link = tel
      }
    }
    return Text(attributed)
  }
}
