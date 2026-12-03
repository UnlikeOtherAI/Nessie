// Host check of the native chat markdown block parser (ChatMarkdownParser.swift).
// Built and run by the `chat-markdown-host` recipe; it needs no simulator and no app.
import Foundation

var failures = 0

func expect(_ condition: Bool, _ message: String, line: Int = #line) {
  if !condition {
    failures += 1
    print("FAIL line \(line): \(message)")
  }
}

func parse(_ text: String) -> [ChatMarkdownBlock] { ChatMarkdownParser.blocks(text) }

// Headings and paragraphs.
do {
  let blocks = parse("# Title\n\n### Smaller ###\nplain text\nsecond line")
  expect(blocks.count == 3, "heading, heading, paragraph; got \(blocks)")
  expect(blocks.first == .heading(level: 1, text: "Title"), "h1")
  expect(blocks.count > 1 && blocks[1] == .heading(level: 3, text: "Smaller"), "h3 closes its hashes")
  expect(blocks.last == .paragraph("plain text\nsecond line"), "paragraph keeps its line break")
}

// Bullet and numbered lists, nested lists, task items.
do {
  let blocks = parse("- one\n- two\n  - inner\n- three")
  guard case .list(let ordered, _, let items)? = blocks.first else {
    expect(false, "a bullet list; got \(blocks)")
    exit(1)
  }
  expect(!ordered && items.count == 3, "three bullets; got \(items.count)")
  if items.count == 3 {
    expect(items[1].blocks.count == 2, "second item holds its paragraph and a nested list; got \(items[1].blocks)")
    if items[1].blocks.count == 2, case .list(_, _, let inner) = items[1].blocks[1] {
      expect(inner.count == 1, "one nested bullet")
    } else {
      expect(false, "a nested list")
    }
  }
}
do {
  let blocks = parse("3. three\n4. four\n\ntext after")
  guard case .list(let ordered, let start, let items)? = blocks.first else {
    expect(false, "a numbered list; got \(blocks)")
    exit(1)
  }
  expect(ordered && start == 3 && items.count == 2, "numbering starts at 3 with two items")
  expect(blocks.count == 2, "a paragraph follows the list")
}
do {
  let blocks = parse("- [ ] open\n- [x] done")
  if case .list(_, _, let items)? = blocks.first, items.count == 2 {
    expect(items[0].checked == false && items[1].checked == true, "task items carry their state")
  } else {
    expect(false, "a task list; got \(blocks)")
  }
}

// Fenced code, including one that never closes while a reply streams in.
do {
  let blocks = parse("before\n```swift\nlet a = 1\n  let b = 2\n```\nafter")
  expect(blocks.count == 3, "paragraph, code, paragraph; got \(blocks)")
  expect(blocks.count > 1 && blocks[1] == .code(language: "swift", text: "let a = 1\n  let b = 2"), "code keeps its text")
}
do {
  let blocks = parse("```\nstill writing")
  expect(blocks == [.code(language: "", text: "still writing")], "an open fence is code to the end; got \(blocks)")
}

// Tables with alignment, and a pipe that is not a table.
do {
  let blocks = parse("| Name | Count |\n| :--- | ---: |\n| a | 1 |\n| b | 2 |")
  if case .table(let header, let alignments, let rows)? = blocks.first {
    expect(header == ["Name", "Count"], "header cells")
    expect(alignments == [.leading, .trailing], "alignments")
    expect(rows == [["a", "1"], ["b", "2"]], "rows")
  } else {
    expect(false, "a table; got \(blocks)")
  }
}
do {
  let blocks = parse("a | b\nnot a table")
  expect(blocks == [.paragraph("a | b\nnot a table")], "pipes without a separator row stay text; got \(blocks)")
}

// Quotes and rules.
do {
  let blocks = parse("> quoted\n> more\n\n---\nend")
  expect(blocks.count == 3, "quote, rule, paragraph; got \(blocks)")
  if case .quote(let inner)? = blocks.first {
    expect(inner == [.paragraph("quoted\nmore")], "quote holds its text")
  } else {
    expect(false, "a quote")
  }
  expect(blocks.count > 1 && blocks[1] == .rule, "thematic break")
}

// Windows line endings and an empty text.
expect(parse("a\r\nb") == [.paragraph("a\nb")], "CRLF is one line break")
expect(parse("").isEmpty, "empty text has no blocks")

if failures == 0 {
  print("chat-markdown: all checks passed")
} else {
  print("chat-markdown: \(failures) failed")
  exit(1)
}
