import NessieUI
import SwiftUI

/// What a table's grid holds between reads: the rows with this device's changes over them, which cells
/// are selected, the one being edited, and what copy and paste do (`useGridController.ts` on the web).
/// A cell closes at once and its save goes out behind it; a value the server refuses goes back to what
/// it was and opens that cell again with the reason. The same screen lives in tables/TableGridModel.kt.
@MainActor
final class TableGridModel: ObservableObject {
  /// The cell being edited. It is known by its row and column, so rows that move under it do not matter.
  struct Editing: Equatable {
    let row: TableRow
    /// Where the row stood, for when it leaves the list while it is being edited.
    let index: Int
    let column: TableColumn
    var text: String
    var error: String?

    /// The keyboard is up for this one.
    var isTyping: Bool { !column.type.isTime && column.type != .choice }
  }

  @Published private(set) var rows: [TableRow] = []
  @Published private(set) var selection: NessieSheetRange?
  @Published private(set) var editing: Editing?
  @Published private(set) var overlay = TableCellOverlay()

  private var loaded: [TableRow] = []
  private var previousColumns: [TableColumn] = []
  /// Rows made here that no read has brought yet.
  private var added: [TableRow] = []
  private var changes = 0
  /// The last row on the screen, counted from 1.
  private var deepest = 0

  private weak var page: TablePageModel?
  private var client: TablesClient?
  private var tableID = ""
  private var writes: TableRowWrites?
  private var say: (NessieToast) -> Void = { _ in }

  var canEdit: Bool { page?.detail?.access.canEdit == true && page?.detail?.table.deletedAt == nil }
  private var columns: [TableColumn] { page?.shownColumns ?? [] }
  private var tableKey: String? { page?.detail?.table.key }

  func join(_ page: TablePageModel, client: TablesClient, tableID: String, say: @escaping (NessieToast) -> Void) {
    self.say = say
    guard self.page == nil else { return }
    self.page = page
    self.client = client
    self.tableID = tableID
    writes = TableRowWrites(client: client, tableID: tableID) { [weak page] in
      guard let page else { return }
      client.api.noteMutation()
      await page.load(client, tableID: tableID, view: page.viewID)
      await page.run(client, tableID: tableID)
    }
  }

  // MARK: The rows

  /// The rows were read: they take over from the changes and the added rows they carry.
  func read(_ next: [TableRow]) {
    loaded = next
    overlay.prune(next)
    if !added.isEmpty {
      let known = Set(next.map(\.id))
      added.removeAll { known.contains($0.id) }
    }
    compose()
    loadAhead()
  }

  /// Other rows are asked for: what was selected or added under the old question goes with it.
  func startOver() {
    if !commit(moving: false) { cancel() }
    added = []
    selection = nil
    compose()
  }

  /// Rows deleted here go at once.
  func forget(_ ids: [String]) {
    let gone = Set(ids)
    added.removeAll { gone.contains($0.id) }
    compose()
  }

  private func compose() {
    let before = rows
    var next = overlay.applied(to: TableGridShape.rows(loaded, added: added))
    // The row being edited stays until its editor closes, whatever became of it meanwhile.
    if let editing, !next.contains(where: { $0.id == editing.row.id }) {
      next.insert(editing.row, at: min(editing.index, next.count))
    }
    rows = next
    follow(before)
  }

  /// Follow an intact block. A missing row or column must never hand Delete or Paste to a neighbour.
  private func follow(_ before: [TableRow]) {
    let oldColumns = previousColumns
    previousColumns = columns
    guard let range = selection else { return }
    guard let top = TableGridShape.spanStart(range.top, range.bottom, from: before, to: rows, id: \.id),
      let left = TableGridShape.spanStart(range.left, range.right, from: oldColumns, to: previousColumns, id: \.id)
    else {
      selection = nil
      return
    }
    let next = NessieSheetRange(
      top: top, left: left, bottom: top + range.bottom - range.top, right: left + range.right - range.left)
    if next != range { selection = next }
  }

  /// The grid shows these cells: the next page is read before its rows are needed.
  func show(_ ranges: [NessieSheetRange]) {
    deepest = ranges.map(\.bottom).max() ?? 0
    loadAhead()
  }

  private func loadAhead() {
    guard let page, let client, page.paging == .more, !page.rowsLoading,
      deepest + TableGridShape.ahead >= rows.count
    else { return }
    Task { await page.more(client, tableID: tableID) }
  }

  // MARK: Selecting and editing

  func at(_ cell: NessieSheetCell) -> (row: TableRow, column: TableColumn)? {
    let columns = columns
    guard rows.indices.contains(cell.row - 1), columns.indices.contains(cell.column - 1) else { return nil }
    return (rows[cell.row - 1], columns[cell.column - 1])
  }

  /// Leaving a cell saves it. One that cannot be saved stays open, and the selection with it.
  func select(_ range: NessieSheetRange) {
    guard commit(moving: false) else { return }
    selection = range
  }

  func edit(_ cell: NessieSheetCell) {
    guard canEdit, editing == nil, let place = at(cell) else { return }
    if place.column.type == .boolean {
      let isOn = place.row.values[place.column.key]?.isOn == true
      save(place.row, place.column, .flag(!isOn), typed: nil)
      return
    }
    let value = place.row.values[place.column.key] ?? .null
    open(place.row, place.column, text: tableEditText(place.column.style, value, locale: chatLocale()), error: nil)
  }

  private func open(_ row: TableRow, _ column: TableColumn, text: String, error: String?) {
    guard let index = rows.firstIndex(where: { $0.id == row.id }),
      let place = columns.firstIndex(where: { $0.id == column.id })
    else { return }
    editing = Editing(row: row, index: index, column: column, text: text, error: error)
    selection = NessieSheetRange(NessieSheetCell(row: index + 1, column: place + 1))
  }

  /// The cell the editor lies over, wherever its row and column are now.
  var editedCell: NessieSheetCell? {
    guard let editing, let row = rows.firstIndex(where: { $0.id == editing.row.id }),
      let column = columns.firstIndex(where: { $0.id == editing.column.id })
    else { return nil }
    return NessieSheetCell(row: row + 1, column: column + 1)
  }

  func type(_ text: String) {
    editing?.text = text
    editing?.error = nil
  }

  func cancel() {
    guard editing != nil else { return }
    editing = nil
    compose()
  }

  /// Saves the open editor. False when it stays open, with the reason under it. Return goes one cell down.
  @discardableResult
  func commit(moving: Bool) -> Bool {
    guard let open = editing else { return true }
    let cell = editedCell
    switch tableCellInput(open.column.style, open.text, locale: chatLocale()) {
    case .refused(let code):
      editing?.error = tablesValueRefusal(code, style: open.column.style)
      return false
    case .value(let value):
      let row = rows.first { $0.id == open.row.id } ?? open.row
      editing = nil
      if let base = tableEditBase(open.row, latest: row, key: open.column.key, value: value) {
        save(base, open.column, value, typed: open.text)
      } else {
        compose()
      }
      if moving, let cell, cell.row < rows.count {
        selection = NessieSheetRange(NessieSheetCell(row: cell.row + 1, column: cell.column))
      }
      return true
    }
  }

  // MARK: Saving

  /// Draws a cell's new value now and saves it behind. `typed` is what its editor held, to open it
  /// again with; a box that was ticked has no editor.
  private func save(_ row: TableRow, _ column: TableColumn, _ value: TableCellValue, typed: String?) {
    guard let writes, let tableKey else { return }
    changes += 1
    let change = changes
    overlay.put(row.id, column.key, value, change: change)
    compose()
    writes.inTurn { [self] in
      switch await writes.change(row, column, value, table: tableKey) {
      case .saved(let version):
        overlay.saved(row.id, column.key, change: change, version: version)
        compose()
      case .theirs(let current, let actor):
        overlay.yield(row.id, column.key, change: change, to: current)
        compose()
        tell(of: actor) { [weak self] in self?.save(current, column, value, typed: typed) }
      case .refused(let sentence):
        overlay.drop(row.id, column.key, change: change)
        compose()
        reopen(row, column, typed: typed, sentence)
      }
    }
  }

  private func tell(of actor: TableActor?, useMine: @escaping () -> Void) {
    let sentence = actor.map { tablesText("query.conflict.named", ["name": tablesActorName($0)]) }
      ?? tablesText("conflict.title")
    say(NessieToast(sentence, actionTitle: tablesText("conflict.useMine"), action: useMine))
  }

  /// A refused value: its cell opens again with what was typed and why, unless another one is being edited.
  private func reopen(_ row: TableRow, _ column: TableColumn, typed: String?, _ sentence: String) {
    let isShown = rows.contains { $0.id == row.id } && columns.contains { $0.id == column.id }
    guard let typed, editing == nil, isShown else {
      say(NessieToast(sentence))
      return
    }
    open(row, column, text: typed, error: sentence)
  }

  /// A new empty row at the end; the first cell opens to be filled in.
  func addRow() {
    guard let writes, let tableKey, commit(moving: false) else { return }
    writes.inTurn { [self] in
      let answer = await writes.add([[:]], table: tableKey)
      guard let row = answer.made.first else {
        say(NessieToast(answer.failure ?? tablesText("save.noAnswer")))
        return
      }
      added.append(row)
      compose()
      guard editing == nil else { return }
      let first = NessieSheetCell(row: rows.count, column: 1)
      selection = NessieSheetRange(first)
      if columns.first?.type != .boolean { edit(first) }
    }
  }

  // MARK: The clipboard

  /// The selected cells as text, the way a spreadsheet reads them.
  func copied() -> String {
    guard let selection else { return "" }
    let words = tablesYesNo
    return tableClipboardText((selection.top...selection.bottom).map { row in
      (selection.left...selection.right).map { column in
        at(NessieSheetCell(row: row, column: column)).map {
          tableCopyText($0.column.style, $0.row.values[$0.column.key] ?? .null, yes: words.yes, noWord: words.no)
        } ?? ""
      }
    })
  }

  /// Empties every selected cell, in one write.
  func clear() {
    guard canEdit, editing == nil, let selection else { return }
    lay([[""]], over: selection, room: 0)
  }

  /// Pastes a block from the first selected cell on. Rows that are not read yet are read first, so what
  /// lands on them changes them; only past the last one are rows added.
  func paste(_ text: String) async {
    let block = tableClipboardBlock(text)
    guard canEdit, editing == nil, let selection, let page, let client, !block.isEmpty,
      let first = at(selection.first)
    else { return }
    func place() -> Int? { rows.firstIndex { $0.id == first.row.id }.map { $0 + 1 } }
    while let top = place(), top - 1 + block.count > rows.count, page.cursor != nil {
      if page.rowsLoading || page.paging == .loading {
        do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
      } else if page.paging == .more {
        await page.more(client, tableID: tableID)
        read(page.rows)
      } else {
        say(NessieToast(tablesText("refusals.generic")))
        return
      }
    }
    guard canEdit, editing == nil, let range = self.selection, let current = at(range.first), let detail = page.detail,
      current.row.id == first.row.id, current.column.id == first.column.id,
      range.bottom - range.top == selection.bottom - selection.top,
      range.right - range.left == selection.right - selection.left else { return }
    lay(block, over: range, room: max(0, detail.limits.maxRows - detail.table.rowCount))
  }

  /// Puts a block over the cells and saves it, telling once how many values did not fit.
  private func lay(_ block: [[String]], over range: NessieSheetRange, room: Int) {
    guard let writes, let tableKey else { return }
    let words = tablesYesNo
    let locale = chatLocale()
    let target = TablePasteTarget(
      top: range.top - 1, left: range.left - 1, rows: range.bottom - range.top + 1,
      columns: range.right - range.left + 1, room: room)
    let plan = tablePastePlan(block, over: target, rows: rows, columns: columns) {
      tablePastedInput($0, $1, locale: locale, yes: words.yes, noWord: words.no)
    }
    changes += 1
    let change = changes
    for update in plan.updates {
      for (key, value) in update.values { overlay.put(update.row.id, key, value, change: change) }
    }
    compose()
    mark(block, from: range.first)
    writes.inTurn { [self] in
      let changed = await writes.change(plan.updates, table: tableKey)
      for update in plan.updates {
        for key in update.values.keys {
          if let version = changed.accepted[update.row.id] {
            overlay.saved(update.row.id, key, change: change, version: version)
          } else {
            overlay.drop(update.row.id, key, change: change)
          }
        }
      }
      var made = TableRowWrites.BlockAnswer()
      if changed.failure == nil { made = await writes.add(plan.inserts, table: tableKey) }
      added += made.made
      compose()
      mark(block, from: range.first)
      report(
        failure: changed.failure ?? made.failure, left: plan.skipped + changed.refused + made.refused,
        isFull: plan.leftOut > 0)
    }
  }

  /// Selects what a block landed on, unless the person has gone on to something else.
  private func mark(_ block: [[String]], from first: NessieSheetCell) {
    let width = block.map(\.count).max() ?? 0
    guard editing == nil, selection?.first == first, block.count > 1 || width > 1 else { return }
    selection = NessieSheetRange(
      top: first.row, left: first.column, bottom: min(first.row + block.count - 1, rows.count),
      right: min(first.column + width - 1, columns.count))
  }

  private func report(failure: String?, left: Int, isFull: Bool) {
    if let failure {
      say(NessieToast(failure))
    } else if isFull, let limit = page?.detail?.limits.maxRows {
      say(NessieToast(tablesText("states.full", ["formatted": tableCount(limit)])))
    } else if left > 0 {
      say(NessieToast(tablesCount("paste.skipped", left, ["formatted": tableCount(left)])))
    }
  }
}
