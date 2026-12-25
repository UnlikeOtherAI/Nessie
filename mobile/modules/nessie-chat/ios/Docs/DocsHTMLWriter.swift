import Foundation

/// Writes blocks back the way the web editor stores them: the same elements, nested in the same order.
enum DocsHTMLWriter {
  /// The element of each mark, in the order the web editor nests them. A link wraps everything else.
  private static let elements: [DocsMark: String] = [
    .bold: "strong", .code: "code", .italic: "em", .strike: "s", .underline: "u",
  ]
  private static let cellWidth = 25

  static func html(_ blocks: [DocsBlock]) -> String { blocks.map(block).joined() }

  /// A whole body. One that would open with a picture or a divider gets an empty paragraph first, because the web
  /// reads a body that does not start with a block element as Markdown.
  static func document(_ blocks: [DocsBlock]) -> String {
    let body = html(blocks)
    return body.isEmpty || DocsHTMLReader.isRichText(body) ? body : "<p></p>" + body
  }

  static func block(_ value: DocsBlock) -> String {
    switch value {
    case .paragraph(let items): return "<p>" + inline(items) + "</p>"
    case .heading(let level, let items): return "<h\(level)>" + inline(items) + "</h\(level)>"
    case .quote(let inner): return "<blockquote>" + html(inner) + "</blockquote>"
    case .list(let ordered, let start, let tasks, let items):
      return list(ordered, start: start, tasks: tasks, items: items)
    case .code(let language, let text): return code(language, text: text)
    case .table(let rows): return table(rows)
    case .image(let source, let alternate, let title): return picture(source, alternate: alternate, title: title)
    case .rule: return "<hr>"
    case .embed(let identifier): return "<div data-dashboard-embed-id=\"" + attribute(identifier) + "\"></div>"
    // Such a block only exists in a document that opens read-only, so it is never written.
    case .unsupported: return ""
    }
  }

  /// An element around a run of text: a link or a style.
  private struct Tag: Equatable {
    let open: String
    let close: String
    /// Set for a link, so one `a` never takes in the text of the next, even to the same address.
    var element = 0
  }

  /// A link or a style stays open for as long as neighbouring runs share it, as the web writes it.
  static func inline(_ items: [DocsInline]) -> String {
    var result = ""
    var open: [Tag] = []
    for (index, item) in items.enumerated() {
      let wanted = tags(at: index, in: items)
      let kept = shared(open, wanted)
      result += open.dropFirst(kept).reversed().map(\.close).joined()
      result += wanted.dropFirst(kept).map(\.open).joined()
      open = wanted
      result += content(item)
    }
    return result + open.reversed().map(\.close).joined()
  }

  private static func shared(_ first: [Tag], _ second: [Tag]) -> Int {
    zip(first, second).prefix { $0 == $1 }.count
  }

  /// The elements around a run, outermost first. A line break stays inside what both its neighbours share.
  private static func tags(at index: Int, in items: [DocsInline]) -> [Tag] {
    let item = items[index]
    if case .lineBreak = item {
      let before = items[..<index].lastIndex { $0 != .lineBreak }
      let after = items[(index + 1)...].firstIndex { $0 != .lineBreak }
      guard let before, let after else { return [] }
      let first = tags(at: before, in: items)
      return Array(first.prefix(shared(first, tags(at: after, in: items))))
    }
    guard item.isWords else { return [] }
    var result: [Tag] = []
    if case .link(_, _, let href, let element) = item {
      let open = "<a target=\"_blank\" rel=\"noopener noreferrer nofollow\" href=\"" + attribute(href) + "\">"
      result.append(Tag(open: open, close: "</a>", element: element))
    }
    return result + DocsMark.nesting.filter(item.marks.contains).compactMap { mark in
      elements[mark].map { Tag(open: "<\($0)>", close: "</\($0)>") }
    }
  }

  private static func content(_ item: DocsInline) -> String {
    switch item {
    case .lineBreak:
      return "<br>"
    case .wikilink(let title, let pageID):
      return wikilink(title, pageID: pageID)
    case .mention(let id, let label, let shown):
      let open = "<span data-type=\"mention\" data-id=\"" + attribute(id) + "\" data-label=\""
      return open + attribute(label) + "\">" + escaped(shown) + "</span>"
    case .text(let value, _), .link(let value, _, _, _):
      return escaped(value)
    }
  }

  private static func wikilink(_ title: String, pageID: String) -> String {
    let key = pageID.isEmpty ? "data-kb-unresolved-title" : "data-kb-page-id"
    let value = pageID.isEmpty ? title : pageID
    let style = pageID.isEmpty ? "kb-wikilink kb-wikilink-unresolved" : "kb-wikilink"
    return "<a \(key)=\"" + attribute(value) + "\" class=\"\(style)\">" + escaped(title) + "</a>"
  }

  private static func list(_ ordered: Bool, start: Int, tasks: Bool, items: [DocsListItem]) -> String {
    let tag = ordered ? "ol" : "ul"
    var open = "<" + tag
    if ordered, start != 1 { open += " start=\"\(start)\"" }
    if tasks { open += " data-type=\"taskList\"" }
    return open + ">" + items.map(item).joined() + "</" + tag + ">"
  }

  private static func item(_ value: DocsListItem) -> String {
    guard let checked = value.checked else { return "<li>" + html(value.blocks) + "</li>" }
    let state = checked ? "true" : "false"
    let tick = checked ? " checked=\"checked\"" : ""
    return "<li data-type=\"taskItem\" data-checked=\"\(state)\"><label><input type=\"checkbox\"\(tick)>"
      + "<span></span></label><div>" + html(value.blocks) + "</div></li>"
  }

  private static func code(_ language: String, text: String) -> String {
    let css = language.isEmpty ? "" : " class=\"language-" + attribute(language) + "\""
    return "<pre><code\(css)>" + escaped(text) + "</code></pre>"
  }

  /// The first row decides the columns: how many there are and which ones have a fixed width.
  private static func table(_ rows: [[DocsTableCell]]) -> String {
    let widths = (rows.first ?? []).flatMap { cell in
      (0..<cell.colspan).map { $0 < cell.widths.count ? cell.widths[$0] : 0 }
    }
    let total = widths.reduce(0) { $0 + max($1, cellWidth) }
    let fixed = !widths.isEmpty && widths.allSatisfy { $0 > 0 }
    let style = fixed ? "width: \(total)px" : "min-width: \(total)px"
    let columns = widths.map { width -> String in
      width > 0 ? "<col style=\"width: \(max(width, cellWidth))px;\">" : "<col style=\"min-width: 25px;\">"
    }
    let body = rows.map { "<tr>" + $0.map(cell).joined() + "</tr>" }.joined()
    return "<div class=\"tableWrapper\"><table style=\"\(style);\"><colgroup>\(columns.joined())</colgroup>"
      + "<tbody>\(body)</tbody></table></div>"
  }

  private static func cell(_ value: DocsTableCell) -> String {
    let tag = value.header ? "th" : "td"
    var open = "<" + tag
    if value.colspan != 1 { open += " colspan=\"\(value.colspan)\"" }
    if value.rowspan != 1 { open += " rowspan=\"\(value.rowspan)\"" }
    if !value.widths.isEmpty { open += " colwidth=\"" + value.widths.map { String($0) }.joined(separator: ",") + "\"" }
    return open + ">" + html(value.blocks) + "</" + tag + ">"
  }

  private static func picture(_ source: String, alternate: String, title: String) -> String {
    let caption = title.isEmpty ? "" : " title=\"" + attribute(title) + "\""
    return "<img src=\"" + attribute(source) + "\" alt=\"" + attribute(alternate) + "\"" + caption
      + " class=\"max-w-full h-auto\">"
  }

  /// A document escapes what would read as markup. Quotes stay as written.
  static func escaped(_ value: String) -> String {
    value.replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
      .replacingOccurrences(of: "\u{00A0}", with: "&nbsp;")
  }

  /// An attribute value escapes the quote that would end it and the character that opens an entity.
  private static func attribute(_ value: String) -> String {
    value.replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "\"", with: "&quot;")
      .replacingOccurrences(of: "\u{00A0}", with: "&nbsp;")
  }
}
