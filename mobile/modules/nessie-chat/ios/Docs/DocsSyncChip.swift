import NessieUI
import SwiftUI

/// Documents' way to a computer's Sync tab: one line about the reader's own computers that keep these documents
/// in a folder. A request waiting for them comes first, then a sync that needs them, then where it syncs to.
struct DocsSyncLine {
  let computerID: String
  let title: String
  let urgent: Bool

  init?(_ computers: [ChatValue]) {
    let needsThem = computers.first {
      ["needs_reauthorization", "error"].contains($0["status"].text)
        || ($0["openConflicts"].count > 0 && ["live", "paused"].contains($0["status"].text))
    }
    let live = computers.filter { $0["status"].text == "live" }
    let chosen: ChatValue
    if let requested = computers.first(where: { $0["status"].text == "requested" }) {
      chosen = requested
      title = docsText("sync.requested", ["name": requested["name"].text])
      urgent = true
    } else if let needsThem {
      chosen = needsThem
      title = docsText("sync.needsYou", ["name": needsThem["name"].text])
      urgent = true
    } else if let first = live.first {
      chosen = first
      title = live.count == 1
        ? docsText("sync.toOne", ["name": first["name"].text]) : docsCount("sync.computers", live.count)
      urgent = false
    } else if let paused = computers.first(where: { $0["status"].text == "paused" }) {
      chosen = paused
      title = docsText("sync.paused", ["name": paused["name"].text])
      urgent = false
    } else {
      return nil
    }
    computerID = chosen["executorId"].text
  }

  var address: String { "/admin/computers/" + ClientsLink.segment(computerID) + "?tab=sync" }
}

/// Draws nothing when no computer of the reader's syncs.
struct DocsSyncChip: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  @State private var line: DocsSyncLine?

  var body: some View {
    Group {
      if let line {
        NessieSection {
          NessieListRow(
            line.title, leading: .icon(.refresh, tone: line.urgent ? .warning : .neutral), accessory: .chevron
          ) { navigate(line.address) }
        }
      } else {
        LoadStandIn()
      }
    }
    .task { await load() }
    .modifier(ClientsInboxLive(
      api: api, key: "docs:folder-sync", interval: 60, events: ["executor.folder_sync"]
    ) { await load() })
  }

  @MainActor private func load() async {
    do {
      let answer = try await api.get("/api/v1/executors/folder-sync")
      guard !Task.isCancelled, api.isActive else { return }
      line = DocsSyncLine(answer["computers"].items)
    } catch {
      // A doorway, not the page: what was last known stays, unless the server says it is no longer theirs.
      if DocsAPI.withdrawn(error) { line = nil }
    }
  }
}
