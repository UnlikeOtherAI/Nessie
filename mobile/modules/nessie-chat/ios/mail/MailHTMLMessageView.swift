import SwiftUI

struct MailHTMLMessageView: View {
  @Environment(\.colorScheme) private var colorScheme
  let html: String
  let allowRemoteImages: Bool
  let lightPaperOverride: Bool
  let onMailto: (String, String?, String?) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      ClientsNativeHTMLView(html: html, remoteImages: allowRemoteImages, onMailto: { url in
        guard let address = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return }
        let fields = address.queryItems ?? []
        onMailto(address.path, fields.first { $0.name.lowercased() == "subject" }?.value,
                 fields.first { $0.name.lowercased() == "body" }?.value)
      })
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(lightPaperOverride ? 10 : 2)
    .background(lightPaperOverride ? Color.white : Color.clear)
    .environment(\.colorScheme, lightPaperOverride ? .light : colorScheme)
    .clipShape(RoundedRectangle(cornerRadius: 8))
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
