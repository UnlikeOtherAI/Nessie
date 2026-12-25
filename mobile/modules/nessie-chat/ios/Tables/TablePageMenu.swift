import NessieUI

/// The page's menu: import, export and history, the rows a filter selects, the columns, the table.
extension TablePage {
  var overflow: [[NessieMenuItem]] {
    guard let detail = model.detail, detail.table.deletedAt == nil else { return [] }
    var exporting = [
      NessieMenuItem(tablesText("page.export"), icon: .share) { openExport() },
      NessieMenuItem(tablesText("page.history"), icon: .history) { showHistory = true },
      NessieMenuItem(tablesText("page.copyLink"), icon: .link) { copyLink() }
    ]
    if model.parts.summary == nil && !model.rows.isEmpty {
      exporting.append(NessieMenuItem(tablesText("selection.all"), icon: .check) { selection = .all })
    }
    if !isWide {
      exporting.append(
        NessieMenuItem(tablesText("page.showAsTable"), icon: .columns, selected: showAsTable) { showAsTable.toggle() })
    }
    guard detail.access.canEdit else { return [exporting] }
    exporting.insert(
      NessieMenuItem(tablesText("page.importRows"), icon: .upload) { openImport(into: detail) }, at: 0)
    var groups = [
      exporting,
      [
        NessieMenuItem(tablesText("header.addColumn"), icon: .plus) { openFields(.add) },
        NessieMenuItem(tablesText("header.edit"), icon: .pencil) { openFields(.list) }
      ],
      [
        NessieMenuItem(tablesText("page.rename"), icon: .pencil) {
          newName = detail.table.name
          renaming = true
        },
        NessieMenuItem(tablesText("page.settings"), icon: .settings) {
          settings.prepare(detail.table)
          sheet = .settings
        },
        NessieMenuItem(tablesText("page.delete"), icon: .trash, destructive: true) { askingDeleteTable = true }
      ]
    ]
    if let count = model.deletable, selection == nil {
      let title = tablesCount("bulk.delete", count, ["formatted": tableCount(count)])
      groups.insert([NessieMenuItem(title, icon: .trash, destructive: true) { askDelete(count) }], at: 0)
    }
    return groups
  }

  private func openFields(_ mode: TableFieldsModel.Mode) {
    columnEditor.show(mode)
    sheet = .fields
  }

  private func askDelete(_ count: Int) {
    if count > TableQueryLimit.filterWrite {
      toast = NessieToast(tablesText("bulk.cannotDeleteAll"))
    } else {
      deleting = count
      askingDelete = true
    }
  }

  @MainActor func deleteMatching() async {
    toast = NessieToast(await model.deleteMatching(client, tableID: tableID, expected: deleting))
  }
}
