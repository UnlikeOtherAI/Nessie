import NessieUI
import SwiftUI

/// The place in an import an address names (`…/tables/import?into=&document=&upload=&sheet=&headings=&import=`),
/// read once on arrival.
struct TableImportLink: Equatable {
  let into: String?
  let file: [String: String]
  let sheet: String?
  /// On unless the address says `headings=no`.
  let headings: Bool
  let importID: String?

  init(query: [String: String]) {
    func read(_ name: String) -> String? { query[name].flatMap { $0.isEmpty ? nil : $0 } }
    into = read("into")
    // An upload wins over a document, as on the web.
    if let upload = read("upload") {
      file = ["attachmentId": upload]
    } else {
      file = read("document").map { ["pageId": $0] } ?? [:]
    }
    sheet = read("sheet")
    headings = read("headings") != "no"
    importID = read("import")
  }
}

/// The four steps of an import: where the list is, check the columns, importing, done.
@MainActor
final class TableImportModel: ObservableObject {
  enum Stage: Equatable {
    case source
    case previewFailed(String)
    case documents
    case reading
    case sheets([String])
    case review(TableImportProposal)
    case progress(TableImport?)
    /// Keep the original address so Retry reads the same destination or import.
    case readFailed(TableImportLink, String)
  }

  @Published var stage: Stage = .source
  @Published var problem: String?
  @Published var busy = false
  /// The import is waiting for the team's database to be made.
  @Published var gettingReady = false
  @Published var drafts: [TableImportDraft] = []
  @Published var targets: [Int: TableImportTarget] = [:]
  @Published var name = ""
  @Published var audience: TableAudience = .team
  @Published var choices = TableAudienceChoices()
  @Published var tried = false

  @Published private(set) var directory = TableImportDirectory()

  /// The table the rows go into; nil makes a new one.
  private(set) var into: TableDetail?
  private var file: [String: Any] = [:]
  private var sheet: String?
  private var headings = true
  private let projectID: String?
  private(set) var maxRows: Int

  /// A dismissed sheet can still be awaiting its file or preview. Each opening owns a new model.
  init(into detail: TableDetail? = nil, projectID: String? = nil, maxRows: Int = TableLimits.shipped.maxRows) {
    into = detail
    self.projectID = projectID
    self.maxRows = detail?.limits.maxRows ?? maxRows
  }

  /// Takes the import up where an address says: its table, its file and sheet, or one already started.
  func resume(_ client: TablesClient, link: TableImportLink) async {
    guard stage != .reading else { return }
    problem = nil
    if let importID = link.importID {
      stage = .reading
      do {
        stage = .progress(try await client.importProgress(importID))
      } catch {
        stage = .readFailed(link, tablesRefusalMessage(tablesRefusalRead(of: error)))
      }
      return
    }
    if let tableID = link.into {
      stage = .reading
      do {
        let detail = try await client.detail(tableID)
        into = detail
        maxRows = detail.limits.maxRows
      } catch {
        stage = .readFailed(link, tablesRefusalMessage(tablesRefusalRead(of: error)))
        return
      }
      stage = .source
    }
    sheet = link.sheet
    headings = link.headings
    guard !link.file.isEmpty else { return }
    file = link.file
    await preview(client)
  }

  /// The source as the wire names it.
  private var source: [String: Any] {
    var wire = file
    if let sheet { wire["sheet"] = sheet }
    if !headings { wire["firstRowIsHeadings"] = false }
    return wire
  }

  // MARK: Where is the list?

  func upload(_ client: TablesClient, url: URL) async {
    stage = .source
    guard tableImportableName(url.lastPathComponent) else {
      problem = tablesText("transfer.import.failure.unsupported")
      return
    }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      let access = url.startAccessingSecurityScopedResource()
      defer { if access { url.stopAccessingSecurityScopedResource() } }
      let bytes = try Data(contentsOf: url)
      let uploaded = try await client.api.upload(bytes, name: url.lastPathComponent, mime: Self.mime(url))
      file = ["attachmentId": uploaded["id"].text]
      sheet = nil
      await preview(client)
    } catch {
      problem = tablesRefusalMessage(tablesRefusalRead(of: error))
    }
  }

  private static func mime(_ url: URL) -> String {
    switch url.pathExtension.lowercased() {
    case "csv": return "text/csv"
    case "tsv": return "text/tab-separated-values"
    default: return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    }
  }

  func browse(_ client: TablesClient, spaceID: String? = nil) async {
    switch stage {
    case .source, .previewFailed, .documents: break
    default: return
    }
    guard !busy else { return }
    guard let token = directory.begin(spaceID) else { return }
    stage = .documents
    problem = nil
    do {
      if let spaceID {
        let path = "/api/v1/knowledge/spaces/" + ClientsLink.segment(spaceID) + "/page-summaries"
        let pages = try await client.api.get(path).items
          .filter { TableImportDocument.accepts(kind: $0["kind"].text, title: $0["title"].text) }
          .map { TableImportDocument(id: $0["id"].text, title: $0["title"].text) }
        directory.finish(token, items: pages)
      } else {
        let spaces = try await DocsAPI.everyRow(client.api, "/api/v1/knowledge/spaces", ["includePersonal": "true"])
          .map { TableImportDocument(id: $0["id"].text, title: $0["name"].text) }
        guard directory.pending == token else { return }
        directory.finish(token, items: spaces)
        if let first = spaces.first { await browse(client, spaceID: first.id) }
      }
    } catch {
      directory.finish(token, failure: tablesRefusalMessage(tablesRefusalRead(of: error)))
    }
  }

  func pick(_ client: TablesClient, document: TableImportDocument) async {
    guard stage == .documents, directory.documents.contains(document) else { return }
    file = ["pageId": document.id]
    sheet = nil
    await preview(client)
  }

  // MARK: Reading

  func retryPreview(_ client: TablesClient) async {
    guard case .previewFailed = stage, !busy else { return }
    await preview(client)
  }

  func pick(_ client: TablesClient, sheet name: String) async {
    guard case .sheets(let names) = stage, names.contains(name) else { return }
    sheet = name
    await preview(client)
  }

  func setHeadings(_ client: TablesClient, _ first: Bool) async {
    guard case .review = stage, !busy, headings != first else { return }
    headings = first
    await preview(client)
  }

  /// Reads the file: its columns, their suggested types and three values of each. Nothing is stored.
  private func preview(_ client: TablesClient) async {
    stage = .reading
    problem = nil
    do {
      let proposal = try await client.previewImport(source)
      if proposal.sheets.count > 1 && sheet == nil {
        stage = .sheets(proposal.sheets)
        return
      }
      drafts = proposal.columns.map { column in
        let place = proposal.firstRowIsHeadings
          ? nil : tablesText("transfer.import.columns.placeName", ["number": tableCount(column.source + 1)])
        return TableImportDraft(column: column, placeName: place)
      }
      if let into {
        targets = tableImportTargets(drafts, columns: into.liveColumns)
      } else {
        name = tableImportTableName(proposal.source.name)
        choices = await client.audienceChoices()
        audience = choices.initialAudience(projectID: projectID)
      }
      stage = .review(proposal)
    } catch {
      let refusal = tablesRefusalRead(of: error)
      if refusal.code == nil {
        stage = .previewFailed(sentence(refusal))
      } else {
        stage = .source
        problem = sentence(refusal)
      }
    }
  }

  /// What a failed import says, in the import's own words.
  func sentence(_ refusal: TableRefusalRead) -> String {
    switch refusal.code?.rawValue {
    case "unsupported_file": return tablesText("transfer.import.failure.unsupported")
    case "unreadable_file": return tablesText("transfer.import.failure.unreadable")
    case "import_too_many_rows":
      guard let rows = refusal.count else { return tablesRefusalMessage(refusal) }
      return tablesText(
        "transfer.import.failure.tooManyRows", ["rows": tableCount(rows), "limit": tableCount(maxRows)])
    default: return tablesRefusalMessage(refusal)
    }
  }

  // MARK: Importing

  var mapping: [[String: Any]] {
    into == nil ? tableImportNewMapping(drafts) : tableImportIntoMapping(drafts, targets: targets)
  }

  func begin(_ client: TablesClient) async {
    guard case .review = stage, !busy else { return }
    tried = true
    var body: [String: Any] = ["source": source, "mapping": mapping]
    if let into {
      body["intoTable"] = into.table.id
    } else {
      let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !trimmed.isEmpty, audience != .project(""), tableImportProblems(drafts).isEmpty else { return }
      body["name"] = trimmed
      body["projectId"] = audience.projectID.map { $0 as Any } ?? NSNull()
    }
    guard !mapping.isEmpty else { return }
    busy = true
    problem = nil
    defer {
      busy = false
      gettingReady = false
    }
    do {
      stage = .progress(try await client.startImport(body) { self.gettingReady = true })
    } catch {
      problem = sentence(tablesRefusalRead(of: error))
    }
  }

  /// Reads the import until it ends. It carries on without this screen.
  func follow(_ client: TablesClient) async {
    while case .progress(let held?) = stage, held.isRunning, !Task.isCancelled {
      do { try await Task.sleep(for: .milliseconds(1_500)) } catch { return }
      do {
        let next = try await client.importProgress(held.id)
        guard !Task.isCancelled, client.api.isActive else { return }
        problem = nil
        stage = .progress(next)
      } catch {
        // One missed read is tried again; the sentence stays until a read succeeds.
        problem = tablesRefusalMessage(tablesRefusalRead(of: error))
      }
    }
  }
}
