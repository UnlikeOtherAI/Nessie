import NessieUI
import SwiftUI

/// Import rows into a table, and Export.
extension TablePage {
  func openImport(into detail: TableDetail) {
    importer.start(into: detail, projectID: projectID, maxRows: detail.limits.maxRows)
    showImport = true
  }

  func openExport(_ target: TableExportTarget? = nil) {
    showExport = prepareExport(target)
  }

  func prepareExport(_ target: TableExportTarget?) -> Bool {
    guard let detail = model.detail else { return false }
    let view = TableExportView(
      tableKey: detail.table.key, parts: model.parts, search: search, liveKeys: detail.liveColumns.map(\.key))
    export.prepare(view, target: target)
    return true
  }

  var exportConfirm: NessieSheetAction {
    NessieSheetAction(
      export.busy ? tablesText("transfer.export.preparing") : tablesText("transfer.export.export"),
      disabled: export.busy || export.selectionTooLarge, isLoading: export.busy
    ) { Task { await runExport() } }
  }

  @ViewBuilder var exportForm: some View {
    if let detail = model.detail, let view = export.view {
      TableExportForm(
        export: export, detail: detail, offersViewExport: view.parts.offersViewExport,
        total: model.exportTotal(view), summarised: view.parts.summary != nil)
    }
  }

  /// Import rows into this table, and Export.
  func transferSheets(_ view: some View) -> some View {
    view
      .modifier(TableImportSheet(model: importer, client: client, isPresented: $showImport) { id in
        showImport = false
        if id == tableID { Task { await reload() } } else {
          navigate(TablesAddress.table(id, projectID: projectID))
        }
      })
      .nessieSheet(tablesText("transfer.export.title"), isPresented: $showExport, confirm: exportConfirm) {
        exportForm
      }
      .sheet(item: $export.file) { file in
        CompanionShareSheet(url: file.url).onDisappear { file.remove() }
      }
  }

  /// The share sheet cannot open while the export sheet is still up, so that one closes first.
  @MainActor private func runExport() async {
    guard let detail = model.detail else { return }
    guard await export.run(client, detail: detail) else { return }
    showExport = false
    if askingExport { sheet = nil }
    askingExport = false
  }
}
