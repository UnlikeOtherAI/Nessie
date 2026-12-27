import SwiftUI

private struct InboxRow: Identifiable {
  let id: String
  let item: ChatValue
}

struct ChatInbox: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channels: [ChatValue]
  let agents: [ChatValue]
  let mentions: ChatMentions
  let unreadMessages: Bool
  let channelID: String?
  let navigate: (String) -> Void
  @State private var items: [ChatValue] = []
  @State private var unread = false
  @State private var problem: String?
  @State private var cursor: String?
  @State private var loaded = false
  @State private var loadingMore = false
  @State private var markingRead: Set<String> = []
  @State private var markingAllRead = false
  /// Later pages are loaded; a refresh of the first would drop them.
  @State private var extended = false
  @State private var loadedPath: String?
  @Environment(\.scenePhase) private var scenePhase

  @MainActor private func load(_ append: Bool = false, returning: Bool = false) async {
    guard !append || (!loadingMore && cursor != nil) else { return }
    if append { loadingMore = true }
    defer { if append { loadingMore = false } }
    let unreadFilter = unread
    let filterChannel = channelID
    var target = URLComponents()
    target.path = unreadMessages ? "/api/v1/messaging/channels/unread" : "/api/v1/messaging/threads/activity"
    var query: [URLQueryItem] = []
    if unreadMessages, let filterChannel { query.append(.init(name: "channelId", value: filterChannel)) }
    if !unreadMessages, unreadFilter { query.append(.init(name: "unread", value: "true")) }
    if append, let cursor { query.append(.init(name: "cursor", value: cursor)) }
    if !query.isEmpty { target.queryItems = query }
    guard let path = target.string else { return }
    if returning && extended && path == loadedPath { return }
    do {
      let result = try await api.get(path)
      try Task.checkCancellation()
      guard unreadFilter == unread && filterChannel == channelID else { return }
      var seen = Set<String>()
      items = ((append ? items : []) + result["items"].items).filter {
        seen.insert(rowID($0)).inserted
      }
      cursor = result["hasMore"].yes && !result["nextCursor"].text.isEmpty
        ? result["nextCursor"].text : nil
      problem = nil
      if !append { loadedPath = path }
      loaded = true
      extended = append
    } catch where !Task.isCancelled && unreadFilter == unread && filterChannel == channelID {
      if (error as? ChatFailure)?.refusedDefinitively == true {
        items = []
        cursor = nil
        extended = false
        loaded = false
        loadedPath = nil
      }
      problem = error.localizedDescription
    } catch {}
  }

  private func rowID(_ item: ChatValue) -> String {
    if unreadMessages {
      return channelID != nil ? item["href"].text : item["channelId"].text
    }
    return item["rootMessageId"].text
  }

  private func markUnreadItemRead(_ item: ChatValue) {
    let key = rowID(item)
    guard markingRead.insert(key).inserted else { return }
    Task {
      defer { markingRead.remove(key) }
      do {
        var body: [String: Any] = ["channelIds": [item["channelId"].text]]
        let thread = item["threadId"].text
        if !thread.isEmpty { body["threadId"] = thread }
        _ = try await api.page("/api/v1/messaging/channels/unread/read", "POST", body)
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
        await load()
      } catch { problem = error.localizedDescription }
    }
  }

  private func markAllUnreadRead() {
    guard !markingAllRead else { return }
    markingAllRead = true
    Task {
      defer { markingAllRead = false }
      do {
        let body: [String: Any] = channelID.map { ["channelIds": [$0]] } ?? [:]
        _ = try await api.page("/api/v1/messaging/channels/unread/read", "POST", body)
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
        await load()
      } catch { problem = error.localizedDescription }
    }
  }

  private func markRead(_ item: ChatValue) {
    let root = item["rootMessageId"].text
    guard markingRead.insert(root).inserted else { return }
    Task {
      defer { markingRead.remove(root) }
      do {
        try await api.get("/api/v1/messaging/threads/" + item["threadId"].text + "/read", "POST", [
          "rootMessageId": root, "lastReadMessageId": item["latestReply"].id,
        ])
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
        await load()
      } catch { problem = error.localizedDescription }
    }
  }
  var body: some View {
    List {
      ForEach(ActivityListSlot.allCases, id: \.self) { slot in
        switch slot {
        case .filter:
          if !unreadMessages {
            Toggle(L("Only unread replies"), isOn: $unread)
          } else if !items.isEmpty {
            HStack {
              Spacer()
              Button(L("Mark all as read")) { markAllUnreadRead() }
                .font(.subheadline.weight(.medium))
                .disabled(markingAllRead)
            }
          }
        case .list:
          ForEach(ActivityBodySlot.allCases, id: \.self) { part in
            switch part {
            case .status:
              if let problem {
                Button(problem + " · " + L("Try again")) { Task { await load() } }
              } else if !loaded {
                ProgressView()
              } else if items.isEmpty {
                Text(L(unreadMessages ? "No unread messages" : "No thread activity yet"))
                  .foregroundStyle(palette.textMuted)
              }
            case .items:
              ForEach(items.map { InboxRow(id: rowID($0), item: $0) }) { row in
                let item = row.item
                if unreadMessages {
                  // A withheld message has no thread to mark; the web offers no action on it.
                  let restricted = item["latestMessage"]["restricted"].yes
                  UnreadMessageRow(item: item) { navigate(item["href"].text) }
                    .swipeActions(edge: .trailing) {
                      if !restricted {
                        Button(L("Mark read")) { markUnreadItemRead(item) }.tint(palette.link)
                      }
                    }
                    .contextMenu {
                      if !restricted {
                        Button(L("Mark read"), systemImage: "checkmark.circle") { markUnreadItemRead(item) }
                      }
                    }
                } else {
                  let conversation = "/channels/" + item["channelId"].text + "/threads/" + item["threadId"].text
                  let replies = conversation + "/replies/" + item["rootMessageId"].text
                  let title = item["threadTitle"].text
                  let channel = channels.first { $0.id == item["channelId"].text }
                  let channelLabel = (channel?["type"].text == "standard" ? "#" : "") + item["channelLabel"].text
                  VStack(alignment: .leading, spacing: 8) {
                    Button {
                      navigate(title.isEmpty ? replies : conversation)
                    } label: {
                      VStack(alignment: .leading, spacing: 4) {
                        Text(title.isEmpty ? channelLabel : title).font(.headline)
                        if !title.isEmpty {
                          Text(channelLabel).font(.caption).foregroundStyle(palette.textMuted)
                        }
                      }
                    }
                    HStack {
                      Button(repliesLabel(item["replyCount"].count)) { navigate(replies) }
                      Spacer()
                      if item["unread"].yes {
                        Button(L("Mark read")) { markRead(item) }
                          .disabled(markingRead.contains(item["rootMessageId"].text))
                      }
                    }.font(.footnote)
                    if let channel {
                      ChatConversation(
                        api: api, channel: channel, thread: item["threadId"].text,
                        root: item["rootMessageId"].text,
                        agents: agents, mentions: mentions, navigate: navigate, inline: true)
                    } else {
                      ChatMarkdown(text: item["root"]["content"].text)
                      ChatMarkdown(text: item["latestReply"]["content"].text)
                    }
                  }.buttonStyle(.borderless)
                }
              }
            }
          }
        case .pagination:
          if cursor != nil {
            Button(L("Load more")) { Task { await load(true) } }.disabled(loadingMore)
          }
        }
      }.listRowBackground(palette.surface)
    }
    .listStyle(.plain)
    .listRowSeparatorTint(palette.divider)
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .task(id: [api.owner, channelID ?? "", String(unread)]) { await load(returning: true) }
    .refreshable { await load() }
    .followsPersonEvents(api, unreadMessages ? PersonEventNames.unreadMessages : PersonEventNames.threads) {
      if loaded && !extended { await load() }
    }
    // The unread list is read again every 15 seconds while on screen, and at once on coming back.
    .task(id: [api.owner, channelID ?? "", scenePhase == .active ? "on" : "off"]) {
      guard unreadMessages, scenePhase == .active else { return }
      while !Task.isCancelled {
        if loaded && !extended { await load() }
        do { try await Task.sleep(for: .seconds(15)) } catch { return }
      }
    }
  }
}
