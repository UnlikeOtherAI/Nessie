import NessieUI
import SwiftUI

/// The written help of a screen: what the web's help rail says, in the same words and order.
struct PageHelpView: View {
  let help: PageHelp
  @Environment(\.openURL) private var openURL

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s24) {
      ForEach(Array(help.passages.enumerated()), id: \.offset) { _, passage in
        VStack(alignment: .leading, spacing: NessieSpace.s8) {
          Text(passage.title).nessieText(.heading).accessibilityAddTraits(.isHeader)
          paragraphs(passage.text)
          ForEach(Array((passage.points ?? []).enumerated()), id: \.offset) { _, point in
            HStack(alignment: .top, spacing: NessieSpace.s8) {
              if let icon = NessieIconName(rawValue: point.icon) { NessieIcon(icon, role: .inkSubtle) }
              words(point.text)
            }
          }
          ForEach(Array((passage.steps ?? []).enumerated()), id: \.offset) { index, step in
            HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s8) {
              Text(verbatim: (index + 1).formatted() + ".").nessieText(.body, .inkMuted)
              words(step)
            }
          }
          paragraphs(passage.after)
          ForEach(Array((passage.terms ?? []).enumerated()), id: \.offset) { _, term in
            VStack(alignment: .leading, spacing: NessieSpace.s2) {
              Text(term.term).nessieText(.bodyStrong)
              words(term.meaning)
            }
            .accessibilityElement(children: .combine)
          }
        }
      }
      if let guide = help.guide.flatMap(URL.init(string:)) {
        NessieButton(assistantText("helpRail.guide"), icon: .externalLink) { openURL(guide) }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .textSelection(.enabled)
    .nessiePageMargin()
  }

  private func paragraphs(_ texts: [String]?) -> some View {
    ForEach(Array((texts ?? []).enumerated()), id: \.offset) { _, text in words(text) }
  }

  private func words(_ text: String) -> some View {
    NessieRichText(Self.runs(text)).nessieText(.body, .inkMuted).fixedSize(horizontal: false, vertical: true)
  }

  /// The words mark what matters with `<strong>`, and nothing else.
  static func runs(_ text: String) -> [NessieRichRun] {
    text.components(separatedBy: "<strong>").enumerated().flatMap { index, part -> [NessieRichRun] in
      guard index > 0 else { return [NessieRichRun(part)] }
      let halves = part.components(separatedBy: "</strong>")
      return [NessieRichRun(halves[0], bold: true)] + halves.dropFirst().map { NessieRichRun($0) }
    }
  }
}
