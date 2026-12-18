import SwiftUI

struct AccountsActivity: View {
  let api: ChatAPI
  let id: String
  let thread: String?
  let root: String?
  let query: [URLQueryItem]
  let navigate: (String) -> Void
  private var base: String { accountsHome + "/" + id + "/activity" }
  private var endpoint: String { accountsAPI + "/" + id + "/activity" }
  @State private var revision = 0

  var body: some View {
    Group {
      if let thread, UUID(uuidString: thread) != nil {
        AccountsLoad(load: {
          try await api.get(accountsURL(endpoint, [.init(name: "thread", value: thread)]))
        }) { activity in
          if activity["threadId"].text == thread, activity["channel"]["viewerCanPost"] == .flag(false) {
            let room = activity["channel"]
            ChatConversation(api: api, channel: room, thread: thread, root: root, agents: [],
              mentions: ChatMentions(people: [], agents: []), navigate: { target in
                let prefix = "/channels/" + room.id + "/threads/" + thread + "/replies/"
                if target.hasPrefix(prefix) {
                  navigate(accountsURL(base + "/threads/" + thread + "/replies/" + String(target.dropFirst(prefix.count)), historyQuery))
                } else { navigate(target) }
              }, activityOnly: true)
          } else { Text(accountsText("accounts.error")) }
        }
      } else if thread == nil {
        List {
          AccountsLoad(load: { try await api.page(accountsURL(endpoint + "/threads", historyQuery)) }) { result in
            let data = result["data"]
            Text(data.label).font(.headline)
            if data["threads"].items.isEmpty { Text(accountsText("activityHistory.noUpdates")) }
            ForEach(data["threads"].items, id: \.id) { row in
              Button {
                navigate(accountsURL(base + "/threads/" + row.id, historyQuery))
              } label: {
                VStack(alignment: .leading) {
                  Text(row.label.isEmpty ? accountsText("agentLine.activity") : row.label)
                  if let date = chatDate(row["lastUpdateAt"].text.isEmpty ? row["createdAt"].text : row["lastUpdateAt"].text) {
                    Text(date.formatted()).font(.caption).foregroundStyle(.secondary)
                  }
                }
              }
            }
            pageButton(result["meta"]["prevCursor"].text, forward: false)
            pageButton(result["meta"]["nextCursor"].text, forward: true)
          }.id(revision)
        }.refreshable { revision += 1 }
      } else { Text(accountsText("accounts.error")) }
    }.navigationTitle(accountsText("agentLine.activity"))
  }

  private var historyQuery: [URLQueryItem] { query.filter { ["cursor", "direction", "limit"].contains($0.name) } }

  @ViewBuilder private func pageButton(_ cursor: String, forward: Bool) -> some View {
    if !cursor.isEmpty {
      Button(accountsText(forward ? "common.pagination.next" : "common.pagination.previous")) {
        let params = historyQuery.filter { $0.name == "limit" } + [
          URLQueryItem(name: "cursor", value: cursor), URLQueryItem(name: "direction", value: forward ? "forward" : "backward")]
        navigate(accountsURL(base, params))
      }
    }
  }
}
