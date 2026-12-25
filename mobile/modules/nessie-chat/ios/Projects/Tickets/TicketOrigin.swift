import NessieUI
import SwiftUI

/// Where a ticket came from: the item it mirrors on a connected tool, and the Clients conversations it
/// was made from, with Open only for a reader who may read them.
struct TicketOrigin: View {
  @ObservedObject var store: TicketStore
  @Environment(\.openURL) private var openURL

  var body: some View {
    let link = store.held["externalLink"]
    let support = store.held["supportSources"]
    let source = store.held["clientConversation"]
    if !link["externalUrl"].text.isEmpty || support != .null || source != .null {
      NessieSection {
        if let url = URL(string: link["externalUrl"].text), ["https", "http"].contains(url.scheme ?? "") {
          NessieListRow(
            ticketsText("board.openExternal", [
              "key": link["externalKey"].text, "provider": ticketsProvider(link["provider"].text)
            ]),
            leading: .icon(.externalLink)
          ) { openURL(url) }
        }
        if support != .null {
          supported(support)
        } else if source != .null {
          NessieListRow(
            ticketsText("taskDialog.fromConversation"),
            subtitle: source["readable"].yes ? ticketsText("taskDialog.openConversation") : nil,
            leading: .icon(.message), accessory: source["readable"].yes ? .chevron : .none,
            action: source["readable"].yes ? { open(source["conversationId"].text) } : nil)
        }
      }
    }
  }

  @ViewBuilder private func supported(_ support: ChatValue) -> some View {
    NessieListRow(ticketsText("triage." + support["triage"].text), leading: .icon(.message))
    ForEach(support["sources"].items, id: \.self) { row in
      let summaries = row["summaries"].items.map(\.text).joined(separator: "\n")
      NessieListRow(
        row["channel"].text, subtitle: summaries.isEmpty ? ticketsText("taskDialog.openConversation") : summaries,
        accessory: .chevron, subtitleLines: 8
      ) { open(row["conversationId"].text) }
    }
    if support["restricted"].count > 0 {
      NessieListRow(ticketsText("triage.restricted", ["count": String(support["restricted"].count)]))
    }
  }

  private func open(_ conversation: String) {
    store.onOpenRoute?("/comms/conversations/" + ClientsLink.segment(conversation))
  }
}

extension TicketStore {
  /// The board settings tab that edits what a field offers; nil for a ticket on no board.
  func manageBoard(_ tab: String) -> (() -> Void)? {
    guard !projectID.isEmpty, !boardID.isEmpty, let open = onOpenRoute else { return nil }
    let path = ProjectsRoute.boardSettings(projectID, boardID, tab: tab)
    return { open(path) }
  }
}
