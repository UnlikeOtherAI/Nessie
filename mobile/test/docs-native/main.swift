// Host check of the native document readers and writers (Docs/DocsHTML*.swift, Docs/DocsMarkdownReader.swift).
// It runs the cases the Kotlin reader shares (cases.txt); run.mjs builds and runs it. No simulator, no app.
import Foundation

var failures = 0

/// A change made before writing: to the line at `line` of the editor, or to the characters `range` of it.
struct Edit {
  var verb: String
  var line: Int
  var range = NSRange(location: 0, length: 0)
  var words: String

  /// `edit N words`, and `mark`, `link`, `type` or `page N from to words`.
  init?(_ text: String) {
    let isWhole = text.hasPrefix("edit ")
    let parts = text.split(separator: " ", maxSplits: isWhole ? 2 : 4, omittingEmptySubsequences: false)
      .map(String.init)
    guard parts.count >= 2, let line = Int(parts[1]) else { return nil }
    verb = parts[0]
    self.line = line
    if isWhole {
      words = parts.count > 2 ? unescaped(parts[2]) : ""
    } else {
      guard parts.count == 5, let from = Int(parts[2]), let end = Int(parts[3]) else { return nil }
      range = NSRange(location: from, length: end - from)
      words = unescaped(parts[4])
    }
  }

  func apply(to blocks: inout [DocsBlock]) {
    let lines = blocks.docsLines
    guard lines.indices.contains(line) else { return }
    let path = lines[line].path
    if verb == "edit" { return blocks.docsType(path, words) }
    blocks.docsRuns(path) { items in
      switch verb {
      case "mark":
        if let mark = DocsMark(rawValue: words) { items.docsToggle(mark, in: range) }
      case "link": items.docsLink(range, to: words.isEmpty ? nil : words)
      case "type": _ = items.docsReplace(range, with: words)
      default:
        let page = words.split(separator: " ", maxSplits: 1).map(String.init)
        _ = items.docsWikilink(range, title: page[1], pageID: page[0])
      }
    }
  }
}

struct Example {
  let name: String
  let body: String
  let expected: [String]
  var edits: [Edit] = []
  let writes: String?
}

func unescaped(_ line: String) -> String {
  line.replacingOccurrences(of: "\\n", with: "\n").replacingOccurrences(of: "\\\\", with: "\\")
}

func examples(from text: String) -> [Example] {
  var result: [Example] = []
  var name = ""
  var body: [String] = []
  var expected: [String] = []
  var writes: String?
  var edits: [Edit] = []
  var inBody = false
  var inWrites = false
  for raw in text.components(separatedBy: "\n") {
    let line = raw.hasSuffix("\r") ? String(raw.dropLast()) : raw
    if inBody {
      if line == ">>" { inBody = false } else { body.append(line) }
      continue
    }
    if inWrites {
      writes = unescaped(line)
      inWrites = false
      continue
    }
    if line == "<<" {
      inBody = true
      continue
    }
    if line == "@@ writes" {
      inWrites = true
      continue
    }
    if line.hasPrefix("@@ ") {
      guard let edit = Edit(String(line.dropFirst(3))) else { fatalError("not an edit: " + line) }
      edits.append(edit)
      continue
    }
    if line.hasPrefix("## ") {
      if !name.isEmpty {
        result.append(Example(
          name: name, body: body.joined(separator: "\n"), expected: expected, edits: edits, writes: writes))
      }
      name = String(line.dropFirst(3))
      body = []
      expected = []
      writes = nil
      edits = []
      continue
    }
    // Only the end is trimmed: the indentation says what sits inside what.
    let kept = String(line.reversed().drop(while: \.isWhitespace).reversed())
    let comment = kept.drop(while: \.isWhitespace).hasPrefix("#")
    if !name.isEmpty, !kept.isEmpty, !comment { expected.append(kept) }
  }
  if !name.isEmpty {
    result.append(Example(
      name: name, body: body.joined(separator: "\n"), expected: expected, edits: edits, writes: writes))
  }
  return result
}

func quoted(_ value: String) -> String {
  var result = "\""
  for character in value {
    switch character {
    case "\\": result += "\\\\"
    case "\"": result += "\\\""
    case "\n": result += "\\n"
    case "\t": result += "\\t"
    case "\u{00A0}": result += "\\u00a0"
    default: result.append(character)
    }
  }
  return result + "\""
}

func outlined(_ item: DocsInline) -> String {
  let symbols: [DocsMark: String] = [.bold: "*", .code: "`", .italic: "_", .strike: "~", .underline: "+"]
  let tags = DocsMark.nesting.filter(item.marks.contains).compactMap { symbols[$0] }
  func wrapped(_ value: String) -> String { tags.joined() + quoted(value) + tags.reversed().joined() }
  switch item {
  case .text(let value, _): return wrapped(value)
  case .link(let value, _, let href, _): return "[" + wrapped(value) + "](" + quoted(href) + ")"
  case .wikilink(let title, let pageID): return "[[" + quoted(title) + " | " + quoted(pageID) + "]]"
  case .mention(let id, _, let text): return "@[" + quoted(id) + " | " + quoted(text) + "]"
  case .lineBreak: return "<br>"
  }
}

func pad(_ depth: Int) -> String { String(repeating: "  ", count: depth) }

func outlined(_ block: DocsBlock, depth: Int) -> [String] {
  let line = { (items: [DocsInline]) in items.map(outlined).joined(separator: " ") }
  switch block {
  case .paragraph(let items): return [pad(depth) + "p" + (items.isEmpty ? "" : " " + line(items))]
  case .heading(let level, let items): return [pad(depth) + "h\(level)" + (items.isEmpty ? "" : " " + line(items))]
  case .quote(let blocks): return [pad(depth) + "quote"] + blocks.flatMap { outlined($0, depth: depth + 1) }
  case .list(let ordered, let start, let tasks, let items):
    var head = pad(depth) + "list " + (ordered ? "ol" : "ul")
    if tasks { head += " tasks" }
    if start != 1 { head += " start=\(start)" }
    var lines = [head]
    for item in items {
      let tick = item.checked.map { $0 ? " [x]" : " [ ]" } ?? ""
      lines.append(pad(depth + 1) + "item" + tick)
      lines += item.blocks.flatMap { outlined($0, depth: depth + 2) }
    }
    return lines
  case .code(let language, let text): return [pad(depth) + "code " + quoted(language) + " " + quoted(text)]
  case .table(let rows): return [pad(depth) + "table"] + rows.flatMap { outlined($0, depth: depth + 1) }
  case .image(let source, let alternate, let title):
    return [pad(depth) + "img " + quoted(source) + " alt=" + quoted(alternate) + " title=" + quoted(title)]
  case .rule: return [pad(depth) + "hr"]
  case .embed(let id): return [pad(depth) + "embed " + quoted(id)]
  case .unsupported(let kind, let text):
    return [pad(depth) + "unsupported " + quoted(kind) + " " + quoted(text)]
  }
}

func outlined(_ row: [DocsTableCell], depth: Int) -> [String] {
  var lines = [pad(depth) + "row"]
  for cell in row {
    var head = pad(depth) + "  " + (cell.header ? "th" : "td")
    if cell.colspan != 1 { head += " colspan=\(cell.colspan)" }
    if cell.rowspan != 1 { head += " rowspan=\(cell.rowspan)" }
    if !cell.widths.isEmpty { head += " widths=" + cell.widths.map { String($0) }.joined(separator: ",") }
    let content = cell.blocks.map { block -> String in
      outlined(block, depth: 0).map { $0.trimmingCharacters(in: .whitespaces) }.joined(separator: " / ")
    }.joined(separator: "; ")
    lines.append(head + " [" + content + "]")
  }
  return lines
}

func outline(_ content: DocsContent) -> [String] {
  let state = (content.source == .html ? "html" : "markdown") + " " + (content.editable ? "editable" : "lossy")
  return [state] + content.blocks.flatMap { outlined($0, depth: 0) }
}

func outlined(_ owner: DocsOwner) -> String {
  switch owner {
  case .space(let id): return "space " + id
  case .project(let id): return "project " + id
  case .projectSpace(let id, let space): return "projectSpace " + id + " " + space
  case .agent(let id): return "agent " + id
  }
}

func outlined(_ place: DocsPlace?) -> String {
  switch place {
  case .home: return "home"
  case .latest: return "latest"
  case .sharedWithMe: return "shared"
  case .agents: return "agents"
  case .browse(let owner): return "browse " + outlined(owner)
  case .page(let id, let owner): return (["page", id] + (owner.map { [outlined($0)] } ?? [])).joined(separator: " ")
  case .view(let key): return "view " + key
  case nil: return "none"
  }
}

let path = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "mobile/test/docs-native/cases.txt"
let text = (try? String(contentsOfFile: path, encoding: .utf8)) ?? ""
let cases = examples(from: text)
if cases.isEmpty {
  print("FAIL no cases were read from \(path)")
  failures += 1
}
for example in cases {
  let content = DocsContent.read(example.body)
  let actual = outline(content)
  if actual != example.expected {
    failures += 1
    print("FAIL \(example.name)")
    print("  want: " + example.expected.joined(separator: " ⏎ "))
    print("  got:  " + actual.joined(separator: " ⏎ "))
  }
  if let writes = example.writes {
    var blocks = content.blocks
    for edit in example.edits { edit.apply(to: &blocks) }
    let html = DocsContent.stored(content.markdown, blocks)
    if !content.editable || html != writes {
      failures += 1
      print("FAIL \(example.name) writes")
      print("  want: " + writes.replacingOccurrences(of: "\n", with: "⏎"))
      print("  got:  " + html.replacingOccurrences(of: "\n", with: "⏎"))
    }
  }
}
// A Markdown body is edited as its text, so a save gives back exactly what was stored or typed.
let markdownPath = URL(fileURLWithPath: path).deletingLastPathComponent().appendingPathComponent("markdown.txt")
let bodies = Array(((try? String(contentsOf: markdownPath, encoding: .utf8)) ?? "")
  .components(separatedBy: "\n====\n").dropFirst())
if bodies.isEmpty {
  print("FAIL no Markdown bodies were read")
  failures += 1
}
for body in bodies {
  let content = DocsContent.read(body)
  let kept = content.source == .markdown && content.editable && content.markdown == body
    && DocsContent.stored(content.markdown, content.blocks) == body
  let held = DocsContent.heldAsSource(body, over: content.markdown) && DocsContent.heldAsSource(body, over: nil)
  if !kept || !held {
    failures += 1
    print("FAIL Markdown body is not kept: " + body.replacingOccurrences(of: "\n", with: "⏎"))
  }
}
if DocsContent.read("<p>a</p>").markdown != nil || DocsContent.heldAsSource("<p>a</p>", over: nil) {
  failures += 1
  print("FAIL a rich-text body was taken for Markdown")
}
// An old version against the current one: what was removed, added and only reformatted.
let comparisons: [(String, String, [String])] = [
  ("<p>one two three</p>", "<p>one two three</p>", []),
  ("<p>one two three</p>", "<p>one four three</p>", ["removed two", "added four"]),
  ("<p>one two</p>", "<p>one <strong>two</strong></p>", ["formatting two"]),
  ("<p>one</p>", "<p>one</p><p>two words</p>", ["added two words"]),
  ("# T\n\nold text", "# T\n\nnew text", ["removed old", "added new"]),
  ("<p>due on Monday noon sharp</p>", "<p>sent by Friday sharp</p>",
    ["removed due on Monday noon", "added sent by Friday"]),
  ("<p>a b</p><p>c</p>", "<p>c</p>", ["removed a b"]),
]
for (old, current, want) in comparisons {
  let got = DocsVersionDiff.changes(from: DocsContent.read(old), to: DocsContent.read(current))
    .filter { $0.kind != .same }
    .map { $0.kind.rawValue + " " + $0.text.trimmingCharacters(in: .whitespacesAndNewlines) }
  if got != want {
    failures += 1
    print("FAIL comparison \(old) -> \(current): \(got)")
  }
}
// The comparison holds both texts whole.
for (old, current) in [("Dear Ana,\nsee you  soon", "Dear Tomas,\n\nsee you very soon!"), ("", "a b"), ("a b", "")] {
  let changes = DocsVersionDiff.changes(from: old, to: current)
  let before = changes.filter { $0.kind != .added }.map(\.text).joined()
  let after = changes.filter { $0.kind != .removed }.map(\.text).joined()
  if before != old || after != current {
    failures += 1
    print("FAIL comparison loses text: \(old) -> \(current): \(changes)")
  }
}
// Notes keep to the words they were made on (`packages/schemas/src/kb-anchor.ts`).
let noteTail = "<p>See <a data-kb-page-id=\"p1\">Plan</a> on Monday<br>and sign</p><ul><li><p>on Monday</p></li></ul>"
let noted = DocsPassages(DocsContent.read("<p>Ana signs on Monday.</p>" + noteTail).blocks)
let note = DocsAnchor(
  quote: "on Monday", prefix: "Ana signs on Monday.See Plan ", suffix: "and signon Monday", startOffset: 29)
let bare = DocsAnchor(quote: "on Monday", startOffset: 46)
let changedText = DocsPassages(DocsContent.read(noteTail).blocks)
let goneText = DocsPassages(DocsContent.read("<p>on Tuesday</p>").blocks)
func place(_ anchor: DocsAnchor, _ passages: DocsPassages) -> [[Int]: NSRange]? {
  passages.find(anchor).map(passages.shown)
}
let notePlaces: [(String, Bool)] = [
  ("selected words", noted.anchor(at: [1], NSRange(location: 9, length: 9)) == note),
  ("words over a line break", noted.anchor(at: [1], NSRange(location: 12, length: 10))?.quote == "Monday"),
  ("a blank", noted.anchor(at: [1], NSRange(location: 3, length: 1)) == nil),
  ("the words around it", place(note, noted) == [[1]: NSRange(location: 9, length: 9)]),
  ("the nearest", place(bare, noted) == [[2, 0, 0]: NSRange(location: 0, length: 9)]),
  ("a changed text", place(note, changedText) == [[0]: NSRange(location: 9, length: 9)]),
  ("words that are gone", place(note, goneText) == nil),
  ("both sides of a break",
    place(DocsAnchor(quote: "Mondayand"), noted) == [[1]: NSRange(location: 12, length: 10)]),
]
for (name, isRight) in notePlaces where !isRight {
  failures += 1
  print("FAIL note: \(name)")
}
for path in ["/knowledge-base/tables/t?view=v", "/knowledge-base/spaces/a%2Fb?folder=p"] {
  for (origin, prefix) in [("https://example.test/sales/?from=home#top", "/sales"), ("https://example.test", "")] {
    let link = URL(string: origin).flatMap { DocsPlace.teamLink(home: $0, path: path) }
    if link != "https://example.test" + prefix + path {
      failures += 1
      print("FAIL copied team link \(origin) \(path)")
    }
  }
}
let addresses = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "mobile/test/docs-native/addresses.txt"
for line in ((try? String(contentsOfFile: addresses, encoding: .utf8)) ?? "").components(separatedBy: "\n") {
  let pair = line.components(separatedBy: "\t")
  guard pair.count == 2, !line.hasPrefix("#") else { continue }
  let got = outlined(DocsPlace.of(pair[0]))
  if got != pair[1].trimmingCharacters(in: .whitespaces) {
    failures += 1
    print("FAIL address \(pair[0]): want \(pair[1]), got \(got)")
  }
}
failures += checkSheets()
for (state, linked) in [("ready", true), ("unavailable", true), ("none", false), ("", false)]
  where docsWorkbookHasProgress(state) != linked {
  failures += 1
  print("FAIL workbook progress actions for \(state)")
}
if DocsWorkbookProgressFailure(status: 409, unlinking: true) != .changed
  || DocsWorkbookProgressFailure(status: 409, unlinking: false) != .changed
  || DocsWorkbookProgressFailure(status: 503, unlinking: true) != .unlink
  || DocsWorkbookProgressFailure(status: 400, unlinking: false) != .link {
  failures += 1
  print("FAIL workbook progress failure recovery")
}
func workbookCopy(_ sheet: String = "outlets", file: String = "file", draft: Int = 0, progress: String = "sales")
  -> DocsWorkbookCopy {
  DocsWorkbookCopy(sourceVersionID: file, draftRevision: draft, sheet: sheet, progressVersionID: progress)
}
let failedCopy = workbookCopy()
if failedCopy != workbookCopy() || failedCopy == workbookCopy("first")
  || failedCopy == workbookCopy(file: "replacement") || failedCopy == workbookCopy(draft: 1)
  || failedCopy == workbookCopy(progress: "operations") {
  failures += 1
  print("FAIL workbook copy error belongs to its worksheet and versions")
}
let worksheet = DocsWorkbookRange(sheet: "first", firstRow: 26)
if worksheet.retry(status: 503) != worksheet || worksheet.retry(status: nil) != worksheet
  || worksheet.retry(status: 400) != DocsWorkbookRange() || worksheet.retry(status: 413) != DocsWorkbookRange()
  || worksheet.jump(to: 50, total: 75) != worksheet
  || worksheet.jump(to: 51, total: 75) != DocsWorkbookRange(sheet: "first", firstRow: 51)
  || worksheet.jump(to: 76, total: 75) != nil || worksheet.jump(to: 0, total: 0) != nil
  || worksheet.isEmpty(rowCount: 0, hasMore: false)
  || DocsWorkbookRange().isEmpty(rowCount: 0, hasMore: true)
  || !DocsWorkbookRange().isEmpty(rowCount: 0, hasMore: false) {
  failures += 1
  print("FAIL workbook page, jump or retry")
}
let packageAddresses: [(String, String?)] = [
  ("/knowledge-base/pages/p1?wfPackage=p1&wfFile=content%2Fpages%2Fhome.yaml", "content/pages/home.yaml"),
  ("/knowledge-base/pages/p1?wfPackage=p2&wfFile=content%2Fpages%2Fhome.yaml", nil),
  ("/knowledge-base/pages/p1?wfPackage=p1&wfFile=", nil),
  ("/knowledge-base/pages/p1", nil)
]
for (address, want) in packageAddresses where DocsPlace.packageFile(in: address, of: "p1") != want {
  failures += 1
  print("FAIL wireframe file of \(address)")
}
failures += htmlEditFailures()
print(failures == 0 ? "docs-native: all \(cases.count) cases match" : "docs-native: \(failures) failure(s)")
exit(failures == 0 ? 0 : 1)
