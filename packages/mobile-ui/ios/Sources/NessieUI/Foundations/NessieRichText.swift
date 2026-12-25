import SwiftUI

public struct NessieRichRun: Equatable {
  let text: String
  let bold: Bool
  let italic: Bool
  let code: Bool
  let strike: Bool
  let target: URL?
  let underline: Bool
  let isHighlighted: Bool

  /// `isHighlighted` lifts a name out of its sentence, such as somebody who is mentioned.
  public init(
    _ text: String, bold: Bool = false, italic: Bool = false, code: Bool = false,
    strike: Bool = false, target: URL? = nil, underline: Bool = false,
    isHighlighted: Bool = false
  ) {
    self.text = text
    self.bold = bold
    self.italic = italic
    self.code = code
    self.strike = strike
    self.target = target
    self.underline = underline
    self.isHighlighted = isHighlighted
  }
}

extension NessieRichRun {
  /// The run as SwiftUI's own text draws it.
  func fragment(_ palette: NessiePalette) -> AttributedString {
    var fragment = AttributedString(text)
    var intent: InlinePresentationIntent = []
    if bold { intent.insert(.stronglyEmphasized) }
    if italic { intent.insert(.emphasized) }
    if code { intent.insert(.code) }
    if strike { intent.insert(.strikethrough) }
    fragment.inlinePresentationIntent = intent
    if underline { fragment.underlineStyle = .single }
    if isHighlighted {
      fragment.foregroundColor = palette[.link]
      fragment.backgroundColor = palette[.accentSoft]
    }
    if let target {
      fragment.link = target
      fragment.foregroundColor = palette[.link]
      fragment.underlineStyle = .single
    }
    return fragment
  }
}

/// Inline rich text. Supply validated destinations and override the openURL environment for app routing.
public struct NessieRichText: View {
  @Environment(\.nessiePalette) private var palette
  private let source: Source

  private enum Source {
    case runs([NessieRichRun])
    case attributed(AttributedString)
  }

  public init(_ runs: [NessieRichRun]) {
    source = .runs(runs)
  }

  public init(attributed: AttributedString) {
    source = .attributed(attributed)
  }

  public var body: some View {
    switch source {
    case .runs(let runs): Text(runs.reduce(into: AttributedString()) { $0 += $1.fragment(palette) })
    case .attributed(let content): Text(content)
    }
  }
}
