import NessieUI
import SwiftUI

/// `…/tables/:tableId/rows/:rowId`: one row, every column a labelled field in its type's editor.
/// Save sends what changed; a refusal shows under its field.
struct TableRowPage: View {
  let projectID: String?
  let navigate: (String) -> Void
  @StateObject private var model: TableRowModel
  private let client: TablesClient

  init(
    client: TablesClient, tableID: String, rowID: String, projectID: String?,
    navigate: @escaping (String) -> Void
  ) {
    self.client = client
    self.projectID = projectID
    self.navigate = navigate
    _model = StateObject(wrappedValue: TableRowModel(client: client, tableID: tableID, rowID: rowID))
  }

  private var shown: (detail: TableDetail, row: TableRow)? {
    if case .shown(let detail, let row) = model.phase { return (detail, row) }
    return nil
  }

  private var canEdit: Bool { shown?.detail.access.canEdit == true && shown?.detail.table.deletedAt == nil }

  /// The first column's value, as the list names the row.
  private var title: String {
    guard let shown, let first = shown.detail.liveColumns.first else { return tablesText("title") }
    let text = tableCell(first.style, shown.row.values[first.key] ?? .null)
    return text.isEmpty ? tablesText("phone.untitled") : text
  }

  var body: some View {
    NessieScreen(surface: .plain, onRefresh: { await model.refresh() }, content: { content })
      .nessieTopBar(
        title,
        overflow: canEdit ? [[
          NessieMenuItem(tablesText("phone.deleteRow"), icon: .trash, destructive: true) {
            Task { await model.delete() }
          }
        ]] : [],
        primary: canEdit ? NessieBarAction(
          .check, label: tablesText("column.save"), disabled: model.edits.isEmpty || model.busy,
          action: { Task { await model.save() } }) : nil)
      .nessieToast($model.toast)
      .task { await model.load() }
      .modifier(TableLiveChanges(client: client, tableID: model.tableID) { Task { await model.liveRefresh() } })
  }

  @ViewBuilder private var content: some View {
    if let problem = model.problem {
      NessieNotice(problem, tone: .danger).nessiePageMargin()
    }
    switch model.phase {
    case .loading:
      NessieSpinner()
    case .failed(let sentence):
      NessieErrorState(sentence, retry: { Task { await model.refresh() } })
    case .gone:
      NessieEmptyState(tablesText("phone.rowGone"), icon: .database) { backLink }
    case .deleted:
      NessieEmptyState(tablesCount("bulk.deleted", 1, ["formatted": tableCount(1)]), icon: .trash) {
        NessieButton(tablesText("bulk.undo"), variant: .primary, isLoading: model.busy) {
          Task { await model.restore() }
        }
        backLink
      }
    case .shown(let detail, let row):
      if let conflict = model.conflict {
        NessieNotice(conflict, tone: .warning) {
          NessieLink(tablesText("conflict.useMine")) { Task { await model.useMine() } }
        }
        .nessiePageMargin()
      }
      ForEach(detail.liveColumns) { column in
        TableRowField(model: model, column: column, row: row, canEdit: canEdit).nessiePageMargin()
      }
    }
  }

  private var backLink: some View {
    NessieLink(shown?.detail.table.name ?? tablesText("title")) {
      navigate(TablesAddress.table(model.tableID, projectID: projectID))
    }
  }
}
