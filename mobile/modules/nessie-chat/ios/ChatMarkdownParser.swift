import Foundation

/// Chat markdown as blocks: headings, paragraphs, lists, tables, quotes and code.
/// Inline styling (bold, links, inline code) stays with `AttributedString(markdown:)`.
indirect enum ChatMarkdownBlock: Hashable {
  case heading(level: Int, text: String)
  case paragraph(String)
  case code(language: String, text: String)
  case quote([ChatMarkdownBlock])
  case list(ordered: Bool, start: Int, items: [ChatMarkdownListItem])
  case table(header: [String], alignments: [ChatMarkdownAlignment], rows: [[String]])
  case rule
}

struct ChatMarkdownListItem: Hashable {
  /// Nil for a plain item; true or false for a `[x]` / `[ ]` task item.
  var checked: Bool?
  var blocks: [ChatMarkdownBlock]
}

enum ChatMarkdownAlignment: Hashable {
  case leading, center, trailing
}

enum ChatMarkdownParser {
  private final class Box {
    let blocks: [ChatMarkdownBlock]
    init(_ blocks: [ChatMarkdownBlock]) { self.blocks = blocks }
  }
  private static let cache: NSCache<NSString, Box> = {
    let cache = NSCache<NSString, Box>()
    cache.countLimit = 96
    cache.totalCostLimit = 2 * 1024 * 1024
    return cache
  }()

  static func clearCache() {
    cache.removeAllObjects()
  }

  private static func cacheKey(_ source: String) -> NSString {
    if source.utf8.count <= 256 { return source as NSString }
    var h1: UInt64 = 14_695_981_039_346_656_037
    var h2: UInt64 = 14_695_981_039_346_656_037
    let bytes = Array(source.utf8)
    for byte in bytes {
      h1 ^= UInt64(byte)
      h1 &*= 1_099_511_628_211
    }
    for byte in bytes.reversed() {
      h2 ^= UInt64(byte)
      h2 &*= 1_099_511_628_211
    }
    return "\(bytes.count):\(String(h1, radix: 16)):\(String(h2, radix: 16))" as NSString
  }

  static func blocks(_ source: String) -> [ChatMarkdownBlock] {
    let key = cacheKey(source)
    if let hit = cache.object(forKey: key) { return hit.blocks }
    let parsed = parse(prepared(source)[...])
    let cost = max(64, source.utf8.count * 3)
    cache.setObject(Box(parsed), forKey: key, cost: cost)
    return parsed
  }

  /// The message as lines: one kind of line break, loose fences made blocks as the web makes them,
  /// and tabs as the four spaces they are drawn as.
  private static func prepared(_ source: String) -> [String] {
    let lines = source.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    return ChatMarkdownFences.normalize(lines).map { $0.replacingOccurrences(of: "\t", with: "    ") }
  }

  private static let compiledLock = NSLock()
  private static var compiledPatterns: [String: NSRegularExpression] = [:]

  private static func regex(for pattern: String) -> NSRegularExpression? {
    compiledLock.lock()
    defer { compiledLock.unlock() }
    if let cached = compiledPatterns[pattern] { return cached }
    guard let created = try? NSRegularExpression(pattern: pattern) else { return nil }
    compiledPatterns[pattern] = created
    return created
  }

  private static func matches(_ line: String, _ pattern: String) -> Bool {
    guard let regex = regex(for: pattern) else { return false }
    let whole = NSRange(line.startIndex..., in: line)
    return regex.firstMatch(in: line, range: whole) != nil
  }

  private static func capture(_ line: String, _ pattern: String) -> [String]? {
    guard let regex = regex(for: pattern) else { return nil }
    let whole = NSRange(line.startIndex..., in: line)
    guard let match = regex.firstMatch(in: line, range: whole) else { return nil }
    return (0..<match.numberOfRanges).map { index in
      Range(match.range(at: index), in: line).map { String(line[$0]) } ?? ""
    }
  }

  private static let fencePattern = #"^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$"#
  private static let headingPattern = #"^ {0,3}(#{1,6})[ ]+(.*?)(?:[ ]+#+)?[ ]*$"#
  private static let rulePattern = #"^ {0,3}([-*_])(?:[ ]*\1){2,}[ ]*$"#
  private static let listPattern = #"^( *)([-*+]|\d{1,9}[.)])[ ]+(.*)$"#
  private static let emptyListPattern = #"^( *)([-*+]|\d{1,9}[.)])[ ]*$"#
  private static let separatorPattern = #"^[ ]*\|?[ ]*:?-+:?[ ]*(?:\|[ ]*:?-+:?[ ]*)*\|?[ ]*$"#

  private static func isBlank(_ line: String) -> Bool {
    line.trimmingCharacters(in: .whitespaces).isEmpty
  }

  private static func startsBlock(_ line: String) -> Bool {
    matches(line, fencePattern) || matches(line, headingPattern) || matches(line, rulePattern)
      || matches(line, #"^ {0,3}>"#) || matches(line, listPattern)
  }

  static func cells(_ line: String) -> [String] {
    var text = line.trimmingCharacters(in: .whitespaces)
    if text.hasPrefix("|") { text.removeFirst() }
    if text.hasSuffix("|") && !text.hasSuffix("\\|") { text.removeLast() }
    var cells: [String] = []
    var current = ""
    var escaped = false
    for character in text {
      if escaped {
        if character != "|" { current.append("\\") }
        current.append(character)
        escaped = false
      } else if character == "\\" {
        escaped = true
      } else if character == "|" {
        cells.append(current.trimmingCharacters(in: .whitespaces))
        current = ""
      } else {
        current.append(character)
      }
    }
    if escaped { current.append("\\") }
    cells.append(current.trimmingCharacters(in: .whitespaces))
    return cells
  }

  private static func alignment(_ cell: String) -> ChatMarkdownAlignment {
    let text = cell.trimmingCharacters(in: .whitespaces)
    if text.hasPrefix(":") && text.hasSuffix(":") && text.count > 1 { return .center }
    if text.hasSuffix(":") { return .trailing }
    return .leading
  }

  private static func indent(_ line: String) -> Int {
    line.prefix(while: { $0 == " " }).count
  }

  private static func dedent(_ line: String, by count: Int) -> String {
    var removed = 0
    var index = line.startIndex
    while removed < count, index < line.endIndex, line[index] == " " {
      index = line.index(after: index)
      removed += 1
    }
    return String(line[index...])
  }

  static func parse(_ input: ArraySlice<String>) -> [ChatMarkdownBlock] {
    let lines = Array(input)
    var blocks: [ChatMarkdownBlock] = []
    var index = 0
    while index < lines.count {
      let line = lines[index]
      if isBlank(line) {
        index += 1
        continue
      }
      if let fence = capture(line, fencePattern) {
        let marker = fence[1]
        let character = marker.first ?? "`"
        var body: [String] = []
        index += 1
        while index < lines.count {
          let candidate = lines[index].trimmingCharacters(in: .whitespaces)
          if candidate.count >= marker.count, candidate.allSatisfy({ $0 == character }) {
            index += 1
            break
          }
          body.append(lines[index])
          index += 1
        }
        blocks.append(.code(language: fence[2], text: body.joined(separator: "\n")))
        continue
      }
      if let heading = capture(line, headingPattern) {
        blocks.append(.heading(level: heading[1].count, text: heading[2]))
        index += 1
        continue
      }
      if matches(line, rulePattern) {
        blocks.append(.rule)
        index += 1
        continue
      }
      if line.contains("|"), index + 1 < lines.count, matches(lines[index + 1], separatorPattern),
        lines[index + 1].contains("|") || lines[index + 1].contains("-")
      {
        let header = cells(line)
        let separator = cells(lines[index + 1])
        if header.count == separator.count, header.count > 0, lines[index + 1].contains("|") || header.count == 1 {
          var rows: [[String]] = []
          index += 2
          while index < lines.count, !isBlank(lines[index]), lines[index].contains("|") {
            var row = cells(lines[index])
            if row.count > header.count { row = Array(row.prefix(header.count)) }
            while row.count < header.count { row.append("") }
            rows.append(row)
            index += 1
          }
          blocks.append(.table(header: header, alignments: separator.map(alignment), rows: rows))
          continue
        }
      }
      if matches(line, #"^ {0,3}>"#) {
        var inner: [String] = []
        while index < lines.count, matches(lines[index], #"^ {0,3}>"#) {
          var text = lines[index].drop(while: { $0 == " " })
          text.removeFirst()
          if text.first == " " { text.removeFirst() }
          inner.append(String(text))
          index += 1
        }
        blocks.append(.quote(parse(ChatMarkdownFences.normalize(inner)[...])))
        continue
      }
      if let marker = capture(line, listPattern) ?? capture(line, emptyListPattern) {
        let base = marker[1].count
        let ordered = marker[2].first?.isNumber == true
        let start = ordered ? Int(marker[2].prefix(while: { $0.isNumber })) ?? 1 : 1
        var items: [[String]] = []
        while index < lines.count {
          let current = lines[index]
          if let item = capture(current, listPattern) ?? capture(current, emptyListPattern),
            abs(item[1].count - base) <= 1,
            (item[2].first?.isNumber == true) == ordered
          {
            let width = item[1].count + item[2].count + 1
            items.append([item.count > 3 ? item[3] : ""])
            index += 1
            // Continuation lines belong to this item while they are indented past the marker.
            while index < lines.count {
              let next = lines[index]
              if isBlank(next) {
                var peek = index
                while peek < lines.count, isBlank(lines[peek]) { peek += 1 }
                if peek < lines.count, indent(lines[peek]) >= width, !isBlank(lines[peek]) {
                  items[items.count - 1].append("")
                  index += 1
                  continue
                }
                break
              }
              if indent(next) >= width {
                items[items.count - 1].append(dedent(next, by: width))
                index += 1
              } else if capture(next, listPattern) != nil, indent(next) > base {
                items[items.count - 1].append(dedent(next, by: base + 1))
                index += 1
              } else if !startsBlock(next), !(items[items.count - 1].last?.isEmpty ?? true) {
                // Lazy continuation of the item's paragraph.
                items[items.count - 1].append(next.trimmingCharacters(in: .whitespaces))
                index += 1
              } else {
                break
              }
            }
          } else if isBlank(current), index + 1 < lines.count,
            let following = capture(lines[index + 1], listPattern), following[1].count == base,
            (following[2].first?.isNumber == true) == ordered
          {
            index += 1
          } else {
            break
          }
        }
        let parsed = items.map { lines -> ChatMarkdownListItem in
          var body = lines
          var checked: Bool?
          if let first = body.first {
            if first.hasPrefix("[ ] ") || first == "[ ]" {
              checked = false
              body[0] = String(first.dropFirst(3)).trimmingCharacters(in: .whitespaces)
            } else if first.lowercased().hasPrefix("[x] ") || first.lowercased() == "[x]" {
              checked = true
              body[0] = String(first.dropFirst(3)).trimmingCharacters(in: .whitespaces)
            }
          }
          return ChatMarkdownListItem(checked: checked, blocks: parse(body[...]))
        }
        blocks.append(.list(ordered: ordered, start: start, items: parsed))
        continue
      }
      var paragraph: [String] = [line.trimmingCharacters(in: .init(charactersIn: " "))]
      index += 1
      while index < lines.count, !isBlank(lines[index]), !startsBlock(lines[index]) {
        if lines[index].contains("|"), index + 1 < lines.count, matches(lines[index + 1], separatorPattern),
          lines[index + 1].contains("|")
        {
          break
        }
        paragraph.append(lines[index].trimmingCharacters(in: .init(charactersIn: " ")))
        index += 1
      }
      blocks.append(.paragraph(paragraph.joined(separator: "\n")))
    }
    return blocks
  }
}

/// Triple-backtick fences written loosely, made the blocks their author meant. The web does this
/// before it renders (`normalizeMessageMarkdown`, admin/src/lib/message-markdown.ts): its cases give
/// the same lines here. What the web's pass cannot see is left to the parsers, which already read it
/// aright: a fence on a quoted line, because a quote holds its own Markdown and this runs again
/// inside it, and a fence of more than three backticks around a shorter one.
enum ChatMarkdownFences {
  private struct Fence {
    let line: Int
    /// Where the backticks stand in that line.
    let range: Range<String.Index>
  }

  /// The lines with every loose fence rewritten. The same array when there is nothing to do.
  static func normalize(_ lines: [String]) -> [String] {
    guard lines.contains(where: { $0.contains("```") }) else { return lines }
    var out: [String] = []
    out.reserveCapacity(lines.count)
    var index = 0
    // What is left of line `index` after a closing fence. It is read on from, as the web reads on.
    var rest: Substring?
    while index < lines.count {
      let current = rest.map { String($0) } ?? lines[index]
      guard rest != nil || !isQuoted(current), let start = run(current, from: current.startIndex) else {
        out.append(current)
        index += 1
        rest = nil
        continue
      }
      let lead = String(current[current.startIndex..<start.lowerBound])
      let width = current.distance(from: start.lowerBound, to: start.upperBound)
      let closing = close(lines, line: index, text: current, after: start.upperBound, width: width)
      // Only a whole line starts where a fence may start.
      let wholeLine = rest == nil
      if wholeLine, let closing, isPair(lines, lead: lead, closing: closing) {
        // A pair as CommonMark reads it, left as written with all that stands between.
        out += lines[index...closing.line]
        index = closing.line + 1
        continue
      }
      if closing == nil, wholeLine, isIndent(lead), isLanguageTag(current[start.upperBound...]) {
        // A block still being written: code to the end, as the parsers already read it.
        out += lines[index...]
        break
      }
      // Loose: what stands before it is a paragraph, the fence holds the words of its own line too,
      // and what follows the closing fence goes on as text.
      if !lead.isEmpty { out.append(lead) }
      out.append("")
      out.append("```")
      out += snippet(lines, line: index, text: current, after: start.upperBound, closing: closing)
      out.append("```")
      out.append("")
      if let closing {
        if closing.line == index {
          rest = current[closing.range.upperBound...]
        } else {
          out.append(String(lines[closing.line][closing.range.upperBound...]))
          index = closing.line + 1
          rest = nil
        }
      } else {
        break
      }
    }
    return out
  }

  /// What a loose fence holds: its own line after the backticks, the lines between, and the closing
  /// line up to its backticks, with one line break trimmed from each end as the web trims it.
  private static func snippet(
    _ lines: [String], line: Int, text: String, after: String.Index, closing: Fence?
  ) -> [String] {
    var pieces: [String]
    if let closing, closing.line == line {
      pieces = [String(text[after..<closing.range.lowerBound])]
    } else {
      let end = closing?.line ?? lines.count
      pieces = [String(text[after...])] + lines[(line + 1)..<end]
      if let closing {
        let last = lines[closing.line]
        pieces.append(String(last[last.startIndex..<closing.range.lowerBound]))
      }
    }
    if pieces.first == "" { pieces.removeFirst() }
    if pieces.last == "" { pieces.removeLast() }
    return pieces
  }

  /// The next run at least as long: after the opening on its line, or on a line below that is not quoted.
  private static func close(
    _ lines: [String], line: Int, text: String, after: String.Index, width: Int
  ) -> Fence? {
    for number in line..<lines.count {
      let held = number == line ? text : lines[number]
      let from = number == line ? after : held.startIndex
      guard number == line || !isQuoted(held), let found = run(held, from: from),
        held.distance(from: found.lowerBound, to: found.upperBound) >= width
      else { continue }
      return Fence(line: number, range: found)
    }
    return nil
  }

  /// A run of three or more backticks that starts at or after `start`, which never stands inside one.
  private static func run(_ line: String, from start: String.Index) -> Range<String.Index>? {
    guard let found = line.range(of: "```", range: start..<line.endIndex) else { return nil }
    var end = found.upperBound
    while end < line.endIndex, line[end] == "`" { end = line.index(after: end) }
    return found.lowerBound..<end
  }

  /// A pair as CommonMark reads it: each fence at the start of its line, the closing one last on its.
  private static func isPair(_ lines: [String], lead: String, closing: Fence) -> Bool {
    let held = lines[closing.line]
    let before = String(held[held.startIndex..<closing.range.lowerBound])
    let after = held[closing.range.upperBound...]
    return isIndent(lead) && isIndent(before) && after.allSatisfy { $0 == " " || $0 == "\t" }
  }

  /// A line of a quote: up to three spaces and `>`, as the parsers read it.
  private static func isQuoted(_ line: String) -> Bool {
    let spaces = line.prefix(while: { $0 == " " }).count
    return spaces <= 3 && line.dropFirst(spaces).hasPrefix(">")
  }

  /// At most three spaces or tabs: where CommonMark lets a fence start.
  private static func isIndent(_ lead: some StringProtocol) -> Bool {
    lead.count <= 3 && lead.allSatisfy { $0 == " " || $0 == "\t" }
  }

  /// Nothing, or one word: the rest of the opening line that CommonMark keeps as the language.
  private static func isLanguageTag(_ info: Substring) -> Bool {
    let tag = info.trimmingCharacters(in: .whitespaces)
    return tag.isEmpty || !tag.contains(where: { $0.isWhitespace })
  }
}
