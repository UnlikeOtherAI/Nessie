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

// Team diagrams are read as the web reads them; anything else stays source.
do {
  let diagram = ChatTeamDiagram.parse("flowchart TD\r\n a[\"Vedoucí\"] -->|hledá| b;\n a -.-> c")
  expect(diagram?.nodes.map(\.label) == ["Vedoucí", "b", "c"], "labels; got \(String(describing: diagram))")
  expect(diagram?.links.map(\.temporary) == [false, true], "the dashed arrow is temporary")
  expect(diagram?.links.first?.label == "hledá", "the arrow keeps its words")
  expect(ChatTeamDiagram.parse("sequenceDiagram\nA->>B: hi") == nil, "another kind stays source")
  expect(ChatTeamDiagram.parse("flowchart TD\n%%{init: {}}%%\na") == nil, "a directive stays source")
  expect(ChatTeamDiagram.parse("flowchart TD\na((round))") == nil, "another shape stays source")
}

// Every other flowchart is read whole: shapes, groups, line kinds and chains.
do {
  let read = ChatFlowchart.parse("""
    ---
    title: Not a node
    ---
    %%{init: {"theme": "dark"}}%%
    graph LR; A([Start]) --> B{"Ready?<br/>Really; sure"}
      B -->|ano| C[(Store)] & D[[Sub]]
      B -- ne --> E((Stop)):::warn
      C -.-> D ==> E
      A-B.c <--> d@{ shape: hex, label: "Six" }
      subgraph one [First #quot;group#quot;]
        direction TB
        C
        subgraph Second
          E --- g[/lean/]
        end
      end
      one -. later .-> A
      style A fill:#fff
    """)
  expect(read?.direction == "rightward", "direction")
  expect(read?.nodes.map(\.id) == ["A", "B", "C", "D", "E", "A-B.c", "d", "g"], "ids of \(String(describing: read))")
  expect(read?.nodes.map(\.shape) == ["stadium", "diamond", "cylinder", "subroutine", "circle", "rectangle",
                                      "hexagon", "leanRight"], "shapes")
  expect(read?.nodes.first { $0.id == "B" }?.label == "Ready?\nReally; sure", "a quoted text keeps its semicolon")
  expect(read?.links.map(\.line) == ["solid", "solid", "solid", "solid", "dotted", "thick", "solid", "solid",
                                     "dotted"], "line kinds")
  expect(read?.links.map(\.label) == ["", "ano", "ano", "ne", "", "", "", "", "later"], "words on arrows")
  expect(read?.links[6].tail == "arrow" && read?.links[7].head == "none", "tips")
  expect(read?.groups.map(\.title) == ["First \"group\"", "Second"], "groups")
  expect(read?.groups.map(\.parent) == [nil, "one"], "a group inside a group")
  expect(read?.groups.first?.direction == "downward", "a group's own direction")
  expect(read?.nodes.map(\.group) == [nil, nil, "one", nil, "Second", nil, nil, "Second"], "who stands where")
  let named = ChatFlowchart.parse("graph TD\nA e1@--x f>Flag]")
  expect(named?.links.first?.head == "cross" && named?.nodes.last?.shape == "flag", "a named arrow and a flag")
  for source in ["sequenceDiagram\nA->>B: hi", "pie\n\"a\": 1", "flowchart TD", "graph TD\nA -->",
                 "graph TD\nsubgraph x\nA", "graph TD\nA[open", ""] {
    expect(ChatFlowchart.parse(source) == nil, "stays source: \(source)")
  }
}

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

// Loosely written fences keep every word, as the web keeps it (admin/test/message-markdown.test.ts).
func lines(_ text: String) -> String {
  ChatMarkdownFences.normalize(text.components(separatedBy: "\n")).joined(separator: "\n")
}
expect(lines("hey ```is it done\nbi?```?") == "hey \n\n```\nis it done\nbi?\n```\n\n?", "a pair inside a sentence")
expect(lines("```is it doneoi?") == "\n```\nis it doneoi?\n```\n", "prose on an open fence")
expect(lines("hey ```is it done\nbi?") == "hey \n\n```\nis it done\nbi?\n```\n", "open fence mid-sentence")
expect(lines("```ts\nconst answer = 42") == "```ts\nconst answer = 42", "an open language tag is left")
expect(lines("```ts\nconst answer = 42\n```") == "```ts\nconst answer = 42\n```", "a standard pair is left")

let pair = parse("hey ```is it done\nbi?```?")
expect(
  pair == [.paragraph("hey"), .code(language: "", text: "is it done\nbi?"), .paragraph("?")],
  "a pair inside a sentence; got \(pair)")
expect(parse("```is it doneoi?") == [.code(language: "", text: "is it doneoi?")], "prose on an open fence is kept")
expect(parse("```ls -la\nmore text") == [.code(language: "", text: "ls -la\nmore text")], "the command is kept")
let closing = parse("before\n```\nls -la\n``` after")
expect(
  closing == [.paragraph("before"), .code(language: "", text: "ls -la"), .paragraph("after")],
  "words after a closing fence; got \(closing)")
let ownLine = parse("```ls -la```\nmore text")
expect(
  ownLine == [.code(language: "", text: "ls -la"), .paragraph("more text")],
  "a fence closed on its own line is a block; got \(ownLine)")
expect(
  parse("```a`b\nmore text") == [.paragraph("```a`b\nmore text")],
  "a backtick in the language is no fence; got \(parse("```a`b\nmore text"))")
expect(
  parse("> ```js\n> code\n> ```") == [.quote([.code(language: "js", text: "code")])],
  "a fence in a quote stays in the quote; got \(parse("> ```js\n> code\n> ```"))")
expect(
  parse("````md\n```js\nx\n```\n````") == [.code(language: "md", text: "```js\nx\n```")],
  "a longer fence still holds a shorter one")
expect(
  parse("> ```is it done\n> more") == [.quote([.code(language: "", text: "is it done\nmore")])],
  "a loose fence in a quote is made a block there too")

if failures == 0 {
  print("chat-markdown: all checks passed")
} else {
  print("chat-markdown: \(failures) failed")
  exit(1)
}
