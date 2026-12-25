import NessieUI
import SwiftUI

/// One document the server found, with the words around what matched.
struct DocsSearchHit: Identifiable {
  let page: ChatValue
  let snippet: String
  var id: String { page.id }
}

/// The most one ranked search answers with. It has no further page.
private let docsSearchLimit = 50

extension DocsAPI {
  /// The server's search over what this person may read; `spaceID` keeps it to one space.
  static func search(_ api: ChatAPI, query: String, spaceID: String?) async throws -> [DocsSearchHit] {
    var body: [String: Any] = ["query": query, "limit": docsSearchLimit]
    if let spaceID { body["spaceId"] = spaceID }
    return try await api.get("/api/v1/knowledge/search", "POST", body).items
      .map { DocsSearchHit(page: $0["page"], snippet: $0["snippet"].text) }
      .filter { !$0.id.isEmpty }
  }
}

/// Stands in place of a list while words are in its search field.
struct DocsSearchResults: View {
  let api: ChatAPI
  var spaceID: String?
  let query: String
  let open: (ChatValue) -> Void

  @State private var phase: NessieLoadPhase<[DocsSearchHit]> = .loading
  @State private var revision = 0

  private struct Asked: Equatable {
    let query: String
    let revision: Int
  }

  var body: some View {
    NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: results)
      .task(id: Asked(query: query, revision: revision)) { await search() }
  }

  @ViewBuilder private func results(_ hits: [DocsSearchHit]) -> some View {
    if hits.isEmpty {
      NessieEmptyState(docsText("search.none"), icon: .search)
    } else {
      NessieSection {
        ForEach(hits) { hit in
          NessieListRow(
            hit.page["title"].text.isEmpty ? projectsText("common.activity.untitled") : hit.page["title"].text,
            subtitle: hit.snippet.isEmpty ? DevTime.relative(hit.page["updatedAt"].text) : hit.snippet,
            leading: .icon(DocsPage(hit.page)?.icon ?? .fileText, tone: .info),
            accessory: .chevron
          ) { open(hit.page) }
        }
      }
      if hits.count >= docsSearchLimit {
        NessieNotice(docsText("search.capped", ["shown": String(hits.count)]), tone: .info).nessiePageMargin()
      }
    }
  }

  @MainActor private func search() async {
    do {
      // Waits out the typing; the task is cancelled by the next letter.
      try await Task.sleep(for: .milliseconds(300))
      let hits = try await DocsAPI.search(api, query: query, spaceID: spaceID)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(hits)
    } catch is CancellationError {
      return
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed((error as? ChatFailure)?.message ?? docsText("search.failed"))
    }
  }
}
