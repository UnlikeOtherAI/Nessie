import Foundation

/// Turns the elements of a stored document into blocks. It keeps what the web editor keeps, leaves out what it
/// leaves out, and holds on to the words of anything no editor here can draw.
final class DocsHTMLReader {
  /// Where the running text of a container gathers before it becomes a paragraph.
  private final class Flow {
    var blocks: [DocsBlock] = []
    var line: [DocsInline] = []
  }

  /// The `a` element the text being read stands in.
  private struct Anchor {
    let href: String
    let element: Int
  }

  /// How many links have been opened so far.
  private var links = 0

  /// Elements that end the paragraph before them and the one after them, as they do on the web.
  private static let boundaries: Set<String> = [
    "address", "article", "aside", "body", "canvas", "center", "dd", "details", "dialog", "dir", "div", "dl", "dt",
    "fieldset", "figcaption", "figure", "footer", "form", "hgroup", "html", "legend", "main", "menu", "nav",
    "noscript", "output", "section", "summary",
  ]
  /// Content that holds more than words. Its words are kept; the document is then no longer safe to rewrite.
  private static let foreign: Set<String> = [
    "applet", "audio", "button", "embed", "frameset", "iframe", "input", "marquee", "math", "meter", "object",
    "progress", "select", "svg", "textarea", "video",
  ]
  /// Content a browser never shows. Its words are not part of the document.
  private static let ignored: Set<String> = ["head", "noscript", "script", "style", "template", "title"]
  private static let schemes: [String] = [
    "http", "https", "ftp", "ftps", "mailto", "tel", "callto", "sms", "cid", "xmpp",
  ]
  private static let loose: String = #"[ \t\n\x{0B}\x{0C}\r]+"#
  private static let trailing: String = #"[ \t\n\x{0B}\x{0C}\r]+$"#
  private static let picture = try? NSRegularExpression(
    pattern: #"^data:image/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$"#)

  /// False once something was met that an editor here cannot write back.
  private var lossless = true

  /// Rich text starts with a block element, by the web's `isKnowledgeHtml`. Anything else is Markdown and never
  /// enters the HTML reader.
  static func isRichText(_ body: String) -> Bool {
    body.range(
      of: #"^\s*<(?:p|div|h[1-6]|ul|ol|blockquote|pre|table|section|hr|br|img)(?:\s|\/?>)"#,
      options: [.regularExpression, .caseInsensitive]) != nil
  }

  /// A document is editable only when a save would keep all of it: nothing outside the writer's vocabulary, and
  /// what is written reads back as the same blocks.
  static func read(_ body: String) -> DocsContent {
    let (tree, blocks, lossless) = parsed(body)
    let editable = lossless && DocsHTMLFidelity.keeps(tree) && parsed(DocsHTMLWriter.html(blocks)).blocks == blocks
    return DocsContent(blocks: blocks, source: .html, editable: editable)
  }

  private static func parsed(_ body: String) -> (tree: DocsElement, blocks: [DocsBlock], lossless: Bool) {
    let reader = DocsHTMLReader()
    let tree = DocsHTMLTree.parse(body)
    let blocks = reader.blocks(of: tree)
    return (tree, blocks, reader.lossless)
  }

  /// Whether a picture travels inside the document. The web editor keeps no other kind.
  static func isEmbeddedPicture(_ source: String) -> Bool {
    source.count <= 7 * 1024 * 1024 && source.firstIndex(of: "\n") == nil
      && picture?.firstMatch(in: source, range: NSRange(source.startIndex..., in: source)) != nil
  }

  /// The destinations a link may have, as the web editor admits them. `javascript:` and `data:` are not among them.
  static func isAllowedLink(_ href: String) -> Bool {
    let value = href.filter { !$0.isWhitespace }
    guard !value.isEmpty else { return false }
    guard let colon = value.firstIndex(of: ":"), colon != value.startIndex, value.first?.isLetter == true else {
      return true
    }
    let scheme = value[value.startIndex..<colon].lowercased()
    return scheme.allSatisfy { $0.isLetter || $0.isNumber || "+-.".contains($0) } && schemes.contains(scheme)
  }

  /// The blocks a container holds. Loose text becomes paragraphs.
  private func blocks(of container: DocsElement) -> [DocsBlock] {
    let flow = Flow()
    content(container.children, marks: [], anchor: nil, into: flow)
    flush(flow)
    return flow.blocks
  }

  private func content(_ nodes: [DocsHTMLNode], marks: Set<DocsMark>, anchor: Anchor?, into flow: Flow) {
    for node in nodes {
      switch node {
      case .text(let value):
        write(value, marks: marks, anchor: anchor, into: flow)
      case .element(let element):
        visit(element, marks: marks, anchor: anchor, into: flow)
      }
    }
  }

  private func visit(_ element: DocsElement, marks: Set<DocsMark>, anchor: Anchor?, into flow: Flow) {
    let styled = DocsHTMLReader.marks(element, adding: marks)
    switch element.name {
    case "br":
      flow.line.append(.lineBreak)
    case "img":
      flush(flow)
      if let image = image(element) { flow.blocks.append(image) }
    case "p":
      textBlock(element, level: 0, marks: styled, anchor: anchor, into: flow)
    case "h1", "h2", "h3", "h4", "h5", "h6":
      textBlock(element, level: Int(element.name.dropFirst()) ?? 1, marks: styled, anchor: anchor, into: flow)
    case "blockquote":
      flush(flow)
      flow.blocks.append(.quote(blocks(of: element)))
    case "ul", "ol", "li":
      flush(flow)
      flow.blocks.append(contentsOf: list(element))
    case "pre":
      flush(flow)
      flow.blocks.append(code(element))
    case "hr":
      flush(flow)
      flow.blocks.append(.rule)
    case "table":
      flush(flow)
      flow.blocks.append(contentsOf: table(element))
    default:
      pass(element, marks: styled, anchor: anchor ?? link(element), into: flow)
    }
  }

  /// An element with no block of its own: a style, a link, a page link, a mention, or a container of other blocks.
  private func pass(_ element: DocsElement, marks: Set<DocsMark>, anchor: Anchor?, into flow: Flow) {
    if Self.ignored.contains(element.name) { return }
    if Self.foreign.contains(element.name) {
      keep(element, into: flow)
      return
    }
    if let atom = atom(element) {
      flow.line.append(atom)
      return
    }
    if element.name == "div", let identifier = element.attribute("data-dashboard-embed-id") {
      flush(flow)
      flow.blocks.append(.embed(id: identifier))
      return
    }
    let boundary = DocsHTMLReader.boundaries.contains(element.name)
    if boundary { flush(flow) }
    content(element.children, marks: marks, anchor: anchor, into: flow)
    if boundary { flush(flow) }
  }

  /// A `span` that names a person, or an `a` that names another page.
  private func atom(_ element: DocsElement) -> DocsInline? {
    if element.name == "span", element.attribute("data-type") == "mention" {
      let label = element.attribute("data-label") ?? ""
      let shown = element.text.isEmpty ? label : element.text
      return .mention(id: element.attribute("data-id") ?? "", label: label, text: shown)
    }
    guard element.name == "a", element.attribute("href") == nil else { return nil }
    if let page = element.attribute("data-kb-page-id") { return .wikilink(title: element.text, pageID: page) }
    if let title = element.attribute("data-kb-unresolved-title") {
      return .wikilink(title: title.isEmpty ? element.text : title, pageID: "")
    }
    return nil
  }

  private func link(_ element: DocsElement) -> Anchor? {
    guard element.name == "a", let href = element.attribute("href"), DocsHTMLReader.isAllowedLink(href) else {
      return nil
    }
    links += 1
    return Anchor(href: href, element: links)
  }

  /// The styles an element adds to the ones around it.
  private static func marks(_ element: DocsElement, adding current: Set<DocsMark>) -> Set<DocsMark> {
    var marks = current
    switch element.name {
    case "b", "strong": marks.insert(.bold)
    case "i", "em": marks.insert(.italic)
    case "s", "strike", "del": marks.insert(.strike)
    case "u": marks.insert(.underline)
    case "code": marks.insert(.code)
    default: break
    }
    return style(element, in: marks)
  }

  /// What a `style` attribute says about the weight, slant and line of the text.
  private static func style(_ element: DocsElement, in marks: Set<DocsMark>) -> Set<DocsMark> {
    guard let source = element.attribute("style")?.lowercased() else { return marks }
    var result = marks
    for declaration in source.split(separator: ";") {
      let parts = declaration.split(separator: ":", maxSplits: 1).map { $0.trimmingCharacters(in: .whitespaces) }
      guard parts.count == 2 else { continue }
      switch parts[0] {
      case "font-weight":
        let heavy = parts[1] == "bold" || parts[1] == "bolder" || (Int(parts[1]) ?? 0) >= 500
        set(.bold, heavy, in: &result)
      case "font-style":
        set(.italic, parts[1] == "italic", in: &result)
      case "text-decoration", "text-decoration-line":
        set(.underline, parts[1].contains("underline"), in: &result)
        set(.strike, parts[1].contains("line-through"), in: &result)
      default:
        continue
      }
    }
    return result
  }

  private static func set(_ mark: DocsMark, _ on: Bool, in marks: inout Set<DocsMark>) {
    if on { marks.insert(mark) } else { marks.remove(mark) }
  }

  /// Text as the web editor reads it: runs of spaces are one space, and no space opens or closes a paragraph.
  private func write(_ raw: String, marks: Set<DocsMark>, anchor: Anchor?, into flow: Flow) {
    var value = raw.replacingOccurrences(of: DocsHTMLReader.loose, with: " ", options: .regularExpression)
    if value.hasPrefix(" "), opensLine(flow.line) { value.removeFirst() }
    guard !value.isEmpty else { return }
    let run =
      anchor.map { DocsInline.link(value, marks: marks, href: $0.href, element: $0.element) }
      ?? .text(value, marks: marks)
    if let last = flow.line.last, last.signature == run.signature {
      flow.line[flow.line.count - 1] = last.replacingWords(last.words + value)
    } else {
      flow.line.append(run)
    }
  }

  /// Nothing stands before this text, or what does ends in a space or a line break.
  private func opensLine(_ line: [DocsInline]) -> Bool {
    guard let last = line.last else { return true }
    if case .lineBreak = last { return true }
    return last.words.last?.isWhitespace == true
  }

  /// Ends the paragraph being gathered. Spaces at its end are not part of it.
  private func flush(_ flow: Flow) {
    guard !flow.line.isEmpty else { return }
    guard let last = flow.line.last, last.isWords else { return end(flow) }
    let kept = last.words.replacingOccurrences(of: DocsHTMLReader.trailing, with: "", options: .regularExpression)
    if kept.isEmpty {
      flow.line.removeLast()
    } else if kept != last.words {
      flow.line[flow.line.count - 1] = last.replacingWords(kept)
    }
    end(flow)
  }

  /// The paragraph as it stands, closed.
  private func numbered(_ line: [DocsInline]) -> [DocsInline] {
    var numbers: [Int: Int] = [:]
    return line.map { item in
      guard case .link(let words, let marks, let href, let element) = item else { return item }
      let number = numbers[element] ?? numbers.count + 1
      numbers[element] = number
      return .link(words, marks: marks, href: href, element: number)
    }
  }

  private func end(_ flow: Flow) {
    flow.blocks.append(.paragraph(numbered(flow.line)))
    flow.line = []
  }

  /// A paragraph or heading of its own, even when it is empty.
  private func textBlock(_ element: DocsElement, level: Int, marks: Set<DocsMark>, anchor: Anchor?, into flow: Flow) {
    flush(flow)
    content(element.children, marks: marks, anchor: anchor, into: flow)
    guard !flow.line.isEmpty else {
      flow.blocks.append(level == 0 ? .paragraph([]) : .heading(level: level, []))
      return
    }
    flush(flow)
    if level > 0, flow.blocks.count > 0, case .paragraph(let words) = flow.blocks[flow.blocks.count - 1] {
      flow.blocks[flow.blocks.count - 1] = .heading(level: level, words)
    }
  }

  private func list(_ element: DocsElement) -> [DocsBlock] {
    let ordered = element.name == "ol"
    let tasks = element.attribute("data-type") == "taskList"
    var items: [DocsListItem] = []
    let stray = Flow()
    for child in element.children {
      guard case .element(let item) = child, item.name == "li" else {
        content([child], marks: [], anchor: nil, into: stray)
        continue
      }
      flush(stray)
      if !stray.blocks.isEmpty { items.append(DocsListItem(checked: nil, blocks: stray.blocks)) }
      stray.blocks = []
      items.append(listItem(item, tasks: tasks))
    }
    flush(stray)
    if !stray.blocks.isEmpty { items.append(DocsListItem(checked: nil, blocks: stray.blocks)) }
    guard !items.isEmpty else { return [] }
    let start = ordered ? max(1, Int(element.attribute("start") ?? "") ?? 1) : 1
    return [.list(ordered: ordered, start: start, tasks: tasks, items: items)]
  }

  /// An item starts with a paragraph, as the web editor requires; a task keeps its tick.
  private func listItem(_ element: DocsElement, tasks: Bool) -> DocsListItem {
    let checked: Bool?
    if tasks || element.attribute("data-type") == "taskItem" {
      let state = element.attribute("data-checked")
      checked = state == "true" || state == ""
    } else {
      checked = nil
    }
    let body = tasks ? (element.elements.first { $0.name == "div" } ?? element) : element
    var blocks = blocks(of: body)
    if blocks.isEmpty {
      blocks = [.paragraph([])]
    } else if !blocks[0].isTextBlock {
      blocks.insert(.paragraph([]), at: 0)
    }
    return DocsListItem(checked: checked, blocks: blocks)
  }

  /// A code block keeps every space and line as written; a `br` inside stands for a line.
  private func code(_ element: DocsElement) -> DocsBlock {
    func verbatim(_ node: DocsHTMLNode) -> String {
      switch node {
      case .text(let value): return value
      case .element(let child): return child.name == "br" ? "\n" : child.children.map(verbatim).joined()
      }
    }
    return .code(language: element.innerLanguage ?? "", text: element.children.map(verbatim).joined())
  }

  private func table(_ element: DocsElement) -> [DocsBlock] {
    var rows: [[DocsTableCell]] = []
    var caption: [DocsBlock] = []
    for child in element.elements {
      switch child.name {
      case "tr":
        let cells = row(child)
        if !cells.isEmpty { rows.append(cells) }
      case "caption":
        caption = blocks(of: child)
      case "thead", "tbody", "tfoot":
        rows += child.elements.filter { $0.name == "tr" }.map(row).filter { !$0.isEmpty }
      default:
        break
      }
    }
    guard !rows.isEmpty else { return caption }
    return [.table(rows: rows)] + caption
  }

  /// The cells of one row, in order.
  private func row(_ element: DocsElement) -> [DocsTableCell] {
    element.elements.compactMap { $0.name == "td" || $0.name == "th" ? cell($0) : nil }
  }

  private func cell(_ element: DocsElement) -> DocsTableCell {
    let number = { (key: String) in max(1, Int(element.attribute(key) ?? "") ?? 1) }
    var blocks = blocks(of: element)
    if blocks.isEmpty { blocks = [.paragraph([])] }
    let widths = (element.attribute("colwidth") ?? "").split(separator: ",").compactMap { Int($0) }
    return DocsTableCell(
      blocks: blocks, header: element.name == "th", colspan: number("colspan"), rowspan: number("rowspan"),
      widths: widths)
  }

  private func image(_ element: DocsElement) -> DocsBlock? {
    let source = element.attribute("src") ?? ""
    let alternate = element.attribute("alt") ?? ""
    if DocsHTMLReader.isEmbeddedPicture(source) {
      return .image(source: source, alternate: alternate, title: element.attribute("title") ?? "")
    }
    lossless = false
    return alternate.isEmpty ? nil : .unsupported(kind: "image", text: alternate)
  }

  /// Content that holds more than words. What it says is kept where it stood.
  private func keep(_ element: DocsElement, into flow: Flow) {
    flush(flow)
    let spaces = CharacterSet(charactersIn: " \t\r\u{0B}\u{0C}")
    let words = element.text.split(separator: "\n").map { $0.trimmingCharacters(in: spaces) }
    let text = words.filter { !$0.isEmpty }.joined(separator: "\n")
    guard !text.isEmpty else { return }
    lossless = false
    flow.blocks.append(.unsupported(kind: element.name, text: text))
  }
}
