import SwiftUI

private struct NativeRun: Identifiable {
  let id: String
  let root: String
  var text = ""
  var notes: [String] = []
}
private struct NamedSheet: Identifiable { let id: String }
struct ChatTranscriptPage {
  let thread: String
  let root: String?
  let messages: [ChatValue]
  let parent: ChatValue?
  let cursor: String?

  static func read(_ api: ChatAPI, thread: String, root: String?, before: String? = nil) async throws -> Self {
    let base = "/api/threads/" + thread + "/messages"
    var components = URLComponents()
    var query: [URLQueryItem] = []
    if let root { query.append(.init(name: "rootMessageId", value: root)) }
    if let before { query.append(.init(name: "before", value: before)) }
    components.queryItems = query.isEmpty ? nil : query
    let result = try await api.page(base + (components.string ?? ""))
    var parent: ChatValue?
    if let root, before == nil { parent = try await api.get(base + "/" + root)["message"] }
    try Task.checkCancellation()
    var ids = Set<String>()
    let messages = result["data"].items.filter { ids.insert($0.id).inserted }.sorted {
      ($0["createdAt"].text, $0.id) < ($1["createdAt"].text, $1.id)
    }
    return Self(thread: thread, root: root, messages: messages, parent: parent,
      cursor: result["meta"]["hasMore"].yes ? result["meta"]["nextCursor"].text : nil)
  }
}

struct ChatConversation: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.scenePhase) private var scenePhase
  @ObservedObject var api: ChatAPI
  let channel: ChatValue
  let thread: String
  let root: String?
  let agents: [ChatValue]
  let mentions: ChatMentions
  let navigate: (String) -> Void
  let inline: Bool

  init(
    api: ChatAPI, channel: ChatValue, thread: String, root: String?, agents: [ChatValue],
    mentions: ChatMentions, navigate: @escaping (String) -> Void, inline: Bool = false
  ) {
    self.api = api
    self.channel = channel
    self.thread = thread
    self.root = root
    self.agents = agents
    self.mentions = mentions
    self.navigate = navigate
    self.inline = inline
    if let page = api.preparedTranscript, page.thread == thread, page.root == root {
      _rows = State(initialValue: page.messages)
      _parent = State(initialValue: page.parent)
      _cursor = State(initialValue: page.cursor)
      _preparedOwner = State(initialValue: api.owner)
    } else if !inline, let page = ChatSeeds.shared.transcript(api.generation, thread: thread, root: root) {
      // The messages from the last visit show at once; the first read replaces them.
      _rows = State(initialValue: page.messages)
      _parent = State(initialValue: page.parent)
      _cursor = State(initialValue: page.cursor)
    }
  }
  @State private var rows: [ChatValue] = []
  @State private var preparedOwner: String?
  @State private var lastScrolledMessage: String?
  @State private var lastAcknowledgedMessage: String?
  @State private var transcriptRequest = 0
  @State private var parent: ChatValue?
  @State private var cursor: String?
  @State private var runs: [NativeRun] = []
  @State private var error: String?
  @State private var openingMention = false
  @State private var emoji: NamedSheet?
  @State private var thought: NamedSheet?
  @State private var edit: NamedSheet?
  @State private var edited = ""
  @State private var deleting: NamedSheet?
  @State private var eventID = ""
  @State private var channelEventID = ""
  @State private var editingMessage = false
  @State private var editError: String?
  @State private var markingUnread: Set<String> = []
  @State private var sections = false
  @MainActor private func openMention(_ user: String) {
    guard !openingMention else { return }
    openingMention = true
    Task {
      defer { openingMention = false }
      do {
        navigate(try await api.directMessagePath(for: user))
      } catch {
        if api.isActive { self.error = error.localizedDescription }
      }
    }
  }
  private var base: String { "/api/threads/" + thread }
  private var roomPath: String { "/channels/" + channel.id + "/threads/" + thread }
  private var displayRows: [ChatValue] { (parent.map { [$0] } ?? []) + rows }
  /// The send this conversation's composer holds, while the transcript has no row of its own for it.
  private var pendingSendID: String? {
    let draft = api.drafts.composer(channel: channel.id, thread: thread, replyRoot: root)
    return ChatSendReconciliation.pendingRow(
      attempt: draft.attempt, sending: draft.sending, transcript: rows, userID: api.userID)?.id
  }
  @MainActor private func refresh(older: Bool = false) async throws {
    if !older { transcriptRequest += 1 }
    let request = transcriptRequest
    let page = try await ChatTranscriptPage.read(api, thread: thread, root: root, before: older ? cursor : nil)
    guard older || request == transcriptRequest else { return }
    if !older && !inline { ChatSeeds.shared.remember(page, generation: api.generation) }
    var fetched = page.messages
    if !older { parent = page.parent }
    let keep =
      older
      ? rows
      : rows.filter { cached in
        fetched.first.map { cached["createdAt"].text < $0["createdAt"].text } ?? false
      }
    var ids: Set<String> = []
    fetched = (fetched + keep).filter { ids.insert($0.id).inserted }
    rows = fetched.sorted { ($0["createdAt"].text, $0.id) < ($1["createdAt"].text, $1.id) }
    if older || keep.isEmpty {
      cursor = page.cursor
    }
  }
  @MainActor private func observe() async {
    guard api.isActive else { return }
    do {
      if preparedOwner == api.owner { preparedOwner = nil } else { try await refresh() }
      try await acknowledgeTranscript()
    } catch where !Task.isCancelled && api.isActive { self.error = error.localizedDescription } catch {}
    while !Task.isCancelled && api.isActive {
      do {
        let seed = try await api.get(base + "/thinking")["runs"].items
        runs = seed.map {
          NativeRun(
            id: $0["runId"].text, root: $0["rootMessageId"].text,
            notes: $0["entries"].items.map { $0["content"].text })
        }
        try await api.stream(thread, after: eventID) { name, id, data in
          if !id.isEmpty { eventID = id }
          let run = data["runId"].text
          if name == "stream.start" {
            runs.removeAll { $0.id == run }
            runs.append(NativeRun(id: run, root: data["rootMessageId"].text))
          }
          if let index = runs.firstIndex(where: { $0.id == run }) {
            if name == "stream.delta" { runs[index].text += data["content"].text }
            if name.hasPrefix("stream.thinking."), !data["content"].text.isEmpty {
              runs[index].notes.append(data["content"].text)
            }
          }
          if name == "stream.done" || name == "stream.error" {
            runs.removeAll { $0.id == run }
            try? await refresh()
          }
          if name.hasPrefix("message.") { try? await refresh() }
        }
      } catch  where Task.isCancelled { return } catch {}
      do {
        try await Task.sleep(nanoseconds: 1_500_000_000)
        try await refresh()
      } catch  where Task.isCancelled { return } catch {}
    }
  }
  @MainActor private func acknowledgeTranscript() async throws {
    try Task.checkCancellation()
    guard api.isActive, channel["viewerIsMember"] != .flag(false),
      let latest = rows.last(where: { !$0["requiresConfirmation"].yes })?.id ?? root,
      latest != lastAcknowledgedMessage
    else { return }
    let read = root.map { ["rootMessageId": $0, "lastReadMessageId": latest] } ?? [:]
    let previous = lastAcknowledgedMessage
    lastAcknowledgedMessage = latest
    do {
      try await api.get(base + "/read", "POST", read)
    } catch {
      if lastAcknowledgedMessage == latest { lastAcknowledgedMessage = previous }
      throw error
    }
  }
  @MainActor private func observeChannelEvents() async {
    @MainActor func refreshVisibleTranscript() async {
      guard api.isActive, !Task.isCancelled else { return }
      do {
        try await refresh()
        try await acknowledgeTranscript()
      } catch where !Task.isCancelled && api.isActive {
        self.error = error.localizedDescription
      } catch {}
    }
    while api.isActive && !Task.isCancelled {
      do {
        try await api.channelEvents(after: channelEventID, connected: refreshVisibleTranscript) { name, id, envelope in
          guard api.isActive, !Task.isCancelled else { return }
          if !id.isEmpty { channelEventID = id }
          let data = envelope["data"]
          if name == "realtime.gap" || (
            ["message.new", "message.reply", "message.reply.meta"].contains(name)
              && data["channelId"].text == channel.id && data["threadId"].text == thread
          ) {
            await refreshVisibleTranscript()
          }
        }
      } catch where Task.isCancelled { return } catch {}
      do { try await Task.sleep(for: .milliseconds(1500)) } catch { return }
    }
  }
  private func work(_ op: @escaping @MainActor () async throws -> Void) {
    Task {
      do { try await op() } catch  where !Task.isCancelled {
        self.error = error.localizedDescription
      } catch {}
    }
  }
  private func react(_ id: String, _ glyph: String) {
    work {
      try await api.get(base + "/messages/" + id + "/reactions", "POST", ["emoji": glyph])
      try await refresh()
    }
  }
  private func name(_ message: ChatValue) -> String {
    if !message["author"].label.isEmpty { return message["author"].label }
    if let agent = agents.first(where: { $0.id == message["agentId"].text }) { return agent.label }
    return L(message["role"].text == "assistant" ? "Assistant" : "Member")
  }
  private func markUnread(_ m: ChatValue) {
    guard markingUnread.insert(m.id).inserted else { return }
    let origin = m["rootMessageId"].text
    work {
      defer { markingUnread.remove(m.id) }
      try await api.get(base + "/read", "POST", [
        "rootMessageId": origin.isEmpty ? m.id : origin,
        "lastReadMessageId": m.id, "unread": true,
      ])
    }
  }

  private func workEventLabel(_ kind: String) -> String? {
    switch kind {
    case "woken": L("Work resumed")
    case "stopped": L("Work stopped")
    case "document_woken": L("Work resumed by a document change")
    case "reminder_cancelled": L("Reminder cancelled")
    default: nil
    }
  }

  @ViewBuilder private func transcriptRow(_ m: ChatValue) -> some View {
    if m["role"].text == "system" {
      let event = m["metadata"]["ticketWorkEvent"]
      if let label = workEventLabel(event["kind"].text), !event["summary"].text.isEmpty {
        HStack(alignment: .top) {
          VStack(alignment: .leading) {
            Text(label).fontWeight(.semibold)
            Text(event["summary"].text)
          }
          Spacer()
          if let date = chatDate(m["createdAt"].text) { Text(date, style: .time) }
        }.font(.caption).foregroundStyle(palette.textMuted).padding(.horizontal, 18).padding(.vertical, 4)
      }
    } else {
      message(m)
    }
  }

  private func message(_ m: ChatValue) -> some View {
    let author = name(m)
    let reactions = m["reactions"].items
    let user = m["userId"].text == api.userID || m["author"].id == api.userID
    let thoughtID = m["metadata"]["postedByRunId"].text
    let readable = !m["restricted"].yes && m["deletedAt"] == .null
    let requiresConfirmation = m["requiresConfirmation"].yes
    let readOnly = channel["viewerCanPost"] == .flag(false)
    return HStack(alignment: .top, spacing: 10) {
      ChatAvatar(name: author, photo: "", size: 34, background: palette.controlSurface, foreground: palette.text)
      VStack(alignment: .leading, spacing: 5) {
        HStack(alignment: .firstTextBaseline) {
          Text(author).font(.subheadline.bold()).foregroundStyle(palette.text)
          if let date = chatDate(m["createdAt"].text) {
            Text(date, style: .time).font(.caption).foregroundStyle(palette.textMuted)
          }
          if readable && m["editedAt"] != .null {
            Text(L("(edited)")).font(.caption).foregroundStyle(palette.textMuted)
          }
        }
        if m["restricted"].yes {
          Label(L("Restricted message"), systemImage: "lock").foregroundStyle(palette.textMuted)
        } else if m["deletedAt"] != .null {
          Text(L("Message deleted")).foregroundStyle(palette.textMuted)
        } else {
          if !m["content"].text.isEmpty {
            ChatMarkdown(text: m["content"].text, mentions: mentions, message: m, openMention: openMention)
          }
          ChatCards(channel: channel, api: api, message: m, navigate: navigate)
          if m["attachmentCount"] != .number(0) { MessageFiles(api: api, messageID: m.id) }
        }
        if !readOnly && !reactions.isEmpty {
          let glyphs = reactions.reduce(into: [String]()) { result, r in
            if !result.contains(r["emoji"].text) { result.append(r["emoji"].text) }
          }
          ScrollView(.horizontal, showsIndicators: false) {
            HStack {
              ForEach(glyphs, id: \.self) { glyph in
                let matches = reactions.filter { $0["emoji"].text == glyph }
                Button {
                  react(m.id, glyph)
                } label: {
                  Text(glyph + " " + String(matches.count)).font(.caption)
                    .foregroundStyle(palette.text)
                    .padding(.horizontal, 9).padding(.vertical, 4)
                    .background(palette.controlSurface, in: Capsule())
                }.accessibilityLabel(L("Reaction") + " " + glyph)
              }
            }
          }
        }
        if root == nil && !requiresConfirmation && m["replyCount"].count > 0 {
          Button {
            navigate(roomPath + "/replies/" + m.id)
          } label: {
            Label(repliesLabel(m["replyCount"].count), systemImage: "bubble.left.and.bubble.right")
              .font(.footnote.weight(.semibold)).foregroundStyle(palette.text)
          }
        }
      }
      Spacer(minLength: 0)
      if readable {
        Menu {
          if root == nil && !requiresConfirmation && !readOnly {
            Button(L("Reply in thread")) { navigate(roomPath + "/replies/" + m.id) }
          }
          if !readOnly { Button(L("Add reaction")) { emoji = .init(id: m.id) } }
          if !m["content"].text.isEmpty {
            Button(L("Copy text")) { UIPasteboard.general.string = m["content"].text }
          }
          if let link = api.messageLink(channelID: channel.id, message: m) {
            Button(L("Copy link to message")) { UIPasteboard.general.string = link.absoluteString }
          }
          if channel["viewerIsMember"] != .flag(false) {
            Button(L("Mark as unread")) { markUnread(m) }.disabled(markingUnread.contains(m.id))
          }
          if !thoughtID.isEmpty { Button(L("Thought process")) { thought = .init(id: thoughtID) } }
          if user && !readOnly && m["role"].text == "user" {
            if !requiresConfirmation {
              Button(L("Edit message")) {
                edited = m["content"].text
                editError = nil
                edit = .init(id: m.id)
              }
            }
            Button(L("Delete message"), role: .destructive) { deleting = .init(id: m.id) }
          }
        } label: {
          Image(systemName: "ellipsis").foregroundStyle(palette.text).padding(5)
        }.accessibilityLabel(L("Message actions"))
      }
    }.padding(.horizontal, 14).padding(.vertical, 7)
  }
  private var transcript: some View {
    let visible = displayRows.filter { m in
      m["role"].text != "system" || (workEventLabel(m["metadata"]["ticketWorkEvent"]["kind"].text) != nil
        && !m["metadata"]["ticketWorkEvent"]["summary"].text.isEmpty)
    }
    return VStack(alignment: .leading, spacing: 0) {
      if let error {
        HStack {
          Text(error).font(.caption).foregroundStyle(palette.danger)
          Spacer()
          Button(L("Dismiss")) { self.error = nil }
        }.padding(.horizontal, 12)
      }
      if cursor != nil {
        Button(L("Earlier messages")) { work { try await refresh(older: true) } }.padding()
      }
      ForEach(Array(visible.enumerated()), id: \.element.id) { i, m in
        if i == 0 || !sameChatDay(visible[i - 1]["createdAt"].text, m["createdAt"].text) {
          if let date = chatDate(m["createdAt"].text) {
            Text(date, format: .dateTime.month().day()).font(.caption.bold()).foregroundStyle(palette.textMuted).frame(
              maxWidth: .infinity
            ).padding(8)
          }
        }
        transcriptRow(m).id(m.id)
      }
      ChatPendingSendRow(api: api, channel: channel.id, thread: thread, root: root, transcript: rows)
      ForEach(runs.filter { $0.root == (root ?? "") }) { run in
        VStack(alignment: .leading) {
          HStack {
            ProgressView().tint(palette.link)
            Button(L("Thinking…")) { thought = .init(id: run.id) }
          }
          if !run.text.isEmpty { ChatMarkdown(text: run.text) }
          Button(L("Stop")) {
            work { try await api.get("/api/runs/" + run.id + "/cancel", "POST", [:]) }
          }.tint(palette.danger)
        }.padding()
      }
      Color.clear.frame(height: 1).id("end")
    }
  }
  var body: some View {
    VStack(spacing: 0) {
      ForEach(ConversationStackSlot.allCases, id: \.self) { slot in
        switch slot {
        case .tabs:
          if root == nil {
            ChatSectionsPicker(choices: inline ? nil : api.sections) {
              navigate("/channels/" + channel.id + "?tab=files")
            }
          }
        case .transcript:
          if inline {
            transcript
          } else {
            ScrollViewReader { scroll in
              ScrollView {
                transcript
              }
              .task(id: rows.last?.id) {
                guard root == nil, let last = rows.last?.id, last != lastScrolledMessage else { return }
                await Task.yield()
                if !Task.isCancelled {
                  lastScrolledMessage = last
                  scroll.scrollTo("end", anchor: .bottom)
                }
              }
              .task(id: pendingSendID) {
                guard root == nil, pendingSendID != nil else { return }
                await Task.yield()
                if !Task.isCancelled { scroll.scrollTo("end", anchor: .bottom) }
              }
            }
          }
        case .composer:
          ChatComposerSlot(
            api: api, channel: channel, thread: thread, root: root, parent: parent, agents: agents,
            mentions: mentions, navigate: navigate, refresh: { try await refresh() })
        }
      }
    }
    .foregroundStyle(palette.text).tint(palette.link)
    .background(palette.surface)
    .task(id: [api.owner, thread, root ?? ""]) {
      if inline {
        do { try await refresh() } catch  where !Task.isCancelled {
          self.error = error.localizedDescription
        } catch {}
      } else {
        await observe()
      }
    }
    .task(id: [api.owner, thread, root ?? "", scenePhase == .active ? "active" : "inactive"]) {
      guard !inline, scenePhase == .active else { return }
      await observeChannelEvents()
    }
    .sheet(item: $emoji) { target in
      ChatEmojiSheet { glyph in
        react(target.id, glyph)
        emoji = nil
      }.presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
    }
    .sheet(item: $thought) { run in ThoughtLog(api: api, thread: thread, run: run.id) }
    .sheet(item: $edit) { item in
      NavigationStack {
        Form {
          TextEditor(text: $edited).frame(minHeight: 100).disabled(editingMessage)
            .foregroundStyle(palette.text).scrollContentBackground(.hidden)
            .listRowBackground(palette.controlSurface)
          if let editError {
            Text(editError).font(.caption).foregroundStyle(palette.danger).listRowBackground(palette.surface)
          }
        }
        .scrollContentBackground(.hidden).background(palette.surface).tint(palette.link)
        .interactiveDismissDisabled(editingMessage)
        .navigationTitle(L("Edit message")).toolbar {
          Button(L("Cancel")) { edit = nil }.disabled(editingMessage)
          Button(L("Save")) {
            guard !editingMessage else { return }
            editingMessage = true
            editError = nil
            Task {
              defer { editingMessage = false }
              do {
                try await api.get(base + "/messages/" + item.id, "PATCH", ["content": edited])
              } catch {
                editError = error.localizedDescription
                return
              }
              edit = nil
              work { try await refresh() }
            }
          }.disabled(editingMessage || edited.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
    }
    .confirmationDialog(
      L("Delete message?"),
      isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
      presenting: deleting
    ) { item in
      Button(L("Delete message"), role: .destructive) {
        work {
          try await api.get(base + "/messages/" + item.id, "DELETE")
          try await refresh()
        }
      }
    }
  }
}
func chatDate(_ text: String) -> Date? {
  try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(text)
}
private func sameChatDay(_ a: String, _ b: String) -> Bool {
  String(a.prefix(10)) == String(b.prefix(10))
}
struct ChatMarkdown: View {
  @EnvironmentObject private var palette: ChatPalette
  let text: String
  var mentions = ChatMentions()
  var message: ChatValue = .null
  var openMention: ((String) -> Void)?
  private var formatted: AttributedString {
    var content = mentions.markedUp(ChatMentions.markdown(text), message: message)
    for run in content.runs {
      if run.link?.scheme == ChatMentions.scheme {
        content[run.range].foregroundColor = palette.text
        content[run.range].backgroundColor = palette.controlSurface
        content[run.range].underlineStyle = .single
      } else if run.link != nil {
        content[run.range].foregroundColor = palette.link
      }
    }
    return content
  }
  var body: some View {
    Text(formatted).foregroundStyle(palette.text)
      .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
      .environment(\.openURL, OpenURLAction { url in
        guard url.scheme == ChatMentions.scheme else { return .systemAction }
        let id = url.lastPathComponent
        guard let openMention, UUID(uuidString: id) != nil else { return .discarded }
        openMention(id)
        return .handled
      })
  }
}
struct ThoughtLog: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let thread: String
  let run: String
  @State private var record: ChatValue = .null
  @State private var error: String?
  @State private var steer = ""
  @State private var sending = false
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    NavigationStack {
      List {
        if let error { Text(error).foregroundStyle(palette.danger).listRowBackground(palette.surface) }
        ForEach(record["entries"].items, id: \.id) { item in
          Text(item["content"].text).foregroundStyle(palette.text).listRowBackground(palette.surface)
        }
        if record["steeringRequesterUserId"].text == api.userID
          && record["run"]["status"].text == "running"
        {
          TextField(L("Add a thought"), text: $steer, prompt: Text(L("Add a thought")).foregroundColor(palette.textMuted))
            .foregroundStyle(palette.text).listRowBackground(palette.controlSurface)
          Button(L("Send")) {
            Task {
              sending = true
              defer { sending = false }
              do {
                try await api.get(
                  "/api/runs/" + run + "/steer", "POST",
                  ["content": steer, "id": UUID().uuidString])
                steer = ""
              } catch { self.error = error.localizedDescription }
            }
          }.disabled(steer.isEmpty || sending).listRowBackground(palette.surface)
        }
      }
      .scrollContentBackground(.hidden).background(palette.surface).tint(palette.link)
      .navigationTitle(L("Thought process")).toolbar { Button(L("Done")) { dismiss() } }
    }.task {
      while !Task.isCancelled {
        do {
          record = try await api.get("/api/threads/" + thread + "/runs/" + run + "/thinking")
          if !["running", "queued"].contains(record["run"]["status"].text) { return }
          try await Task.sleep(nanoseconds: 1_500_000_000)
        } catch {
          if !Task.isCancelled { self.error = error.localizedDescription }
          return
        }
      }
    }
  }
}

struct ChatSectionsPicker: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.channelSectionAction) private var selectSection
  let choices: ChannelPanel?
  let openFiles: () -> Void

  var body: some View {
    VStack(spacing: 0) {
      HStack {
        Menu {
          if let choices, !choices.controls.isEmpty {
            ForEach(choices.controls, id: \.id) { choice in
              Button {
                selectSection(choice.id)
              } label: {
                if choice.selected == true {
                  Label(choice.label, systemImage: "checkmark")
                } else {
                  Text(choice.label)
                }
              }
            }
          } else {
            Label(L("Messages"), systemImage: "checkmark")
            Button(L("Files")) { openFiles() }
          }
        } label: {
          Label(L("Messages"), systemImage: "bubble.left").font(
            .subheadline.weight(.semibold)).foregroundStyle(palette.text)
        }
        Spacer()
      }
      .padding(.horizontal).padding(.vertical, 8)
      Divider().overlay(palette.divider)
    }
  }
}
