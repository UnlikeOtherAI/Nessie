import NessieUI
import SwiftUI

/// What one table's page holds between reads: the table, the bar's parts, and the rows or the
/// groups they select, page by page. Changing the parts runs the query again from the first page.
@MainActor
final class TablePageModel: ObservableObject {
  @Published var phase: NessieLoadPhase<TableDetail> = .loading
  /// What the bar has set: on All rows nothing, on a saved view what the view holds.
  @Published var parts: TableQueryParts = .empty
  /// The open view's id; nil on All rows.
  @Published var viewID: String?
  /// The rows the parts select.
  @Published var rows: [TableRow] = []
  /// The groups the parts select, while a summary shows.
  @Published var groups: [[String: TableCellValue]] = []
  /// Where the next page starts; nil once every row the query matched is shown.
  @Published var cursor: String?
  @Published var paging: NessiePagingState = .finished
  /// How many rows the query matched, or groups while a summary shows.
  @Published var total: Int?
  /// The first page is on its way and nothing is shown yet.
  @Published var rowsLoading = false
  /// The sentence for a read of the rows that failed; nil when the last one held.
  @Published var rowsFailure: String?
  /// The columns and reserved fields a query can name.
  @Published var fields: [String: TableQueryField] = [:]

  /// Which read of the rows is the current one; an answer to an older one is dropped.
  private var read = 0
  /// The open view and when it last changed; a view changed since is opened again from itself.
  private var viewStamp = ""
  /// The parts the rows on screen answer.
  private var shownParts: TableQueryParts?

  var detail: TableDetail? {
    if case .loaded(let detail) = phase { return detail }
    return nil
  }

  var selectedView: TableView? { detail?.views.first { $0.id == viewID } }

  /// What makes the page read again: a refresh, or other parts to run.
  struct ReadKey: Hashable {
    let revision: Int
    let parts: TableQueryParts
  }

  func readKey(_ revision: Int) -> ReadKey {
    ReadKey(revision: revision, parts: detail == nil ? .empty : parts)
  }

  /// Reads the table. The view the address names (`?view=`) is opened; a view changed since it was
  /// opened is opened again from what it holds now.
  func load(_ client: TablesClient, tableID: String, view: String? = nil) async {
    if detail == nil {
      if let kept = client.keptDetail(tableID) { show(kept, view: view) } else { phase = .loading }
    }
    do {
      let detail = try await client.detail(tableID)
      guard !Task.isCancelled, client.api.isActive else { return }
      show(detail, view: view)
    } catch {
      guard !Task.isCancelled, client.api.isActive else { return }
      let sentence = tablesRefusalMessage(tablesRefusalRead(of: error))
      if readAccessLost(error) {
        withdraw(sentence)
      } else if detail == nil {
        phase = .failed(sentence)
      } else {
        rowsFailure = sentence
      }
    }
  }

  private func show(_ detail: TableDetail, view: String?) {
    phase = .loaded(detail)
    fields = tableQueryFields(detail)
    adopt(detail, view: view)
  }

  /// The table may no longer be seen: nothing of it stays on screen.
  private func withdraw(_ sentence: String) {
    read += 1
    rows = []
    groups = []
    cursor = nil
    total = nil
    paging = .finished
    rowsLoading = false
    viewStamp = ""
    phase = .failed(sentence)
  }

  private func adopt(_ detail: TableDetail, view routeView: String?) {
    let wanted = detail.views.first { $0.id == routeView }
    let next = stamp(of: wanted)
    guard next != viewStamp else { return }
    viewStamp = next
    viewID = wanted?.id
    parts = tablePartsFromView(wanted)
  }

  private func stamp(of view: TableView?) -> String {
    view.map { $0.id + ":" + $0.updatedAt } ?? "all"
  }

  /// Opens a view, or All rows for nil: its query is what shows.
  func select(view id: String?) {
    guard let detail, id != viewID else { return }
    viewID = id
    let wanted = detail.views.first { $0.id == id }
    viewStamp = stamp(of: wanted)
    parts = tablePartsFromView(wanted)
  }

  /// A view whose layout alone changed here: the bar keeps what it has set.
  func keptLayout(_ view: TableView) {
    viewStamp = stamp(of: view)
  }

  /// The query document the parts describe on this table.
  var document: TableQueryDocument? {
    guard let detail else { return nil }
    return tableQueryDocument(tableKey: detail.table.key, parts: parts, liveKeys: detail.liveColumns.map(\.key))
  }

  /// Runs the query from the first page, as deep as it was read before: a change someone else makes
  /// takes no rows off the screen. An answer to an older read is dropped.
  func run(_ client: TablesClient, tableID: String) async {
    guard let document else { return }
    let requested = parts
    read += 1
    let current = read
    let depth = shownParts == parts ? rows.count : 0
    rowsLoading = true
    rowsFailure = nil
    if rows.isEmpty && groups.isEmpty, let kept = client.keptQuery(tableID, document) {
      show(kept, appended: false, cached: true)
    }
    do {
      var answer = try await client.query(tableID, document)
      while current == read, case .records(let first, let count, let next?, let columns) = answer, first.count < depth {
        guard case .records(let page, _, let after, _) = try await client.query(tableID, document.next(cursor: next))
        else { break }
        answer = .records(rows: first + page, total: count, cursor: after, columns: columns)
      }
      guard current == read, requested == parts, !Task.isCancelled, client.api.isActive else { return }
      show(answer, appended: false)
    } catch {
      guard current == read, !Task.isCancelled, client.api.isActive else { return }
      rowsLoading = false
      // The page after was being read when this began, and its answer was dropped.
      if paging == .loading { paging = cursor == nil ? .finished : .more }
      let sentence = tablesRowsFailure(tablesRefusalRead(of: error), narrowed: parts.isNarrowed)
      if readAccessLost(error) {
        withdraw(sentence)
      } else {
        // A failed read keeps what is shown, unless that answers another filter or sort.
        if shownParts != parts {
          rows = []
          groups = []
          total = nil
          cursor = nil
          paging = .finished
        }
        rowsFailure = sentence
      }
    }
  }

  /// Reads the page after the one shown, while more remain.
  func more(_ client: TablesClient, tableID: String) async {
    guard let document, let cursor, paging == .more, !rowsLoading, shownParts == parts else { return }
    read += 1
    let current = read
    paging = .loading
    do {
      let answer = try await client.query(tableID, document.next(cursor: cursor))
      guard current == read, shownParts == parts, !Task.isCancelled, client.api.isActive else { return }
      show(answer, appended: true)
    } catch {
      guard current == read, !Task.isCancelled, client.api.isActive else { return }
      if readAccessLost(error) {
        withdraw(tablesRefusalMessage(tablesRefusalRead(of: error)))
      } else if tablesRefusalRead(of: error).code == .invalidCursor {
        // The rows changed while scrolling: read again from the top, as the sentence says.
        await run(client, tableID: tableID)
      } else {
        paging = .failed(tablesRefusalMessage(tablesRefusalRead(of: error)))
      }
    }
  }

  private func show(_ answer: TableQueryResult, appended: Bool, cached: Bool = false) {
    rowsLoading = cached
    shownParts = parts
    total = answer.total
    switch answer {
    case .records(let page, _, let next, _):
      rows = appended ? rows + page : page
      groups = []
      cursor = next
      paging = next == nil ? .finished : .more
    case .aggregate(let page, _, _, _):
      groups = appended ? groups + page : page
      rows = []
      cursor = nil
      paging = .finished
    }
  }

  /// Shows the rows again where a summary showed, keeping the sorts that still name something.
  func showRows() {
    parts.summary = nil
    parts.order = tableKeptOrder(parts.order, available: liveKeys)
  }

  func exportTotal(_ view: TableExportView) -> Int? {
    shownParts == view.parts && !rowsLoading && rowsFailure == nil ? total : nil
  }

  func canSelectRows(search: String) -> Bool {
    parts.summary == nil && search == parts.search && shownParts == parts
      && !rowsLoading && rowsFailure == nil && !rows.isEmpty
  }

  /// A previous result or a saved read cannot supply a delete target.
  func deletion(search: String, selection: TableRowSelection?) -> TableRowDeletion? {
    guard detail?.access.canEdit == true, detail?.table.deletedAt == nil,
      canSelectRows(search: search)
    else { return nil }
    return TableRowDeletion(
      viewID: viewID, parts: parts, shown: shownParts, search: search, selection: selection, total: total)
  }

  /// Deletes every row the filter and the search select, if they still number what was confirmed.
  /// Answers the sentence to show.
  func deleteMatching(_ client: TablesClient, tableID: String, target: TableRowDeletion) async -> String {
    guard let key = detail?.table.key else { return tablesText("save.noAnswer") }
    let filter = target.parts.filter ?? .field(TableFieldPredicate(field: "id", comparison: .isNotNull))
    var body: [String: Any] = [
      "table": key, "mode": "deleteWhere", "where": filter.wire, "expectedCount": target.count
    ]
    if !target.parts.trimmedSearch.isEmpty { body["search"] = target.parts.trimmedSearch }
    do {
      let answer = try await client.write(tableID, body)
      await load(client, tableID: tableID, view: viewID)
      await run(client, tableID: tableID)
      if let refused = answer.outcomes.first(where: { !$0.isAccepted }) {
        return tablesRefusalMessage(tablesOutcomeRefusal(refused))
      }
      return tablesCount(
        "query.bulk.deletedByFilter", answer.accepted, ["formatted": tableCount(answer.accepted)])
    } catch {
      return tablesRefusalMessage(tablesRefusalRead(of: error))
    }
  }

  /// The live columns, by key.
  var liveKeys: [String] { detail?.liveColumns.map(\.key) ?? [] }

  /// The columns the list shows: the live ones less the hidden, never none.
  var shownColumns: [TableColumn] {
    guard let detail else { return [] }
    let hidden = Set(parts.hidden)
    let shown = detail.liveColumns.filter { !hidden.contains($0.key) }
    return shown.isEmpty ? detail.liveColumns : shown
  }
}
