import NessieUI
import SwiftUI

/// A block of code with T3's colours, in a hairline frame that scrolls sideways.
struct T3Code: View {
  @Environment(\.t3Look) private var look
  let language: String
  let text: String

  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      Text(T3Highlight.colour(text.isEmpty ? " " : text, language: language, look: look))
        .font(.system(size: 14.4 * look.scale, design: .monospaced)).lineSpacing(4 * look.scale)
        .textSelection(.enabled).fixedSize(horizontal: true, vertical: true).padding(12)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(look[.code], in: .rect(cornerRadius: 8))
    .overlay { RoundedRectangle(cornerRadius: 8).strokeBorder(look[.border], lineWidth: 0.5) }
    .padding(.top, 4).padding(.bottom, 4)
  }
}

/// Colours what most languages share: comments, quoted text, numbers and the common keywords.
enum T3Highlight {
  private static let words = [
    "as", "async", "await", "break", "case", "catch", "class", "const", "continue", "def", "default", "do", "elif",
    "else", "enum", "export", "extends", "false", "final", "finally", "fn", "for", "from", "func", "function", "guard",
    "if", "impl", "import", "in", "interface", "is", "let", "match", "mut", "new", "nil", "none", "null", "package",
    "private", "protocol", "public", "return", "self", "static", "struct", "super", "switch", "this", "throw",
    "throws", "true", "try", "type", "undefined", "use", "val", "var", "void", "where", "while", "with", "yield"
  ]
  private static let plain: Set<String> = ["", "text", "txt", "plain", "plaintext", "log", "output", "diff"]
  private static let hashes: Set<String> = [
    "bash", "sh", "zsh", "shell", "console", "python", "py", "ruby", "rb", "yaml", "yml", "toml", "dockerfile"
  ]
  private static let pattern: NSRegularExpression? = {
    let keywords = words.joined(separator: "|")
    return try? NSRegularExpression(
      pattern: #"(//[^\n]*|/\*[\s\S]*?\*/)|(#[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)"#
        + #"|\b(\d[\d_.]*)\b|\b("# + keywords + #")\b|\b([A-Za-z_]\w*)(?=\()"#)
  }()

  static func colour(_ text: String, language: String, look: T3Look) -> AttributedString {
    var result = AttributedString(text)
    result.foregroundColor = look[.foreground]
    let name = language.lowercased()
    guard !plain.contains(name), text.utf16.count < 20_000, let pattern else { return result }
    let colours = look.dark ? ["#8b949e", "#8b949e", "#a5d6ff", "#79c0ff", "#ff7b72", "#d2a8ff"]
      : ["#6e7781", "#6e7781", "#0a3069", "#0550ae", "#cf222e", "#8250df"]
    let whole = NSRange(text.startIndex..., in: text)
    for match in pattern.matches(in: text, range: whole) {
      guard let group = (1...6).first(where: { match.range(at: $0).location != NSNotFound }),
        group != 2 || hashes.contains(name),
        let range = Range(match.range(at: group), in: text),
        let low = AttributedString.Index(range.lowerBound, within: result),
        let high = AttributedString.Index(range.upperBound, within: result) else { continue }
      result[low..<high].foregroundColor = NessieColor.css(colours[group - 1])
    }
    return result
  }
}
