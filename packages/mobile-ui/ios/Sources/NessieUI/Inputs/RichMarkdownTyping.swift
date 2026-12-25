import Foundation

/// Typing into stored Markdown: where the words go, and what formatting they take.
extension NessieRichMarkdown {
  struct LiteralEdit {
    let range: NSRange
    let text: String
    let caret: Int
    /// The marker the next word still takes: a space typed after bold words has to stand outside them.
    var continues: String?
  }

  static let markers = ["bold": "**", "italic": "*", "inlineCode": "\u{0060}"]

  /// Where typing at a caret goes. New words join the formatting before them. They never join a link or
  /// a picture they only stand beside. `held` is the formatting that ends right at the caret, inside out.
  func caret(_ offset: Int) -> (location: Int, held: [Span]) {
    let lower = min(offset, visible.count)
    let before = lower > 0 ? visible[lower - 1] + 1 : 0
    var edge = before
    var held: [Span] = []
    while let span = spans.first(where: {
      Self.isInline($0) && NSMaxRange($0.content) == edge && NSMaxRange($0.outer) > edge
    }) {
      edge = NSMaxRange(span.outer)
      held.append(span)
    }
    if let last = held.lastIndex(where: { Self.markers[$0.type] == nil }) {
      return (NSMaxRange(held[last].outer), Array(held[(last + 1)...]))
    }
    let endsCode = before > 0 && spans.contains { $0.type == "codeBlock" && NSMaxRange($0.content) == before }
    if !held.isEmpty || endsCode { return (before, held) }
    var next = sourceRange(NSRange(location: lower, length: 0)).location
    // At the start of a line nothing stands before the words, so they join what follows.
    let starts = before == 0 || source.character(at: before - 1) == 10
    while let span = spans.first(where: {
      $0.content.location == next && $0.outer.location < next && $0.outer.location >= before &&
        ($0.type == "escape" || Self.isInline($0) && !(starts && Self.markers[$0.type] != nil))
    }) { next = span.outer.location }
    return (next, [])
  }

  private static func isInline(_ span: Span) -> Bool {
    markers[span.type] != nil || ["link", "picture", "video"].contains(span.type)
  }

  /// What the formatting buttons show for a selection, by command key.
  func active(_ selection: NSRange) -> Set<String> {
    var range = sourceRange(selection)
    var kinds: Set<String> = []
    if selection.length == 0 {
      let caret = self.caret(selection.location)
      range.location = caret.location
      kinds.formUnion(caret.held.map(\.type))
    }
    for span in spans where span.content.location <= range.location && NSMaxRange(span.content) >= NSMaxRange(range) {
      kinds.insert(span.type)
    }
    if kinds.contains("codeBlock") { return ["codeBlock"] }
    let line = source.substring(with: source.lineRange(for: NSRange(location: range.location, length: 0)))
    let blocks = [("h2", "^#{1,2}[ \t]"), ("h3", "^#{3,6}[ \t]"), ("bulletList", "^[-*+][ \t]"),
      ("numberedList", #"^\d+\.[ \t]"#), ("quote", "^>[ \t]")]
    for (kind, pattern) in blocks where line.range(of: pattern, options: .regularExpression) != nil {
      kinds.insert(kind)
    }
    return kinds
  }

  /// Bold in italic and italic in bold would run their asterisks together. Underscores say the same there.
  func delimiter(_ marker: String, around range: NSRange, without removed: [NSRange] = []) -> String {
    func character(_ start: Int, _ step: Int) -> Character? {
      var offset = start
      while removed.contains(where: { NSLocationInRange(offset, $0) }) { offset += step }
      guard offset >= 0, offset < source.length else { return nil }
      return source.substring(with: source.rangeOfComposedCharacterSequence(at: offset)).first
    }
    let end = NSMaxRange(range)
    let outside = [character(range.location - 1, -1), character(end, 1)].compactMap { $0 }
    let inside = range.length > 0 ? [character(range.location, 1), character(end - 1, -1)].compactMap { $0 } : []
    return Self.delimiter(marker, outside: outside, inside: inside)
  }

  /// The marker that stands between these characters. Underscores cannot open or close against a letter.
  private static func delimiter(_ marker: String, outside: [Character], inside: [Character] = []) -> String {
    guard (outside + inside).contains("*"), !outside.contains(where: { $0.isLetter || $0.isNumber }) else {
      return marker
    }
    return marker.replacingOccurrences(of: "*", with: "_")
  }

  /// Keep the wrappers belonging to surviving text on either side of an edit. A
  /// visible selection can cross a closing marker and the next run's opening marker.
  func literalEdit(_ selection: NSRange, input: String, marker: String?) -> LiteralEdit {
    if selection.length == 0 { return insertion(at: selection.location, input: input, marker: marker) }
    let raw = sourceRange(selection)
    let lower = raw.location, upper = NSMaxRange(raw)
    var covered = raw
    var closing: [Span] = [], opening: [Span] = []
    for span in spans {
      let start = span.content.location, end = NSMaxRange(span.content)
      if lower <= start && upper >= end {
        covered = NSUnionRange(covered, span.outer)
      } else if start < lower && lower < end && upper >= end {
        covered = NSUnionRange(covered, NSRange(location: end, length: NSMaxRange(span.outer) - end))
        closing.append(span)
      } else if lower <= start && start < upper && upper < end {
        covered = NSUnionRange(covered, NSRange(location: span.outer.location, length: start - span.outer.location))
        opening.append(span)
      }
    }
    if let edit = codeEdit(covered, input: input) { return edit }
    return edit(covered, input: input, wrap: marker ?? "", left: closers(closing), right: openers(opening))
  }

  /// Emphasis cannot end in a space or run over a line end, so both stand outside it.
  private func insertion(at offset: Int, input: String, marker: String?) -> LiteralEdit {
    let place = caret(offset)
    var range = NSRange(location: place.location, length: 0)
    let blank = input.allSatisfy(\.isWhitespace), breaks = input.contains(where: \.isNewline)
    guard let last = place.held.last else {
      if let edit = codeEdit(range, input: input) { return edit }
      let split = breaks ? spans.filter { span in
        ["bold", "italic"].contains(span.type) && span.content.location < range.location &&
          NSMaxRange(span.content) > range.location
      } : []
      return edit(range, input: input, wrap: breaks ? "" : marker ?? "", left: closers(split), right: openers(split),
        continues: blank && !breaks ? marker : nil)
    }
    let kinds = place.held.compactMap { Self.markers[$0.type] }
    let isCode = kinds.contains("\u{0060}"), end = NSMaxRange(last.outer)
    if let marker, kinds.contains(marker) {
      // The command was switched off at the end of its words.
      return edit(NSRange(location: end, length: 0), input: input)
    }
    if (blank || breaks) && !isCode {
      return edit(NSRange(location: end, length: 0), input: input, continues: blank ? marker ?? kinds.first : nil)
    }
    if let edit = codeEdit(range, input: input) { return edit }
    let space = input.reversed().prefix(while: \.isWhitespace).count
    guard space > 0 else { return edit(range, input: input, wrap: marker ?? "") }
    range.length = end - range.location
    return edit(range, input: String(input.dropLast(space)), wrap: marker ?? "",
      right: source.substring(with: range) + String(input.suffix(space)), caretAtEnd: true, continues: kinds.first)
  }

  private func closers(_ spans: [Span]) -> String {
    spans.sorted { $0.outer.location > $1.outer.location }.map {
      let end = NSMaxRange($0.content)
      return source.substring(with: NSRange(location: end, length: NSMaxRange($0.outer) - end))
    }.joined()
  }

  private func openers(_ spans: [Span]) -> String {
    spans.sorted { $0.outer.location < $1.outer.location }.map {
      source.substring(with: NSRange(location: $0.outer.location, length: $0.content.location - $0.outer.location))
    }.joined()
  }

  private func edit(
    _ range: NSRange, input: String, wrap marker: String = "", left: String = "", right: String = "",
    caretAtEnd: Bool = false, continues: String? = nil
  ) -> LiteralEdit {
    let line = source.lineRange(for: NSRange(location: range.location, length: 0)).location
    let before = source.substring(with: NSRange(location: line, length: range.location - line)) + left
    let end = NSMaxRange(source.lineRange(for: NSRange(location: NSMaxRange(range), length: 0)))
    let after = right + source.substring(with: NSRange(location: NSMaxRange(range), length: end - NSMaxRange(range)))
    let inLink = spans.contains {
      ["link", "picture", "video"].contains($0.type) && $0.content.location <= range.location &&
        NSMaxRange($0.content) >= NSMaxRange(range)
    }
    let start = String(input.prefix(while: \.isWhitespace)), rest = input.dropFirst(start.count)
    let tail = marker.isEmpty ? 0 : rest.reversed().prefix(while: \.isWhitespace).count
    let core = String(rest.dropLast(tail))
    let spaces = String(rest.suffix(tail))
    let beside = [(before + start).last, (spaces + after).first].compactMap { $0 }
    var wrap = core.isEmpty || core.contains(where: \.isNewline) ? "" : Self.delimiter(marker, outside: beside)
    var words: String
    if marker == "\u{0060}", !wrap.isEmpty {
      wrap = String(repeating: marker, count: Self.longestTicks(core) + 1)
      let padding = core.hasPrefix(marker) || core.hasSuffix(marker) ? " " : ""
      words = padding + core + padding
    } else {
      words = RichMarkdownEscape.words(core, before: before + start + wrap, after: after, inLink: inLink)
    }
    words = left + start + wrap + words
    let closed = spaces.isEmpty ? "" : wrap + spaces
    let caret = range.location + (words + closed + (caretAtEnd ? right : "")).utf16.count
    let text = words + (spaces.isEmpty ? wrap : closed) + right
    return settled(LiteralEdit(range: range, text: text, caret: caret,
      continues: spaces.isEmpty || marker.isEmpty ? continues : marker))
  }

  static func longestTicks(_ text: String) -> Int {
    var longest = 0, run = 0
    for character in text {
      run = character == "\u{0060}" ? run + 1 : 0
      longest = max(longest, run)
    }
    return longest
  }

  /// Code keeps what is typed as it is. Backticks cannot be escaped inside it, so its delimiter widens.
  private func codeEdit(_ covered: NSRange, input: String) -> LiteralEdit? {
    guard let span = spans.first(where: { span in
      ["inlineCode", "codeBlock"].contains(span.type) && covered.location >= span.content.location &&
        NSMaxRange(covered) <= NSMaxRange(span.content)
    }) else { return nil }
    guard input.contains("\u{0060}") || (span.type == "inlineCode" && input.contains("\n")) else {
      return LiteralEdit(range: covered, text: input, caret: covered.location + input.utf16.count)
    }
    let offset = covered.location - span.content.location
    let original = source.substring(with: span.content) as NSString
    let result = original.replacingCharacters(in: NSRange(location: offset, length: covered.length), with: input)
    let block = span.type == "codeBlock" || result.contains("\n")
    let fence = String(repeating: "\u{0060}", count: max(block ? 3 : 1, Self.longestTicks(result) + 1))
    let padding = block ? "\n" : (result.hasPrefix("\u{0060}") || result.hasSuffix("\u{0060}") ? " " : "")
    let lead = fence + padding
    let caret = span.outer.location + lead.utf16.count + offset + input.utf16.count
    return LiteralEdit(range: span.outer, text: lead + result + padding + fence, caret: caret)
  }
}
