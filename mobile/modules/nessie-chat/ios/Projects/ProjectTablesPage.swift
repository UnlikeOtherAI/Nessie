import NessieUI
import SwiftUI

/// `/projects/:projectId/docs/tables*` and `/knowledge-base/tables*` — Native team & project tables browser.
struct ProjectTablesPage: View {
  let api: ChatAPI
  let projectID: String?
  let tableID: String?
  let rowID: String?
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<TablesState> = .loading
  @State private var query = ""
  @State private var showCreate = false
  @State private var newName = ""
  @State private var saving = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  struct TablesState {
    let tables: [ChatValue]
    let activeTable: ChatValue?
    let rows: [ChatValue]
  }

  private var basePath: String {
    if let projectID { return ProjectsRoute.project(projectID, tab: "docs") + "/tables" }
    return "/knowledge-base/tables"
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: reload) {
      if let projectID {
        ProjectSectionTabs(projectID: projectID, active: .docs, navigate: navigate)
      }
      NessieSearchField(text: $query, placeholder: projectsText("search.title"))
        .nessiePageMargin()
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { state in
        if let table = state.activeTable {
          let columns = table["columns"].items
          let filteredRows = filterRows(state.rows)
          let tableDesc = table["description"].text
          NessiePageHeader(table["name"].text, subtitle: tableDesc.isEmpty ? nil : tableDesc)
          if filteredRows.isEmpty {
            NessieEmptyState(projectsText("tables.list.noMatch"), icon: .database)
          } else {
            NessieSection {
              ForEach(filteredRows, id: \.id) { row in
                tableDataRow(row, columns: columns)
              }
            }
          }
        } else {
          let filteredTables = filterTables(state.tables)
          if filteredTables.isEmpty {
            NessieEmptyState(projectsText("tables.projectEmpty.body"), icon: .database)
          } else {
            NessieSection(projectsText("tables.title")) {
              ForEach(filteredTables, id: \.id) { tbl in
                NessieListRow(
                  tbl["name"].text,
                  subtitle: projectsDetails(tbl["description"].text, DevTime.relative(tbl["updatedAt"].text)),
                  leading: .icon(.database, tone: .info),
                  accessory: .chevron
                ) { navigate(basePath + "/" + ClientsLink.segment(tbl.id)) }
              }
            }
          }
        }
      })
    }
    .overlay(alignment: .bottomTrailing) {
      if tableID == nil {
        NessieFAB(.plus, label: projectsText("tables.actions.newTable")) {
          newName = ""
          showCreate = true
        }
        .padding(NessieSpace.s16)
      }
    }
    .navigationTitle(navTitle)
    .nessieSheet(
      projectsText("tables.actions.newTable"),
      isPresented: $showCreate,
      size: .medium,
      confirm: NessieSheetAction(
        projectsText("shell.create.title"),
        disabled: newName.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving,
        isLoading: saving
      ) { Task { await createTable() } }
    ) {
      NessieFormField(projectsText("createDialog.name"), isRequired: true) {
        NessieTextField(projectsText("createDialog.namePlaceholder"), text: $newName)
      }
      .nessiePageMargin()
    }
    .nessieToast($toast)
    .task(id: revision) { await reload() }
  }

  private var navTitle: String {
    if case .loaded(let state) = phase, let tbl = state.activeTable, !tbl["name"].text.isEmpty {
      return tbl["name"].text
    }
    return projectsText("tables.title")
  }

  private func filterTables(_ items: [ChatValue]) -> [ChatValue] {
    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !term.isEmpty else { return items }
    return items.filter { $0["name"].text.localizedCaseInsensitiveContains(term) }
  }

  private func filterRows(_ items: [ChatValue]) -> [ChatValue] {
    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !term.isEmpty else { return items }
    return items.filter { row in
      if case .object(let cells) = row["cells"] {
        return cells.values.contains { $0.text.localizedCaseInsensitiveContains(term) }
      }
      return false
    }
  }

  private func tableDataRow(_ row: ChatValue, columns: [ChatValue]) -> some View {
    let values = row["cells"]
    let firstCol = columns.first
    let rowTitle = firstCol.map { cellString(values[$0.id]) } ?? row.id
    let cells: [NessieDataCell] = columns.dropFirst().prefix(5).compactMap { col in
      let val = cellString(values[col.id])
      guard !val.isEmpty else { return nil }
      return NessieDataCell(col["name"].text, val)
    }
    return NessieDataRow(rowTitle.isEmpty ? row.id : rowTitle, cells: cells)
  }

  private func cellString(_ value: ChatValue) -> String {
    switch value {
    case .string(let text): return text
    case .number(let num): return num.rounded() == num ? String(Int(num)) : String(num)
    case .flag(let flag): return flag ? projectsText("common.yes") : projectsText("common.no")
    case .array(let arr): return arr.map(cellString).filter { !$0.isEmpty }.joined(separator: ", ")
    default: return ""
    }
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      if let tid = tableID, !tid.isEmpty {
        let seg = ClientsLink.segment(tid)
        async let tblReq = api.get("/api/v1/tables/" + seg)
        async let rowsReq = api.get("/api/v1/tables/" + seg + "/query", "POST", ["limit": 50])
        let tbl = try await tblReq
        let rowsResp = try await rowsReq
        let rows = rowsResp["rows"].items.isEmpty ? rowsResp.items : rowsResp["rows"].items
        guard !Task.isCancelled, api.isActive else { return }
        phase = .loaded(TablesState(tables: [], activeTable: tbl, rows: rows))
      } else {
        let suffix = projectID.map { "?projectId=" + ClientsLink.segment($0) } ?? ""
        let resp = try await api.get("/api/v1/tables" + suffix)
        let list = resp["tables"].items.isEmpty ? resp.items : resp["tables"].items
        guard !Task.isCancelled, api.isActive else { return }
        phase = .loaded(TablesState(tables: list, activeTable: nil, rows: []))
      }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(projectsText("directory.error"))
    }
  }

  private func createTable() async {
    let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !saving else { return }
    saving = true
    defer { saving = false }
    do {
      var body: [String: Any] = ["name": trimmed]
      if let projectID { body["projectId"] = projectID }
      let created = try await api.get("/api/v1/tables", "POST", body)
      showCreate = false
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
      if !created.id.isEmpty { navigate(basePath + "/" + ClientsLink.segment(created.id)) }
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }
}
