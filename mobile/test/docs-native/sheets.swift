// Host check of the spreadsheet rules, writes and Find state before anything is drawn or sent.
// Android runs the same cases in DocsSheetRulesTest and DocsSheetFindTest.
import Foundation

/// The number of failures.
func checkSheets() -> Int {
  var failures = 0
  func expect<Value: Equatable>(_ name: String, _ got: Value, _ want: Value) {
    guard got != want else { return }
    failures += 1
    print("FAIL sheet \(name): want \(want), got \(got)")
  }
  let first = NessieSheetCell(row: 1, column: 1)
  let block = NessieSheetRange(top: 2, left: 2, bottom: 4, right: 3)

  var found = DocsSheetFind()
  found.isOpen = true
  found.query = "west"
  found.replacement = "east"
  found.matches = [DocsSheetMatch(sheet: 0, cell: first)]
  found.place = 0
  found.result = "one"
  found.isTruncated = true
  expect("first match is highlighted", found.marks(first, in: 0), true)
  var edited = found
  edited.query = "north"
  expect("discard old matches immediately", edited.matches.isEmpty, true)
  expect("remove old highlight", edited.marks(first, in: 0), false)
  expect("forget previous position", edited.place, nil)
  expect("forget previous result", edited.result, nil)
  expect("clear truncation", edited.isTruncated, false)
  expect("waiting for current search", edited.waiting, true)
  expect("preserve replacement", edited.replacement, "east")
  edited.matches = []
  expect("empty response is settled", edited.waiting, false)
  edited = found
  edited.scope = .workbook
  expect("scope must be searched first", edited.matches.isEmpty, true)
  edited = found
  edited.inFormulas = true
  expect("formula mode must be searched first", edited.matches.isEmpty, true)
  edited = found
  edited.replacement = "south"
  expect("replacement text keeps the search", edited.place, 0)
  expect("replacement text retires the result", edited.result, nil)

  func message(_ key: String, _ fields: [String: String]) -> String {
    ([key] + ["replaced", "refused", "details"].compactMap { fields[$0] }).joined(separator: " ")
  }
  let full = DocsSheetReplacement(applied: 200, refused: [], truncated: false)
  let partial = DocsSheetReplacement(applied: 200, refused: [], truncated: true)
  let mixed = DocsSheetReplacement(applied: 196, refused: ["A!B6", "B!B6", "B!C1", "B!C2"], truncated: true)
  expect("exact replacement limit", full.message(message), "find.replaced 200")
  expect("more matches remain", partial.message(message), "find.replaced 200 find.remainingMatches")
  expect("partial replacement and refusals", mixed.message(message),
         "find.replacedSome 196 4 A!B6, B!B6, B!C1 find.remainingMatches")

  // What the grid offers, and which blocks it reads.
  expect("empty sheet", DocsSheetRules.offered(used: 0, shown: 0, before: 0, block: 100, most: 1_000), 100)
  expect("room at the end", DocsSheetRules.offered(used: 480, shown: 90, before: 100, block: 100, most: 1_000), 530)
  expect("it never shrinks", DocsSheetRules.offered(used: 10, shown: 10, before: 700, block: 100, most: 1_000), 700)
  expect("the last row", DocsSheetRules.offered(used: 990, shown: 0, before: 100, block: 100, most: 1_000), 1_000)
  expect("blocks", DocsSheetRules.blocks(covering: [NessieSheetRange(top: 95, left: 20, bottom: 105, right: 30)]), [
    DocsSheetBlock(down: 0, across: 0), DocsSheetBlock(down: 0, across: 1),
    DocsSheetBlock(down: 1, across: 0), DocsSheetBlock(down: 1, across: 1)
  ])
  expect("block", DocsSheetBlock(down: 1, across: 1).range.name, "AA101:AZ200")
  let column = NessieSheetRange(top: 1, left: 3, bottom: 150, right: 3)
  expect("a whole column", DocsSheetRules.wire(column, rows: 150, columns: 40).bottom, DocsSheetRules.lastRow)
  expect("part of a column", DocsSheetRules.wire(column, rows: 200, columns: 40).bottom, 150)
  expect("its cells in use", DocsSheetRules.used(column, rows: 12, columns: 9).name, "C1:C12")
  expect("an empty column", DocsSheetRules.used(column, rows: 0, columns: 0).name, "C1")
  func copied(_ range: NessieSheetRange) -> String {
    DocsSheetRules.copied(range, rows: 150, columns: 40, usedRows: 1, usedColumns: 1).name
  }
  expect("empty cells are copied", copied(NessieSheetRange(top: 1, left: 1, bottom: 2, right: 2)), "A1:B2")
  expect("a whole column ends with the sheet", copied(column), "C1")
  expect("a whole row too", copied(NessieSheetRange(top: 3, left: 1, bottom: 3, right: 40)), "A3")

  // The clipboard.
  let copied = "a\tb\r\n\"x\ny\"\t\"say \"\"hi\"\"\"\nlast\n"
  let table = [["a", "b"], ["x\ny", "say \"hi\""], ["last", ""]]
  expect("a pasted table", DocsSheetRules.table(from: copied), table)
  expect("a copied table", DocsSheetRules.table(from: DocsSheetRules.text(from: table)), table)
  expect("a quote inside a word", DocsSheetRules.table(from: "5\" pipe"), [["5\" pipe"]])
  expect("nothing pasted", DocsSheetRules.table(from: ""), [])

  // Number formats.
  let places: [(String, Int, String?)] = [
    ("general", 1, "0.0"), ("0", 1, "0.0"), ("#,##0.00", 1, "#,##0.000"), ("#,##0.00", -1, "#,##0.0"),
    ("#,##0.0", -1, "#,##0"), ("0", -1, nil), ("0.00%", 1, "0.000%"), ("\"0.0\" 0", 1, "\"0.0\" 0.0"),
    ("0.00;[Red]0.00", -1, "0.0;[Red]0.00"), ("@", 1, nil)
  ]
  for (code, step, want) in places {
    expect("decimals of \(code) by \(step)", DocsSheetRules.decimals(code, by: step), want)
  }

  // A tap while a formula is being written.
  for (draft, want) in [
    ("=", true), ("=SUM(", true), ("=A1", false), ("=A1 + ", true), ("=\"a,", false), ("=\"a\"&", true),
    ("a=", false), ("", false)
  ] { expect("a tap in \(draft)", DocsSheetRules.takesReference(draft), want) }
  var draft = DocsSheetDraft()
  expect("nothing is written", draft.pick(block), false)
  draft.begin(first, text: "=SUM(")
  expect("a cell goes into the formula", draft.pick(block), true)
  expect("its name", draft.text, "=SUM(B2:C4")
  expect("another one replaces it", draft.pick(NessieSheetRange(first)), true)
  expect("its name", draft.text, "=SUM(A1")
  draft.text += "+1"
  expect("the person wrote on", draft.pick(block), false)

  // What the server is told about the state a change was made in.
  var queue = DocsSheetQueue()
  queue.read(upTo: 7)
  queue.add(.edit([]), sheet: 0, preview: .typed([first: "1"]), id: "a")
  queue.add(.edit([]), sheet: 0, preview: .styled(block, DocsSheetStyle(bold: true)), id: "b")
  expect("the base", queue.waiting.map(\.base), [7, 7])
  expect("one's own changes", queue.waiting.map(\.own), [[], ["a"]])
  queue.sending()
  expect("the next state", queue.land("a", seq: 8), true)
  queue.remove("a")
  expect("somebody wrote between", queue.land("b", seq: 10), false)
  queue.remove("b")
  queue.add(.undo, sheet: 0, moves: true, id: "c")
  expect("the base stays", queue.waiting.map(\.base), [8])
  expect("the change seen on top of it", queue.waiting.map(\.own), [["b"]])
  expect("a step back closes the sheet", queue.isMoving && queue.isStepping, true)
  queue.read(upTo: 10)
  expect("everything was read", queue.landed, [])
  expect("a change that never left", queue.takeBack(), true)
  queue.add(.redo, sheet: 0, id: "d")
  queue.sending()
  expect("a change that may have arrived", queue.takeBack(), false)

  // How a cell looks until the server has answered.
  queue = DocsSheetQueue()
  queue.add(.edit([]), sheet: 0, preview: .styled(block, DocsSheetStyle(bold: true, fontSize: 20)))
  queue.add(.edit([]), sheet: 0, preview: .typed([block.first: "5"]))
  queue.add(.edit([]), sheet: 0, preview: .styled(block, DocsSheetStyle(bold: false)))
  expect("nothing on its way", queue.preview(of: first, sheet: 0), nil)
  expect("another sheet", queue.preview(of: block.first, sheet: 1), nil)
  expect("the last word counts", queue.preview(of: block.first, sheet: 0), DocsSheetOverlay(
    text: "5", style: DocsSheetStyle(bold: false, fontSize: 20)))
  queue.add(.edit([]), sheet: 0, preview: .cleared(block, "formatting"))
  expect("its look goes", queue.preview(of: block.first, sheet: 0), DocsSheetOverlay(text: "5", isPlain: true))
  queue.add(.edit([]), sheet: 0, preview: .cleared(block, "all"))
  expect("everything goes", queue.preview(of: block.last, sheet: 0), DocsSheetOverlay(text: "", isPlain: true))

  // A refusal has its own words, never the server's.
  let taken = DocsSheetRules.refusal(code: "SPREADSHEET_SHEET_NAME_TAKEN", status: 409)
  expect("a name that is taken", taken, "refused.nameTaken")
  expect("no access", DocsSheetRules.refusal(code: "", status: 403), "refused.access")
  expect("anything else", DocsSheetRules.refusal(code: "NEW", status: 400), "refused.other")
  return failures
}
