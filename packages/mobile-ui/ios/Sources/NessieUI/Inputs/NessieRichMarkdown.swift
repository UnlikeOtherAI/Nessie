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

  public init(_ markdown: String) {
    let text = markdown as NSString
    source = text
    let length = text.length
    let font = UIFont.preferredFont(forTextStyle: .body)
    let value = NSMutableAttributedString(string: markdown, attributes: [.font: font, .foregroundColor: UIColor.label])
    var hidden = IndexSet(), verbatim = IndexSet(), codeRanges = IndexSet(), tokens: [Span] = []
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
    for match in matches(#"(?ms)^(`{3,})[^\n]*\n(.*?)\n\1[ \t]*(?=\n|$)"#) {
      code(decorate("codeBlock", match, 2))
      verbatim.insert(integersIn: match.range.location..<NSMaxRange(match.range))
    }
    for match in matches(#"(?<![\\`])(`+)(?!`)([^\n]+?)(?<!`)\1(?!`)"#) where !verbatim.contains(match.range.location) {
      code(decorate("inlineCode", match, 2))
      verbatim.insert(integersIn: match.range.location..<NSMaxRange(match.range))
    }
    codeRanges = verbatim
    let label = #"((?:\\.|[^\]\\\n])+)"#
    let destination = #"(?:<[^>\n]+>|(?:\\.|[^()\\\s]|\([^()\s]*\))+)"#
    let image = #"(?<!\\)!\["# + label + #"\]\("# + destination + #"\)"#
    let patterns = [("video", #"(?<!\\)\["# + image + #"\]\("# + destination + #"\)"#),
      ("picture", image), ("link", #"(?<!\\)\["# + label + #"\]\("# + destination + #"\)"#)]
    for (type, pattern) in patterns {
      for match in matches(pattern) where !verbatim.contains(match.range.location) {
        let inner = decorate(type, match, 1)
        value.addAttributes([.foregroundColor: UIColor.link, .underlineStyle: NSUnderlineStyle.single.rawValue], range: inner)
        if type == "link" {
          let start = NSMaxRange(inner) + 2
          let href = text.substring(with: NSRange(location: start, length: NSMaxRange(match.range) - start - 1))
          if let url = Self.link(href) { value.addAttribute(.link, value: url, range: inner) }
        }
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
    let inline = [("bold", #"(?<!\\)(\*\*|__)(?=\S)(.+?)(?<=\S)(?<!\\)\1"#, UIFontDescriptor.SymbolicTraits.traitBold),
      ("italic", #"(?<![\\*])(\*)(?!\*)(?=\S)(.+?)(?<=\S)(?<!\\)\1(?!\*)"#, .traitItalic),
      ("italic", #"(?<![\w\\])(_)(?!_)(?=\S)(.+?)(?<=\S)(?<!\\)\1(?!\w)"#, .traitItalic)]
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
    for match in matches(#"\\([!-/:-@\x5B-\x60{-~])"#)
      where !codeRanges.contains(match.range.location) && !hidden.contains(match.range.location) {
      mask(NSRange(location: match.range.location, length: 1))
      tokens.append(Span(type: "escape", outer: match.range, content: match.range(at: 1)))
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

  /// Keep the wrappers belonging to surviving text on either side of an edit. A
  /// visible selection can cross a closing marker and the next run's opening marker.
  func literalEdit(_ selection: NSRange, input: String, marker: String?) -> (range: NSRange, text: String, caret: Int) {
    let raw = sourceRange(selection)
    let lo = raw.location, hi = NSMaxRange(raw)
    var covered = raw
    var closing: [Span] = [], opening: [Span] = []
    if raw.length > 0 {
      for span in spans {
        let start = span.content.location, end = NSMaxRange(span.content)
        if lo <= start && hi >= end { covered = NSUnionRange(covered, span.outer) }
        else if start < lo && lo < end && hi >= end {
          covered = NSUnionRange(covered, NSRange(location: end, length: NSMaxRange(span.outer) - end))
          closing.append(span)
        } else if lo <= start && start < hi && hi < end {
          covered = NSUnionRange(covered, NSRange(location: span.outer.location, length: start - span.outer.location))
          opening.append(span)
        }
      }
    }
    let left = closing.sorted { $0.outer.location > $1.outer.location }.map {
      source.substring(with: NSRange(location: NSMaxRange($0.content), length: NSMaxRange($0.outer) - NSMaxRange($0.content)))
    }.joined()
    let right = opening.sorted { $0.outer.location < $1.outer.location }.map {
      source.substring(with: NSRange(location: $0.outer.location, length: $0.content.location - $0.outer.location))
    }.joined()
    let retainedCode = spans.first { span in
      ["inlineCode", "codeBlock"].contains(span.type) && covered.location >= span.content.location &&
        NSMaxRange(covered) <= NSMaxRange(span.content)
    }
    var words = input
    if let span = retainedCode, input.contains("\u{0060}") || (span.type == "inlineCode" && input.contains("\n")) {
      // Literal backticks cannot be escaped inside an inline code run. Widen the
      // delimiter for that run (or its fenced block) to keep the typed text verbatim.
      let offset = covered.location - span.content.location
      let original = source.substring(with: span.content) as NSString
      let result = original.replacingCharacters(in: NSRange(location: offset, length: covered.length), with: input)
      var longest = 0, run = 0
      for ch in result { run = ch == "\u{0060}" ? run + 1 : 0; longest = max(longest, run) }
      let block = span.type == "codeBlock" || result.contains("\n")
      let fence = String(repeating: "\u{0060}", count: max(block ? 3 : 1, longest + 1))
      let padding = block ? "\n" : (result.hasPrefix("\u{0060}") || result.hasSuffix("\u{0060}") ? " " : "")
      let lead = fence + padding
      return (span.outer, lead + result + padding + fence, span.outer.location + lead.utf16.count + offset + input.utf16.count)
    } else if retainedCode == nil {
      var previous = lo > 0 ? source.substring(with: source.rangeOfComposedCharacterSequence(at: lo - 1)).last : nil
      words = input.reduce(into: "") { output, ch in
        let literalUnderscore = ch == "_" && previous?.isLetter != true && previous?.isNumber != true
        if literalUnderscore || "\\*\u{0060}[]!#>+-.|~<".contains(ch) { output.append("\\") }
        output.append(ch); previous = ch
      }
    }
    let wrap = input.isEmpty ? "" : marker ?? ""
    let prefix = left + wrap + words
    return (covered, prefix + wrap + right, covered.location + prefix.utf16.count)
  }
  func displayOffset(_ offset: Int) -> Int {
    var lo = 0, hi = visible.count
    while lo < hi {
      let mid = (lo + hi) / 2
      if visible[mid] < offset { lo = mid + 1 } else { hi = mid }
    }
    return lo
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
