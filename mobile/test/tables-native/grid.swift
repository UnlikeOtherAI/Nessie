import Foundation

// The grid of a table: what a paste changes and adds, what a saved and a refused change leave on the
// screen, and how wide and in what order the columns stand. The same is checked for Android in
// TableGridLogicTest.kt.

private func row(_ id: String, _ version: Int, _ values: [String: TableCellValue]) -> TableRow {
  TableRow(id: id, version: version, values: values)
}

private func pasted(_ column: TableColumn, _ text: String, _ locale: Locale) -> TableCellInput {
  tablePastedInput(column.style, text, locale: locale, yes: "Ano", noWord: "Ne")
}

func checkGrid(_ columns: [TableColumn], english: Locale, czech: Locale) {
  checkClipboard()
  checkPastedCells(columns, english: english, czech: czech)
  checkPaste(columns, english: english)
  checkLiveEdit()
  checkOverlay()
  checkShape(columns)
  checkRowDeletion()
  checkExportView()
  checkExportSelection()
}

private func checkExportSelection() {
  let parts = TableQueryParts(order: [TableOrder(field: "name", direction: "desc")], hidden: ["email"])
  let view = TableExportView(tableKey: "venues", parts: parts, search: "", liveKeys: ["name", "email"])
  func document(_ ids: [String]) -> TableQueryDocument? {
    TableExportTarget.ids(ids).document(tableKey: view.tableKey, showing: view.query)
  }
  let ids = (0..<1601).map { "r-\($0)" }
  guard case .records(let rows)? = document(ids), case .any(let groups)? = rows.filter else {
    check(false, "large selection lost its filter")
    return
  }
  check(rows.order == parts.order && rows.select == ["name"], "selected rows retain visible columns and sort")
  check(rows.filter?.conditionCount == 17 && groups.last == tableRowIdSets(["r-1600"]), "final ID is present")
  check(tableRowIdSets([]) == nil && tableRowIdSets((0..<6001).map { String($0) }) == nil, "condition limit")
  let prefix = String(repeating: "é", count: 16)
  check(document((0..<1000).map { "\(prefix)-\($0)" }) == nil, "query size counts UTF-8 bytes")
}

private func checkExportView() {
  let parts = TableQueryParts(search: "Earlier")
  let view = TableExportView(tableKey: "venues", parts: parts, search: " Gull ", liveKeys: ["name", "email"])
  check(view.parts.offersViewExport && view.query.search == "Gull", "export captures the text before debounce")
  let cleared = TableExportView(tableKey: "venues", parts: view.parts, search: "", liveKeys: ["name", "email"])
  check(!cleared.parts.offersViewExport && cleared.query.search == nil, "clearing the field retires the old search")
}

func checkSavedTableView(_ view: TableView) {
  let opened = TableViewSource(view)
  let layout = TableViewLayout(hiddenColumns: view.layout.hiddenColumns, widths: ["name": 180], footer: [:])
  func revised(_ query: TableQueryDocument, _ layout: TableViewLayout) -> TableView {
    TableView(
      id: view.id, tableId: view.tableId, name: "Scout list", query: query, layout: layout,
      position: view.position, createdAt: view.createdAt, createdBy: view.createdBy,
      updatedAt: "later", updatedBy: view.updatedBy, dropped: view.dropped)
  }
  check(TableViewSource(revised(view.query, layout)) == opened, "rename, widths and footer preserve a draft")
  check(TableViewSource(revised(view.query, .plain)) != opened, "a column visibility change opens the new layout")
  let query = tableViewQuery(tableKey: "venues", parts: opened.parts, search: " Gull ")
  check(query.search == "Gull" && query.filter == view.query.filter, "save keeps the search and filter")
  check(TableViewSource(revised(query, layout)) != opened, "a changed saved search replaces a draft")
  if case .records(let rows) = query { check(rows.select == nil, "visibility belongs to the layout only") }
}

private func checkRowDeletion() {
  let first = TableQueryParts(search: "Gull")
  let second = TableQueryParts(search: "Bay")
  func target(
    _ parts: TableQueryParts, _ selection: TableRowSelection?, view: String? = nil,
    shown: TableQueryParts? = nil, search: String? = nil
  ) -> TableRowDeletion? {
    TableRowDeletion(
      viewID: view, parts: parts, shown: shown ?? parts, search: search ?? parts.search,
      selection: selection, total: 75)
  }
  let pending = target(first, .all)
  check(pending?.count == 75, "confirm all results of the current query")
  check(target(first, .all, search: "Bay") == nil, "a pending search blocks deletion")
  check(target(second, nil, shown: first) == nil, "the last result cannot authorise a menu delete")
  check(target(first, .all, view: "another") != pending, "a different view needs confirmation")
  check(target(second, .all) != pending, "two searches with 75 matches need separate confirmations")
  check(target(first, nil) != pending, "clearing the ticks cannot turn a confirmation into a menu delete")
  check(target(first, .ids(["r1"])) != target(first, .ids(["r2"])), "the same count can name other rows")
  check(target(.empty, nil) == nil, "All rows needs a selection")
  check(target(.empty, .ids(["r1"]))?.count == 1, "a tick names a single row on All rows")
}

private func checkClipboard() {
  check(
    tableClipboardBlock("a\tb\r\n\"c \"\"d\"\"\te\"\tf\n") == [["a", "b"], ["c \"d\"\te", "f"]],
    "a block splits at tabs and lines, and a quoted cell keeps both")
  check(tableClipboardBlock("\"two\nlines\"") == [["two\nlines"]], "a quoted cell of two lines")
  check(tableClipboardBlock("a\n\nb") == [["a"], [""], ["b"]], "an empty line is a row")
  check(tableClipboardBlock("").isEmpty, "an empty clipboard has no rows")
  let block = [["plain", "with \"quotes\""], ["two\nlines", ""]]
  check(tableClipboardBlock(tableClipboardText(block)) == block, "a copied block pastes back as it was")
}

private func checkPastedCells(_ columns: [TableColumn], english: Locale, czech: Locale) {
  let named = Dictionary(columns.map { ($0.key, $0) }) { first, _ in first }
  guard let spend = named["spend"], let done = named["done"], let city = named["city"], let name = named["name"]
  else { return check(false, "the columns of the fixture") }
  check(pasted(spend, "£1,234.50", english) == .value(.string("1234.50")), "a pasted figure drops its unit and groups")
  check(pasted(spend, "1234,5", czech) == .value(.string("1234.5")), "a pasted figure in the reader's marks")
  check(pasted(spend, "a lot", english) == .refused("invalid_value"), "words are no figure")
  check(pasted(done, "ANO", czech) == .value(.flag(true)), "Yes in the reader's language")
  check(pasted(done, "0", czech) == .value(.flag(false)), "0 is No")
  check(pasted(done, "perhaps", english) == .refused("invalid_value"), "neither yes nor no")
  check(pasted(city, "york", english) == .value(.string("york")), "a choice by its code")
  check(pasted(city, " PRAGUE ", english) == .value(.string("prague")), "a choice by its label, in any capitals")
  check(pasted(city, "Paris", english) == .refused("unknown_choice"), "a choice the column does not have")
  check(pasted(name, "  ", english) == .value(.null), "blank is an empty cell")
  check(tableWrittenDay("17/11/2026", locale: english) == "2026-11-17", "a day as the British write it")
  check(tableWrittenDay("11/17/26", locale: Locale(identifier: "en_US")) == "2026-11-17", "a day as Americans write it")
  check(tableWrittenDay("17. 11. 2026", locale: czech) == "2026-11-17", "a day as Czechs write it")
  check(tableWrittenDay("2026-11-17", locale: czech) == "2026-11-17", "a day as a copy writes it")
  check(tableWrittenDay("31/02/2026", locale: english) == nil, "a day that is not one")
  let prague = TimeZone(identifier: "Europe/Prague") ?? .current
  check(
    tableWrittenInstant("17/11/2026 09:30", locale: english, zone: prague) == "2026-11-17T08:30:00Z",
    "a time where the reader is, kept in UTC")
  check(tableWrittenInstant("2026-11-17T08:30:00Z", locale: english) == "2026-11-17T08:30:00Z", "a time as copied")
  check(tableWrittenInstant("17/11/2026 25:00", locale: english) == nil, "an hour that is not one")
  check(
    tableCopyText(city.style, .string("york"), yes: "Yes", noWord: "No") == "York", "a choice is copied by its label")
  check(tableCopyText(done.style, .null, yes: "Yes", noWord: "No").isEmpty, "an empty cell is copied empty")
}

private func checkPaste(_ columns: [TableColumn], english: Locale) {
  let rows = [
    row("r1", 3, ["name": .string("A"), "spend": .string("1")]), row("r2", 5, ["name": .string("B")])
  ]
  func plan(_ text: String, _ target: TablePasteTarget) -> TablePastePlan {
    tablePastePlan(tableClipboardBlock(text), over: target, rows: rows, columns: columns) {
      tablePastedInput($0, $1, locale: english, yes: "Yes", noWord: "No")
    }
  }
  // The columns are name, email, spend, done, city.
  let two = plan("C\tc@example.com\tlots\nD\td@example.com\t4", TablePasteTarget(top: 0, left: 0))
  check(two.updates.map(\.row.id) == ["r1", "r2"] && two.inserts.isEmpty, "a block lands on the rows there are")
  check(
    two.updates.first?.values == ["name": .string("C"), "email": .string("c@example.com")] && two.skipped == 1,
    "a value that does not fit is left as it was and counted")
  let longer = plan("X\nY\nZ\n\nW", TablePasteTarget(top: 1, left: 0, room: 10))
  check(longer.updates.map(\.row.id) == ["r2"], "the first line lands on the last row")
  check(
    longer.inserts == [["name": .string("Y")], ["name": .string("Z")], ["name": .string("W")]],
    "lines past the last row are new rows, and an empty line is none")
  let full = plan("X\nY\nZ", TablePasteTarget(top: 1, left: 0, room: 1))
  check(full.inserts.count == 1 && full.leftOut == 1, "a table with room for one row takes one")
  let filled = plan("York", TablePasteTarget(top: 0, left: 4, rows: 2, columns: 1))
  check(
    filled.updates.map(\.values) == [["city": .string("york")], ["city": .string("york")]],
    "one value fills every selected cell")
  let cleared = plan("a", TablePasteTarget(top: 0, left: 5))
  check(cleared == TablePastePlan(), "what falls past the last column changes nothing")
  let empty = tablePastePlan(
    [[""]], over: TablePasteTarget(top: 0, left: 0, rows: 1, columns: 3), rows: rows, columns: columns
  ) { tablePastedInput($0, $1, locale: english, yes: "Yes", noWord: "No") }
  check(
    empty.updates.first?.values == ["name": .null, "email": .null, "spend": .null],
    "clearing empties every selected cell")
}

private func checkLiveEdit() {
  let old = row("r1", 3, ["name": .string("Old")])
  let latest = row("r1", 4, ["name": .string("Theirs")])
  func base(_ name: String, on current: TableRow) -> TableRow? {
    tableEditBase(old, latest: current, key: "name", value: .string(name))
  }
  check(base("Mine", on: latest) == old, "a real edit still names the version it started on")
  check(base("Old", on: latest) == nil, "leaving a field alone keeps a live update")
  check(base("Theirs", on: latest) == nil, "no write when the latest read already has the new value")
  check(base("Mine", on: row("r2", 1, [:])) == nil, "another row never inherits the edit")
}

private func checkOverlay() {
  let read = [row("r1", 3, ["name": .string("Old")]), row("r2", 1, ["name": .string("Other")])]
  var overlay = TableCellOverlay()
  overlay.put("r1", "name", .string("New"), change: 1)
  check(overlay.applied(to: read).first?.values["name"] == .string("New"), "a change shows at once")
  check(overlay.applied(to: read).last == read.last, "the other rows are as they were read")
  overlay.drop("r1", "name", change: 1)
  check(overlay.applied(to: read) == read && overlay.isEmpty, "a refused change shows the old value again")

  overlay.put("r1", "name", .string("First"), change: 2)
  overlay.put("r1", "name", .string("Second"), change: 3)
  overlay.drop("r1", "name", change: 2)
  check(overlay.applied(to: read).first?.values["name"] == .string("Second"), "a refusal leaves a later change alone")
  overlay.saved("r1", "name", change: 3, version: 4)
  check(overlay.applied(to: read).first?.version == 4, "the next save names the version this one answered with")
  check(!overlay.isWaiting("r1", "name"), "a saved change waits for nothing")
  overlay.prune(read)
  check(
    overlay.applied(to: read).first?.values["name"] == .string("Second"),
    "an older read does not bring the old value back")
  overlay.prune([row("r1", 4, ["name": .string("Second")])])
  check(overlay.isEmpty, "a read that has caught up takes over")

  overlay.put("r1", "name", .string("Mine"), change: 5)
  overlay.yield("r1", "name", change: 5, to: row("r1", 7, ["name": .string("Theirs")]))
  let shown = overlay.applied(to: read).first
  check(shown?.values["name"] == .string("Theirs") && shown?.version == 7, "someone else's change shows theirs")
}

private func checkShape(_ columns: [TableColumn]) {
  let before = ["a", "b", "c", "d"]
  func start(_ after: [String]) -> Int? {
    TableGridShape.spanStart(2, 4, from: before, to: after, id: \.self)
  }
  check(start(["b", "c", "d"]) == 1, "an intact selection follows the rows that moved")
  check(start(["a", "b", "other", "d"]) == nil, "a changed middle row clears the selection")
  check(start(["a", "b", "c"]) == nil, "a missing row never hands a paste to its neighbour")
  check(start(["a", "c", "b", "d"]) == nil, "a reordered block loses its selection")
  check(TableGridShape.firstWidth(.boolean, name: "Done") == 108, "a column is wide enough for its name")
  check(TableGridShape.firstWidth(.text, name: "Name") == 200, "and at least as wide as its type needs")
  check(TableGridShape.firstWidth(.text, name: String(repeating: "n", count: 90)) == 320, "a long name stops at 320")
  check(TableGridShape.width(12, .text, name: "Name") == 60, "a column is never narrower than 60")
  let order = ["a", "b", "c", "d"]
  check(TableGridShape.moved(order, "a", onto: "c") == ["b", "c", "a", "d"], "moved right past a hidden one")
  check(TableGridShape.moved(order, "d", onto: "b") == ["a", "d", "b", "c"], "moved left past a hidden one")
  check(TableGridShape.moved(order, "a", onto: "gone") == order, "a column that is gone moves nothing")
  check(
    TableGridShape.inserted(order + ["new"], "new", beside: "b", after: false) == ["a", "new", "b", "c", "d"],
    "a column inserted to the left")
  check(
    TableGridShape.inserted(order + ["new"], "new", beside: "b", after: true) == ["a", "b", "new", "c", "d"],
    "a column inserted to the right")
  let read = [row("r1", 1, [:])]
  check(
    TableGridShape.rows(read, added: [row("r1", 1, [:]), row("r2", 1, [:])]).map(\.id) == ["r1", "r2"],
    "a row added here shows until a read brings it, and then once")
  check(TableGridShape.address(.url, .string("example.com"))?.absoluteString == "https://example.com", "a bare domain")
  check(TableGridShape.address(.url, .string("javascript:alert(1)")) == nil, "a link opens nothing but the web")
  check(TableGridShape.address(.email, .string("a@b.cz"))?.absoluteString == "mailto:a@b.cz", "an email address")
  check(TableGridShape.address(.text, .string("example.com")) == nil, "words lead nowhere")
}
