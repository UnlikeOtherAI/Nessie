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
  @State private var history: ChatValue?
  @State private var failed = false

  var body: some View {
    Group {
      if let thread, UUID(uuidString: thread) != nil {
        threadPage(thread)
      } else if thread == nil {
        historyList
      } else { Text(accountsText("accounts.error")) }
    }.navigationTitle(accountsText("agentLine.activity"))
  }

  private func threadPage(_ thread: String) -> some View {
    let load: () async throws -> ChatValue = {
      try await api.get(accountsURL(endpoint, [.init(name: "thread", value: thread)]))
    }
    return AccountsLoad(load: load) { activity in
      if activity["threadId"].text == thread, activity["channel"]["viewerCanPost"] == .flag(false) {
        VStack(alignment: .leading, spacing: 0) {
          if !activity.label.isEmpty { Text(activity.label).font(.subheadline).padding(.horizontal) }
          conversation(activity["channel"], thread: thread)
        }
      } else { Text(accountsText("accounts.error")) }
    }
  }

  private func conversation(_ room: ChatValue, thread: String) -> some View {
    ChatConversation(api: api, channel: room, thread: thread, root: root, agents: [],
      mentions: ChatMentions(people: [], agents: []), navigate: { target in
        let prefix = "/channels/" + room.id + "/threads/" + thread + "/replies/"
        guard target.hasPrefix(prefix) else { return navigate(target) }
        let reply = String(target.dropFirst(prefix.count))
        navigate(accountsURL(base + "/threads/" + thread + "/replies/" + reply, historyQuery))
      }, activityOnly: true)
  }

  private var historyList: some View {
    ThemedList {
      if failed { Text(accountsText("agents.error")).foregroundStyle(.secondary) }
      if let history { rows(history) } else if !failed { ProgressView() }
    }
    .refreshable { await readHistory() }
    // The web reads this list again every 15 seconds.
    .task(id: revision) {
      while !Task.isCancelled {
        await readHistory()
        try? await Task.sleep(nanoseconds: 15_000_000_000)
      }
    }
  }

  private func readHistory() async {
    do {
      history = try await api.page(accountsURL(endpoint + "/threads", historyQuery))
      failed = false
    } catch {
      if (error as? ChatFailure).map({ [401, 403, 404].contains($0.status) }) == true { history = nil }
      failed = !Task.isCancelled
    }
  }

  @ViewBuilder private func rows(_ result: ChatValue) -> some View {
    let data = result["data"]
    if !data.label.isEmpty { Text(data.label).font(.headline) }
    if data["threads"].items.isEmpty { Text(accountsText("activityHistory.noUpdates")) }
    ForEach(data["threads"].items, id: \.id) { row in
      Button {
        navigate(accountsURL(base + "/threads/" + row.id, historyQuery))
      } label: {
        VStack(alignment: .leading) {
          Text(row["title"].text.isEmpty ? accountsText("agentLine.activity") : row["title"].text)
          Text(updatedLine(row)).font(.subheadline).foregroundStyle(.secondary)
          if let started = chatDate(row["createdAt"].text) {
            Text(accountsText("activityHistory.started") + " " + Self.date(started))
              .font(.caption).foregroundStyle(.secondary)
          }
        }
      }
    }
    pageButton(result["meta"]["prevCursor"].text, forward: false)
    pageButton(result["meta"]["nextCursor"].text, forward: true)
  }

  private static func date(_ value: Date) -> String {
    value.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened).locale(chatLocale()))
  }

  private func updatedLine(_ row: ChatValue) -> String {
    guard let updated = chatDate(row["lastUpdateAt"].text) else { return accountsText("activityHistory.noUpdates") }
    return accountsText("activityHistory.updated", ["date": Self.date(updated)])
  }

  private var historyQuery: [URLQueryItem] { query.filter { ["cursor", "direction", "limit"].contains($0.name) } }

  @ViewBuilder private func pageButton(_ cursor: String, forward: Bool) -> some View {
    if !cursor.isEmpty {
      Button(accountsText(forward ? "common.pagination.next" : "common.pagination.previous")) {
        let params = historyQuery.filter { $0.name == "limit" } + [
          URLQueryItem(name: "cursor", value: cursor),
          URLQueryItem(name: "direction", value: forward ? "forward" : "backward")]
        navigate(accountsURL(base, params))
      }
    }
  }
}
