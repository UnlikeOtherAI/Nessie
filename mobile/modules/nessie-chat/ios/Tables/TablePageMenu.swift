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
    if model.canSelectRows(search: search) {
      exporting.append(NessieMenuItem(tablesText("selection.all"), icon: .check) { rowSelection.wrappedValue = .all })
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
    if selection == nil, let target = deletionTarget {
      let title = tablesCount("bulk.delete", target.count, ["formatted": tableCount(target.count)])
      groups.insert([NessieMenuItem(title, icon: .trash, destructive: true) { askDelete(target) }], at: 0)
    }
    return groups
  }

  private func openFields(_ mode: TableFieldsModel.Mode) {
    columnEditor.show(mode)
    sheet = .fields
  }
}
