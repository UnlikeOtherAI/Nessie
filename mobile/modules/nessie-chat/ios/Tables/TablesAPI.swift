import Foundation

// Every `/api/v1/tables` route, typed from `packages/schemas` (the admin's
// `api-tables.ts`, `api-rows.ts` and `api-transfer.ts`). Each table and column change answers the
// table's detail, so the screen that made the change shows it at once.

/// Where the tables screens are. A table opened from a project's list stays inside the project.
enum TablesAddress {
  static let teamList = "/knowledge-base/tables"
  static let deleted = "/knowledge-base/tables/deleted"

  static func list(projectID: String?) -> String {
    projectID.map { ProjectsRoute.project($0, tab: "docs") + "/tables" } ?? teamList
  }

  static func importStep(projectID: String?) -> String {
    list(projectID: projectID) + "/import"
  }

  static func table(_ tableID: String, projectID: String?, view: String? = nil) -> String {
    ClientsLink.path(parts(projectID) + [tableID], query: view.map { ["view": $0] } ?? [:])
  }

  static func row(_ tableID: String, _ rowID: String, projectID: String?, view: String? = nil) -> String {
    ClientsLink.path(parts(projectID) + [tableID, "rows", rowID], query: view.map { ["view": $0] } ?? [:])
  }

  /// The table's own address, the one a copied link and a conversation card carry.
  static func teamTable(_ tableID: String, view: String? = nil) -> String {
    ClientsLink.path(["knowledge-base", "tables", tableID], query: view.map { ["view": $0] } ?? [:])
  }

  /// The list's address as raw segments, which `ClientsLink.path` encodes one by one.
  private static func parts(_ projectID: String?) -> [String] {
    list(projectID: projectID).split(separator: "/").map(String.init)
  }
}

/// Who can see a table: the whole team, or one project.
enum TableAudience: Hashable {
  case team
  case project(String)

  /// `projectId` as the wire carries it: null is the whole team's.
  var projectID: String? {
    switch self {
    case .team: return nil
    case .project(let id): return id
    }
  }

  /// The audience of a table as it is served.
  init(table: TableListItem) {
    self = table.projectId.map { .project($0) } ?? .team
  }
}

/// Every `/api/v1/tables` route.
struct TablesClient {
  let api: ChatAPI

  private static let root = "/api/v1/tables"
  /// `database_being_created` answers with `Retry-After: 2`: wait that long, for up to two minutes.
  private static let readyWaits = 60

  private func table(_ id: String) -> String { Self.root + "/" + ClientsLink.segment(id) }

  private func column(_ tableID: String, _ columnID: String) -> String {
    table(tableID) + "/columns/" + ClientsLink.segment(columnID)
  }

  private func read<T: Decodable>(
    _ type: T.Type, _ path: String, _ method: String = "GET", _ body: [String: Any]? = nil
  ) async throws -> T {
    let value = try await api.get(path, method, body)
    return try tablesDecode(type, from: value)
  }

  /// Whether Tables is on for this deployment: `features.tables` from `GET /api/auth/me`.
  func isEnabled() async throws -> Bool {
    try await api.get("/api/auth/me")["features"]["tables"].yes
  }

  /// Organisation owners and admins: only they may empty the bin.
  func isOrganizationAdmin() async throws -> Bool {
    try await api.get("/api/auth/me")["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) }
  }

  /// The live projects the reader can limit a table to, and whether they are a guest. A read that
  /// fails leaves the list empty; creating or saving then answers with the server's own refusal.
  func audienceChoices() async -> TableAudienceChoices {
    var choices = TableAudienceChoices()
    do {
      choices.isGuest = try await api.get("/api/auth/me")["context"]["standing"].text == "guest"
      choices.projects = try await api.get("/api/v1/tasks/projects").items
        .filter { $0["archivedAt"].text.isEmpty }
        .map { TableProjectChoice(id: $0["id"].text, name: $0["name"].text) }
    } catch {
      choices.projects = []
    }
    return choices
  }

  // MARK: Tables

  /// The list, which never creates a database.
  func list(projectID: String?) async throws -> TableListResponse {
    var query: [String: String?] = [:]
    if let projectID { query["projectId"] = projectID }
    return try await read(TableListResponse.self, ClientsLink.api(Self.root, query))
  }

  func detail(_ tableID: String) async throws -> TableDetail {
    try await read(TableDetail.self, table(tableID))
  }

  /// Create a table. The first one also creates the team's database: while that is being made the
    /// request is repeated by itself every two seconds.
  func create(
    name: String, description: String?, projectID: String?, columns: [[String: Any]]?,
    onWaiting: (@MainActor () -> Void)? = nil
  ) async throws -> TableDetail {
    var body: [String: Any] = ["name": name]
    if let description { body["description"] = description }
    if let projectID { body["projectId"] = projectID }
    if let columns { body["columns"] = columns }
    return try await whileGettingReady(onWaiting: onWaiting) {
      try await self.read(TableDetail.self, Self.root, "POST", body)
    }
  }

  /// Rename, describe, or change who can see a table.
  func update(
    _ tableID: String, name: String?, description: String?, audience: TableAudience?
  ) async throws -> TableDetail {
    var body: [String: Any] = [:]
    if let name { body["name"] = name }
    if let description { body["description"] = description }
    if let audience { body["projectId"] = audience.projectID.map { $0 as Any } ?? NSNull() }
    return try await read(TableDetail.self, table(tableID), "PATCH", body)
  }

  /// To the bin: kept for 30 days.
  func delete(_ tableID: String) async throws -> TableDetail {
    try await read(TableDetail.self, table(tableID), "DELETE")
  }

  /// Back from the bin.
  func restore(_ tableID: String) async throws -> TableDetail {
    try await read(TableDetail.self, table(tableID) + "/restore", "POST", [:])
  }

  /// Deleted tables, and per live table its removed columns and deleted rows.
  func bin() async throws -> TableBin {
    try await read(TableBin.self, Self.root + "/bin")
  }

  /// Delete everything in the bin for good.
  func emptyBin() async throws {
    _ = try await api.get(Self.root + "/bin/empty", "POST", [:])
  }

  /// Runs a request again every two seconds while the team's database is being made, telling
  /// `onWaiting` before each wait so the screen can say what is happening.
  private func whileGettingReady<T>(
    onWaiting: (@MainActor () -> Void)?, _ request: () async throws -> T
  ) async throws -> T {
    var waits = 0
    while true {
      do {
        return try await request()
      } catch {
        let waiting = tablesRefusalRead(of: error).code == .databaseBeingCreated
        guard waiting, waits < Self.readyWaits, !Task.isCancelled else { throw error }
        waits += 1
        await onWaiting?()
        try await Task.sleep(for: .seconds(2))
      }
    }
  }

  // MARK: Columns

  func addColumn(_ tableID: String, _ column: [String: Any]) async throws -> TableDetail {
    try await read(TableDetail.self, table(tableID) + "/columns", "POST", column)
  }

  /// Rename, describe, change the choices or the type of a column.
  func updateColumn(_ tableID: String, _ columnID: String, _ update: [String: Any]) async throws -> TableDetail {
    try await read(TableDetail.self, column(tableID, columnID), "PATCH", update)
  }

  /// Remove a column: its values are kept for 30 days.
  func removeColumn(_ tableID: String, _ columnID: String) async throws -> TableDetail {
    try await read(TableDetail.self, column(tableID, columnID), "DELETE")
  }

  func restoreColumn(_ tableID: String, _ columnID: String) async throws -> TableDetail {
    try await read(TableDetail.self, column(tableID, columnID) + "/restore", "POST", [:])
  }

  /// The whole new order of the live columns.
  func reorderColumns(_ tableID: String, _ columnIDs: [String]) async throws -> TableDetail {
    try await read(TableDetail.self, table(tableID) + "/columns/order", "POST", ["columnIds": columnIDs])
  }

  /// What changing a column to another type would empty, asked before the change is saved.
  func typePreview(
    _ tableID: String, _ columnID: String, kind: TableColumnKind, options: [String: Any]
  ) async throws -> TableTypeChangePreview {
    var body: [String: Any] = ["kind": kind.rawValue]
    if !options.isEmpty { body["options"] = options }
    return try await read(TableTypeChangePreview.self, column(tableID, columnID) + "/type-preview", "POST", body)
  }

  // MARK: Rows, views and history

  /// One query, run once: a count, a summary, or one page of rows.
  func query(_ tableID: String, _ document: TableQueryDocument) async throws -> TableQueryResult {
    try await read(TableQueryResult.self, table(tableID) + "/query", "POST", document.wire)
  }

  /// Plain language in, a query document out; nothing is run.
  func draft(_ tableID: String, _ text: String) async throws -> TableQueryDraft {
    try await read(TableQueryDraft.self, table(tableID) + "/query-draft", "POST", ["text": text])
  }

  /// `writeRows` in any mode. The path names the table.
  func write(_ tableID: String, _ body: [String: Any]) async throws -> TableWriteResult {
    let result = try await read(TableWriteResult.self, table(tableID) + "/rows", "POST", body)
    await TablesOwnWrites.note(result.seq)
    return result
  }

  /// The change log, newest first, a page at a time.
  func history(_ tableID: String, cursor: String?) async throws -> TableHistoryResponse {
    var query: [String: String?] = [:]
    if let cursor { query["cursor"] = cursor }
    return try await read(TableHistoryResponse.self, ClientsLink.api(table(tableID) + "/history", query))
  }

  func saveView(
    _ tableID: String, name: String, query: TableQueryDocument, layout: TableViewLayout?
  ) async throws -> TableView {
    var body: [String: Any] = ["name": name, "query": query.wire]
    if let layout {
      body["layout"] = ["hiddenColumns": layout.hiddenColumns, "widths": layout.widths, "footer": layout.footer]
    }
    return try await read(TableView.self, table(tableID) + "/views", "POST", body)
  }

  func updateView(_ tableID: String, _ viewID: String, _ body: [String: Any]) async throws -> TableView {
    try await read(TableView.self, table(tableID) + "/views/" + ClientsLink.segment(viewID), "PATCH", body)
  }

  func deleteView(_ tableID: String, _ viewID: String) async throws {
    _ = try await api.get(table(tableID) + "/views/" + ClientsLink.segment(viewID), "DELETE")
  }

  // MARK: Import and export

  /// Read a file or a document and propose its columns. Nothing is stored and no database is made.
  func previewImport(_ source: [String: Any]) async throws -> TableImportProposal {
    try await read(TableImportProposal.self, Self.root + "/imports/preview", "POST", source)
  }

  /// Start an import: the source again, the reviewed mapping, and a new table's name or the table to add to.
  func startImport(
    _ body: [String: Any], onWaiting: (@MainActor () -> Void)? = nil
  ) async throws -> TableImport {
    try await whileGettingReady(onWaiting: onWaiting) {
      try await self.read(TableImport.self, Self.root + "/imports", "POST", body)
    }
  }

  /// An import's progress and skipped rows.
  func importProgress(_ importID: String) async throws -> TableImport {
    try await read(TableImport.self, Self.root + "/imports/" + ClientsLink.segment(importID))
  }

  /// The whole table, or every row a query matches, as a CSV or Excel file.
  func export(_ tableID: String, format: String, query: TableQueryDocument?) async throws -> Data {
    var body: [String: Any] = ["format": format]
    if let query { body["query"] = query.wire }
    return try await api.previewBytes(
      table(tableID) + "/export", body: JSONSerialization.data(withJSONObject: body))
  }
}
