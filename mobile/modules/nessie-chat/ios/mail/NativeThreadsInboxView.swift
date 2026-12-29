import NessieUI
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

  /// Kept on this device, as on the web (`thread-inbox-filter.ts`).
  @AppStorage("nessie.threads.unreadOnly") private var unreadOnly = false
  @State private var list = ThreadInboxList(unreadOnly: false)
  @State private var markingAll = false
  @State private var busyRows: Set<String> = []
  @State private var loadError: String?
  @State private var markError: String?
  @State private var directory: ChatDirectory?
  @State private var directoryFailed = false
  @State private var directoryRetry = 0
  @State private var visible = false
  @Environment(\.scenePhase) private var scenePhase

  private var marking: Bool { markingAll || !busyRows.isEmpty }
  private var error: String? { markError ?? loadError }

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
          if list.unreadTotal > 0 {
            Button(L("Mark all as read")) { Task { await markAllRead() } }
              .disabled(marking || list.loadingMore)
          }
        }
      }
    }
    .task(id: unreadOnly) {
      await load(list.unreadOnly == unreadOnly && list.loaded ? .live : .reload)
    }
    .task(id: directoryRetry) { await loadDirectory() }
    .task(id: [String(unreadOnly), scenePhase == .active ? "active" : "inactive", String(visible)]) {
      while visible, scenePhase == .active, !Task.isCancelled {
        do { try await Task.sleep(nanoseconds: 15_000_000_000) } catch { return }
        await load(.live)
      }
    }
    .onAppear { visible = true }
    .onDisappear { visible = false }
    .refreshable { await load(.reload) }
    .followsPersonEvents(api, PersonEventNames.threads) {
      await load(.live)
    }
  }

  private var filterHeader: some View {
    HStack(spacing: 8) {
      filterChip(title: L("All"), selected: !unreadOnly) { unreadOnly = false }
      filterChip(title: L("Unread"), selected: unreadOnly) { unreadOnly = true }
      Spacer()
      if list.unreadTotal > 0 {
        if bar != nil {
          Button(L("Mark all as read")) { Task { await markAllRead() } }
            .font(.caption.weight(.semibold))
            .foregroundStyle(palette.link)
            .disabled(marking || list.loadingMore)
        } else {
          Text(String(format: L("%lld unread"), Int64(list.unreadTotal)))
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
    if list.loading && list.items.isEmpty {
      ProgressView()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else if let error, list.items.isEmpty {
      ContentUnavailableView {
        Label(L("Threads could not load"), systemImage: "exclamationmark.triangle")
      } description: {
        Text(error)
      } actions: {
        Button(L("Try again")) { Task { await load(.reload) } }
          .buttonStyle(.prominent)
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else if list.items.isEmpty {
      ContentUnavailableView(
        L(unreadOnly ? "No unread threads" : "No thread activity yet"),
        systemImage: "bubble.left.and.bubble.right"
      )
      .frame(maxWidth: .infinity, maxHeight: .infinity)
    } else {
      List {
        if directoryFailed {
          NessieErrorState(L("Channels could not load"), layout: .inline) { directoryRetry += 1 }
            .listRowBackground(palette.surface)
        }
        if let error {
          Text(error)
            .font(.caption)
            .foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        }
        ForEach(list.items.map(ThreadActivityRow.init)) { row in
          threadRow(row.item)
            .listRowBackground(palette.surface)
            .listRowSeparatorTint(palette.divider)
        }
        if list.cursor != nil {
          Button {
            Task { await load(.more) }
          } label: {
            HStack {
              Spacer()
              if list.loadingMore { ProgressView() } else { Text(L("Load more")) }
              Spacer()
            }
          }
          .disabled(list.loadingMore || marking)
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
      api: api, item: item, directory: directory,
      marking: markingAll || busyRows.contains(item["rootMessageId"].text),
      navigate: navigate
    ) { Task { await markThreadRead(item) } }
    .swipeActions(edge: .leading, allowsFullSwipe: true) {
      if item["unread"].yes && !markingAll && !busyRows.contains(item["rootMessageId"].text) {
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
    directoryFailed = false
    directory = api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation)
    guard directory == nil else { return }
    do {
      let loaded = try await ChatDirectory.read(api)
      if api.isActive && !Task.isCancelled { directory = loaded }
    } catch {
      if api.isActive && !Task.isCancelled { directoryFailed = true }
    }
  }

  private func load(_ mode: ThreadInboxList.Mode) async {
    guard api.isActive, !Task.isCancelled else { return }
    if list.unreadOnly != unreadOnly {
      list = ThreadInboxList(unreadOnly: unreadOnly)
      markError = nil
      loadError = nil
    }
    if mode == .live && marking && list.loaded { return }
    guard let request = list.start(mode) else { return }
    defer { list.finish(request) }
    if !list.loaded, let cached = api.cachedGet(request.path) {
      list.receive(request, data: cached)
    }
    do {
      let data = try await api.get(request.path, forceNetwork: true)
      guard !Task.isCancelled, api.isActive, list.unreadOnly == unreadOnly, list.isCurrent(request) else { return }
      list.receive(request, data: data)
      loadError = nil
      if list.unreadTotal == 0 || mode == .reload { markError = nil }
    } catch is CancellationError {
    } catch {
      guard !Task.isCancelled, api.isActive, list.unreadOnly == unreadOnly, list.isCurrent(request) else { return }
      if (error as? ChatFailure)?.refusedDefinitively == true {
        list = ThreadInboxList(unreadOnly: unreadOnly)
        markError = nil
      }
      if mode != .live || !list.loaded {
        loadError = chatFormRefusal(error, fallback: L("Something went wrong. Try again."))
      }
    }
  }

  private func markThreadRead(_ item: ChatValue) async {
    let rootID = item["rootMessageId"].text
    let threadID = item["threadId"].text
    let latestID = item["latestReply"].id
    guard api.isActive, list.unreadOnly == unreadOnly, !markingAll, item["unread"].yes,
      !rootID.isEmpty, !threadID.isEmpty, !latestID.isEmpty, busyRows.insert(rootID).inserted
    else { return }
    let confirmed = await submit(list.mark(item), path: "/api/v1/messaging/threads/\(threadID)/read", body: [
      "rootMessageId": rootID,
      "lastReadMessageId": latestID,
    ])
    busyRows.remove(rootID)
    if confirmed { await load(.live) }
  }

  private func markAllRead() async {
    guard api.isActive, list.unreadOnly == unreadOnly, !marking, list.unreadTotal > 0 else { return }
    markingAll = true
    let confirmed = await submit(
      list.mark(), path: "/api/v1/messaging/channels/inbox/mark-read", body: ["scope": "threads"]
    )
    markingAll = false
    if confirmed { await load(.live) }
  }

  private func submit(_ mark: ThreadInboxList.Mark, path: String, body: [String: Any]) async -> Bool {
    UISelectionFeedbackGenerator().selectionChanged()
    markError = nil
    do {
      _ = try await api.page(path, "POST", body)
      guard api.isActive else { return false }
      list.confirm(mark)
      NotificationCenter.default.post(name: .nessieMailDidMutate, object: nil, userInfo: ["origin": "threads"])
      return true
    } catch {
      if api.isActive, list.unreadOnly == unreadOnly, list.owns(mark) {
        markError = chatFormRefusal(error, fallback: L("Something went wrong. Try again."))
      }
      return false
    }
  }
}
