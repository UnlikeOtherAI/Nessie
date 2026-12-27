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
  /// Kept on this device, as on the web (`thread-inbox-filter.ts`).
  @AppStorage("nessie.threads.unreadOnly") private var unreadOnly = false
  @State private var unreadTotal = 0
  @State private var cursor: String?
  @State private var loading = false
  @State private var loadingMore = false
  @State private var markingAll = false
  @State private var busyRows: Set<String> = []
  @State private var error: String?
  @State private var directory: ChatDirectory?
  /// Rows from later pages are on screen, so reading the first page again must not replace them.
  @State private var paged = false
  @State private var loadedFilter: Bool?
  @State private var visible = false
  @Environment(\.scenePhase) private var scenePhase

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
    .task(id: unreadOnly) {
      let returning = loadedFilter == unreadOnly
      if returning && paged { return }
      await load(append: false, quiet: returning)
    }
    .task { await loadDirectory() }
    .task(id: [String(unreadOnly), scenePhase == .active ? "active" : "inactive", String(visible)]) {
      while visible, scenePhase == .active, !Task.isCancelled {
        do { try await Task.sleep(nanoseconds: 15_000_000_000) } catch { return }
        if !paged && busyRows.isEmpty && !markingAll { await load(append: false, quiet: true) }
      }
    }
    .onAppear { visible = true }
    .onDisappear { visible = false }
    .refreshable { await load(append: false) }
    .followsPersonEvents(api, PersonEventNames.threads) {
      if !paged && busyRows.isEmpty && !markingAll { await load(append: false, quiet: true) }
    }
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
          .buttonStyle(.prominent)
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
    ThreadInboxCard(
      api: api, item: item, directory: directory, marking: busyRows.contains(item["rootMessageId"].text),
      navigate: navigate
    ) { Task { await markThreadRead(item) } }
    .swipeActions(edge: .leading, allowsFullSwipe: true) {
      if item["unread"].yes {
        Button {
          Task { await markThreadRead(item) }
        } label: {
          Label(L("Mark read"), systemImage: "checkmark.circle")
        }
        .tint(palette.contentAccent)
      }
    }
  }

  /// The rooms, agents and people the cards' messages and reply boxes need.
  private func loadDirectory() async {
    directory = api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation)
    if directory == nil { directory = try? await ChatDirectory.read(api) }
  }

  private func load(append: Bool, quiet: Bool = false) async {
    guard api.isActive, !append || (!loadingMore && cursor != nil) else { return }
    let filter = unreadOnly
    var components = URLComponents()
    components.path = "/api/v1/messaging/channels/inbox/threads"
    var query: [URLQueryItem] = []
    if unreadOnly { query.append(URLQueryItem(name: "unread", value: "true")) }
    if append, let cursor { query.append(URLQueryItem(name: "cursor", value: cursor)) }
    if !query.isEmpty { components.queryItems = query }
    guard let path = components.string else { return }
    if !append && loadedFilter != filter {
      items = []
      unreadTotal = 0
      cursor = nil
      paged = false
      loadedFilter = nil
      if let cached = api.cachedGet(path) { apply(cached, append: false) }
    }
    if append { loadingMore = true } else if loadedFilter == nil { loading = true }
    defer { if append { loadingMore = false } else { loading = false } }
    do {
      let data = try await api.get(path, forceNetwork: quiet)
      guard !Task.isCancelled, api.isActive, filter == unreadOnly else { return }
      apply(data, append: append)
    } catch is CancellationError {
    } catch {
      guard !Task.isCancelled, api.isActive, filter == unreadOnly else { return }
      if (error as? ChatFailure)?.refusedDefinitively == true {
        items = []
        unreadTotal = 0
        cursor = nil
        paged = false
        loadedFilter = nil
      }
      if !quiet || loadedFilter == nil {
        self.error = chatFormRefusal(error, fallback: L("Something went wrong. Try again."))
      }
    }
  }

  private func apply(_ data: ChatValue, append: Bool) {
    var seen = Set<String>()
    let combined = (append ? items : []) + data["items"].items
    let nextItems = combined.filter { seen.insert($0["rootMessageId"].text).inserted }
    if items != nextItems { items = nextItems }
    unreadTotal = data["unreadTotal"].count
    let next = data["nextCursor"].text
    cursor = data["hasMore"].yes && !next.isEmpty ? next : nil
    paged = append
    loadedFilter = unreadOnly
    error = nil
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
      self.error = chatFormRefusal(error, fallback: mailText("mail.actions.organiseFailed"))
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
      self.error = chatFormRefusal(error, fallback: mailText("mail.actions.organiseFailed"))
    }
  }
}
