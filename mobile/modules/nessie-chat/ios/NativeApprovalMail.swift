import SwiftUI
import WebKit

/// An email as it will leave: every address, the subject, the body and the files that go with it.
struct NativeMailDraftView: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.locale) private var locale
  let draft: NativeMailDraft
  let showsHTML: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      replyContext
      row(L("From"), draft.from)
      row(L("To"), draft.recipients.joined(separator: ", "))
      if !draft.copied.isEmpty { row(L("Cc"), draft.copied.joined(separator: ", ")) }
      if !draft.bcc.isEmpty { row(L("Bcc"), draft.bcc.joined(separator: ", ")) }
      row(L("Subject"), draft.subject)
      Divider()
      messageBody
      ForEach(Array(draft.attachments.enumerated()), id: \.offset) { _, name in
        Label(name, systemImage: "paperclip").font(.caption)
      }
      if !draft.sources.isEmpty {
        Text(L("This reply also used material the mailbox owner cannot access:") + " "
          + draft.sources.joined(separator: ", ") + ".")
          .font(.caption).foregroundStyle(palette.textMuted)
      }
    }
  }

  @ViewBuilder private var messageBody: some View {
    if showsHTML, let html = draft.html {
      NativeMailHTMLView(html: html)
        .frame(height: 280)
        .clipShape(RoundedRectangle(cornerRadius: 6))
    } else {
      let signed = draft.signed
      Text(signed.body).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
      if let signature = signed.signature {
        Text("--\n" + signature).font(.footnote).foregroundStyle(palette.textMuted)
          .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
      }
    }
  }

  /// The customer emails a reply answers, and which one it replies to.
  @ViewBuilder private var replyContext: some View {
    if let count = draft.repliedCount, draft.covered.isEmpty {
      Text(String(format: L("%@ selected emails"), String(count)) + " · "
        + NativeApprovalTime.moment(draft.repliedAt, locale: locale))
        .font(.caption).foregroundStyle(palette.textMuted)
    }
    if !draft.covered.isEmpty {
      DisclosureGroup(String(format: L("%@ selected emails"), String(draft.covered.count))) {
        VStack(alignment: .leading, spacing: 2) {
          ForEach(Array(draft.covered.enumerated()), id: \.offset) { _, email in
            Text(email.subject + " · " + NativeApprovalTime.moment(email.occurredAt, locale: locale)
              + (email.replyTarget ? " · " + L("Replying to this email") : ""))
              .font(.caption).foregroundStyle(palette.textMuted)
          }
        }
      }.font(.caption)
    }
  }

  private func row(_ label: String, _ value: String) -> some View {
    HStack(alignment: .firstTextBaseline) {
      Text(label).font(.caption).foregroundStyle(palette.textMuted).frame(width: 64, alignment: .leading)
      Text(value).textSelection(.enabled)
    }
  }
}

/// A message's own HTML, drawn without scripts and without reaching the network: the only pictures it can show
/// are the ones it carries inline, and no link inside it can be followed.
struct NativeMailHTMLView: UIViewRepresentable {
  let html: String

  static let policy = "<meta http-equiv=\"Content-Security-Policy\" "
    + "content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\">"

  func makeCoordinator() -> Coordinator { Coordinator() }

  func makeUIView(context: Context) -> WKWebView {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.defaultWebpagePreferences.allowsContentJavaScript = false
    let view = WKWebView(frame: .zero, configuration: configuration)
    view.navigationDelegate = context.coordinator
    view.loadHTMLString(Self.policy + html, baseURL: nil)
    return view
  }

  func updateUIView(_ view: WKWebView, context: Context) {}

  final class Coordinator: NSObject, WKNavigationDelegate {
    func webView(
      _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
      decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
      let first = action.navigationType == .other && action.request.url?.scheme == "about"
      decisionHandler(first ? .allow : .cancel)
    }
  }
}
