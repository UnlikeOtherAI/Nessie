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
    cache.countLimit = 400
    return cache
  }()

  static func blocks(_ source: String) -> [ChatMarkdownBlock] {
    let key = source as NSString
    if let hit = cache.object(forKey: key) { return hit.blocks }
    let parsed = parse(source.replacingOccurrences(of: "\r\n", with: "\n")
      .replacingOccurrences(of: "\t", with: "    ").components(separatedBy: "\n")[...])
    cache.setObject(Box(parsed), forKey: key)
    return parsed
  }

  private static func matches(_ line: String, _ pattern: String) -> Bool {
    line.range(of: pattern, options: .regularExpression) != nil
  }

  private static func capture(_ line: String, _ pattern: String) -> [String]? {
    guard let regex = try? NSRegularExpression(pattern: pattern) else { return nil }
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
        blocks.append(.quote(parse(inner[...])))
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
