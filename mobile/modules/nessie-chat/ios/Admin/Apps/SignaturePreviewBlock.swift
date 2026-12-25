import NessieUI
import SwiftUI

/// What a signature holds and how it reads with one person's details in it.
enum SignatureContent {
  static func hasContent(_ template: ChatValue) -> Bool {
    let design = template["design"]
    return !template["bodyMarkdown"].text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      || !design["logo"].appsMissing || !design["banner"].appsMissing
      || !design["smallPrint"].text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  /// Fills each `{KEY}`; a missing value shows the field's label, so the gap is visible.
  static func filled(_ body: String, values: [String: String], fields: [ChatValue]) -> String {
    var text = body
    for (key, value) in values where !value.isEmpty {
      text = text.replacingOccurrences(of: "{\(key)}", with: value)
    }
    for field in fields {
      text = text.replacingOccurrences(of: "{\(field["key"].text)}", with: field["label"].text)
    }
    return text
  }
}

/// The signature as text on a card: its body, then its small print.
struct SignaturePreviewBlock: View {
  let text: String
  var smallPrint = ""

  private var rendered: AttributedString {
    let options = AttributedString.MarkdownParsingOptions(
      interpretedSyntax: .inlineOnlyPreservingWhitespace)
    return (try? AttributedString(markdown: text, options: options)) ?? AttributedString(text)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      Text(rendered)
        .nessieText(.label, .ink)
        .fixedSize(horizontal: false, vertical: true)
      if !smallPrint.isEmpty {
        Text(smallPrint)
          .nessieText(.footnote, .inkMuted)
          .fixedSize(horizontal: false, vertical: true)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .nessiePageMargin()
  }
}
