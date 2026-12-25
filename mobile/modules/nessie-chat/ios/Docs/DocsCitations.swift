import Foundation

/// A DeepWater report's citations open their source from the passage (`lib/research-report.ts`). Reading only:
/// the stored document and what the editor writes are never touched.
enum DocsCitations {
  /// Provenance, never inferred from a title, label or the document's prose.
  static func isReport(_ metadata: ChatValue) -> Bool {
    ["deepWaterReport", "deepWaterSummary"].contains { key in
      let marker = metadata[key]
      return !marker["runId"].text.isEmpty && !marker["reportFileId"].text.isEmpty
    }
  }

  static func linked(_ blocks: [DocsBlock], metadata: ChatValue) -> [DocsBlock] {
    guard isReport(metadata) else { return blocks }
    var sources: [Int: String] = [:]
    collect(blocks, into: &sources)
    guard !sources.isEmpty else { return blocks }
    return blocks.map { link($0, sources) }
  }

  /// Untrusted report links may open web pages, never app routes, credentials or other schemes.
  private static func webURL(_ raw: String) -> String? {
    guard let parts = URLComponents(string: raw), ["http", "https"].contains(parts.scheme?.lowercased() ?? ""),
      parts.host?.isEmpty == false, parts.user == nil, parts.password == nil
    else { return nil }
    return raw
  }

  private static func isReferenceLine(_ items: [DocsInline]) -> Bool {
    let words = items.map(\.words).joined()
    return words.range(of: #"^\s*\[\d+\]\s+.*\s[—–-]\s+(https?://|\S)"#, options: .regularExpression) != nil
      && (words.contains("://") || items.contains { if case .link = $0 { return true } else { return false } })
  }

  /// `[n] Title — URL`, one or several to a line. The number is DeepWater's own, never the entry's position.
  private static func read(_ items: [DocsInline], into sources: inout [Int: String]) {
    guard isReferenceLine(items) else { return }
    var words = ""
    var links: [(at: Int, href: String)] = []
    for item in items {
      if case .link(_, _, let href, _) = item { links.append((words.utf16.count, href)) }
      words += item.words
    }
    let text = words as NSString
    guard let entry = try? NSRegularExpression(pattern: #"(?:^\s*|\s)\[(\d+)\]\s+"#),
      let separator = try? NSRegularExpression(pattern: #"\s[—–-]\s+"#)
    else { return }
    let entries = entry.matches(in: words, range: NSRange(location: 0, length: text.length))
    for (index, match) in entries.enumerated() {
      let end = index + 1 < entries.count ? entries[index + 1].range.location : text.length
      let body = NSRange(location: NSMaxRange(match.range), length: max(0, end - NSMaxRange(match.range)))
      guard let number = Int(text.substring(with: match.range(at: 1))), number > 0, sources[number] == nil else {
        continue
      }
      for found in separator.matches(in: words, range: body) {
        let start = NSMaxRange(found.range)
        let bare = text.substring(from: start).prefix { !$0.isWhitespace }
        if let url = webURL(links.first { $0.at == start }?.href ?? String(bare)) {
          sources[number] = url
          break
        }
      }
    }
  }

  private static func collect(_ blocks: [DocsBlock], into sources: inout [Int: String]) {
    for block in blocks {
      switch block {
      case .paragraph(let items), .heading(_, let items):
        items.split(separator: .lineBreak).forEach { read(Array($0), into: &sources) }
      case .quote(let inner): collect(inner, into: &sources)
      case .list(_, _, _, let items): items.forEach { collect($0.blocks, into: &sources) }
      default: break
      }
    }
  }

  private static func link(_ block: DocsBlock, _ sources: [Int: String]) -> DocsBlock {
    switch block {
    case .paragraph(let items): return .paragraph(link(items, sources))
    case .heading(let level, let items): return .heading(level: level, link(items, sources))
    case .quote(let inner): return .quote(inner.map { link($0, sources) })
    case .list(let ordered, let start, let tasks, let items):
      return .list(
        ordered: ordered, start: start, tasks: tasks,
        items: items.map { DocsListItem(checked: $0.checked, blocks: $0.blocks.map { link($0, sources) }) })
    case .table(let rows):
      return .table(rows: rows.map { row in
        row.map { cell in
          var next = cell
          next.blocks = cell.blocks.map { link($0, sources) }
          return next
        }
      })
    default: return block
    }
  }

  private static func link(_ items: [DocsInline], _ sources: [Int: String]) -> [DocsInline] {
    if items.split(separator: .lineBreak).contains(where: { isReferenceLine(Array($0)) }) { return items }
    return items.flatMap { item -> [DocsInline] in
      guard case .text(let value, let marks) = item, !marks.contains(.code) else { return [item] }
      return cited(value, marks, sources)
    }
  }

  /// `[1]` and `[#2, 3]`: each number with a source opens it.
  private static func cited(_ value: String, _ marks: Set<DocsMark>, _ sources: [Int: String]) -> [DocsInline] {
    guard let citation = try? NSRegularExpression(pattern: #"\[#?\d+(?:\s*[,;]\s*#?\d+)*\]"#),
      let digits = try? NSRegularExpression(pattern: #"\d+"#)
    else { return [.text(value, marks: marks)] }
    let text = value as NSString
    var result: [DocsInline] = []
    var done = 0
    for group in citation.matches(in: value, range: NSRange(location: 0, length: text.length)) {
      let numbers = digits.matches(in: value, range: group.range)
      for number in numbers {
        guard let url = Int(text.substring(with: number.range)).flatMap({ sources[$0] }) else { continue }
        let target = numbers.count == 1 ? group.range : number.range
        if target.location > done {
          result.append(.text(text.substring(with: NSRange(location: done, length: target.location - done)),
            marks: marks))
        }
        result.append(.link(text.substring(with: target), marks: marks, href: url))
        done = NSMaxRange(target)
      }
    }
    if done < text.length { result.append(.text(text.substring(from: done), marks: marks)) }
    return result
  }
}
