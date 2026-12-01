import UIKit

/// The stored Markdown is the source of truth. Hidden delimiters are mapped to visible UTF-16
/// offsets so editing a paragraph leaves other paragraphs, merge fields and media URLs intact.
struct ReachMarkdown {
  struct Span {
    let type: String
    let outer: NSRange
    let content: NSRange
  }
  let source: NSString
  let rendered: NSAttributedString
  let visible: [Int]
  let spans: [Span]

  init(_ markdown: String) {
    let text = markdown as NSString
    source = text
    let length = text.length
    let font = UIFont.preferredFont(forTextStyle: .body)
    let value = NSMutableAttributedString(string: markdown, attributes: [.font: font, .foregroundColor: UIColor.label])
    var hidden = IndexSet(), verbatim = IndexSet(), tokens: [Span] = []
    func matches(_ pattern: String) -> [NSTextCheckingResult] {
      (try? NSRegularExpression(pattern: pattern))?.matches(in: markdown, range: NSRange(location: 0, length: length)) ?? []
    }
    func mask(_ range: NSRange) {
      if range.length > 0 { hidden.insert(integersIn: range.location..<NSMaxRange(range)) }
    }
    func hideAround(_ range: NSRange, _ inside: NSRange) {
      mask(NSRange(location: range.location, length: inside.location - range.location))
      mask(NSRange(location: NSMaxRange(inside), length: NSMaxRange(range) - NSMaxRange(inside)))
    }
    func decorate(_ kind: String, _ match: NSTextCheckingResult, _ group: Int) -> NSRange {
      let inner = match.range(at: group)
      hideAround(match.range, inner)
      tokens.append(Span(type: kind, outer: match.range, content: inner))
      return inner
    }
    func code(_ range: NSRange) {
      value.addAttributes([.font: UIFont.monospacedSystemFont(ofSize: font.pointSize, weight: .regular),
        .backgroundColor: UIColor.tertiarySystemFill], range: range)
    }
    for match in matches(#"(?ms)^```[^\n]*\n(.*?)\n```[ \t]*(?=\n|$)"#) {
      code(decorate("codeBlock", match, 1))
      verbatim.insert(integersIn: match.range.location..<NSMaxRange(match.range))
    }
    for match in matches(#"`([^`\n]+)`"#) where !verbatim.contains(match.range.location) {
      code(decorate("inlineCode", match, 1))
      verbatim.insert(integersIn: match.range.location..<NSMaxRange(match.range))
    }
    let label = #"((?:\\.|[^\]\\\n])+)"#
    let destination = #"(?:<[^>\n]+>|(?:\\.|[^()\\\s]|\([^()\s]*\))+)"#
    let image = #"!\["# + label + #"\]\("# + destination + #"\)"#
    let patterns = [("video", #"\["# + image + #"\]\("# + destination + #"\)"#),
      ("picture", image), ("link", #"\["# + label + #"\]\("# + destination + #"\)"#)]
    for (type, pattern) in patterns {
      for match in matches(pattern) where !verbatim.contains(match.range.location) {
        let inner = decorate(type, match, 1)
        value.addAttributes([.foregroundColor: UIColor.link, .underlineStyle: NSUnderlineStyle.single.rawValue], range: inner)
        verbatim.insert(integersIn: match.range.location..<NSMaxRange(match.range))
      }
    }
    for match in matches(#"(?m)^(#{1,6}|>|[-*+]|\d+\.)[ \t]+([^\n]*)"#) where !verbatim.contains(match.range.location) {
      let prefix = text.substring(with: match.range(at: 1))
      let inner = match.range(at: 2)
      if prefix.hasPrefix("#") {
        mask(NSRange(location: match.range.location, length: inner.location - match.range.location))
        let style: UIFont.TextStyle = prefix.count < 3 ? .title2 : .headline
        value.addAttribute(.font, value: UIFont.preferredFont(forTextStyle: style), range: inner)
      } else if prefix == ">" || ["-", "*", "+"].contains(prefix) {
        value.replaceCharacters(in: match.range(at: 1), with: prefix == ">" ? "▎" : "•")
        if prefix == ">" { value.addAttribute(.foregroundColor, value: UIColor.secondaryLabel, range: inner) }
      }
    }
    let inline = [("bold", #"(?<!\\)(\*\*|__)(?=\S)(.+?)(?<=\S)\1"#, UIFontDescriptor.SymbolicTraits.traitBold),
      ("italic", #"(?<![\\*])(\*)(?!\*)(?=\S)(.+?)(?<=\S)\1(?!\*)"#, .traitItalic),
      ("italic", #"(?<![\w\\])(_)(?!_)(?=\S)(.+?)(?<=\S)\1(?!\w)"#, .traitItalic)]
    for (type, pattern, trait) in inline {
      for match in matches(pattern) where !verbatim.contains(match.range.location) && !hidden.contains(match.range.location) {
        let inner = decorate(type, match, 2)
        value.enumerateAttribute(.font, in: inner) { original, run, _ in
          let old = original as? UIFont ?? font
          if let descriptor = old.fontDescriptor.withSymbolicTraits(old.fontDescriptor.symbolicTraits.union(trait)) {
            value.addAttribute(.font, value: UIFont(descriptor: descriptor, size: old.pointSize), range: run)
          }
        }
      }
    }
    for match in matches(#"\\([\\\x60*_\[\]<>])"#) where !verbatim.contains(match.range.location) {
      mask(NSRange(location: match.range.location, length: 1))
    }
    visible = (0..<length).filter { !hidden.contains($0) }
    for range in hidden.rangeView.reversed() { value.deleteCharacters(in: NSRange(location: range.lowerBound, length: range.count)) }
    rendered = value
    spans = tokens
  }
  func sourceRange(_ selection: NSRange) -> NSRange {
    let lower = min(selection.location, visible.count)
    let upper = min(NSMaxRange(selection), visible.count)
    let start = lower < visible.count ? visible[lower] : visible.last.map { $0 + 1 } ?? source.length
    let end = upper > lower ? visible[upper - 1] + 1 : start
    return NSRange(location: start, length: end - start)
  }
  func displayOffset(_ offset: Int) -> Int {
    var lo = 0, hi = visible.count
    while lo < hi {
      let mid = (lo + hi) / 2
      if visible[mid] < offset { lo = mid + 1 } else { hi = mid }
    }
    return lo
  }
}
