import NessieUI
import SwiftUI

/// The rows as a grid: the way a tablet shows a table, and a phone when it is asked to. The bars over the
/// rows are the same as over the list of records.
extension TablePage {
  /// A tablet, with a page's width for the table itself: a narrow column of one shows records, as a phone does.
  var isWide: Bool {
    sizeClass == .regular && heightClass == .regular && room.width >= NessieSize.readableWidth
  }

  var isGrid: Bool { isWide || showAsTable }

  /// The grid scrolls by itself. While the table loads, and when it was deleted, the page is an ordinary one.
  var holdsGrid: Bool { isGrid && model.detail?.table.deletedAt == nil && model.detail != nil }

  /// There are rows to show in it. A summary, an empty table and a failed read show as they do elsewhere.
  var showsGrid: Bool { isGrid && hasRows && !model.shownColumns.isEmpty }

  private var hasRows: Bool { model.parts.summary == nil && !(model.rows.isEmpty && grid.rows.isEmpty) }

  /// Typing leaves half of the screen; the bars make room for the rows then.
  private var isCramped: Bool { grid.editing?.isTyping == true && room.height < NessieSize.readableWidth }

  func joinGrid() {
    grid.join(model, client: client, tableID: tableID) { toast = $0 }
    if model.detail == nil { layout.prepare(client, tableID: tableID) }
  }

  func gridPage(_ detail: TableDetail) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if !isCramped { bars(detail) }
      if showsGrid {
        if let failure = model.rowsFailure { failedRead(failure) }
        TableGrid(
          model: model, grid: grid, layout: layout, client: client, tableID: tableID, lit: live.cells,
          selection: rowSelection, heading: { (heading, pressedPlace) = ($0, $1) },
          footing: { (footing, pressedPlace) = ($0, $1) }, failed: { toast = NessieToast($0) })
          .overlay { columnMenus }
        if !isCramped { underGrid(detail) }
        gridBar
      } else {
        ScrollView {
          VStack(alignment: .leading, spacing: NessieSpace.s16) { rows(detail) }
        }
        .frame(maxHeight: .infinity)
      }
    }
    .padding(.top, NessieSpace.s16)
  }

  private func failedRead(_ sentence: String) -> some View {
    NessieErrorState(
      sentence, title: tablesText("states.couldNotLoad.title"), layout: .inline,
      retry: { Task { await reload() } })
  }

  /// How many rows there are, or what to do with the ones picked.
  @ViewBuilder private func underGrid(_ detail: TableDetail) -> some View {
    if case .failed = model.paging {
      NessieLoadMore(model.paging) { Task { await model.more(client, tableID: tableID) } }
    }
    if selection == nil {
      Text(model.countLine).nessieText(.footnote, .inkSubtle).nessiePageMargin().padding(.bottom, NessieSpace.s8)
    } else {
      selectionBar(detail).padding(.bottom, NessieSpace.s8)
    }
  }

  @ViewBuilder private var gridBar: some View {
    if grid.editing != nil || (grid.selection != nil && selection == nil) {
      VStack(spacing: NessieSpace.s8) {
        NessieDivider()
        TableGridBar(grid: grid) { navigate(TablesAddress.row(tableID, $0, projectID: projectID)) }
          .nessiePageMargin()
      }
      .padding(.bottom, NessieSpace.s8)
    }
  }

  // MARK: The menu of a column

  /// What a column's name offers, and what can stand under it. The menu points at what was pressed.
  private var columnMenus: some View {
    Color.clear
      .frame(width: pressedPlace.width, height: pressedPlace.height)
      .nessieActions(
        heading.map { tablesText("header.menu", ["name": $0.name]) } ?? "", isPresented: shown($heading),
        items: heading.map(headingItems) ?? [], cancelTitle: tablesText("query.saveView.cancel"))
      .nessieActions(
        footing.map { tablesText("footer.menu", ["name": $0.name]) } ?? "", isPresented: shown($footing),
        items: footing.map(footingItems) ?? [], cancelTitle: tablesText("query.saveView.cancel"))
      .position(x: pressedPlace.midX, y: pressedPlace.midY)
      .allowsHitTesting(false)
  }

  /// The question before a column is removed.
  func gridMenus(_ view: some View) -> some View {
    view
      .nessieConfirm(
        tablesText("remove.title"), isPresented: shown($removing),
        message: tablesText("remove.body", ["name": removing?.name ?? ""]),
        confirmTitle: tablesText("remove.confirm"), cancelTitle: tablesText("remove.keep"),
        onConfirm: { [removing] in if let removing { Task { await remove(removing) } } })
  }

  private func shown(_ column: Binding<TableColumn?>) -> Binding<Bool> {
    Binding(get: { column.wrappedValue != nil }, set: { if !$0 { column.wrappedValue = nil } })
  }

  private func headingItems(_ column: TableColumn) -> [NessieMenuItem] {
    var items = [
      NessieMenuItem(tablesText("header.sortAsc")) { sort(column, "asc") },
      NessieMenuItem(tablesText("header.sortDesc")) { sort(column, "desc") },
      NessieMenuItem(tablesText("header.filter")) {
        model.parts.filter = tableFilterWithColumn(model.parts.filter, column.key)
        open(.filter)
      },
      NessieMenuItem(tablesText("header.hide"), disabled: model.shownColumns.count < 2) {
        model.parts.hidden = model.parts.hidden.filter { $0 != column.key } + [column.key]
      }
    ]
    guard grid.canEdit else { return items }
    let shown = model.shownColumns
    let place = shown.firstIndex { $0.id == column.id } ?? 0
    items.insert(NessieMenuItem(tablesText("header.edit")) { edit(.edit(column)) }, at: 3)
    if place > 0 {
      items.append(NessieMenuItem(sheetsText("columns.moveBefore")) { move(column, onto: shown[place - 1]) })
    }
    if place < shown.count - 1 {
      items.append(NessieMenuItem(sheetsText("columns.moveAfter")) { move(column, onto: shown[place + 1]) })
    }
    return items + [
      NessieMenuItem(tablesText("header.insertLeft")) { edit(.add, beside: column, after: false) },
      NessieMenuItem(tablesText("header.insertRight")) { edit(.add, beside: column, after: true) },
      NessieMenuItem(tablesText("header.remove"), destructive: true) { removing = column }
    ]
  }

  private func sort(_ column: TableColumn, _ direction: String) {
    model.parts.order = [TableOrder(field: column.key, direction: direction)]
  }

  private func edit(_ mode: TableFieldsModel.Mode, beside column: TableColumn? = nil, after: Bool = false) {
    let known = model.detail?.liveColumns.map(\.id) ?? []
    columnEditor.show(mode, beside: column.map { .init(column: $0.id, after: after, known: known) }, isDirect: true)
    sheet = .fields
  }

  private func move(_ column: TableColumn, onto target: TableColumn) {
    guard let detail = model.detail else { return }
    Task {
      if await columnEditor.move(client, detail: detail, column: column, onto: target) {
        await reload()
      } else if let refusal = columnEditor.refusal {
        toast = NessieToast(refusal)
      }
    }
  }

  @MainActor private func remove(_ column: TableColumn) async {
    if await columnEditor.remove(client, tableID: tableID, column: column) {
      model.parts.hidden.removeAll { $0 == column.key }
      await reload()
    } else if let refusal = columnEditor.refusal {
      toast = NessieToast(refusal)
    }
  }

  // MARK: The total under a column

  private func footingItems(_ column: TableColumn) -> [NessieMenuItem] {
    let chosen = layout.layout(model).footer[column.key] ?? "none"
    return TableLayoutModel.choices(column.type).map { summary in
      NessieMenuItem(
        id: summary, TableLayoutModel.choiceName(column.type, summary), selected: summary == chosen
      ) {
        Task {
          let refusal = await layout.choose(
            column.key, summary, page: model, client: client, tableID: tableID)
          if let refusal { toast = NessieToast(refusal) }
        }
      }
    }
  }
}
