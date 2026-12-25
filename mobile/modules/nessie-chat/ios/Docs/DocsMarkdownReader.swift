import Foundation

/// A body written in Markdown, as an agent, a report or an import leaves it. The blocks are for reading; editing
/// works on the stored text itself, so nothing the reader cannot draw is lost.
enum DocsMarkdownReader {
  static func read(_ body: String) -> DocsContent {
    DocsContent(
      blocks: ChatMarkdownParser.blocks(body).map(block), source: .markdown, editable: true, markdown: body)
  }

  private static func block(_ value: ChatMarkdownBlock) -> DocsBlock {
    switch value {
    case .heading(let level, let text): return .heading(level: level, inline(text))
    case .paragraph(let text): return .paragraph(inline(text))
    case .code(let language, let text): return .code(language: language, text: text)
    case .rule: return .rule
    case .quote(let inner): return .quote(inner.map(block))
    case .table(let header, _, let rows): return table(header, rows)
    case .list(let ordered, let start, let items): return list(ordered, start: start, items: items)
    }
  }

  /// A list where any item has a tick is a task list.
  private static func list(_ ordered: Bool, start: Int, items: [ChatMarkdownListItem]) -> DocsBlock {
    let tasks = items.contains { $0.checked != nil }
    let mapped = items.map { DocsListItem(checked: $0.checked ?? (tasks ? false : nil), blocks: $0.blocks.map(block)) }
    return .list(ordered: ordered, start: start, tasks: tasks, items: mapped)
  }

  private static func table(_ header: [String], _ rows: [[String]]) -> DocsBlock {
    let head = header.map { cell($0, header: true) }
    return .table(rows: [head] + rows.map { $0.map { cell($0, header: false) } })
  }

  private static func cell(_ source: String, header: Bool) -> DocsTableCell {
    DocsTableCell(blocks: [.paragraph(inline(source))], header: header, colspan: 1, rowspan: 1, widths: [])
  }

  /// Styled runs of one line. A picture stays out: a document never fetches one from the network.
  private static func inline(_ source: String) -> [DocsInline] {
    guard let parsed = try? AttributedString(
      markdown: source, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) else {
      return [.text(source, marks: [])]
    }
    var items: [DocsInline] = []
    for run in parsed.runs where run.imageURL == nil {
      let value = String(parsed[run.range].characters)
      var marks: Set<DocsMark> = []
      let intent = run.inlinePresentationIntent ?? []
      if intent.contains(.stronglyEmphasized) { marks.insert(.bold) }
      if intent.contains(.emphasized) { marks.insert(.italic) }
      if intent.contains(.code) { marks.insert(.code) }
      if intent.contains(.strikethrough) { marks.insert(.strike) }
      if let target = run.link {
        items.append(.link(value, marks: marks, href: target.absoluteString))
      } else {
        items.append(.text(value, marks: marks))
      }
    }
    return items
  }
}
