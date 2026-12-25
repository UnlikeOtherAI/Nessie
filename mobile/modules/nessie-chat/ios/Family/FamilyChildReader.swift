import NessieUI
import SwiftUI

/// What of a child's chats is open: one chat, what helpers remembered, or the list alone.
enum FamilyChildOpen: Equatable {
  case chat(String)
  case memories
}

/// A child's chats with helpers as a parent reads them. Held in memory only, never kept on the
/// device; a refusal clears it.
@MainActor final class FamilyChildReaderStore: ObservableObject {
  let api: ChatAPI
  let userID: String
  @Published private(set) var chats: NessieLoadPhase<(items: [ChatValue], truncated: Bool)> = .loading

  init(api: ChatAPI, userID: String) {
    self.api = api
    self.userID = userID
  }

  var base: String { FamilyParentsAPI.person(userID) + "/supervision" }

  var items: [ChatValue] {
    if case .loaded(let value) = chats { return value.items }
    return []
  }

  func load() async {
    do {
      let read = try await api.get(base + "/conversations", forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      chats = .loaded((read["items"].items, read["truncated"].yes))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = chats, !DocsAPI.withdrawn(error) { return }
      chats = .failed(familyHomeText("shell.supervision.reader.loadFailed"))
    }
  }

  static func agents(_ chat: ChatValue) -> String {
    familyList(chat["agents"].items.map(familyChildAgentName))
  }

  static func title(_ chat: ChatValue) -> String {
    let title = chat["title"].text
    if !title.isEmpty { return title }
    return chat["kind"].text == "group" ? chat["roomLabel"].text : agents(chat)
  }

  static func when(_ text: String) -> String {
    FamilyDay.instant(text)?.formatted(
      Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale())) ?? ""
  }
}

private func familyReaderText(_ key: String, _ values: [String: String] = [:]) -> String {
  familyHomeText("shell.supervision.reader." + key, values)
}

struct FamilyChildChatList: View {
  @ObservedObject var store: FamilyChildReaderStore
  let childName: String
  let open: FamilyChildOpen?
  let choose: (FamilyChildOpen) -> Void

  var body: some View {
    VStack(spacing: NessieSpace.s16) {
      NessieNotice(familyReaderText("readOnly", ["name": childName])).nessiePageMargin()
      NessieLoadState(store.chats, retry: { Task { await store.load() } }, content: { value in
        if value.items.isEmpty {
          NessieEmptyState(familyReaderText("empty", ["name": childName]), icon: .message)
        } else {
          NessieSection(
            familyReaderText("conversations"), footer: value.truncated ? familyReaderText("truncated") : nil
          ) {
            ForEach(value.items, id: \.threadKey) { row($0) }
          }
        }
      })
      NessieSection {
        NessieListRow(
          familyReaderText("memories"), subtitle: familyReaderText("memoriesHint", ["name": childName]),
          leading: .icon(.sparkles), accessory: .chevron, isSelected: open == .memories
        ) { choose(.memories) }
      }
    }
  }

  private func row(_ chat: ChatValue) -> some View {
    let agents = FamilyChildReaderStore.agents(chat)
    let group = chat["kind"].text == "group"
    let line = familyDetails(
      familyReaderText(group ? "group" : "withAgents", ["agents": agents]),
      FamilyChildReaderStore.when(chat["lastMessageAt"].text))
    let unchecked = chat["unchecked"].yes
    let id = chat["threadId"].text
    return NessieListRow(
      FamilyChildReaderStore.title(chat), subtitle: line, leading: .icon(.message),
      accessory: unchecked ? .pill(familyReaderText("unchecked"), tone: .warning) : .chevron,
      isSelected: open == .chat(id), subtitleLines: 3
    ) { choose(.chat(id)) }
    .accessibilityHint(unchecked ? familyReaderText("uncheckedHint") : "")
  }
}

extension ChatValue {
  /// The key a supervised chat is listed under.
  fileprivate var threadKey: String { self["threadId"].text }
}

/// One chat, read-only and in plain text, newest at the bottom.
struct FamilyChildFeed: View {
  @ObservedObject var store: FamilyChildReaderStore
  let threadID: String
  let chat: ChatValue?

  @State private var messages: NessieLoadPhase<[ChatValue]> = .loading
  @State private var older = ""
  @State private var loadingOlder = false
  @State private var attempt = 0

  private var api: ChatAPI { store.api }
  private var thread: String { store.base + "/conversations/" + ClientsLink.segment(threadID) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if chat?["unchecked"].yes == true {
        NessieNotice(familyReaderText("uncheckedHint"), tone: .warning).nessiePageMargin()
      }
      NessieLoadState(messages, retry: { attempt += 1 }, content: { rows in
        if rows.isEmpty {
          NessieEmptyState(familyReaderText("noMessages"), icon: .message)
        } else {
          if !older.isEmpty {
            NessieButton(
              familyReaderText("earlier"), variant: .secondary, fullWidth: true, isLoading: loadingOlder
            ) { Task { await earlier() } }
            .nessiePageMargin()
          }
          ForEach(rows, id: \.id) { row($0) }
        }
      })
    }
    .task(id: [threadID, String(attempt)]) {
      messages = .loading
      older = ""
      // Read again while open, as the web does, keeping the earlier pages already shown.
      while !Task.isCancelled {
        await newest()
        do { try await Task.sleep(for: .seconds(15)) } catch { return }
      }
    }
  }

  private func row(_ message: ChatValue) -> some View {
    let assistant = message["role"].text == "assistant"
    let agent = chat?["agents"].items.first { $0.id == message["agentId"].text }
    let author = assistant
      ? agent.map(familyChildAgentName) ?? familyText("chat.nessie")
      : familyHouseName(message["author"]["displayName"].text)
    return NessieMessageRow(
      author: author, time: FamilyChildReaderStore.when(message["createdAt"].text),
      avatar: NessieAvatar(name: author, icon: assistant ? .bot : nil),
      note: message["editedAt"].text.isEmpty ? nil : L("(edited)")
    ) {
      if !message["deletedAt"].text.isEmpty {
        Text(L("Message deleted")).nessieText(.body, .inkMuted)
      } else if message["restricted"].yes {
        Text(L("This reply used sources you don’t have access to, so it isn’t shown."))
        .nessieText(.body, .inkMuted)
      } else {
        Text(message["content"].text).nessieText(.body, .ink)
          .fixedSize(horizontal: false, vertical: true)
          .textSelection(.enabled)
        if message["attachmentCount"] != .number(0) {
          FamilyChildFiles(
            api: api, listPath: thread + "/messages/" + ClientsLink.segment(message.id) + "/attachments",
            filePath: thread + "/attachments/")
        }
      }
    }
  }

  @MainActor private func page(before: String) async throws -> (rows: [ChatValue], older: String) {
    var path = thread + "/messages"
    if !before.isEmpty { path += "?before=" + ClientsLink.segment(before) }
    let read = try await api.page(path, forceNetwork: true)
    let more = read["meta"]["hasMore"].yes ? read["meta"]["nextCursor"].text : ""
    return (read["data"].items, more)
  }

  @MainActor private func newest() async {
    do {
      let read = try await page(before: "")
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded(let shown) = messages {
        let fresh = Set(read.rows.map(\.id))
        let first = read.rows.first?["createdAt"].text ?? ""
        messages = .loaded(shown.filter { !fresh.contains($0.id) && $0["createdAt"].text < first } + read.rows)
      } else {
        messages = .loaded(read.rows)
        older = read.older
      }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = messages, !DocsAPI.withdrawn(error) { return }
      messages = .failed(familyReaderText("loadFailed"))
    }
  }

  @MainActor private func earlier() async {
    guard !loadingOlder, !older.isEmpty, case .loaded(let shown) = messages else { return }
    loadingOlder = true
    defer { loadingOlder = false }
    do {
      let read = try await page(before: older)
      guard !Task.isCancelled, api.isActive else { return }
      let held = Set(shown.map(\.id))
      messages = .loaded(read.rows.filter { !held.contains($0.id) } + shown)
      older = read.older
    } catch {
      guard api.isActive else { return }
      if DocsAPI.withdrawn(error) { messages = .failed(familyReaderText("loadFailed")) }
    }
  }
}

/// The files of one supervised message, opened from the supervisors' own addresses.
private struct FamilyChildFiles: View {
  let api: ChatAPI
  let listPath: String
  let filePath: String

  @State private var files: [ChatValue] = []
  @State private var preview: URL?
  @State private var folder: URL?
  @State private var busy = false
  @State private var problem: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      if let problem { NessieNotice(problem, tone: .danger) }
      ForEach(files, id: \.id) { file in
        NessieListRow(file["filename"].text, leading: .icon(.paperclip)) { Task { await open(file) } }
      }
    }
    .task { await load() }
    .filePreview($preview, api: api)
    .onChange(of: preview) { _, shown in if shown == nil { discard() } }
    .onDisappear { if preview == nil { discard() } }
  }

  private func discard() {
    folder.map(DocsFiles.remove)
    folder = nil
  }

  @MainActor private func load() async {
    do {
      let rows = try await api.get(listPath, forceNetwork: true).items
      guard !Task.isCancelled, api.isActive else { return }
      files = rows
      problem = nil
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      problem = familyHouseText("files.attachmentsLoadError")
    }
  }

  @MainActor private func open(_ file: ChatValue) async {
    guard !busy else { return }
    busy = true
    problem = nil
    defer { busy = false }
    do {
      let target = try DocsFiles.temporaryFolder()
      let url = target.appendingPathComponent(mediaCopyName(file["filename"].text, mime: file["mime"].text))
      do {
        try await api.download(filePath + ClientsLink.segment(file.id), to: url)
      } catch {
        DocsFiles.remove(target)
        throw error
      }
      discard()
      folder = target
      preview = url
    } catch {
      guard api.isActive else { return }
      problem = familyHouseText("files.openFailed")
    }
  }
}

/// What helpers remembered from the child's chats.
struct FamilyChildMemories: View {
  @ObservedObject var store: FamilyChildReaderStore
  let childName: String

  private struct Loaded {
    let items: [ChatValue]
    let serviceDown: Bool
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var attempt = 0

  var body: some View {
    NessieLoadState(phase, retry: { attempt += 1 }, content: { value in
      if value.serviceDown {
        NessieNotice(familyReaderText("memoryServiceUnavailable"), tone: .warning).nessiePageMargin()
      }
      if value.items.isEmpty {
        NessieEmptyState(familyReaderText("memoriesEmpty", ["name": childName]), icon: .sparkles)
      } else {
        NessieSection(familyReaderText("memories")) {
          ForEach(value.items, id: \.id) { memory in
            NessieListRow(
              memory["text"].text,
              subtitle: familyDetails(
                memory["agent"] == .null ? nil : familyChildAgentName(memory["agent"]),
                FamilyChildReaderStore.when(memory["createdAt"].text)),
              titleLines: 100)
          }
        }
      }
    })
    .task(id: attempt) {
      while !Task.isCancelled {
        await load()
        do { try await Task.sleep(for: .seconds(30)) } catch { return }
      }
    }
  }

  @MainActor private func load() async {
    do {
      let read = try await store.api.get(store.base + "/memories", forceNetwork: true)
      guard !Task.isCancelled, store.api.isActive else { return }
      phase = .loaded(
        Loaded(items: read["items"].items, serviceDown: read["memoryService"].text == "unavailable"))
    } catch {
      guard !Task.isCancelled, store.api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      phase = .failed(familyReaderText("loadFailed"))
    }
  }
}
