import NessieUI
import SwiftUI

/// Rows the server hands out page by page, newest first. A row sent twice shows once, as it was last sent.
struct OrgFeed<Content: View>: View {
  let session: AdminSession
  /// The first page. The next ones add `cursor=`.
  let path: String
  let failure: String
  var refusal: (ChatFailure) -> String? = { _ in nil }
  /// What a row is known by.
  let key: String
  let more: String
  /// The rows of one page, and where the next one starts; empty at the end.
  let page: (ChatValue) -> (rows: [ChatValue], next: String)
  @ViewBuilder let content: ([ChatValue]) -> Content
  @State private var rows: [ChatValue] = []
  @State private var next = ""
  @State private var loaded = false
  @State private var problem: String?
  @State private var attempt = 0
  @StateObject private var older = OrgAction()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let problem {
        NessieErrorState(problem, layout: .inline) { attempt += 1 }
      } else if loaded {
        content(rows)
        if !next.isEmpty {
          NessieLoadMore(
            older.busy ? .loading : older.error.map { NessiePagingState.failed($0) } ?? .more, title: more,
            action: readOlder)
        }
      } else {
        NessieSpinner().frame(maxWidth: .infinity)
      }
    }
    .task(id: "\(path)|\(attempt)|\(session.api.credentialRevision)") { await read() }
  }

  @MainActor private func read() async {
    problem = nil
    loaded = false
    do {
      let answer = page(try await session.page(path))
      guard !Task.isCancelled else { return }
      rows = answer.rows
      next = answer.next
      loaded = true
    } catch {
      guard !Task.isCancelled else { return }
      problem = (error as? ChatFailure).flatMap(refusal) ?? failure
    }
  }

  private func readOlder() {
    let asked = path
    let cursor = next
    older.run(message: { _ in failure }) {
      let nextPath = asked + (asked.contains("?") ? "&" : "?") + "cursor=" + orgQuery(cursor)
      let answer = page(try await session.page(nextPath))
      guard asked == path, cursor == next else { return }
      let sent = Set(answer.rows.map { $0[key].text })
      rows = rows.filter { !sent.contains($0[key].text) } + answer.rows
      next = answer.next
    }
  }
}
