import NessieUI
import SwiftUI

private let reachBraces = #"\{\{([^{}]*)\}\}"#
private let reachKey = #"^[a-z][a-z0-9_]{0,39}$"#
let reachBodyLimits = ["email": 20_000, "sms": 1_600, "whatsapp": 1_024]

private func reachSpans(_ text: String) -> [(range: Range<String.Index>, inner: String)] {
  guard let regex = try? NSRegularExpression(pattern: reachBraces) else { return [] }
  return regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { match in
    guard let range = Range(match.range, in: text), let inner = Range(match.range(at: 1), in: text) else { return nil }
    return (range, String(text[inner]))
  }
}

private func reachIsKey(_ words: String) -> Bool {
  words.range(of: reachKey, options: .regularExpression) != nil
}

/// The rich editor writes `{{first_name}}` with its underscore escaped; a field goes out with its one spelling.
func reachNormalizeTokens(_ text: String) -> String {
  var result = text
  for span in reachSpans(text).reversed() {
    let key = span.inner.replacingOccurrences(of: "\\_", with: "_").replacingOccurrences(of: "\\*", with: "*")
      .trimmingCharacters(in: .whitespacesAndNewlines)
    if reachIsKey(key) { result.replaceSubrange(span.range, with: "{{" + key + "}}") }
  }
  return result
}

/// Braces that no recipient's value can fill, so the message would leave with them in it.
func reachMalformedTokens(_ text: String) -> [String] {
  let normal = reachNormalizeTokens(text)
  let found = reachSpans(normal).filter { !reachIsKey($0.inner.trimmingCharacters(in: .whitespacesAndNewlines)) }
    .map { String(normal[$0.range]) }
  return found.reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
}

/// How long the message is against what its channel takes, and why it cannot be saved.
struct ReachMessageNote: View {
  let words: String
  var subject = ""
  let channel: String

  var body: some View {
    let bad = reachMalformedTokens(words + "\n" + subject)
    if !bad.isEmpty {
      NessieNotice(reachText("r.message.braces",
        ["tokens": bad.joined(separator: ", "), "field": "{{first_name}}"]), tone: .danger)
    }
    Text(reachText("r.message.bodyHelp", [
      "used": String(words.utf16.count), "limit": String(reachBodyLimits[channel] ?? 1_600),
      "field": "{{first_name}}"
    ])).font(.footnote).foregroundStyle(words.utf16.count > (reachBodyLimits[channel] ?? 1_600) ? .red : .secondary)
  }
}

/// Whether the words may be saved for this channel.
func reachMessageFits(_ words: String, subject: String, channel: String) -> Bool {
  words.utf16.count <= (reachBodyLimits[channel] ?? 1_600) && reachMalformedTokens(words + "\n" + subject).isEmpty
}
