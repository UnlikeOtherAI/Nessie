import SwiftUI
import UIKit

/// The stored Markdown is the source of truth. Hidden delimiters are mapped to visible UTF-16
/// offsets so editing a paragraph leaves other paragraphs, merge fields and media URLs intact.
public struct NessieRichMarkdown {
  struct Span {
    let type: String
    let outer: NSRange
    let content: NSRange
  }
  let source: NSString
  public let rendered: NSAttributedString
  let visible: [Int]
  let spans: [Span]

  /// `ink` is the colour of plain text. Pass the palette's, so the text matches what stands around it.
  /// `size` is the text size of the environment, which a font of UIKit does not know. Without it the
  /// device's own counts.
  public init(_ markdown: String, ink: UIColor = .label, size: DynamicTypeSize? = nil) {
    var renderer = RichMarkdownRenderer(markdown, ink: ink, size: size)
    renderer.formatCode()
    let codeRanges = renderer.verbatim
    renderer.formatLinks()
    renderer.formatBlocks()
    renderer.formatEmphasis()
    renderer.formatEscapes(codeRanges)
    source = renderer.text
    visible = (0..<renderer.text.length).filter { !renderer.hidden.contains($0) }
    for range in renderer.hidden.rangeView.reversed() {
      renderer.value.deleteCharacters(in: NSRange(location: range.lowerBound, length: range.count))
    }
    rendered = renderer.value
    spans = renderer.tokens
  }

  func sourceRange(_ selection: NSRange) -> NSRange {
    let lower = min(selection.location, visible.count)
    let upper = min(NSMaxRange(selection), visible.count)
    var start = lower < visible.count ? visible[lower] : visible.last.map { $0 + 1 } ?? source.length
    let end = upper > lower ? visible[upper - 1] + 1 : start
    if upper > lower, let escape = spans.first(where: { $0.type == "escape" && $0.content.location == start }) {
      start = escape.outer.location
    }
    return NSRange(location: start, length: end - start)
  }

  /// The words as a field or an email without formatting shows them. Escapes and delimiters are gone,
  /// so typed text comes back exactly as it was typed. A link keeps its address behind its words.
  /// A picture and a link to a document have no words to stand for them and stay as they are stored.
  public static func plainText(_ markdown: String) -> String {
    let model = NessieRichMarkdown(markdown)
    let source = model.source
    let whole = model.wordless
    var links: [Span] = []
    var hidden = IndexSet(integersIn: 0..<source.length)
    for offset in model.visible { hidden.remove(offset) }
    for span in model.spans {
      if whole.contains(where: { NSLocationInRange(span.outer.location, $0) }) { continue }
      if span.type == "link" { links.append(span) }
    }
    for range in whole { hidden.remove(integersIn: range.location..<NSMaxRange(range)) }
    let result = NSMutableString(string: source)
    for run in hidden.rangeView.reversed() {
      var words = ""
      if let link = links.first(where: { run.contains(NSMaxRange($0.content)) }) {
        let target = model.address(link).replacingOccurrences(of: "^mailto:", with: "", options: .regularExpression)
        if source.substring(with: link.content) != target { words = " (" + target + ")" }
      }
      result.replaceCharacters(in: NSRange(location: run.lowerBound, length: run.count), with: words)
    }
    return result as String
  }

  /// The other way round: words that carry no formatting, stored so that they read exactly as they are.
  /// Pictures and links to documents stay what they are.
  public static func markdown(_ plainText: String) -> String {
    let model = NessieRichMarkdown(plainText)
    var result = "", start = 0
    func add(upTo end: Int) {
      let words = model.source.substring(with: NSRange(location: start, length: end - start))
      let line = result.components(separatedBy: "\n").last ?? ""
      result += RichMarkdownEscape.words(words, before: line, after: "")
    }
    for range in model.wordless.sorted(by: { $0.location < $1.location }) where range.location >= start {
      add(upTo: range.location)
      result += model.source.substring(with: range)
      start = NSMaxRange(range)
    }
    add(upTo: model.source.length)
    return result.components(separatedBy: "\n").map { line in
      guard let place = RichMarkdownEscape.marker(line) else { return line }
      return (line as NSString).replacingCharacters(in: NSRange(location: place, length: 0), with: "\\")
    }.joined(separator: "\n")
  }

  func address(_ link: Span) -> String {
    let start = NSMaxRange(link.content) + 2
    return source.substring(with: NSRange(location: start, length: max(0, NSMaxRange(link.outer) - start - 1)))
      .trimmingCharacters(in: CharacterSet(charactersIn: "<>"))
  }

  /// Pictures, videos and links to documents.
  private var wordless: [NSRange] {
    spans.filter { ["picture", "video"].contains($0.type) || $0.type == "link" && address($0).hasPrefix("/") }
      .map(\.outer)
  }

  func displayOffset(_ offset: Int) -> Int {
    var lower = 0, upper = visible.count
    while lower < upper {
      let mid = (lower + upper) / 2
      if visible[mid] < offset { lower = mid + 1 } else { upper = mid }
    }
    return lower
  }

  public static func link(_ raw: String) -> URL? {
    let href = raw.hasPrefix("<") && raw.hasSuffix(">") ? String(raw.dropFirst().dropLast()) : raw
    guard !href.contains(where: { $0.isWhitespace || $0.isNewline || "\\<>".contains($0) }),
      let parts = URLComponents(string: href) else { return nil }
    if href.hasPrefix("/") {
      let ids = href.split(separator: "/", omittingEmptySubsequences: false)
      guard ids.count == 4, ids[0].isEmpty, ids[1] == "documents",
        ids.dropFirst(2).allSatisfy({ $0.count == 36 && UUID(uuidString: String($0)) != nil })
      else { return nil }
      return URL(string: "nessie-document:" + href)
    }
    switch parts.scheme?.lowercased() {
    case "https", "http":
      return parts.host?.isEmpty == false && parts.user == nil && parts.password == nil ? parts.url : nil
    case "mailto", "tel": return parts.path.isEmpty ? nil : parts.url
    default: return nil
    }
  }
}

private struct RichMarkdownRenderer {
  let markdown: String
  let text: NSString
  let font: UIFont
  let traits: UITraitCollection?
  let value: NSMutableAttributedString
  var hidden = IndexSet()
  var verbatim = IndexSet()
  var tokens: [NessieRichMarkdown.Span] = []

  init(_ markdown: String, ink: UIColor, size: DynamicTypeSize?) {
    self.markdown = markdown
    self.text = markdown as NSString
    let traits = size.map { UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory($0)) }
    let font = UIFont.preferredFont(forTextStyle: .body, compatibleWith: traits)
    self.traits = traits
    self.font = font
    value = NSMutableAttributedString(string: markdown, attributes: [.font: font, .foregroundColor: ink])
  }

  func matches(_ pattern: String) -> [NSTextCheckingResult] {
    let range = NSRange(location: 0, length: text.length)
    return (try? NSRegularExpression(pattern: pattern))?.matches(in: markdown, range: range) ?? []
  }
  mutating func mask(_ range: NSRange) {
    if range.length > 0 { hidden.insert(integersIn: range.location..<NSMaxRange(range)) }
  }
  mutating func hideAround(_ range: NSRange, _ inside: NSRange) {
    mask(NSRange(location: range.location, length: inside.location - range.location))
    mask(NSRange(location: NSMaxRange(inside), length: NSMaxRange(range) - NSMaxRange(inside)))
  }
  mutating func decorate(_ kind: String, _ match: NSTextCheckingResult, _ group: Int) -> NSRange {
    let inner = match.range(at: group)
    hideAround(match.range, inner)
    tokens.append(NessieRichMarkdown.Span(type: kind, outer: match.range, content: inner))
    return inner
  }
  func code(_ range: NSRange) {
    value.addAttributes([.font: UIFont.monospacedSystemFont(ofSize: font.pointSize, weight: .regular),
      .backgroundColor: UIColor.tertiarySystemFill], range: range)
  }

  mutating func formatCode() {
    for match in matches(#"(?ms)^(`{3,})[^\n]*\n(.*?)\n\1[ \t]*(?=\n|$)"#) {
      code(decorate("codeBlock", match, 2))
      verbatim.insert(integersIn: match.range.location..<NSMaxRange(match.range))
    }
    for match in matches(#"(?<![\\`])(`+)(?!`)([^\n]+?)(?<!`)\1(?!`)"#) where !verbatim.contains(match.range.location) {
      code(decorate("inlineCode", match, 2))
      verbatim.insert(integersIn: match.range.location..<NSMaxRange(match.range))
    }
  }

  mutating func formatLinks() {
    let label = #"((?:\\.|[^\]\\\n])+)"#
    let destination = #"(?:<[^>\n]+>|(?:\\.|[^()\\\s]|\([^()\s]*\))+)"#
    let image = #"(?<!\\)!\["# + label + #"\]\("# + destination + #"\)"#
    let patterns = [("video", #"(?<!\\)\["# + image + #"\]\("# + destination + #"\)"#),
      ("picture", image), ("link", #"(?<!\\)\["# + label + #"\]\("# + destination + #"\)"#)]
    for (type, pattern) in patterns {
      for match in matches(pattern) where !verbatim.contains(match.range.location) {
        let inner = decorate(type, match, 1)
        value.addAttributes(
          [.foregroundColor: UIColor.link, .underlineStyle: NSUnderlineStyle.single.rawValue], range: inner)
        if type == "link" {
          let start = NSMaxRange(inner) + 2
          let href = text.substring(with: NSRange(location: start, length: NSMaxRange(match.range) - start - 1))
          if let url = NessieRichMarkdown.link(href) { value.addAttribute(.link, value: url, range: inner) }
        }
        verbatim.insert(integersIn: match.range.location..<NSMaxRange(match.range))
      }
    }
  }

  mutating func formatBlocks() {
    for match in matches(#"(?m)^(#{1,6}|>|[-*+]|\d+\.)[ \t]+([^\n]*)"#) where !verbatim.contains(match.range.location) {
      let prefix = text.substring(with: match.range(at: 1))
      let inner = match.range(at: 2)
      if prefix.hasPrefix("#") {
        mask(NSRange(location: match.range.location, length: inner.location - match.range.location))
        let style: UIFont.TextStyle = prefix.count < 3 ? .title2 : .headline
        let heading = UIFont.preferredFont(forTextStyle: style, compatibleWith: traits)
        value.addAttribute(.font, value: heading, range: inner)
      } else if prefix == ">" || ["-", "*", "+"].contains(prefix) {
        value.replaceCharacters(in: match.range(at: 1), with: prefix == ">" ? "▎" : "•")
        if prefix == ">" { value.addAttribute(.foregroundColor, value: UIColor.secondaryLabel, range: inner) }
      }
    }
  }

  mutating func formatEmphasis() {
    // The underscores of a web address belong to it.
    let addresses = matches(#"(?:https?://|www\.)[^\s<>*`]+"#).map(\.range)
    let inline = [("bold", #"(?<!\\)(\*\*|__)(?=\S)(.+?)(?<=\S)(?<!\\)\1"#, UIFontDescriptor.SymbolicTraits.traitBold),
      ("italic", #"(?<![\\*])(\*)(?!\*)(?=\S)((?:\\.|[^*\\\n]|\*\*(?=\S).+?(?<=\S)\*\*)+?)(?<=\S)\1(?!\*)"#,
        .traitItalic),
      ("italic", #"(?<![\w\\])(_)(?!_)(?=\S)(.+?)(?<=\S)(?<!\\)\1(?!\w)"#, .traitItalic)]
    for (type, pattern, trait) in inline {
      for match in matches(pattern)
        where !verbatim.contains(match.range.location) && !hidden.contains(match.range.location) {
        if text.character(at: match.range.location) == 95,
          addresses.contains(where: { NSLocationInRange(match.range.location, $0) }) { continue }
        let inner = decorate(type, match, 2)
        value.enumerateAttribute(.font, in: inner) { original, run, _ in
          let old = original as? UIFont ?? font
          if let descriptor = old.fontDescriptor.withSymbolicTraits(old.fontDescriptor.symbolicTraits.union(trait)) {
            value.addAttribute(.font, value: UIFont(descriptor: descriptor, size: old.pointSize), range: run)
          }
        }
      }
    }
  }

  mutating func formatEscapes(_ codeRanges: IndexSet) {
    for match in matches(#"\\([!-/:-@\x5B-\x60{-~])"#)
      where !codeRanges.contains(match.range.location) && !hidden.contains(match.range.location) {
      mask(NSRange(location: match.range.location, length: 1))
      tokens.append(NessieRichMarkdown.Span(type: "escape", outer: match.range, content: match.range(at: 1)))
    }
  }
}
