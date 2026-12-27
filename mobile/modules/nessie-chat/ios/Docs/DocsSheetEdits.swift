import NessieUI
import SwiftUI
import UIKit

/// Everything a person can do to the cells, the lines and the sheets. Each is one named operation for the
/// server, which knows what it does to formulas. The same commands live in docs/DocsSheetEdits.kt.
extension DocsSheetSession {
  enum Axis: String { case rows, columns }

  // MARK: Typing

  func select(_ range: NessieSheetRange) {
    if draft.pick(range) { return }
    if draft.isEditing { commit(moving: false) }
    selection = range
    presence.moved()
  }

  func edit(_ cell: NessieSheetCell) {
    guard canWrite, !isMoving, !draft.isEditing else { return }
    draft.begin(cell, text: content(of: cell))
    presence.became(editing: true)
  }

  /// Writes what was typed, and goes one cell down as the return key does everywhere.
  func commit(moving: Bool = true) {
    guard draft.isEditing else { return }
    let typed = draft
    cancel()
    if typed.text != content(of: typed.cell) {
      write(
        [["kind": "setCells", "sheet": sheet, "row": typed.cell.row, "column": typed.cell.column,
          "values": [[typed.text]]]],
        preview: .typed([typed.cell: typed.text]))
    }
    if moving, typed.cell.row < rows {
      selection = NessieSheetRange(NessieSheetCell(row: typed.cell.row + 1, column: typed.cell.column))
    }
    presence.moved()
  }

  func cancel() {
    guard draft.isEditing else { return }
    draft = DocsSheetDraft()
    presence.became(editing: false)
  }

  // MARK: Cells

  func apply(_ style: DocsSheetStyle) {
    write(
      [["kind": "style", "sheet": sheet, "range": wire, "style": style.json]],
      preview: .styled(selection, style))
  }

  /// `contents`, `formatting` or `all`.
  func clear(_ what: String) {
    write(
      [["kind": "clear", "sheet": sheet, "range": wire, "what": what]], preview: .cleared(selection, what))
  }

  func decimals(by step: Int) {
    let code = style.numberFormat ?? "general"
    guard let next = DocsSheetRules.decimals(code, by: step) else { return }
    apply(DocsSheetStyle(numberFormat: next))
  }

  // MARK: The clipboard

  /// Puts the values on the clipboard for other apps, and remembers the cells themselves for a paste here.
  func copy(cutting: Bool) async {
    guard let api, let layout else { return }
    let range = DocsSheetRules.copied(
      selection, rows: rows, columns: columns, usedRows: layout.usedRows, usedColumns: layout.usedColumns)
    let wide = min(range.right, range.left + DocsSheetRules.cellLimit - 1)
    let deep = min(range.bottom, range.top + DocsSheetRules.cellLimit / (wide - range.left + 1) - 1)
    let shown = NessieSheetRange(top: range.top, left: range.left, bottom: deep, right: wide)
    do {
      let window = DocsSheetWindow(
        try await api.get(path.window(sheet: sheet, range: shown), forceNetwork: true), fontSize: layout.fontSize)
      let table = (shown.top...shown.bottom).map { row in
        (shown.left...shown.right).map { column in
          window?.cells[NessieSheetCell(row: row, column: column)]?.text ?? ""
        }
      }
      UIPasteboard.general.string = DocsSheetRules.text(from: table)
      DocsSheetClip.held = DocsSheetClip(
        pageID: pageID, sheet: sheet, range: range, isCut: cutting, change: UIPasteboard.general.changeCount)
    } catch {
      refusal = sheetsText("needsConnection")
    }
  }

  func paste() {
    let place = selection.first
    if let clip = DocsSheetClip.held, clip.pageID == pageID, clip.change == UIPasteboard.general.changeCount {
      write([[
        "kind": "copy", "sheet": clip.sheet, "range": DocsSheetRules.json(clip.range), "toSheet": sheet,
        "toRow": place.row, "toColumn": place.column, "cut": clip.isCut
      ]])
      // Cells that were cut are pasted once.
      if clip.isCut { DocsSheetClip.held = nil }
      return
    }
    guard let text = UIPasteboard.general.string, !text.isEmpty else { return }
    let table = DocsSheetRules.table(from: text)
    let width = table.first?.count ?? 0
    guard width > 0 else { return }
    guard table.count * width <= DocsSheetRules.cellLimit else {
      refusal = sheetsText("refused.tooLarge")
      return
    }
    var typed: [NessieSheetCell: String] = [:]
    for (down, row) in table.enumerated() {
      for (across, value) in row.enumerated() {
        typed[NessieSheetCell(row: place.row + down, column: place.column + across)] = value
      }
    }
    write(
      [["kind": "setCells", "sheet": sheet, "row": place.row, "column": place.column, "values": table]],
      preview: .typed(typed))
    selection = NessieSheetRange(
      place, NessieSheetCell(row: place.row + table.count - 1, column: place.column + width - 1))
  }

  // MARK: Rows and columns

  /// The selected rows, or columns: the first one and how many there are.
  func lines(_ axis: Axis) -> (start: Int, count: Int) {
    axis == .rows
      ? (selection.top, selection.bottom - selection.top + 1)
      : (selection.left, selection.right - selection.left + 1)
  }

  func insert(_ axis: Axis, after: Bool) {
    let chosen = lines(axis)
    let start = after ? chosen.start + chosen.count : chosen.start
    structure(["kind": "insertLines", "axis": axis.rawValue, "start": start, "count": chosen.count])
  }

  func delete(_ axis: Axis) {
    let chosen = lines(axis)
    structure(["kind": "deleteLines", "axis": axis.rawValue, "start": chosen.start, "count": chosen.count])
  }

  func move(_ axis: Axis, by delta: Int) {
    let chosen = lines(axis)
    guard chosen.start + delta >= 1 else { return }
    let isMoved = structure([
      "kind": "moveLines", "axis": axis.rawValue, "start": chosen.start, "count": chosen.count, "delta": delta
    ])
    guard isMoved else { return }
    selection = axis == .rows
      ? NessieSheetRange(
        top: selection.top + delta, left: selection.left, bottom: selection.bottom + delta, right: selection.right)
      : NessieSheetRange(
        top: selection.top, left: selection.left + delta, bottom: selection.bottom, right: selection.right + delta)
  }

  func hide(_ axis: Axis, _ hidden: Bool) {
    let chosen = lines(axis)
    write([[
      "kind": "setHidden", "sheet": sheet, "axis": axis.rawValue, "start": chosen.start, "count": chosen.count,
      "hidden": hidden
    ]])
  }

  /// Sizes are the engine's pixels, which the grid draws as points.
  func resize(_ axis: Axis, _ range: ClosedRange<Int>, to size: Double) {
    guard canWrite, !isMoving else { return }
    let size = min(2_000, max(8, size.rounded()))
    layout?.resize(axis, range, to: size)
    write([[
      "kind": "resize", "sheet": sheet, "axis": axis.rawValue, "start": range.lowerBound, "count": range.count,
      "size": size
    ]])
  }

  func freeze(rows: Int, columns: Int) {
    write([
      ["kind": "freeze", "sheet": sheet, "axis": "rows", "count": rows],
      ["kind": "freeze", "sheet": sheet, "axis": "columns", "count": columns]
    ])
  }

  func sort(_ range: NessieSheetRange, keys: [DocsSheetSortKey], hasHeader: Bool) {
    guard let layout else { return }
    let used = DocsSheetRules.used(range, rows: layout.usedRows, columns: layout.usedColumns)
    structure([
      "kind": "sort", "range": DocsSheetRules.json(used), "hasHeader": hasHeader,
      "keys": keys.map { ["column": $0.column, "direction": $0.isDescending ? "desc" : "asc"] }
    ])
  }

  // MARK: Sheets

  func addSheet() {
    // It is made at the end, and a person who makes a sheet wants to be in it.
    if structure(["kind": "addSheet"], onSheet: false) { opening = layout?.tabs.count }
  }

  func duplicate(_ tab: DocsSheetTab) { structure(["kind": "duplicateSheet", "sheet": tab.index]) }
  func delete(_ tab: DocsSheetTab) { structure(["kind": "deleteSheet", "sheet": tab.index]) }
  func rename(_ tab: DocsSheetTab, to name: String) {
    structure(["kind": "renameSheet", "sheet": tab.index, "name": name])
  }
  func move(_ tab: DocsSheetTab, by step: Int) {
    structure(["kind": "moveSheet", "sheet": tab.index, "to": tab.index + step])
  }
  func hide(_ tab: DocsSheetTab, _ hidden: Bool) {
    write([["kind": "setSheetHidden", "sheet": tab.index, "hidden": hidden]])
  }
  func color(_ tab: DocsSheetTab, _ color: String) {
    let value: Any = color.isEmpty ? NSNull() as Any : color
    write([["kind": "setSheetColor", "sheet": tab.index, "color": value]])
  }

  // MARK: Undo

  func undo() {
    // Offline, the newest change may never have left: then it is simply not sent.
    if isOffline, queue.takeBack() { return }
    step(.undo)
  }

  func redo() { step(.redo) }

  private func step(_ kind: DocsSheetWrite.Kind) {
    guard canWrite, !isWorking, !queue.isMoving || queue.isStepping else { return }
    guard !isOffline else {
      refusal = sheetsText("needsConnection")
      return
    }
    cancel()
    // What it brings back may be rows, so nothing is typed until it has been read.
    queue.add(kind, sheet: sheet, moves: true)
    send()
  }

  // MARK: Writing

  private var wire: [String: Any] {
    DocsSheetRules.json(DocsSheetRules.wire(selection, rows: rows, columns: columns))
  }

  func write(_ operations: [[String: Any]], preview: DocsSheetPreview? = nil) {
    guard canWrite, !isMoving else { return }
    refusal = nil
    queue.add(.edit(operations), sheet: sheet, preview: preview)
    send()
  }

  /// A change after which a cell may have another name. It travels alone, and only with a connection: whatever
  /// was typed on top of it could not be placed until it has landed. False when it was not made.
  @discardableResult private func structure(_ operation: [String: Any], onSheet: Bool = true) -> Bool {
    guard canWrite, !isMoving else { return false }
    guard !isOffline else {
      refusal = sheetsText("needsConnection")
      return false
    }
    // What is being typed belongs to the sheet as it is now.
    commit(moving: false)
    refusal = nil
    var operation = operation
    if onSheet, operation["sheet"] == nil { operation["sheet"] = sheet }
    queue.add(.edit([operation]), sheet: sheet, moves: true)
    send()
    return true
  }
}

/// Cells copied in this app, so that a paste brings their formulas and their look and not only their text.
@MainActor struct DocsSheetClip {
  static var held: DocsSheetClip?

  let pageID: String
  let sheet: Int
  let range: NessieSheetRange
  let isCut: Bool
  /// The clipboard as it was left. Another number means something else was copied since.
  let change: Int
}

struct DocsSheetSortKey: Identifiable, Equatable {
  let id = UUID()
  var column: Int
  var isDescending = false
}
