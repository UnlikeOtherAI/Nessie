import NessieUI
import SwiftUI

/// `/family/parents/children/:userId/chats/:threadId` — one of a child's chats with helpers, for
/// a parent to read. Nothing here writes to the chat: there is no composer, no reaction and no
/// read receipt. Under it, a parent can add a house rule for the helper they have just read.
struct FamilyChildChatPage: View {
  let api: ChatAPI
  let userID: String
  let threadID: String

  private struct Loaded {
    let child: FamilyChild
    /// The chat's row from the child's list; null when it is no longer among the newest.
    let chat: ChatValue
    var messages: [ChatValue]
    var cursor: String?
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  @State private var earlier = false
  @StateObject private var opener = FamilyFileOpener()
  @State private var refusal: String?

  private var base: String {
    "/api/v1/identity/people/" + ClientsLink.segment(userID) + "/supervision/conversations/"
      + ClientsLink.segment(threadID)
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .detail, retry: { revision += 1 }, content: { loaded in
        NessieNotice(
          familyText("shell.supervision.reader.readOnly", ["name": loaded.child.name]),
          title: familyText("shell.supervision.reader.readOnlyBadge"), tone: .info
        )
        .nessiePageMargin()
        if loaded.chat["unchecked"].yes {
          NessieNotice(
            familyText("shell.supervision.reader.uncheckedHint"),
            title: familyText("shell.supervision.reader.unchecked"), tone: .warning
          )
          .nessiePageMargin()
        }
        if let refusal { FamilyRefusalLine(text: refusal) }
        if loaded.cursor != nil {
          NessieButton(
            familyText("shell.supervision.reader.earlier"), variant: .plain, fullWidth: true, isLoading: earlier
          ) { Task { await readEarlier() } }
          .nessiePageMargin()
        }
        if loaded.messages.isEmpty {
          NessieEmptyState(familyText("shell.supervision.reader.noMessages"), icon: .message)
        }
        ForEach(loaded.messages, id: \.id) { message in row(message, loaded) }
        if !loaded.chat["agents"].items.isEmpty {
          FamilyChatHouseRule(api: api, child: loaded.child, helpers: loaded.chat["agents"].items)
        }
      })
    })
    .navigationTitle(title)
    .familyFilePreview(opener)
    .task(id: revision) {
      await load()
      // A chat left open keeps up with what is said in it.
      while !Task.isCancelled {
        try? await Task.sleep(nanoseconds: 20_000_000_000)
        if !Task.isCancelled { await load() }
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.child.chat")
  }

  private var title: String {
    guard case .loaded(let loaded) = phase, !loaded.chat.isNull else { return familyText("parents.child.chatTitle") }
    return FamilyChildChats.title(loaded.chat)
  }

  @ViewBuilder private func row(_ message: ChatValue, _ loaded: Loaded) -> some View {
    if message["role"].text != "system" {
      let helper = message["role"].text == "assistant"
      let author = name(message, loaded)
      let time = FamilyDay.instant(message["createdAt"].text).map {
        familyDetails(FamilyDay.dayAndMonth($0), FamilyDay.time($0)) ?? ""
      } ?? ""
      NessieMessageRow(
        author: author, time: time,
        avatar: NessieAvatar(name: author, icon: helper ? .bot : nil, size: .sm), side: .theirs(named: true)
      ) {
        NessieBubble(isMine: false) { words(message) }
        if message["attachmentCount"].count >= 1, message["deletedAt"].isNull, !message["restricted"].yes {
          FamilyChildChatFiles(api: api, base: base, messageID: message.id, opener: opener) {
            refusal = familyText("shell.supervision.reader.loadFailed")
          }
        }
      }
    }
  }

  @ViewBuilder private func words(_ message: ChatValue) -> some View {
    if message["restricted"].yes {
      Text(L("Restricted message")).nessieText(.body, .inkMuted)
    } else if !message["deletedAt"].isNull {
      Text(L("Message deleted")).nessieText(.body, .inkMuted)
    } else {
      NessieRichText(attributed: AttributedString(NessieRichMarkdown(chatMessageText(message)).rendered))
        .textSelection(.enabled)
    }
  }

  /// Who said it: the name the message carries, the helper's from the chat's row, or the child.
  private func name(_ message: ChatValue, _ loaded: Loaded) -> String {
    let said = message["author"].label
    if !said.isEmpty { return said }
    if message["role"].text == "assistant" {
      let helper = loaded.chat["agents"].items.first { $0.id == message["agentId"].text }
      return helper?["name"].text ?? familyText("parents.rule.helpers")
    }
    return loaded.child.name
  }

  @MainActor private func readEarlier() async {
    guard case .loaded(var loaded) = phase, let cursor = loaded.cursor, !earlier else { return }
    earlier = true
    defer { earlier = false }
    guard let page = try? await api.page(base + "/messages?before=" + ClientsLink.segment(cursor)),
      api.isActive, !Task.isCancelled
    else { return }
    loaded.messages = Self.ordered(page["data"].items + loaded.messages)
    loaded.cursor = page["meta"]["hasMore"].yes ? page["meta"]["nextCursor"].text : nil
    phase = .loaded(loaded)
  }

  private static func ordered(_ messages: [ChatValue]) -> [ChatValue] {
    var seen = Set<String>()
    return messages.filter { seen.insert($0.id).inserted }
      .sorted { ($0["createdAt"].text, $0.id) < ($1["createdAt"].text, $1.id) }
  }

  @MainActor private func load() async {
    do {
      async let chats = try? FamilySupervision.conversations(api, userID: userID)
      async let people = try? api.get(
        "/api/v1/identity/people?team=" + ClientsLink.segment(api.teamID) + "&status=ACTIVE&limit=100")
      let page = try await api.page(base + "/messages")
      let chat = await chats?["items"].items.first { $0["threadId"].text == threadID } ?? .null
      let person = await people?["items"].items.first { $0["userId"].text == userID }
      guard !Task.isCancelled, api.isActive else { return }
      var messages = page["data"].items
      var cursor = page["meta"]["hasMore"].yes ? page["meta"]["nextCursor"].text : nil
      // Earlier pages already read stay; the newest page is laid over them.
      if case .loaded(let before) = phase, !before.messages.isEmpty {
        messages += before.messages
        cursor = before.cursor
      }
      let name = person?["displayName"].text.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      phase = .loaded(Loaded(
        child: FamilyChild(userID: userID, name: name.isEmpty ? familyText("chat.someone") : name),
        chat: chat, messages: Self.ordered(messages), cursor: cursor))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("shell.supervision.reader.loadFailed"))
    }
  }
}

/// The files of one message of a child's chat, read through the parents' own routes.
struct FamilyChildChatFiles: View {
  let api: ChatAPI
  let base: String
  let messageID: String
  @ObservedObject var opener: FamilyFileOpener
  let failed: () -> Void

  @State private var files: [ChatValue] = []

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s6) {
      ForEach(files, id: \.id) { file in
        NessieAttachmentPill(
          name: file["filename"].text,
          icon: file["mime"].text.hasPrefix("image/") ? .fileImage : .file,
          progress: opener.opening == file.id ? 0 : nil,
          action: {
            let path = base + "/attachments/" + ClientsLink.segment(file.id)
            opener.open(api, id: file.id, name: file["filename"].text, path: { path }, failed: failed)
          })
      }
    }
    .task(id: messageID) {
      let listed = try? await api.get(base + "/messages/" + ClientsLink.segment(messageID) + "/attachments")
      guard !Task.isCancelled, api.isActive else { return }
      files = listed?.items ?? []
    }
  }
}

/// `/family/parents/children/:userId/memories` — what helpers remembered from a child's chats.
struct FamilyChildMemoriesPage: View {
  let api: ChatAPI
  let userID: String

  @State private var phase: NessieLoadPhase<ChatValue> = .loading
  @State private var name = ""
  @State private var revision = 0

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { answer in
        if answer["memoryService"].text == "unavailable" {
          NessieNotice(familyText("shell.supervision.reader.memoryServiceUnavailable"), tone: .warning)
            .nessiePageMargin()
        }
        if answer["items"].items.isEmpty {
          NessieEmptyState(
            familyText("shell.supervision.reader.memoriesEmpty", ["name": name]), icon: .sparkles)
        } else {
          NessieSection {
            ForEach(answer["items"].items, id: \.id) { memory in
              let when = FamilyDay.instant(memory["createdAt"].text).map(FamilyDay.dayAndMonth)
              NessieListRow(
                memory["text"].text, subtitle: familyDetails(memory["agent"]["name"].text, when),
                leading: .icon(.sparkles, tone: .neutral), titleLines: 12)
            }
          }
          .accessibilityElement(children: .contain)
          .accessibilityIdentifier("family.child.memories")
        }
      })
    })
    .navigationTitle(
      name.isEmpty
        ? familyText("shell.supervision.reader.memories") : familyText("parents.child.memoriesTitle", ["name": name]))
    .task(id: revision) { await load() }
  }

  @MainActor private func load() async {
    do {
      async let people = try? api.get(
        "/api/v1/identity/people?team=" + ClientsLink.segment(api.teamID) + "&status=ACTIVE&limit=100")
      let answer = try await api.get(
        "/api/v1/identity/people/" + ClientsLink.segment(userID) + "/supervision/memories")
      let person = await people?["items"].items.first { $0["userId"].text == userID }
      guard !Task.isCancelled, api.isActive else { return }
      name = person?["displayName"].text.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
      phase = .loaded(answer)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("shell.supervision.reader.loadFailed"))
    }
  }
}
