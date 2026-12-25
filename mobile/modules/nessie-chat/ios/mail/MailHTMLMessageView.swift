import NessieUI
import SwiftUI

struct MailHTMLMessageView: View {
  @Environment(\.colorScheme) private var colorScheme
  let html: String
  let allowRemoteImages: Bool
  let lightPaperOverride: Bool
  let onMailto: (String, String?, String?) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      ClientsNativeHTMLView(html: html, remoteImages: allowRemoteImages, onMailto: { url in
        if let link = MailAddressLink(url) { onMailto(link.address, link.subject, link.body) }
      })
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(lightPaperOverride ? NessieSpace.s12 : NessieSpace.s0)
    .background(lightPaperOverride ? Color.white : Color.clear)
    .environment(\.colorScheme, lightPaperOverride ? .light : colorScheme)
    .clipShape(RoundedRectangle(cornerRadius: NessieRadius.md))
  }
}

/// An address in an email, written to from here and not from another app.
struct MailAddressLink {
  let address: String
  let subject: String?
  let body: String?

  init?(_ url: URL) {
    guard url.scheme?.lowercased() == "mailto",
      let parts = URLComponents(url: url, resolvingAgainstBaseURL: false), !parts.path.isEmpty else { return nil }
    address = parts.path
    subject = parts.queryItems?.first { $0.name.lowercased() == "subject" }?.value
    body = parts.queryItems?.first { $0.name.lowercased() == "body" }?.value
  }
}

/// A plain-text email. What it quotes below the answer is folded away and opens in place.
struct MailPlainTextMessageView: View {
  let text: String
  var onMailto: ((String, String?, String?) -> Void)?
  @State private var showsQuote = false

  var body: some View {
    let parts = MailQuote.split(text)
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      detectedText(parts.answer).nessieText(.body, .ink)
        .textSelection(.enabled)
        .frame(maxWidth: .infinity, alignment: .leading)
      if let quote = parts.quote {
        NessieLink(L(showsQuote ? "Hide quoted text" : "Show quoted text")) { showsQuote.toggle() }
        if showsQuote {
          detectedText(quote).nessieText(.footnote, .inkMuted)
            .textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
      }
    }
    .environment(\.openURL, OpenURLAction { url in
      guard let onMailto, let link = MailAddressLink(url) else { return ChatMessageLinks.follow(url) }
      onMailto(link.address, link.subject, link.body)
      return .handled
    })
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

enum MailQuote {
  private static func divides(_ line: String) -> Bool {
    line.hasPrefix(String(repeating: "_", count: 32))
      || (line.count > 10 && line.hasPrefix("-----") && line.hasSuffix("-----"))
  }

  /// Folds only what is a quote to the end. An answer written between quoted lines stays in full view.
  static func split(_ text: String) -> (answer: String, quote: String?) {
    let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    let bare = lines.map { $0.trimmingCharacters(in: .whitespaces) }
    var start: Int?
    if let divider = bare.firstIndex(where: divides) {
      start = divider
    } else if let last = bare.lastIndex(where: { !$0.isEmpty && !$0.hasPrefix(">") }),
      bare[(last + 1)...].contains(where: { $0.hasPrefix(">") }) {
      // The line above a quote that names its writer belongs to it.
      start = bare[last].hasSuffix(":") ? last : last + 1
    }
    guard let start else { return (text, nil) }
    let answer = lines[..<start].joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    let quote = lines[start...].joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
    return answer.isEmpty || quote.isEmpty ? (text, nil) : (answer, quote)
  }
}
