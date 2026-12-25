import NessieUI
import SwiftUI

/// Import rows into a table, and Export.
extension TablePage {
  func openImport(into detail: TableDetail) {
    importer.start(into: detail, projectID: projectID, maxRows: detail.limits.maxRows)
    showImport = true
  }

  func openExport(_ target: TableExportTarget? = nil) {
    export.prepare(narrowed: exportNarrowed, target: target)
    showExport = true
  }

  private var exportNarrowed: Bool { model.parts.isNarrowed || model.parts.summary != nil }

  var exportConfirm: NessieSheetAction {
    NessieSheetAction(
      export.busy ? tablesText("transfer.export.preparing") : tablesText("transfer.export.export"),
      disabled: export.busy, isLoading: export.busy
    ) { Task { await runExport() } }
  }

  @ViewBuilder var exportForm: some View {
    if let detail = model.detail {
      TableExportForm(
        export: export, detail: detail, narrowed: exportNarrowed, total: model.total,
        summarised: model.parts.summary != nil)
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
    guard await export.run(client, detail: detail, showing: model.document) else { return }
    showExport = false
    if askingExport { sheet = nil }
    askingExport = false
  }
}
