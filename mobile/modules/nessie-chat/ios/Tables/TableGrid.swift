import NessieUI
import SwiftUI

/// A table as a grid: named columns with the first one fixed, a line of totals, cells changed in place
/// (`TableGrid.tsx` on the web). The same screen lives in tables/TableGrid.kt.
struct TableGrid: View {
  @ObservedObject var model: TablePageModel
  @ObservedObject var grid: TableGridModel
  @ObservedObject var layout: TableLayoutModel
  let client: TablesClient
  let tableID: String
  /// The cells someone else just changed.
  let lit: [String: Set<String>]
  /// The rows picked; nil while nothing is being picked.
  @Binding var selection: TableRowSelection?
  /// A column's name was pressed, or what stands under it.
  let heading: (TableColumn, CGRect) -> Void
  let footing: (TableColumn, CGRect) -> Void
  let failed: (String) -> Void

  @FocusState private var typing: Bool
  @Environment(\.openURL) private var openURL

  var body: some View {
    let columns = model.shownColumns
    NessieSheetGrid(
      rows: NessieSheetAxis(count: grid.rows.count, standard: NessieSize.touchTarget),
      columns: axis(columns), labels: DocsSheetWords.labels, selection: grid.selection, records: records(columns),
      editor: editor,
      onSelect: { grid.select($0) }, onEdit: { grid.canEdit ? grid.edit($0) : follow($0) },
      onResize: { range, width in
        guard columns.indices.contains(range.lowerBound - 1) else { return }
        keep(columns[range.lowerBound - 1], width)
      },
      // The grid says what it shows while it is being laid out, which is no time to change what it draws.
      onShow: { shown in Task { grid.show(shown) } },
      value: { cell in
        guard columns.indices.contains(cell.column - 1), grid.rows.indices.contains(cell.row - 1) else { return nil }
        let column = columns[cell.column - 1]
        let row = grid.rows[cell.row - 1]
        return tableGridCell(
          column, row.values[column.key] ?? .null, isMarked: lit[row.id]?.contains(column.key) == true,
          isPending: grid.overlay.isWaiting(row.id, column.key))
      })
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .accessibilityLabel(tablesText("grid.label", ["name": model.detail?.table.name ?? ""]))
      // The grid closes, or the page does: leaving a cell saves it here too.
      .onDisappear { if !grid.commit(moving: false) { grid.cancel() } }
      .task(id: layout.readKey(model)) { await layout.read(model, client: client, tableID: tableID) }
  }

  /// Someone who may only read has nothing to edit: a second tap on a link opens it.
  private func follow(_ cell: NessieSheetCell) {
    guard let place = grid.at(cell),
      let url = TableGridShape.address(place.column.type, place.row.values[place.column.key] ?? .null)
    else { return }
    openURL(url)
  }

  private func axis(_ columns: [TableColumn]) -> NessieSheetAxis {
    NessieSheetAxis(
      count: columns.count, standard: NessieSize.touchTarget * 3,
      runs: columns.enumerated().map { index, column in
        .init(start: index + 1, end: index + 1, size: CGFloat(layout.width(column, model)))
      },
      frozen: 1)
  }

  private func keep(_ column: TableColumn, _ width: CGFloat) {
    Task {
      let refusal = await layout.resize(
        column.key, to: Double(width), page: model, client: client, tableID: tableID)
      if let refusal { failed(refusal) }
    }
  }

  // MARK: Names, ticks and totals

  private func records(_ columns: [TableColumn]) -> NessieSheetRecords {
    let totals = Dictionary(layout.totals(model).map { ($0.field.key, $0) }) { first, _ in first }
    return NessieSheetRecords(
      headings: columns.map { column in
        let sort = model.parts.order.first { $0.field == column.key }?.direction
        return .init(column.name, icon: column.type.icon, mark: sort.map { $0 == "desc" ? .arrowDown : .arrowUp })
      },
      labels: .init(
        tick: sheetsText("grid.row"), tickAll: tablesText("selection.all"), footing: tablesText("footer.addTotal")),
      footings: columns.map { column in
        guard let total = totals[column.key] else { return .init() }
        return .init(TableLayoutModel.choiceName(column.type, total.summary), text: layout.text(total))
      },
      widths: CGFloat(TableGridShape.widths.lowerBound)...CGFloat(TableGridShape.widths.upperBound), ticks: ticks,
      isTicked: { row in
        grid.rows.indices.contains(row - 1) && selection?.contains(grid.rows[row - 1].id) == true
      },
      onHeading: { column, place in
        guard columns.indices.contains(column - 1), grid.commit(moving: false) else { return }
        heading(columns[column - 1], place)
      },
      onTick: grid.canEdit ? { tick($0) } : nil,
      onFooting: { column, place in
        guard columns.indices.contains(column - 1), grid.commit(moving: false) else { return }
        footing(columns[column - 1], place)
      })
  }

  private var ticks: NessieSheetRecords.Ticks {
    guard let selection else { return .none }
    let total = model.total ?? grid.rows.count
    let count = selection.count(matching: total)
    return count == 0 ? .none : count >= total ? .all : .some
  }

  private func tick(_ row: Int?) {
    guard grid.commit(moving: false) else { return }
    guard let row else {
      selection = selection == nil ? .all : nil
      return
    }
    guard grid.rows.indices.contains(row - 1) else { return }
    var next = selection ?? .ids([])
    next.toggle(grid.rows[row - 1].id, loaded: grid.rows.map(\.id))
    selection = next == .ids([]) ? nil : next
  }

  // MARK: The cell being edited

  private var editor: NessieSheetEditor? {
    guard let editing = grid.editing, let cell = grid.editedCell else { return nil }
    return NessieSheetEditor(cell: cell, error: editing.error) {
      TableGridField(grid: grid, column: editing.column)
        .focused($typing)
        .onAppear { typing = editing.isTyping }
    }
  }
}

/// The field over the cell being edited. Return saves it and goes one cell down; a choice is saved the
/// moment it is made.
private struct TableGridField: View {
  @Environment(\.nessiePalette) private var palette
  @ObservedObject var grid: TableGridModel
  let column: TableColumn

  var body: some View {
    let text = Binding(get: { grid.editing?.text ?? "" }, set: { typed in
      grid.type(typed)
      if column.type == .choice { grid.commit(moving: false) }
    })
    TableValueField(column: column, text: text, hasError: grid.editing?.error != nil)
      .submitLabel(.next)
      .onSubmit { grid.commit(moving: true) }
      .padding(column.type.isTime ? NessieSpace.s8 : NessieSpace.s0)
      .background(palette.surface, in: RoundedRectangle(cornerRadius: NessieRadius.md))
  }
}
