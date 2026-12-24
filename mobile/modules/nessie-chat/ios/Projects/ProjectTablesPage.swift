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
    .modifier(ClientsInboxLive(
      api: api, key: "tables:\(projectID ?? ""):\(tableID ?? "")", interval: 60,
      events: ["table.changed", "directory.updated"]
    ) { await reload() })
    .task(id: revision) { await reload() }
  }

  private var navTitle: String {
    if case .loaded(let state) = phase, let tbl = state.activeTable {
      let name = tbl["table"]["name"].text.isEmpty ? tbl["name"].text : tbl["table"]["name"].text
      if !name.isEmpty { return name }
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
      let map = row["values"] != .null ? row["values"] : row["cells"]
      if case .object(let cells) = map {
        return cells.values.contains { $0.text.localizedCaseInsensitiveContains(term) }
      }
      return false
    }
  }

  private func tableDataRow(_ row: ChatValue, columns: [ChatValue]) -> some View {
    let values = row["values"] != .null ? row["values"] : row["cells"]
    let colVal: (ChatValue) -> String = { col in
      let byKey = col["key"].text.isEmpty ? "" : cellString(values[col["key"].text])
      return byKey.isEmpty ? cellString(values[col.id]) : byKey
    }
    let firstCol = columns.first
    let rowTitle = firstCol.map(colVal) ?? row.id
    let cells: [NessieDataCell] = columns.dropFirst().prefix(5).compactMap { col in
      let val = colVal(col)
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
    let hadLoaded: Bool
    if case .loaded = phase { hadLoaded = true } else { hadLoaded = false }
    if !hadLoaded {
      if let tid = tableID, !tid.isEmpty {
        let seg = ClientsLink.segment(tid)
        if let cachedTbl = api.cachedGet("/api/v1/tables/" + seg) {
          let tKey = cachedTbl["table"]["key"].text.isEmpty ? tid : cachedTbl["table"]["key"].text
          let qBody: [String: Any] = ["version": "0", "mode": "records", "from": tKey, "take": 50]
          let cachedRows = api.cachedPage("/api/v1/tables/" + seg + "/query", method: "POST", body: qBody)?["data"]
          let rows = cachedRows?["rows"].items ?? []
          phase = .loaded(TablesState(tables: [], activeTable: cachedTbl, rows: rows))
        } else { phase = .loading }
      } else {
        let suffix = projectID.flatMap { $0.isEmpty ? nil : "?projectId=" + ClientsLink.segment($0) } ?? ""
        if let resp = api.cachedGet("/api/v1/tables" + suffix) {
          let list = resp["tables"].items.isEmpty ? resp.items : resp["tables"].items
          phase = .loaded(TablesState(tables: list, activeTable: nil, rows: []))
        } else { phase = .loading }
      }
    }
    do {
      if let tid = tableID, !tid.isEmpty {
        let seg = ClientsLink.segment(tid)
        let tbl = try await api.get("/api/v1/tables/" + seg, forceNetwork: true)
        let tKey = tbl["table"]["key"].text.isEmpty ? (tbl["key"].text.isEmpty ? tid : tbl["key"].text) : tbl["table"]["key"].text
        let qBody: [String: Any] = ["version": "0", "mode": "records", "from": tKey, "take": 50]
        let rowsResp = try await api.get("/api/v1/tables/" + seg + "/query", "POST", qBody, forceNetwork: true)
        let rows = rowsResp["rows"].items.isEmpty ? rowsResp.items : rowsResp["rows"].items
        guard !Task.isCancelled, api.isActive else { return }
        phase = .loaded(TablesState(tables: [], activeTable: tbl, rows: rows))
      } else {
        let suffix = projectID.flatMap { $0.isEmpty ? nil : "?projectId=" + ClientsLink.segment($0) } ?? ""
        let resp = try await api.get("/api/v1/tables" + suffix, forceNetwork: true)
        let list = resp["tables"].items.isEmpty ? resp.items : resp["tables"].items
        guard !Task.isCancelled, api.isActive else { return }
        phase = .loaded(TablesState(tables: list, activeTable: nil, rows: []))
      }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      let status = (error as? ChatFailure)?.status ?? 0
      if !hadLoaded || status == 403 || status == 404 || status == 410 {
        phase = .failed(projectsText("directory.error"))
      }
    }
  }

  private func createTable() async {
    let trimmed = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !saving else { return }
    saving = true
    defer { saving = false }
    do {
      var body: [String: Any] = ["name": trimmed]
      if let projectID, !projectID.isEmpty { body["projectId"] = projectID }
      let created = try await api.get("/api/v1/tables", "POST", body)
      showCreate = false
      toast = NessieToast(projectsText("boardSettings.saved"))
      revision += 1
      let createdID = created["table"].id.isEmpty ? created.id : created["table"].id
      if !createdID.isEmpty { navigate(basePath + "/" + ClientsLink.segment(createdID)) }
    } catch {
      toast = NessieToast(projectsText("common.forms.actionFailed"))
    }
  }
}
