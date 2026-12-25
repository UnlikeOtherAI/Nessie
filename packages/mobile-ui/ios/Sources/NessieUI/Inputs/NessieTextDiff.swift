import SwiftUI

/// One stretch of a text that was compared with another.
public struct NessieTextChange: Equatable {
  public enum Kind: Equatable { case same, removed, added, formatting }

  let kind: Kind
  let run: NessieRichRun

  public init(_ kind: Kind, _ run: NessieRichRun) {
    self.kind = kind
    self.run = run
  }
}

/// What the marks of a comparison are called, on screen and to a screen reader.
public struct NessieTextDiffNames: Equatable {
  let removed: String
  let added: String
  let formatting: String

  public init(removed: String, added: String, formatting: String = "") {
    self.removed = removed
    self.added = added
    self.formatting = formatting
  }

  func name(_ kind: NessieTextChange.Kind) -> String {
    switch kind {
    case .same: ""
    case .removed: removed
    case .added: added
    case .formatting: formatting
    }
  }
}

/// What changed between two versions of a text, as one text. Removed words have a minus sign and are struck
/// through, added words have a plus sign and are underlined, and words that only look different have a wave. The
/// host compares the versions and passes everything in reading order, line breaks included.
public struct NessieTextDiff: View {
  @Environment(\.nessiePalette) private var palette
  private let changes: [NessieTextChange]
  private let names: NessieTextDiffNames

  public init(_ changes: [NessieTextChange], names: NessieTextDiffNames) {
    self.changes = changes
    self.names = names
  }

  public var body: some View {
    let kinds = [NessieTextChange.Kind.removed, .added, .formatting].filter { kind in
      changes.contains { $0.kind == kind }
    }
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      if !kinds.isEmpty {
        legend(kinds).nessieText(.caption, .inkMuted).accessibilityHidden(true)
      }
      ForEach(Array(TextDiffLine.lines(changes).enumerated()), id: \.offset) { _, line in
        Text(attributed(line))
          .nessieText(.body, .ink)
          .textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading)
          .accessibilityLabel(line.spoken(names))
          .accessibilityHidden(line.parts.isEmpty)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func legend(_ kinds: [NessieTextChange.Kind]) -> Text {
    let entries = kinds.map { sign($0) + AttributedString("\u{00A0}" + names.name($0)) }
    return Text(entries.reduce(into: AttributedString()) { result, entry in
      if !result.characters.isEmpty { result += AttributedString("   ") }
      result += entry
    })
  }

  private func attributed(_ line: TextDiffLine) -> AttributedString {
    // An empty line of the text keeps its height.
    if line.parts.isEmpty { return AttributedString(" ") }
    return line.parts.reduce(into: AttributedString()) { result, part in
      if part.isSigned { result += sign(part.kind) }
      var fragment = part.run.fragment(palette)
      if part.kind != .same {
        fragment.foregroundColor = ink(part.kind)
        fragment.backgroundColor = tint(part.kind)
      }
      if part.kind == .added { fragment.underlineStyle = .single }
      if part.kind == .removed { fragment.strikethroughStyle = .single }
      result += fragment
    }
  }

  private func sign(_ kind: NessieTextChange.Kind) -> AttributedString {
    var sign = AttributedString(kind == .removed ? "−" : kind == .added ? "+" : "~")
    sign.inlinePresentationIntent = .stronglyEmphasized
    sign.foregroundColor = ink(kind)
    sign.backgroundColor = tint(kind)
    return sign
  }

  private func ink(_ kind: NessieTextChange.Kind) -> Color {
    kind == .removed ? palette.dangerText : kind == .added ? palette.successText : palette.ink
  }

  private func tint(_ kind: NessieTextChange.Kind) -> Color {
    kind == .removed ? palette.dangerSoft : kind == .added ? palette.successSoft : palette.accentSoft
  }
}

/// One line of a comparison: where signs stand, and what a screen reader says.
struct TextDiffLine: Equatable {
  struct Part: Equatable {
    let kind: NessieTextChange.Kind
    let run: NessieRichRun
    /// The sign stands once before a changed passage, and again on each of its lines.
    let isSigned: Bool
  }

  /// Stands for a line break that was added or removed where no changed word beside it shows that.
  static let lineBreak = "↵"

  private(set) var parts: [Part] = []

  static func lines(_ changes: [NessieTextChange]) -> [TextDiffLine] {
    var lines: [TextDiffLine] = []
    var line = TextDiffLine()
    var standing = NessieTextChange.Kind.same
    for change in changes {
      for (index, text) in change.run.text.components(separatedBy: "\n").enumerated() {
        if index > 0 {
          if change.kind == .removed || change.kind == .added, line.parts.last?.kind != change.kind {
            line.parts.append(Part(kind: change.kind, run: NessieRichRun(lineBreak), isSigned: true))
          }
          lines.append(line)
          line = TextDiffLine()
          standing = .same
        }
        if text.isEmpty { continue }
        let isSigned = change.kind != .same && change.kind != standing
        line.parts.append(Part(kind: change.kind, run: change.run.saying(text), isSigned: isSigned))
        // Spaces between two changed words do not end the passage.
        if change.kind != .same || !text.allSatisfy(\.isWhitespace) { standing = change.kind }
      }
    }
    if !line.parts.isEmpty { lines.append(line) }
    return lines
  }

  /// "Due on, Removed: Monday, Added: Tuesday".
  func spoken(_ names: NessieTextDiffNames) -> String {
    var phrases: [(name: String, words: String)] = []
    var kind: NessieTextChange.Kind?
    for part in parts {
      let words = part.run.text == Self.lineBreak ? "" : part.run.text
      let isPause = part.kind == .same && words.allSatisfy(\.isWhitespace)
      if kind != nil, isPause || part.kind == kind {
        phrases[phrases.count - 1].words += words
      } else {
        phrases.append((names.name(part.kind), words))
        kind = part.kind
      }
    }
    return phrases.compactMap { phrase in
      let words = phrase.words.trimmingCharacters(in: .whitespaces)
      let said = [phrase.name, words].filter { !$0.isEmpty }.joined(separator: ": ")
      return said.isEmpty ? nil : said
    }.joined(separator: ", ")
  }
}

extension NessieRichRun {
  func saying(_ text: String) -> NessieRichRun {
    NessieRichRun(
      text, bold: bold, italic: italic, code: code, strike: strike, target: target, underline: underline,
      isHighlighted: isHighlighted)
  }
}
