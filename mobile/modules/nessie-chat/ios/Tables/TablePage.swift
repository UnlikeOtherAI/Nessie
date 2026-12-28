import NessieUI
import SwiftUI

/// What a table's page can open over itself.
enum TableSheet: String, Identifiable {
  case filter, sort, columns, summarise, saveView, ask, fields, settings
  var id: String { rawValue }

  /// The sheet's title.
  var title: String {
    switch self {
    case .filter: return tablesText("bar.filter")
    case .sort: return tablesText("bar.sort")
    case .columns: return tablesText("bar.columns")
    case .summarise: return tablesText("bar.summarise")
    case .saveView: return tablesText("bar.saveView")
    case .ask: return tablesText("query.ask.title")
    case .fields: return tablesText("header.edit")
    case .settings: return tablesText("settings.title")
    }
  }
}

/// `/knowledge-base/tables/:tableId` and `/projects/:projectId/docs/tables/:tableId`: the table a
/// person spends their time on. Under the title, in order: the description, the views, the search
/// and the bar, then the rows or the groups they select.
struct TablePage: View {
  let tableID: String
  let projectID: String?
  /// The saved view the address names (`?view=`).
  let initialView: String?
  let navigate: (String) -> Void

  @StateObject var model = TablePageModel()
  @StateObject var filterDraft: TableFilterDraftModel
  @StateObject var sortDraft = TableSortDraft()
  @StateObject var columnsDraft = TableColumnsDraft()
  @StateObject var summariseDraft = TableSummariseDraft()
  @StateObject var saveDraft = TableSaveViewDraft()
  let client: TablesClient
  @State var search = ""
  @State private var revision = 0
  @State var sheet: TableSheet?
  /// The ask sheet is showing the bar's filter instead: the question is being built by hand.
  @State var askingFilter = false
  /// The drafted query "Change it" opened the filter on.
  @State var changedPlan: TableQueryDocument?
  /// The ask sheet is showing Export instead: an answer's rows are being exported.
  @State var askingExport = false
  /// The rows picked; nil while nothing is being picked.
  @State var selection: TableRowSelection?
  @State var toast: NessieToast?
  @State var deleting: TableRowDeletion?
  @State var askingDelete = false
  @State var askingDeleteTable = false
  @StateObject var columnEditor = TableFieldsModel()
  @StateObject var settings = TableSettingsModel()
  @StateObject var importer = TableImportModel()
  @StateObject var export = TableExportModel()
  @State var showImport = false
  @State var showExport = false
  @StateObject var history = TableHistoryModel()
  @State var showHistory = false
  @StateObject var live = TableLiveWatch()
  @StateObject var layout = TableLayoutModel()
  @StateObject var grid = TableGridModel()
  /// Show as a table: a phone, or a narrow column of a tablet, shows the grid only when asked to.
  @State var showAsTable = false
  /// The room this page has. A tablet's grid needs a page's width of it.
  @State var room = CGSize.zero
  @Environment(\.horizontalSizeClass) var sizeClass
  @Environment(\.verticalSizeClass) var heightClass
  /// What was pressed in the grid: a column's name, or what stands under it.
  @State var heading: TableColumn?
  @State var footing: TableColumn?
  /// Where the pressed name or total stands in the grid.
  @State var pressedPlace = CGRect.zero
  @State var removing: TableColumn?
  @State var renaming = false
  @State var newName = ""

  init(
    client: TablesClient, tableID: String, projectID: String?, initialView: String?,
    navigate: @escaping (String) -> Void
  ) {
    self.client = client
    self.tableID = tableID
    self.projectID = projectID
    self.initialView = initialView
    self.navigate = navigate
    _filterDraft = StateObject(wrappedValue: TableFilterDraftModel(tableID: tableID, client: client))
  }

  var pickable: [TableQueryField] { model.detail.map(tablePickableFields) ?? [] }

  /// Reading and editing are one permission; a full table takes no more rows.
  var canAdd: Bool { model.detail?.access.canEdit == true && model.detail?.isFull == false }

  var body: some View {
    let count = deleting?.count ?? 0
    renameSheet(historySheet(transferSheets(schemaSheets(askSheet(barSheets(gridMenus(screen)))))))
      .nessieConfirm(
        tablesCount("bulk.askTitle", count, ["formatted": tableCount(count)]),
        isPresented: $askingDelete, message: tablesText("bulk.askBody"),
        confirmTitle: tablesCount("bulk.delete", count, ["formatted": tableCount(count)]),
        cancelTitle: tablesText("bulk.keep"),
        onConfirm: {
          if let deleting { Task { await deleteRows(deleting) } }
        })
      .onChange(of: deletionTarget) { _, target in
        if target != deleting {
          askingDelete = false
          deleting = nil
        }
      }
  }

  // MARK: The screen

  private var screen: some View {
    NessieScreen(
      surface: .plain, width: holdsGrid ? .full : .readable, scrolls: !holdsGrid, onRefresh: reload
    ) {
      if case .failed(let sentence) = model.phase {
        openFailed(sentence) { revision += 1 }
      } else {
        NessieLoadState(
          model.phase, skeleton: .detail, retry: { revision += 1 }, content: { detail in content(detail) })
      }
    }
    .onGeometryChange(for: CGSize.self) { $0.size } action: { room = $0 }
    .nessieTopBar(
      model.detail?.table.name ?? tablesText("title"),
      actions: [NessieBarAction(.sparkles, label: tablesText("page.ask"), action: { sheet = .ask })],
      overflow: overflow,
      primary: NessieBarAction(
        .plus, label: tablesText("page.addRow"), disabled: !canAdd, action: add))
    .nessieToast($toast)
    .task(id: model.readKey(revision)) {
      joinGrid()
      if model.detail == nil {
        await model.load(client, tableID: tableID, view: initialView)
      }
      await model.run(client, tableID: tableID)
    }
    .task(id: search) {
      let viewID = model.viewID
      // Search waits a moment after the last key before the rows are read again.
      do { try await Task.sleep(for: .milliseconds(250)) } catch { return }
      if !Task.isCancelled && viewID == model.viewID && search != model.parts.search { model.parts.search = search }
    }
    .onChange(of: model.viewID) { _, _ in
      selection = nil
      search = model.parts.search
    }
    .onChange(of: search) { _, _ in selection = nil }
    // A view, a cleared filter or a question sets the search too; the field shows it.
    .onChange(of: model.parts.search) { _, next in
      if next != search { search = next }
    }
    // Other rows show: what was picked no longer says what it named.
    .onChange(of: model.parts) { _, _ in
      selection = nil
      grid.startOver()
    }
    .onChange(of: model.rows) { _, rows in grid.read(rows) }
    .onChange(of: model.shownColumns.map(\.id)) { _, _ in grid.read(model.rows) }
  }

  @ViewBuilder private func content(_ detail: TableDetail) -> some View {
    if detail.table.deletedAt != nil {
      description(detail)
      deletedState(detail)
    } else if isGrid {
      gridPage(detail)
    } else {
      bars(detail)
      selectionBar(detail)
      rows(detail)
      if model.parts.summary == nil && !model.rows.isEmpty {
        TableFooterTotals(model: model, layout: layout, client: client, tableID: tableID) { toast = NessieToast($0) }
          .task(id: layout.readKey(model)) { await layout.read(model, client: client, tableID: tableID) }
      }
    }
  }

  @ViewBuilder private func description(_ detail: TableDetail) -> some View {
    if !detail.table.description.isEmpty {
      Text(detail.table.description).nessieText(.label, .inkMuted).nessiePageMargin()
    }
  }

  /// Everything over the rows, whichever way they are shown.
  @ViewBuilder func bars(_ detail: TableDetail) -> some View {
    description(detail)
    if let agent = live.agent { agentLine(agent) }
    TableViewsStrip(model: model, client: client, tableID: tableID, search: search, toast: { toast = $0 })
    HStack(spacing: NessieSpace.s8) {
      NessieSearchField(text: $search, placeholder: tablesText("bar.search"))
      NessieIconButton(.sparkles, label: tablesText("page.ask"), variant: .tinted) { sheet = .ask }
    }
    .nessiePageMargin()
    TableBar(model: model, open: open)
    exportTheseRows
    if detail.isFull { fullLine(detail) }
  }

  /// The rows as records, the groups of a summary, or why there are none.
  func rows(_ detail: TableDetail) -> some View {
    TablePageRows(
      model: model, client: client, tableID: tableID, projectID: projectID, canAdd: canAdd, lit: live.lit,
      selection: rowSelection,
      addRow: add,
      importRows: { openImport(into: detail) },
      clearFilter: {
        model.parts.filter = nil
        search = ""
      },
      navigate: navigate)
  }

  /// "Scout is updating this table · See what changed", while an agent's writes are arriving.
  private func agentLine(_ name: String) -> some View {
    NessieNotice(tablesText("query.live.agentLine.before", ["name": name]), tone: .accent) {
      NessieLink(tablesText("query.live.agentLine.action")) { showHistory = true }
    }
    .nessiePageMargin()
  }

  /// The table holds as many rows as it may: Add row is off, and the line above the rows says why.
  private func fullLine(_ detail: TableDetail) -> some View {
    NessieNotice(tablesText("states.full", ["formatted": tableCount(detail.limits.maxRows)]), tone: .warning)
      .nessiePageMargin()
  }

  /// "This table was deleted by … on … . It can be restored until …", with Restore table.
  private func deletedState(_ detail: TableDetail) -> some View {
    let table = detail.table
    // Deleted tables, and what a table lost, are kept for 30 days.
    let day: (Date) -> String = { TableFormats.shared.day($0, locale: chatLocale(), year: true) }
    let deleted = tableInstant(table.deletedAt ?? table.updatedAt)
    let body = tablesText("deleted.body", [
      "name": tablesActorName(table.deletedByDisplay),
      "date": deleted.map(day) ?? "",
      "until": deleted.map { day($0.addingTimeInterval(30 * 86_400)) } ?? ""
    ])
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(body).nessieText(.body, .ink)
      NessieButton(tablesText("deleted.restore"), variant: .primary) { Task { await restore() } }
    }
    .nessiePageMargin()
  }

  // MARK: Reading and writing

  @MainActor func reload() async {
    client.api.noteMutation()
    await model.load(client, tableID: tableID, view: model.viewID)
    await model.run(client, tableID: tableID)
  }

  /// A new empty row, which opens to be filled in: its first cell in the grid, its own page elsewhere.
  private func add() {
    if isGrid && model.parts.summary == nil { grid.addRow() } else { Task { await addRow() } }
  }

  /// A refused row says why.
  @MainActor private func addRow() async {
    guard let key = model.detail?.table.key else { return }
    do {
      let blank = ["values": [String: Any]()]
      let made = try await client.write(tableID, ["table": key, "mode": "insert", "rows": [blank]])
      if let outcome = made.outcomes.first, outcome.isAccepted, let id = outcome.id {
        navigate(TablesAddress.row(tableID, id, projectID: projectID))
      } else {
        let refusal = made.outcomes.first.flatMap { tablesOutcomeRefusal($0) }
        toast = NessieToast(tablesRefusalMessage(refusal))
      }
    } catch {
      toast = NessieToast(tablesRefusalMessage(tablesRefusalRead(of: error)))
    }
  }

  /// Puts a deleted table back from the bin; its page then shows it as any other.
  @MainActor private func restore() async {
    do {
      _ = try await client.restore(tableID)
      await reload()
    } catch {
      toast = NessieToast(tablesRefusalMessage(tablesRefusalRead(of: error)))
    }
  }
}
