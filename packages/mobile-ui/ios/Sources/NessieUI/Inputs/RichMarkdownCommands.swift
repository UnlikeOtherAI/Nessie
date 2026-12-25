import Foundation

/// Formatting commands on stored Markdown. Each works on the selected words and leaves the rest as it stood.
extension NessieRichMarkdown {
  struct SourceEdit: Equatable {
    let source: String
    let selection: NSRange
  }

  func enclosing(_ kind: String, _ range: NSRange) -> Span? {
    spans.first {
      $0.type == kind && $0.content.location <= range.location && NSMaxRange($0.content) >= NSMaxRange(range)
    }
  }

  func linkDestination(_ selection: NSRange) -> String {
    enclosing("link", sourceRange(selection)).map(address) ?? ""
  }

  /// Nil when the command has nothing to change, such as bold with no words selected.
  func apply(_ kind: String, _ selection: NSRange, href: String = "") -> SourceEdit? {
    let range = sourceRange(selection)
    switch kind {
    case "link":
      let existing = enclosing(kind, range)
      if href.isEmpty ? existing == nil : Self.link(href) == nil { return nil }
      let selected = source.substring(with: range)
      let caption = existing.map { source.substring(with: $0.content) } ?? (selected.isEmpty ? href : selected)
      let target = href.contains("(") || href.contains(")") ? "<" + href + ">" : href
      return replacing(existing?.outer ?? range, with: href.isEmpty ? caption : "[" + caption + "](" + target + ")")
    case "bold", "italic":
      return selection.length == 0 ? nil : toggled(kind, selection)
    case "inlineCode":
      if selection.length == 0 { return nil }
      if let span = enclosing(kind, range) { return uncoded(span) }
      return coded(selection)
    case "codeBlock":
      if let span = enclosing(kind, range) {
        let content = source.substring(with: span.content)
        return replacing(span.outer, with: content,
          selection: NSRange(location: span.outer.location, length: content.utf16.count))
      }
      return block(kind, range)
    default: return block(kind, range)
    }
  }

  private func replacing(_ range: NSRange, with words: String, selection: NSRange? = nil) -> SourceEdit {
    SourceEdit(source: source.replacingCharacters(in: range, with: words),
      selection: selection ?? NSRange(location: range.location + words.utf16.count, length: 0))
  }

  private func uncoded(_ span: Span) -> SourceEdit {
    let words = RichMarkdownEscape.words(source.substring(with: span.content), before: "", after: "")
    let selection = NSRange(location: span.outer.location, length: words.utf16.count)
    return replacing(span.outer, with: words, selection: selection)
  }

  /// Nothing inside code is formatting, so the words go in as they are read.
  private func coded(_ selection: NSRange) -> SourceEdit? {
    let units = visible[selection.location..<min(NSMaxRange(selection), visible.count)].map(source.character(at:))
    let words = String(utf16CodeUnits: units, count: units.count)
    let start = words.prefix(while: \.isWhitespace).utf16.count
    let core = words.trimmingCharacters(in: .whitespacesAndNewlines)
    if core.isEmpty || core.contains(where: \.isNewline) { return nil }
    let length = core.utf16.count
    let chosen = NSRange(location: selection.location + start, length: length)
    let edit = literalEdit(chosen, input: core, marker: Self.markers["inlineCode"])
    let padding = core.hasPrefix("\u{0060}") || core.hasSuffix("\u{0060}") ? 1 : 0
    return SourceEdit(source: source.replacingCharacters(in: edit.range, with: edit.text),
      selection: NSRange(location: edit.caret - padding - length, length: length))
  }

  /// Bold or italic for exactly the selected words. When all of them have it they lose it, and what
  /// stands around them in the same run keeps it.
  private func toggled(_ kind: String, _ selection: NSRange) -> SourceEdit? {
    let chosen = min(selection.location, visible.count)..<min(NSMaxRange(selection), visible.count)
    if chosen.isEmpty { return nil }
    let touched = spans.filter { span in
      let shown = self.shown(span)
      return span.type == kind && shown.upperBound >= chosen.lowerBound && shown.lowerBound <= chosen.upperBound
    }
    func has(_ index: Int) -> Bool { touched.contains { shown($0).contains(index) } }
    let adds = !chosen.allSatisfy { has($0) || isSpace($0) }
    let first = touched.map { shown($0).lowerBound }.min() ?? chosen.lowerBound
    let last = touched.map { shown($0).upperBound }.max() ?? chosen.upperBound
    var runs: [Range<Int>] = []
    for index in min(first, chosen.lowerBound)..<max(last, chosen.upperBound) {
      guard source.character(at: visible[index]) != 10, chosen.contains(index) ? adds : has(index) else { continue }
      if let run = runs.last, run.upperBound == index {
        runs[runs.count - 1] = run.lowerBound..<index + 1
      } else { runs.append(index..<index + 1) }
    }
    var edits: [(range: NSRange, text: String)] = []
    for span in touched {
      let end = NSMaxRange(span.content)
      edits.append((NSRange(location: span.outer.location, length: span.content.location - span.outer.location), ""))
      edits.append((NSRange(location: end, length: NSMaxRange(span.outer) - end), ""))
    }
    let removed = edits.map(\.range)
    for piece in runs.flatMap({ pieces($0, besides: kind) }) {
      let range = wrapped(piece, besides: kind)
      let marker = delimiter(Self.markers[kind] ?? "", around: range, without: removed)
      edits.append((NSRange(location: range.location, length: 0), marker))
      edits.append((NSRange(location: NSMaxRange(range), length: 0), marker))
    }
    return rewritten(edits, lower: visible[chosen.lowerBound], upper: visible[chosen.upperBound - 1] + 1)
  }

  private func shown(_ span: Span) -> Range<Int> {
    let start = displayOffset(span.content.location)
    return start..<max(start, displayOffset(NSMaxRange(span.content)))
  }

  private func isSpace(_ index: Int) -> Bool { [9, 10, 32, 160].contains(source.character(at: visible[index])) }

  /// Formats nest and never cross, so a run is cut where another format begins or ends inside it.
  /// No piece begins or ends with a space, and none lies inside code or the words of a picture.
  private func pieces(_ run: Range<Int>, besides kind: String) -> [Range<Int>] {
    let others = spans.filter { $0.type != kind && $0.type != "escape" }
    let cuts = others.map { shown($0) }.filter { span in
      span.overlaps(run) && !(run.lowerBound <= span.lowerBound && span.upperBound <= run.upperBound) &&
        !(span.lowerBound <= run.lowerBound && run.upperBound <= span.upperBound)
    }.flatMap { [$0.lowerBound, $0.upperBound] }.filter { run.lowerBound < $0 && $0 < run.upperBound }
    let edges = Set(cuts + [run.lowerBound, run.upperBound]).sorted()
    let whole = others.filter { Self.markers[$0.type] == nil && $0.type != "link" || $0.type == "inlineCode" }
      .map { shown($0) }
    return zip(edges, edges.dropFirst()).compactMap { lower, upper in
      guard let start = (lower..<upper).first(where: { !isSpace($0) }),
        let end = (lower..<upper).last(where: { !isSpace($0) }) else { return nil }
      let piece = start..<end + 1
      let isInside = whole.contains {
        $0 != piece && $0.lowerBound <= piece.lowerBound && piece.upperBound <= $0.upperBound
      }
      return isInside ? nil : piece
    }
  }

  /// The stored text of a piece with the delimiters of every format that lies inside it.
  private func wrapped(_ piece: Range<Int>, besides kind: String) -> NSRange {
    var start = visible[piece.lowerBound], end = visible[piece.upperBound - 1] + 1
    for span in spans where span.type != kind {
      let shown = self.shown(span)
      let isSame = shown == piece && ["bold", "italic"].contains(span.type)
      guard !isSame, piece.lowerBound <= shown.lowerBound, shown.upperBound <= piece.upperBound else { continue }
      if shown.lowerBound == piece.lowerBound { start = min(start, span.outer.location) }
      if shown.upperBound == piece.upperBound { end = max(end, NSMaxRange(span.outer)) }
    }
    return NSRange(location: start, length: end - start)
  }

  private func rewritten(_ edits: [(range: NSRange, text: String)], lower: Int, upper: Int) -> SourceEdit {
    // A closing marker stands before what opens at the same place, and both before what is removed there.
    let ordered = edits.enumerated().sorted {
      ($0.element.range.location, $0.element.range.length, $0.offset) <
        ($1.element.range.location, $1.element.range.length, $1.offset)
    }.map(\.element)
    let result = NSMutableString(string: source)
    var start = lower, end = upper
    for edit in ordered.reversed() { result.replaceCharacters(in: edit.range, with: edit.text) }
    for edit in ordered {
      let change = edit.text.utf16.count - edit.range.length
      if edit.range.location <= lower { start += change }
      if edit.range.location < upper { end += change }
    }
    return SourceEdit(source: result as String, selection: NSRange(location: start, length: max(0, end - start)))
  }

  private func block(_ kind: String, _ range: NSRange) -> SourceEdit {
    let block = source.lineRange(for: range)
    let text = source.substring(with: block)
    let finalBreak = text.hasSuffix("\n")
    let content = finalBreak ? String(text.dropLast()) : text
    let result: String
    if kind == "codeBlock" {
      let fence = String(repeating: "\u{0060}", count: max(3, Self.longestTicks(content) + 1))
      result = fence + "\n" + content + "\n" + fence
      return replacing(block, with: result + (finalBreak ? "\n" : ""),
        selection: NSRange(location: block.location + fence.count + 1 + content.utf16.count, length: 0))
    }
    let style = Self.blockStyle(kind)
    let lines = content.components(separatedBy: "\n")
    let remove = lines.allSatisfy { $0.range(of: style.pattern, options: .regularExpression) != nil }
    result = lines.enumerated().map { index, line in
      let bare = line.replacingOccurrences(of: #"^(#{1,6}|>|[-*+]|\d+\.) "#, with: "", options: .regularExpression)
      return remove ? bare : style.prefix(index) + bare
    }.joined(separator: "\n")
    return replacing(block, with: result + (finalBreak ? "\n" : ""),
      selection: NSRange(location: block.location + result.utf16.count, length: 0))
  }

  private static func blockStyle(_ kind: String) -> (pattern: String, prefix: (Int) -> String) {
    switch kind {
    case "h2": return ("^## ", { _ in "## " })
    case "h3": return ("^### ", { _ in "### " })
    case "quote": return ("^> ", { _ in "> " })
    case "numberedList": return (#"^\d+\. "#, { "\($0 + 1). " })
    default: return (#"^[-*+] "#, { _ in "- " })
    }
  }
}
