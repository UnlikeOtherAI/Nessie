import NessieUI
import SwiftUI

/// The sheets over a table that change the table itself: its columns, its settings, and the
/// question asked before it is deleted.
extension TablePage {
  /// The columns and the table's own settings, and the question before the table is deleted.
  func schemaSheets(_ view: some View) -> some View {
    view
      .nessieSheet(fieldsTitle, isPresented: presented(.fields), size: .large, confirm: fieldsConfirm) {
        if let detail = model.detail {
          TableFieldsEditor(
            fields: columnEditor, detail: detail, client: client, changed: reload,
            showRows: { ids in
              model.parts.filter = tableRowIdsPredicate(ids)
              sheet = nil
            })
        }
      }
      .nessieSheet(
        TableSheet.settings.title, isPresented: presented(.settings), size: .large,
        confirm: NessieSheetAction(
          tablesText("column.save"), disabled: !settings.canSave, isLoading: settings.busy
        ) { Task { await saveSettings() } }
      ) {
        if let detail = model.detail {
          TableSettingsForm(settings: settings, detail: detail, client: client, saved: settingsSaved)
        }
      }
      .nessieConfirm(
        tablesText("page.delete"), isPresented: $askingDeleteTable, message: deleteQuestion,
        confirmTitle: tablesText("page.delete"), cancelTitle: tablesText("query.saveView.cancel"),
        onConfirm: { Task { await deleteTable() } })
  }

  private var fieldsTitle: String {
    switch columnEditor.mode {
    case .list: return TableSheet.fields.title
    case .add: return tablesText("column.addTitle")
    case .edit: return tablesText("column.editTitle")
    }
  }

  /// Add column or Save; a change that empties values names how many.
  private var fieldsConfirm: NessieSheetAction? {
    if columnEditor.mode == .list { return nil }
    let title: String
    if let converting = columnEditor.converting {
      title = tablesCount("column.changeAndEmpty", converting.count, ["formatted": tableCount(converting.count)])
    } else {
      title = columnEditor.editing == nil ? tablesText("column.add") : tablesText("column.save")
    }
    return NessieSheetAction(title, disabled: columnEditor.busy, isLoading: columnEditor.busy) {
      Task { await saveColumn() }
    }
  }

  @MainActor private func saveColumn() async {
    let isDone = columnEditor.editing == nil || columnEditor.isDirect
    guard await columnEditor.save(client, tableID: tableID) else { return }
    await reload()
    if isDone { sheet = nil } else { columnEditor.show(.list) }
  }

  @MainActor private func saveSettings() async {
    guard let table = model.detail?.table else { return }
    if await settings.save(client, table: table, widenConfirmed: false) { await settingsSaved() }
  }

  @MainActor private func settingsSaved() async {
    sheet = nil
    await reload()
  }

  private var deleteQuestion: String {
    guard let table = model.detail?.table else { return "" }
    let values = ["name": table.name, "formatted": tableCount(table.rowCount)]
    let question = table.rowCount == 0
      ? tablesText("delete.questionEmpty", values) : tablesCount("delete.question", table.rowCount, values)
    return question + " " + tablesText("delete.restorable")
  }

  @MainActor private func deleteTable() async {
    do {
      _ = try await client.delete(tableID)
      navigate(TablesAddress.list(projectID: projectID))
    } catch {
      toast = NessieToast(tablesRefusalMessage(tablesRefusalRead(of: error)))
    }
  }
}
