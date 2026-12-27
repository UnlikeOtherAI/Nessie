import NessieUI
import SwiftUI

/// Importing, then done: the counts, the rows left out and why, and Open table.
struct TableImportProgress: View {
  @ObservedObject var model: TableImportModel
  let client: TablesClient
  let imported: TableImport?
  let open: (String) -> Void

  /// The table the rows went into, read for its name and columns.
  @State private var table: TableDetail?
  @State private var tableProblem: String?
  @State private var attempt = 0
  @State private var showSkipped = false
  @State private var sharing: CompanionFile?

  private struct TableRead: Equatable {
    let id: String?
    let attempt: Int
  }

  /// How many skipped rows the sheet lists; the download has every one the server kept.
  private static let listed = 100

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let imported {
        content(imported)
      } else {
        NessieSpinner()
      }
    }
    .nessiePageMargin()
    .task(id: imported?.id) { await model.follow(client) }
    .task(id: TableRead(id: imported?.tableId, attempt: attempt)) { await readTable() }
    .sheet(item: $sharing, onDismiss: nil) { file in
      CompanionShareSheet(url: file.url).onDisappear { file.remove() }
    }
  }

  @ViewBuilder private func content(_ imported: TableImport) -> some View {
    let inserted = max(0, imported.rowsDone - imported.rowsSkipped)
    if imported.isRunning {
      Text(tablesText("transfer.import.progress.title")).nessieText(.heading, .ink)
      NessieProgressBar(
        value: Double(imported.rowsDone) / Double(max(imported.rowsTotal, 1)),
        label: tablesText("transfer.import.progress.title"))
      Text(tablesCount("transfer.import.progress.rows", imported.rowsTotal, [
        "done": tableCount(imported.rowsDone), "formatted": tableCount(imported.rowsTotal)
      ])).nessieText(.body, .ink)
      Text(tablesText("transfer.import.progress.leave")).nessieText(.label, .inkMuted)
    } else if imported.state == "failed" {
      NessieNotice(failure(imported), tone: .danger)
      if inserted > 0 {
        Text(tablesCount("transfer.import.failure.partly", inserted, ["formatted": tableCount(inserted)]))
          .nessieText(.label, .inkMuted)
        openButton(imported)
      }
    } else {
      Text(tablesText("transfer.import.done.title")).nessieText(.heading, .ink)
      if let tableProblem {
        NessieErrorState(tableProblem, layout: .inline, retry: { attempt += 1 })
      } else if let table, table.table.id == imported.tableId {
        Text(tablesCount("transfer.import.done.imported", inserted, [
          "formatted": tableCount(inserted), "name": table.table.name
        ])).nessieText(.body, .ink)
      } else {
        NessieSpinner()
      }
      if imported.rowsSkipped > 0 { skippedRows(imported) }
      openButton(imported)
    }
  }

  private func failure(_ imported: TableImport) -> String {
    guard let failure = imported.failure else { return tablesRefusalMessage(nil) }
    return model.sentence(TableRefusalRead(
      code: TableRefusalCode(rawValue: failure.code), status: nil, count: failure.count,
      alternatives: failure.alternatives))
  }

  private func openButton(_ imported: TableImport) -> some View {
    NessieButton(tablesText("transfer.import.done.open"), variant: .primary) { open(imported.tableId) }
  }

  @ViewBuilder private func skippedRows(_ imported: TableImport) -> some View {
    Text(tablesCount(
      "transfer.import.done.skipped", imported.rowsSkipped, ["formatted": tableCount(imported.rowsSkipped)]))
      .nessieText(.body, .ink)
    NessieLink(tablesText("transfer.import.done.seeWhy")) { showSkipped.toggle() }
    NessieLink(tablesText("transfer.import.done.download"), icon: .download) { download(imported) }
    if showSkipped {
      let shown = Array(imported.skipped.prefix(Self.listed).enumerated())
      ForEach(shown, id: \.offset) { _, row in
        NessieDataRow(
          tablesText("transfer.import.skipped.row") + " " + tableCount(row.row),
          cells: [
            NessieDataCell(tablesText("transfer.import.skipped.column"), columnName(row)),
            NessieDataCell(tablesText("transfer.import.skipped.value"), row.value ?? ""),
            NessieDataCell(tablesText("transfer.import.skipped.reason"), reason(row))
          ])
      }
      if imported.rowsSkipped > shown.count {
        Text(tablesCount(
          "transfer.import.skipped.first", shown.count, ["formatted": tableCount(shown.count)]))
          .nessieText(.footnote, .inkSubtle)
      }
    }
  }

  private func column(_ row: TableImportSkippedRow) -> TableColumn? {
    table?.liveColumns.first { $0.key == row.column }
  }

  private func columnName(_ row: TableImportSkippedRow) -> String {
    column(row)?.name ?? row.column ?? ""
  }

  /// Why a row was left out, said from the column it was going into.
  private func reason(_ row: TableImportSkippedRow) -> String {
    let generic = tablesRefusalMessage(
      TableRefusalRead(code: TableRefusalCode(rawValue: row.reason), status: nil, count: 0))
    guard let column = column(row) else { return generic }
    if row.reason == "limit_cell_text" {
      return tablesText("transfer.import.skipped.tooLong", ["column": column.name])
    }
    let type = column.type
    guard tableImportWrongForm.contains(row.reason), type != .text, type != .multiline else { return generic }
    return tablesWord("transfer.import.skipped.takes.", type.rawValue, ["column": column.name])
  }

  private func download(_ imported: TableImport) {
    var lines = [[
      tablesText("transfer.import.skipped.row"), tablesText("transfer.import.skipped.column"),
      tablesText("transfer.import.skipped.value"), tablesText("transfer.import.skipped.reason")
    ]]
    lines += imported.skipped.map { [String($0.row), columnName($0), $0.value ?? "", reason($0)] }
    // A byte-order mark so Excel reads the file as UTF-8.
    let csv = "\u{FEFF}" + lines.map { $0.map(tableCSVField).joined(separator: ",") }.joined(separator: "\r\n")
      + "\r\n"
    let name = tableImportTableName(imported.source.name)
      + " " + tablesText("transfer.import.skipped.fileSuffix") + ".csv"
    do {
      sharing = try CompanionFile.make(Data(csv.utf8), name: name)
    } catch {
      model.problem = tablesRefusalMessage(tablesRefusalRead(of: error))
    }
  }

  private func readTable() async {
    guard let id = imported?.tableId else { return }
    tableProblem = nil
    table = nil
    do {
      let detail = try await client.detail(id)
      if !Task.isCancelled { table = detail }
    } catch {
      if !Task.isCancelled { tableProblem = tablesRefusalMessage(tablesRefusalRead(of: error)) }
    }
  }
}
