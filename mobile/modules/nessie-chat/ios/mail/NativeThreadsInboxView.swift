import SwiftUI
import UIKit

struct NativeThreadsInboxView: View {
  private struct ThreadActivityRow: Identifiable {
    let item: ChatValue
    var id: String { item["rootMessageId"].text }
  }

  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let navigate: (String) -> Void
  let bar: ChatPageBar?

  @State private var items: [ChatValue] = []
  @State private var unreadOnly = false
  @State private var unreadTotal = 0
  @State private var cursor: String?
  @State private var loading = false
  @State private var loadingMore = false
  @State private var markingAll = false
  @State private var busyRows: Set<String> = []
  @State private var error: String?

  var body: some View {
    VStack(spacing: 0) {
      filterHeader
      Divider().overlay(palette.divider)
      content
    }
    .background(palette.surface)
    .foregroundStyle(palette.text)
    .navigationTitle(L("Threads"))
    .navigationBarTitleDisplayMode(.inline)
    .toolbar {
      if bar == nil {
        ToolbarItem(placement: .topBarTrailing) {
          if unreadTotal > 0 {
            Button(L("Mark all as read")) { Task { await markAllRead() } }
              .disabled(markingAll)
          }
        }
      }
    }
    .task(id: unreadOnly) { await load(append: false) }
    .refreshable { await load(append: false) }
  }

  private var filterHeader: some View {
    HStack(spacing: 8) {
      filterChip(title: L("All"), selected: !unreadOnly) { unreadOnly = false }
      filterChip(title: L("Unread"), selected: unreadOnly) { unreadOnly = true }
      Spacer()
      if unreadTotal > 0 {
        if bar != nil {
          Button(L("Mark all as read")) { Task { await markAllRead() } }
            .font(.caption.weight(.semibold))
            .foregroundStyle(palette.link)
            .disabled(markingAll)
        } else {
          Text(String(format: L("%lld unread"), Int64(unreadTotal)))
            .font(.caption.weight(.semibold))
            .monospacedDigit()
            .foregroundStyle(palette.textMuted)
        }
      }
    }
    .padding(.horizontal, 14)
    .padding(.vertical, 8)
    .background(palette.surface)
  }

  private func filterChip(title: String, selected: Bool, action: @escaping () -> Void) -> some View {
    Button {
      UISelectionFeedbackGenerator().selectionChanged()
      action()
    } label: {
      Text(title)
        .font(.subheadline.weight(selected ? .semibold : .medium))
        .foregroundStyle(selected ? palette.contentOnAccent : palette.text)
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .background(selected ? palette.contentAccent : palette.controlSurface, in: Capsule())
    }
    .buttonStyle(.plain)
  }

  @ViewBuilder private var content: some View {
    if loading && items.isEmpty {
      ProgressView()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else if let error, items.isEmpty {
      ContentUnavailableView {
        Label(L("Threads could not load"), systemImage: "exclamationmark.triangle")
      } description: {
        Text(error)
      } actions: {
        Button(L("Try again")) { Task { await load(append: false) } }
          .buttonStyle(.borderedProminent)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else if items.isEmpty {
      ContentUnavailableView(
        L(unreadOnly ? "No unread threads" : "No thread activity yet"),
        systemImage: "bubble.left.and.bubble.right"
      )
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else {
      List {
        if let error {
          Text(error)
            .font(.caption)
            .foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        }
        ForEach(items.map(ThreadActivityRow.init)) { row in
          threadRow(row.item)
            .listRowBackground(palette.surface)
            .listRowSeparatorTint(palette.divider)
        }
        if cursor != nil {
          Button {
            Task { await load(append: true) }
          } label: {
            HStack {
              Spacer()
              if loadingMore { ProgressView() } else { Text(L("Load more")) }
              Spacer()
            }
          }
          .disabled(loadingMore)
          .listRowBackground(palette.surface)
        }
      }
      .listStyle(.plain)
      .scrollContentBackground(.hidden)
      .background(palette.surface)
    }
  }

  private func threadRow(_ item: ChatValue) -> some View {
    let channelID = item["channelId"].text
    let threadID = item["threadId"].text
    let rootID = item["rootMessageId"].text
    let title = item["threadTitle"].text
    let channelLabel = item["channelLabel"].text
    let rootContent = item["root"]["content"].text
    let latestContent = item["latestReply"]["content"].text
    let latestAuthor = item["latestReply"]["author"]["displayName"].text
    let latestAt = item["latestReply"]["createdAt"].text
    let replyCount = item["replyCount"].count
    let isUnread = item["unread"].yes
    let repliesPath = "/channels/\(channelID)/threads/\(threadID)/replies/\(rootID)"
    let conversationPath = "/channels/\(channelID)/threads/\(threadID)"

    return Button {
      navigate(title.isEmpty ? repliesPath : conversationPath)
    } label: {
      HStack(alignment: .top, spacing: 10) {
        Circle()
          .fill(isUnread ? palette.contentAccent : Color.clear)
          .frame(width: 8, height: 8)
          .padding(.top, 6)
        VStack(alignment: .leading, spacing: 4) {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(title.isEmpty ? channelLabel : title)
              .font(.body.weight(isUnread ? .semibold : .medium))
              .foregroundStyle(palette.text)
              .lineLimit(1)
            Spacer(minLength: 6)
            Text(MailDateFormatting.tabular(latestAt))
              .font(.caption)
              .monospacedDigit()
              .foregroundStyle(palette.textMuted)
          }
          if !title.isEmpty {
            Text(channelLabel)
              .font(.caption)
              .foregroundStyle(palette.textMuted)
              .lineLimit(1)
          }
          if !rootContent.isEmpty {
            Text(rootContent)
              .font(.subheadline)
              .foregroundStyle(palette.text)
              .lineLimit(2)
          }
          if !latestContent.isEmpty && latestContent != rootContent {
            Text((latestAuthor.isEmpty ? "" : latestAuthor + ": ") + latestContent)
              .font(.caption)
              .foregroundStyle(palette.textMuted)
              .lineLimit(2)
          }
          HStack(spacing: 10) {
            Button(repliesLabel(replyCount)) { navigate(repliesPath) }
              .font(.caption.weight(.semibold))
              .foregroundStyle(palette.link)
            Spacer()
            if isUnread {
              Button(L("Mark read")) { Task { await markThreadRead(item) } }
                .font(.caption.weight(.semibold))
                .foregroundStyle(palette.link)
                .disabled(busyRows.contains(rootID))
            }
          }
          .padding(.top, 2)
        }
      }
      .padding(.vertical, 4)
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .swipeActions(edge: .leading, allowsFullSwipe: true) {
      if isUnread {
        Button {
          Task { await markThreadRead(item) }
        } label: {
          Label(L("Mark read"), systemImage: "checkmark.circle")
        }
        .tint(palette.contentAccent)
      }
    }
  }

  private func load(append: Bool) async {
    guard api.isActive, !append || (!loadingMore && cursor != nil) else { return }
    if append { loadingMore = true } else { loading = true }
    defer { if append { loadingMore = false } else { loading = false } }
    var components = URLComponents()
    components.path = "/api/v1/messaging/channels/inbox/threads"
    var query: [URLQueryItem] = []
    if unreadOnly { query.append(URLQueryItem(name: "unread", value: "true")) }
    if append, let cursor { query.append(URLQueryItem(name: "cursor", value: cursor)) }
    if !query.isEmpty { components.queryItems = query }
    guard let path = components.string else { return }
    do {
      let data = try await api.get(path)
      guard !Task.isCancelled else { return }
      var seen = Set<String>()
      let combined = (append ? items : []) + data["items"].items
      items = combined.filter { seen.insert($0["rootMessageId"].text).inserted }
      unreadTotal = data["unreadTotal"].count
      let next = data["nextCursor"].text
      cursor = data["hasMore"].yes && !next.isEmpty ? next : nil
      error = nil
    } catch is CancellationError {
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func markThreadRead(_ item: ChatValue) async {
    let rootID = item["rootMessageId"].text
    let threadID = item["threadId"].text
    let latestID = item["latestReply"].id
    guard !rootID.isEmpty, !threadID.isEmpty, busyRows.insert(rootID).inserted else { return }
    defer { busyRows.remove(rootID) }
    UISelectionFeedbackGenerator().selectionChanged()
    let snapshot = items
    let snapshotUnread = unreadTotal
    if unreadOnly {
      items.removeAll { $0["rootMessageId"].text == rootID }
    } else if let idx = items.firstIndex(where: { $0["rootMessageId"].text == rootID }),
              case .object(var obj) = items[idx] {
      obj["unread"] = .flag(false)
      items[idx] = .object(obj)
    }
    unreadTotal = max(0, unreadTotal - 1)
    do {
      _ = try await api.page("/api/v1/messaging/threads/\(threadID)/read", "POST", [
        "rootMessageId": rootID,
        "lastReadMessageId": latestID,
      ])
      NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "threads"])
      await load(append: false)
    } catch {
      items = snapshot
      unreadTotal = snapshotUnread
      self.error = error.localizedDescription
    }
  }

  private func markAllRead() async {
    guard !markingAll, api.isActive else { return }
    markingAll = true
    defer { markingAll = false }
    UISelectionFeedbackGenerator().selectionChanged()
    let snapshot = items
    let snapshotUnread = unreadTotal
    if unreadOnly {
      items.removeAll()
    } else {
      items = items.map { item in
        guard case .object(var obj) = item else { return item }
        obj["unread"] = .flag(false)
        return .object(obj)
      }
    }
    unreadTotal = 0
    do {
      _ = try await api.page("/api/v1/messaging/channels/inbox/mark-read", "POST", ["scope": "threads"])
      NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "threads"])
      await load(append: false)
    } catch {
      items = snapshot
      unreadTotal = snapshotUnread
      self.error = error.localizedDescription
    }
  }
}
