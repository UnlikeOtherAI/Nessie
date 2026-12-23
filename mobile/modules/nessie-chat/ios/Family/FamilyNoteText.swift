import Foundation

/// A note's text between how a document stores it and how the app's editor holds it. The web
/// editor stores rich text as HTML blocks; the app's editor writes Markdown. A note is read into
/// Markdown, and written back as the same blocks, so a note changed on a phone opens in the web
/// editor as it did before. A note with something the app's editor cannot hold (a picture, a
/// table, a checklist) is read here and changed where it was made, so nothing in it is lost.
enum FamilyNoteText {
  /// Stored rich text has an HTML block root (`isKnowledgeHtml` in `admin/src/lib/knowledge-body.ts`).
  static func isHTML(_ body: String) -> Bool {
    body.range(
      of: #"^\s*<(?:p|div|h[1-6]|ul|ol|blockquote|pre|table|section)(?:\s|>)"#,
      options: [.regularExpression, .caseInsensitive]) != nil
  }

  private static let held: Set<String> = [
    "p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code", "br", "strong",
    "b", "em", "i", "s", "del", "strike", "a", "span", "u"
  ]

  private struct Tag {
    let closing: Bool
    let name: String
    let attributes: String
  }

  private enum Token {
    case text(String)
    case tag(Tag)
  }

  private static func tokens(_ html: String) -> [Token] {
    guard let pattern = try? NSRegularExpression(pattern: #"<(/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>"#) else { return [] }
    let source = html as NSString
    var found: [Token] = []
    var cursor = 0
    for match in pattern.matches(in: html, range: NSRange(location: 0, length: source.length)) {
      if match.range.location > cursor {
        found.append(.text(source.substring(with: NSRange(location: cursor, length: match.range.location - cursor))))
      }
      found.append(.tag(Tag(
        closing: match.range(at: 1).length > 0, name: source.substring(with: match.range(at: 2)).lowercased(),
        attributes: source.substring(with: match.range(at: 3)))))
      cursor = NSMaxRange(match.range)
    }
    if cursor < source.length { found.append(.text(source.substring(from: cursor))) }
    return found
  }

  /// Whether the app's editor can hold everything in the note.
  static func editable(_ html: String) -> Bool {
    tokens(html).allSatisfy { token in
      guard case .tag(let tag) = token else { return true }
      return held.contains(tag.name) && !tag.attributes.contains("data-type")
        && !tag.attributes.contains("data-checked")
    }
  }

  private static let entities = ["amp": "&", "apos": "'", "gt": ">", "lt": "<", "nbsp": " ", "quot": "\""]

  static func decode(_ text: String) -> String {
    guard text.contains("&"), let pattern = try? NSRegularExpression(pattern: "&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z]+);")
    else { return text }
    let source = text as NSString
    var result = ""
    var cursor = 0
    for match in pattern.matches(in: text, range: NSRange(location: 0, length: source.length)) {
      result += source.substring(with: NSRange(location: cursor, length: match.range.location - cursor))
      let entity = source.substring(with: match.range(at: 1))
      var decoded: String?
      if entity.hasPrefix("#x") || entity.hasPrefix("#X") {
        decoded = UInt32(entity.dropFirst(2), radix: 16).flatMap(Unicode.Scalar.init).map { String($0) }
      } else if entity.hasPrefix("#") {
        decoded = UInt32(entity.dropFirst()).flatMap(Unicode.Scalar.init).map { String($0) }
      } else {
        decoded = entities[entity.lowercased()]
      }
      result += decoded ?? source.substring(with: match.range)
      cursor = NSMaxRange(match.range)
    }
    return result + source.substring(from: cursor)
  }

  private static func escape(_ text: String) -> String {
    text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
  }

  private static func attribute(_ name: String, in attributes: String) -> String {
    let whole = NSRange(location: 0, length: (attributes as NSString).length)
    guard let pattern = try? NSRegularExpression(pattern: name + #"\s*=\s*"([^"]*)""#, options: .caseInsensitive),
      let match = pattern.firstMatch(in: attributes, range: whole)
    else { return "" }
    return decode((attributes as NSString).substring(with: match.range(at: 1)))
  }

  /// The note as the editor's Markdown: a block a line, lists and quotes kept as runs.
  static func markdown(fromHTML html: String) -> String {
    var reader = Reader()
    for token in tokens(html) {
      switch token {
      case .text(let text): reader.add(text)
      case .tag(let tag): reader.apply(tag)
      }
    }
    return reader.finished()
  }

  private struct Reader {
    private var blocks: [(text: String, run: Bool)] = []
    private var text = ""
    private var prefix = ""
    private var lists: [(ordered: Bool, count: Int)] = []
    private var quotes = 0
    private var pre = false
    private var links: [String] = []

    mutating func add(_ raw: String) {
      let decoded = FamilyNoteText.decode(raw)
      if pre {
        text += decoded
      } else {
        text += decoded.replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
      }
    }

    private mutating func flush() {
      let line = text.trimmingCharacters(in: .whitespacesAndNewlines)
      if !line.isEmpty { blocks.append((prefix + line, !lists.isEmpty || quotes > 0)) }
      text = ""
    }

    private var ground: String { quotes > 0 ? "> " : "" }

    mutating func apply(_ tag: Tag) {
      if pre, tag.name != "pre" { return }
      if mark(tag) { return }
      switch tag.name {
      case "p", "div":
        flush()
        if lists.isEmpty { prefix = ground }
      case "h1", "h2", "h3", "h4", "h5", "h6":
        flush()
        prefix = tag.closing ? ground : (["h1", "h2"].contains(tag.name) ? "## " : "### ")
      case "ul", "ol":
        flush()
        if tag.closing { _ = lists.popLast() } else { lists.append((tag.name == "ol", 0)) }
        if lists.isEmpty { prefix = ground }
      case "li":
        flush()
        guard !tag.closing, var list = lists.popLast() else { return }
        list.count += 1
        lists.append(list)
        let indent = String(repeating: "  ", count: lists.count - 1)
        prefix = indent + (list.ordered ? String(list.count) + ". " : "- ")
      case "blockquote":
        flush()
        quotes = max(0, quotes + (tag.closing ? -1 : 1))
        prefix = ground
      case "pre":
        if tag.closing {
          blocks.append(("```\n" + text.trimmingCharacters(in: .newlines) + "\n```", false))
          text = ""
        } else {
          flush()
        }
        pre = !tag.closing
      default: break
      }
    }

    /// The marks inside a line; no for a tag that starts or ends a block.
    private mutating func mark(_ tag: Tag) -> Bool {
      switch tag.name {
      case "br": flush()
      case "strong", "b": text += "**"
      case "em", "i": text += "*"
      case "s", "del", "strike": text += "~~"
      case "code": text += "`"
      case "a":
        if tag.closing {
          let target = links.popLast() ?? ""
          text += target.isEmpty ? "" : "](" + target + ")"
        } else {
          let target = FamilyNoteText.attribute("href", in: tag.attributes)
          links.append(target)
          if !target.isEmpty { text += "[" }
        }
      default: return false
      }
      return true
    }

    mutating func finished() -> String {
      flush()
      var result = ""
      for (index, block) in blocks.enumerated() {
        if index > 0 { result += block.run && blocks[index - 1].run ? "\n" : "\n\n" }
        result += block.text
      }
      return result
    }
  }

  /// The editor's Markdown as the blocks a document stores.
  static func html(fromMarkdown markdown: String) -> String {
    var blocks: [String] = []
    var list: (tag: String, items: [String])?
    var quote: [String] = []
    var fence: [String]?
    func close() {
      if let open = list {
        let items = open.items.map { "<li><p>" + $0 + "</p></li>" }.joined()
        blocks.append("<" + open.tag + ">" + items + "</" + open.tag + ">")
        list = nil
      }
      if !quote.isEmpty {
        blocks.append("<blockquote>" + quote.map { "<p>" + $0 + "</p>" }.joined() + "</blockquote>")
        quote = []
      }
    }
    for raw in markdown.components(separatedBy: "\n") {
      let line = raw.trimmingCharacters(in: .whitespaces)
      if let lines = fence {
        if line.hasPrefix("```") {
          blocks.append("<pre><code>" + escape(lines.joined(separator: "\n")) + "</code></pre>")
          fence = nil
        } else {
          fence = lines + [raw]
        }
        continue
      }
      if line.hasPrefix("```") {
        close()
        fence = []
      } else if line.isEmpty {
        close()
      } else if let heading = ["### ": "h3", "## ": "h2", "# ": "h1"].first(where: { line.hasPrefix($0.key) }) {
        close()
        let words = inline(String(line.dropFirst(heading.key.count)))
        blocks.append("<" + heading.value + ">" + words + "</" + heading.value + ">")
      } else if line.hasPrefix("- ") || line.hasPrefix("* ") {
        if list?.tag != "ul" { close() }
        list = ("ul", (list?.items ?? []) + [inline(String(line.dropFirst(2)))])
      } else if let number = line.range(of: #"^\d+\.\s+"#, options: .regularExpression) {
        if list?.tag != "ol" { close() }
        list = ("ol", (list?.items ?? []) + [inline(String(line[number.upperBound...]))])
      } else if line.hasPrefix(">") {
        if list != nil { close() }
        quote.append(inline(String(line.dropFirst()).trimmingCharacters(in: .whitespaces)))
      } else {
        close()
        blocks.append("<p>" + inline(line) + "</p>")
      }
    }
    if let lines = fence { blocks.append("<pre><code>" + escape(lines.joined(separator: "\n")) + "</code></pre>") }
    close()
    return blocks.isEmpty ? "<p></p>" : blocks.joined()
  }

  /// One line's marks as tags. Code is set aside first, so nothing inside it is read as a mark.
  private static func inline(_ markdown: String) -> String {
    var kept: [String] = []
    var text = escape(markdown)
    func replace(_ pattern: String, _ template: String) {
      text = text.replacingOccurrences(of: pattern, with: template, options: .regularExpression)
    }
    if let code = try? NSRegularExpression(pattern: "`([^`]+)`") {
      let source = text as NSString
      for match in code.matches(in: text, range: NSRange(location: 0, length: source.length)).reversed() {
        kept.append("<code>" + source.substring(with: match.range(at: 1)) + "</code>")
        text = (text as NSString).replacingCharacters(in: match.range, with: "\u{1}" + String(kept.count - 1) + "\u{2}")
      }
    }
    replace(#"\[([^\]]+)\]\(((?:https?://|mailto:)[^)\s]+)\)"#, "<a href=\"$2\">$1</a>")
    replace(#"\*\*([^*]+)\*\*"#, "<strong>$1</strong>")
    replace(#"(?<![\w*])\*([^*\s][^*]*)\*(?![\w*])"#, "<em>$1</em>")
    replace(#"(?<![\w_])_([^_\s][^_]*)_(?![\w_])"#, "<em>$1</em>")
    replace(#"~~([^~]+)~~"#, "<s>$1</s>")
    for (index, code) in kept.enumerated() {
      text = text.replacingOccurrences(of: "\u{1}" + String(index) + "\u{2}", with: code)
    }
    return text
  }

  /// The longest line a note's row shows; the page's `summary` holds the same line.
  static let lineLength = 140

  /// The first line of a note's text, for its row: without its marks, at most `lineLength`.
  static func line(_ markdown: String) -> String? {
    let first = FamilyChats.plainLine(markdown)
    if first.isEmpty { return nil }
    guard first.count > lineLength else { return first }
    return String(first.prefix(lineLength - 1)).trimmingCharacters(in: .whitespaces) + "…"
  }
}
