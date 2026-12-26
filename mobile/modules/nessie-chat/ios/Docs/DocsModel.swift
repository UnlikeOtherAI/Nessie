import Foundation

/// A text style a run carries. The web editor stores each as its own element, outermost first in `nesting`.
enum DocsMark: String, CaseIterable, Hashable {
  case bold, italic, strike, underline, code

  /// The order the web editor nests marked text in. A link always wraps everything else.
  static let nesting: [DocsMark] = [.bold, .code, .italic, .strike, .underline]
}

/// One piece of a line: text with its styles, a link, a link to another page, a mention, or a line break.
indirect enum DocsInline: Hashable {
  case text(String, marks: Set<DocsMark>)
  /// `element` tells the `a` elements of a line apart: two links to one address side by side stay two.
  case link(String, marks: Set<DocsMark>, href: String, element: Int = 1)
  /// `pageID` is empty while the page it names does not exist yet.
  case wikilink(title: String, pageID: String)
  /// `label` is the name the page stores for the mention; `text` is what it shows.
  case mention(id: String, label: String, text: String)
  case lineBreak

  var words: String {
    switch self {
    case .text(let value, _), .link(let value, _, _, _): return value
    case .wikilink(let title, _): return title
    case .mention(_, _, let text): return text
    case .lineBreak: return "\n"
    }
  }

  var marks: Set<DocsMark> {
    switch self {
    case .text(_, let marks), .link(_, let marks, _, _): return marks
    case .wikilink, .mention, .lineBreak: return []
    }
  }

  /// The same run with other styles. Atoms keep none.
  func styled(_ marks: Set<DocsMark>) -> DocsInline {
    switch self {
    case .text(let value, _): return .text(value, marks: marks)
    case .link(let value, _, let href, let element): return .link(value, marks: marks, href: href, element: element)
    case .wikilink, .mention, .lineBreak: return self
    }
  }

  /// The same run saying something else. Atoms keep what they say.
  func replacingWords(_ value: String) -> DocsInline {
    switch self {
    case .text(_, let marks): return .text(value, marks: marks)
    case .link(_, let marks, let href, let element): return .link(value, marks: marks, href: href, element: element)
    case .wikilink, .mention, .lineBreak: return self
    }
  }

  /// Text a person can type over: a run or a link, as opposed to an atom.
  var isWords: Bool {
    switch self {
    case .text, .link: return true
    case .wikilink, .mention, .lineBreak: return false
    }
  }

  /// Styles and destination together: two runs with the same signature sit in one group of elements.
  var signature: String {
    let styles = DocsMark.nesting.filter(marks.contains).map(\.rawValue).joined(separator: ",")
    switch self {
    case .lineBreak: return "br"
    case .wikilink(let title, let pageID): return "wiki:\(pageID):\(title)"
    case .mention(let id, _, let text): return "mention:\(id):\(text)"
    case .text: return "t:" + styles
    case .link(_, _, let href, let element): return "l:\(element):\(href):" + styles
    }
  }
}

extension Array where Element == DocsInline {
  /// The number for a link that joins none of the ones already in the line.
  var docsNextLink: Int {
    1 + reduce(0) { highest, item in
      if case .link(_, _, _, let element) = item { return Swift.max(highest, element) }
      return highest
    }
  }
}

struct DocsListItem: Hashable {
  /// Nil for a plain item; true or false for a task.
  var checked: Bool?
  var blocks: [DocsBlock]
}

struct DocsTableCell: Hashable {
  var blocks: [DocsBlock]
  var header: Bool
  var colspan: Int
  var rowspan: Int
  /// Fixed pixel widths of the spanned columns; empty when the column sizes itself.
  var widths: [Int]
}

/// A block of a stored document: what the web editor writes between its paragraphs.
indirect enum DocsBlock: Hashable {
  case paragraph([DocsInline])
  case heading(level: Int, [DocsInline])
  case quote([DocsBlock])
  case list(ordered: Bool, start: Int, tasks: Bool, items: [DocsListItem])
  case code(language: String, text: String)
  case table(rows: [[DocsTableCell]])
  case image(source: String, alternate: String, title: String)
  case rule
  /// A dashboard widget the page only refers to by its id.
  case embed(id: String)
  /// Something the editor here cannot write back. Its words are kept so nothing reads as missing.
  case unsupported(kind: String, text: String)

  var words: String {
    switch self {
    case .paragraph(let items), .heading(_, let items): return items.map(\.words).joined()
    case .quote(let blocks): return blocks.map(\.words).joined(separator: "\n")
    case .list(_, _, _, let list): return list.map { $0.blocks.map(\.words).joined() }.joined(separator: "\n")
    case .code(_, let text): return text
    case .table(let rows):
      return rows.map { $0.map { $0.blocks.map(\.words).joined() }.joined(separator: " ") }.joined(separator: "\n")
    case .image(_, let alternate, _): return alternate
    case .rule: return ""
    case .embed: return ""
    case .unsupported(_, let text): return text
    }
  }

  /// False for what the editor shows and can move or remove but never redraws itself.
  var isUnsupported: Bool {
    if case .unsupported = self { return true }
    return false
  }

  /// A paragraph or a heading: a line of running text. A list item starts with one.
  var isTextBlock: Bool {
    switch self {
    case .paragraph, .heading: return true
    case .quote, .list, .code, .table, .image, .rule, .embed, .unsupported: return false
    }
  }

  /// The first line of a block, for lists and previews.
  var firstLine: String {
    words.split(separator: "\n", omittingEmptySubsequences: true).first.map(String.init) ?? ""
  }
}

/// A stored document as the app reads it: typed blocks, what it was written in, and whether the editor here can
/// write it back without losing anything.
struct DocsContent: Hashable {
  enum Source: Hashable { case html, markdown }
  var blocks: [DocsBlock]
  var source: Source
  var editable: Bool
  /// The stored Markdown, edited as its own text as the web's editor does. Nil for a rich-text body.
  var markdown: String?

  /// What a save writes: the Markdown exactly as typed, or the blocks as the web editor writes them.
  static func stored(_ markdown: String?, _ blocks: [DocsBlock]) -> String {
    markdown ?? DocsHTMLWriter.document(blocks)
  }

  /// Whether words held on the device belong in the Markdown field rather than in the line editor.
  static func heldAsSource(_ body: String, over markdown: String?) -> Bool {
    markdown != nil || (!body.isEmpty && !DocsHTMLReader.isRichText(body))
  }

  var words: String { blocks.map(\.words).joined(separator: "\n") }

  /// The words on one line to be read in passing, cut between two of them.
  func line(atMost longest: Int) -> String {
    var line = ""
    for word in words.split(whereSeparator: \.isWhitespace) {
      let next = line.isEmpty ? String(word) : line + " " + word
      if !line.isEmpty, next.utf16.count > longest { return line + "…" }
      line = next
    }
    return line
  }

  static let empty = DocsContent(blocks: [], source: .html, editable: true)

  /// Each source format reaches its own parser; Markdown never enters the HTML reader.
  static func read(_ body: String) -> DocsContent {
    let trimmed = body.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return .empty }
    guard DocsHTMLReader.isRichText(trimmed) else { return DocsMarkdownReader.read(body) }
    return DocsHTMLReader.read(trimmed)
  }
}
