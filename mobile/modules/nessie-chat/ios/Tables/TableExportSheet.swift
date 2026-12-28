import NessieUI
import SwiftUI

/// What an export sends.
enum TableExportWhat: String {
  case chosen, showing, whole
}

/// Export: the rows picked or showing, or the whole table, as Excel or CSV, handed to the share sheet.
@MainActor
final class TableExportModel: ObservableObject {
  @Published var what: TableExportWhat = .whole
  /// The rows a selection or an answer named; nil from the menu.
  @Published var target: TableExportTarget?
  @Published private(set) var view: TableExportView?
  private var chosen: TableQueryDocument?
  var selectionTooLarge: Bool { what == .chosen && chosen == nil }
  @Published var format = "xlsx"
  @Published var busy = false
  @Published var problem: String?
  @Published var file: CompanionFile?

  func prepare(_ view: TableExportView, target: TableExportTarget?) {
    self.view = view
    self.target = target
    chosen = target?.document(tableKey: view.tableKey, showing: view.query)
    what = target != nil ? .chosen : view.parts.offersViewExport ? .showing : .whole
    format = "xlsx"
    problem = nil
  }

  /// Fetches the file. True when it is ready to share.
  func run(_ client: TablesClient, detail: TableDetail) async -> Bool {
    guard !busy, let view else { return false }
    busy = true
    problem = nil
    defer { busy = false }
    let query: TableQueryDocument?
    switch what {
    case .whole: query = nil
    case .showing: query = view.query
    case .chosen:
      guard let chosen else { return false }
      query = chosen
    }
    do {
      let data = try await client.export(detail.table.id, format: format, query: query)
      let name = detail.table.name.replacingOccurrences(of: "/", with: "-")
      file = try CompanionFile.make(data, name: name + "." + format)
      return true
    } catch {
      problem = tablesRefusalMessage(tablesRefusalRead(of: error))
      return false
    }
  }
}

struct TableExportForm: View {
  @ObservedObject var export: TableExportModel
  let detail: TableDetail
  /// Whether the current view changes the file.
  let offersViewExport: Bool
  /// How many rows, or groups while a summary shows.
  let total: Int?
  let summarised: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if export.selectionTooLarge {
        NessieNotice(tablesText("transfer.export.selectionTooLarge"), tone: .danger)
      } else if let problem = export.problem {
        NessieNotice(problem, tone: .danger)
      }
      if offersViewExport || export.target != nil {
        NessieFormField(tablesText("transfer.export.what")) {
          VStack(spacing: NessieSpace.s0) {
            if let target = export.target {
              NessieChoiceRow(chosenLabel(target), isSelected: export.what == .chosen) { export.what = .chosen }
            }
            if offersViewExport {
              NessieChoiceRow(showingLabel, isSelected: export.what == .showing) { export.what = .showing }
            }
            NessieChoiceRow(tablesText("transfer.export.whole"), isSelected: export.what == .whole) {
              export.what = .whole
            }
          }
        }
      } else {
        Text(tablesCount(
          "transfer.export.wholeCount", detail.table.rowCount,
          ["formatted": tableCount(detail.table.rowCount)]))
          .nessieText(.body, .ink)
      }
      NessieFormField(tablesText("transfer.export.as")) {
        NessieSegmentedControl(
          tablesText("transfer.export.as"), selection: $export.format,
          options: [
            NessieOption("xlsx", tablesText("transfer.export.excel")),
            NessieOption("csv", tablesText("transfer.export.csv"))
          ])
      }
    }
    .nessiePageMargin()
  }

  /// "The ticked rows (3)", or "These rows (12)" for an answer's.
  private func chosenLabel(_ target: TableExportTarget) -> String {
    let counted = target.count.map { ($0, ["formatted": tableCount($0)]) }
    if case .query = target {
      guard let (count, values) = counted else { return tablesText("transfer.export.these") }
      return tablesCount("transfer.export.theseCount", count, values)
    }
    guard let (count, values) = counted else { return tablesText("transfer.export.ticked") }
    return tablesCount("transfer.export.tickedCount", count, values)
  }

  private var showingLabel: String {
    guard let total else { return tablesText("transfer.export.showing") }
    let values = ["formatted": tableCount(total)]
    return summarised
      ? tablesCount("transfer.export.summary", total, values)
      : tablesCount("transfer.export.showingCount", total, values)
  }
}
