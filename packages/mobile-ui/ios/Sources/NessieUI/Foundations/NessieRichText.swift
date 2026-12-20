import SwiftUI

public struct NessieRichRun {
  let text: String
  let bold: Bool
  let italic: Bool
  let code: Bool
  let strike: Bool
  let target: URL?

  public init(
    _ text: String, bold: Bool = false, italic: Bool = false, code: Bool = false,
    strike: Bool = false, target: URL? = nil
  ) {
    self.text = text
    self.bold = bold
    self.italic = italic
    self.code = code
    self.strike = strike
    self.target = target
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

  private func attributed(_ runs: [NessieRichRun]) -> AttributedString {
    runs.reduce(into: AttributedString()) { result, run in
      var fragment = AttributedString(run.text)
      var intent: InlinePresentationIntent = []
      if run.bold { intent.insert(.stronglyEmphasized) }
      if run.italic { intent.insert(.emphasized) }
      if run.code { intent.insert(.code) }
      if run.strike { intent.insert(.strikethrough) }
      fragment.inlinePresentationIntent = intent
      if let target = run.target {
        fragment.link = target
        fragment.foregroundColor = palette[.link]
        fragment.underlineStyle = .single
      }
      result += fragment
    }
  }

  public var body: some View {
    switch source {
    case .runs(let runs): Text(attributed(runs))
    case .attributed(let content): Text(content)
    }
  }
}
