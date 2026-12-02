import AVFoundation
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

private struct NamedSheet: Identifiable { let id: String }
private struct JumpRequest: Equatable {
  let id: String
  let serial: Int
}
/// What shows that someone else has answered since this person sent a message.
private struct Liveness: Equatable {
  var foreign = ""
  var agentReactions = 0
  var working = 0
}
extension ChatIdentity: Identifiable {
  var id: String { [userID, agentID, name].joined(separator: "|") }
}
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
  /// The message a link asked to open at (`?message=`).
  let targetMessage: String?
  @Bindable private var composerDraft: ChatComposerDraft

  init(
    api: ChatAPI, channel: ChatValue, thread: String, root: String?, agents: [ChatValue],
    mentions: ChatMentions, navigate: @escaping (String) -> Void, inline: Bool = false,
    targetMessage: String? = nil
  ) {
    self.api = api
    self.channel = channel
    self.thread = thread
    self.root = root
    self.agents = agents
    self.mentions = mentions
    self.navigate = navigate
    self.inline = inline
    self.targetMessage = targetMessage
    composerDraft = api.drafts.composer(channel: channel.id, thread: thread, replyRoot: root)
    var seed: ChatTranscriptPage?
    var seedIsFresh = false
    if let page = api.preparedTranscript, page.thread == thread, page.root == root {
      seed = page
      seedIsFresh = true
      _preparedOwner = State(initialValue: api.owner)
    } else if !inline, let page = ChatSeeds.shared.transcript(api.generation, thread: thread, root: root) {
      // The messages from the last visit show at once; the first read replaces them.
      seed = page
    }
    _store = StateObject(
      wrappedValue: ChatTranscriptStore(
        api: api, thread: thread, root: root, remember: !inline, seed: seed, fresh: seedIsFresh))
    _live = StateObject(wrappedValue: ChatLiveState())
  }
  @StateObject private var store: ChatTranscriptStore
  @StateObject private var live: ChatLiveState
  private var rows: [ChatValue] { store.rows }
  private var parent: ChatValue? { store.parent }
  private var cursor: String? { store.cursor }
  @State private var preparedOwner: String?
  @State private var lastAcknowledgedMessage: String?
  /// The first message this person had not seen when they opened the conversation.
  @State private var unreadAnchor: String?
  @State private var unreadResolved = false
  @State private var positioned = false
  @State private var atEnd = true
  @State private var highlight: String?
  @State private var jumpRequest: JumpRequest?
  @State private var jumpSerial = 0
  @State private var handledTarget: String?
  @State private var cardRevisions = ChatCardRevisions()
  @State private var waitingRevision = 0
  @State private var livenessBaseline: Liveness?
  @State private var author: ChatIdentity?
  @State private var error: String?
  @State private var openingMention = false
  @FocusState private var composing: Bool
  @State private var showFiles = false
  @State private var showPhotos = false
  @State private var photo: PhotosPickerItem?
  @State private var more = false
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
  @State private var recorder: AVAudioRecorder?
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
  private var canPost: Bool {
    guard channel["viewerCanPost"] != .flag(false) else { return false }
    guard root != nil else { return true }
    guard let parent else { return false }
    return parent["deletedAt"] == .null && !parent["requiresConfirmation"].yes
  }
  private var displayRows: [ChatValue] { (parent.map { [$0] } ?? []) + rows }
  private var mentionPrefix: String? {
    guard let word = composerDraft.text.split(whereSeparator: \.isWhitespace).last,
      word.hasPrefix("@"),
      composerDraft.text.last?.isWhitespace != true
    else { return nil }
    return String(word.dropFirst())
  }
  @MainActor private func refresh(older: Bool = false) async throws {
    if older { await store.loadOlder() } else { try await store.refresh() }
  }
  private func isVisible(_ m: ChatValue) -> Bool {
    m["role"].text != "system" || (workEventLabel(m["metadata"]["ticketWorkEvent"]["kind"].text) != nil
      && !m["metadata"]["ticketWorkEvent"]["summary"].text.isEmpty)
  }
  /// Which message the person had not read when they came here. Taken before the conversation is
  /// marked read, from the room's own count; a room's count includes its threads' replies, so
  /// this can land a little early, never after a message that was unread.
  @MainActor private func resolveUnreadAnchor() async {
    guard !unreadResolved else { return }
    defer { unreadResolved = true }
    guard channel["viewerIsMember"] != .flag(false), api.isActive else { return }
    var count = 0
    if root == nil {
      count = (try? await api.get("/api/channels/" + channel.id))?["unreadCount"].count ?? 0
    } else {
      count = parent?["unreadReplyCount"].count ?? 0
    }
    unreadAnchor = ChatTranscript.unreadAnchor(
      rows, count: count, viewer: api.userID, visible: isVisible)
  }
  @MainActor private func observe() async {
    guard api.isActive else { return }
    do {
      if preparedOwner == api.owner { preparedOwner = nil } else { try await refresh() }
    } catch where !Task.isCancelled && api.isActive { self.error = error.localizedDescription } catch {}
    // A dropped stream is retried with a growing pause; a stream that held for a while starts over.
    var pause: UInt64 = 1_500_000_000
    while !Task.isCancelled && api.isActive {
      let began = Date()
      do {
        try await api.stream(
          thread, after: eventID,
          connected: {
            // `stream.*` is never replayed: what was working while this client was away is read back.
            await live.bootstrap(api, thread: thread)
            store.requestRefresh()
          }
        ) { name, id, data in
          if !id.isEmpty { eventID = id }
          if live.receive(name, data: data) || name.hasPrefix("message.") { store.requestRefresh() }
        }
      } catch where Task.isCancelled { return } catch {}
      pause = Date().timeIntervalSince(began) > 10 ? 1_500_000_000 : min(pause * 2, 15_000_000_000)
      do { try await Task.sleep(nanoseconds: pause) } catch { return }
      store.requestRefresh()
    }
  }
  @MainActor private func acknowledgeTranscript() async throws {
    try Task.checkCancellation()
    guard api.isActive, unreadResolved, store.fresh, channel["viewerIsMember"] != .flag(false),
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
  @MainActor private func routeChannelEvent(_ name: String, _ data: ChatValue) {
    let here = data["threadId"].text == thread
    switch name {
    case "realtime.gap":
      cardRevisions.bump(nil)
      waitingRevision += 1
      store.requestRefresh()
    case "message.new", "message.reply", "message.reply.meta", "message.updated", "message.disclosure.changed":
      guard here else { return }
      if name == "message.updated" || name == "message.disclosure.changed" { cardRevisions.bump(nil) }
      waitingRevision += 1
      store.requestRefresh()
    case "card.updated":
      cardRevisions.bump(data["cardId"].text)
      waitingRevision += 1
    case "approval.needed", "approval.resolved", "call.updated", "call.invite.updated":
      // These name a call or an approval, not the message that shows it: read again.
      cardRevisions.bump(nil)
      waitingRevision += 1
      store.requestRefresh()
    default:
      break
    }
  }
  @MainActor private func observeChannelEvents() async {
    var pause: UInt64 = 1_500_000_000
    while api.isActive && !Task.isCancelled {
      let began = Date()
      do {
        try await api.channelEvents(
          after: channelEventID, connected: { store.requestRefresh() }
        ) { name, id, envelope in
          guard api.isActive, !Task.isCancelled else { return }
          if !id.isEmpty { channelEventID = id }
          routeChannelEvent(name, envelope["data"])
        }
      } catch where Task.isCancelled { return } catch {}
      pause = Date().timeIntervalSince(began) > 10 ? 1_500_000_000 : min(pause * 2, 15_000_000_000)
      do { try await Task.sleep(nanoseconds: pause) } catch { return }
    }
  }
  private func work(_ op: @escaping @MainActor () async throws -> Void) {
    Task {
      do { try await op() } catch  where !Task.isCancelled {
        self.error = error.localizedDescription
      } catch {}
    }
  }
  private func send() {
    guard canPost, !composerDraft.sending, !composerDraft.attachmentBusy else { return }
    composerDraft.sending = true
    let expectsReply = hasRespondingAgent
    let text = composerDraft.text.trimmingCharacters(in: .whitespacesAndNewlines)
    let messageKey = composerDraft.messageKey
    let attachmentIds = composerDraft.attachments.map(\.id)
    var body: [String: Any] = [
      "content": text, "clientMessageId": messageKey.uuidString, "attachmentIds": attachmentIds,
    ]
    if let root {
      body["rootMessageId"] = root
      body["alsoSendToChannel"] = composerDraft.alsoSend
    }
    body["agentMentions"] = composerDraft.mentions.filter { text.contains("@" + $0.value) }.keys.map
    {
      ["type": "agent", "agentId": $0]
    }
    work {
      defer { composerDraft.sending = false }
      try await api.get(base + "/messages", "POST", body)
      if expectsReply { livenessBaseline = liveness(rows) }
      composing = false
      if composerDraft.messageKey == messageKey {
        composerDraft.clear()
      } else {
        composerDraft.attachments.removeAll { attachmentIds.contains($0.id) }
      }
      try await refresh()
    }
  }
  private func upload(_ data: Data, name: String, mime: String) async throws {
    let result = try await api.upload(data, name: name, mime: mime)
    composerDraft.attachments.append(result)
  }
  private func listen() {
    if let recorder {
      recorder.stop()
      self.recorder = nil
      try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
      composerDraft.attachmentBusy = true
      work {
        defer {
          composerDraft.attachmentBusy = false
          try? FileManager.default.removeItem(at: recorder.url)
        }
        try await upload(Data(contentsOf: recorder.url), name: "voice.m4a", mime: "audio/mp4")
      }
    } else {
      AVAudioSession.sharedInstance().requestRecordPermission { yes in
        DispatchQueue.main.async {
          guard yes else {
            error = L("Microphone access is required to record.")
            return
          }
          do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
            try session.setActive(true)
            let url = FileManager.default.temporaryDirectory.appendingPathComponent(
              UUID().uuidString + ".m4a")
            let next = try AVAudioRecorder(
              url: url,
              settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100,
                AVNumberOfChannelsKey: 1,
              ])
            guard next.record() else { throw ChatFailure(message: L("Recording could not start.")) }
            recorder = next
          } catch { self.error = error.localizedDescription }
        }
      }
    }
  }
  private func react(_ id: String, _ glyph: String) {
    work {
      try await api.get(base + "/messages/" + id + "/reactions", "POST", ["emoji": glyph])
      try await refresh()
    }
  }
  private func name(_ message: ChatValue) -> String {
    if let webhook = message.webhookSender { return webhook }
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

  /// Whether an agent could pick up what the person sends here. A structural fact about the
  /// room, never a promise that one will answer.
  private var hasRespondingAgent: Bool {
    agents.contains { $0["channelIds"].items.contains(.string(channel.id)) }
      || rows.contains { $0["role"].text == "assistant" } || !composerDraft.mentions.isEmpty
  }
  private func liveness(_ rows: [ChatValue]) -> Liveness {
    var result = Liveness()
    for message in rows {
      if message["userId"].text != api.userID { result.foreign = message.id }
      for reaction in message["reactions"].items where !reaction["agentId"].text.isEmpty {
        if reaction["emoji"].text == "👀" { result.working += 1 } else { result.agentReactions += 1 }
      }
    }
    return result
  }
  /// The anonymous "waiting for a reply" line: from the moment a message is sent until the first
  /// sign of an answer, a run, or a minute without one.
  private var showsLiveness: Bool {
    guard let baseline = livenessBaseline, live.runs.isEmpty else { return false }
    let current = liveness(rows)
    return current.foreign == baseline.foreign && current.agentReactions == baseline.agentReactions
  }
  private func identity(_ m: ChatValue) -> ChatIdentity {
    if let hook = m.webhookSender {
      var identity = ChatIdentity(name: hook)
      identity.webhook = true
      return identity
    }
    switch m["role"].text {
    case "assistant":
      let agentID = m["agentId"].text
      let record = agents.first { $0.id == agentID } ?? mentions.identities[agentID] ?? .null
      // Another person's personal assistant keeps its portrait to that person.
      let behalf = m["onBehalfOfUserId"].text
      return ChatIdentity.agent(
        record, name: name(m), withoutPortrait: !behalf.isEmpty && behalf != api.userID)
    case "system":
      return ChatIdentity(name: name(m))
    default:
      let author = m["author"]
      let userID = m["userId"].text.isEmpty ? author.id : m["userId"].text
      let entry = author.id.isEmpty ? (mentions.identities[userID] ?? .null) : author
      var identity = ChatIdentity.person(entry, fallbackName: name(m))
      identity.userID = userID
      identity.name = name(m)
      return identity
    }
  }
  private func runIdentity(_ run: ChatLiveRun) -> ChatIdentity {
    let record = agents.first { $0.id == run.agent } ?? mentions.identities[run.agent] ?? .null
    return ChatIdentity.agent(record, name: record.label.isEmpty ? L("Assistant") : record.label)
  }
  private func participants(_ m: ChatValue) -> [ChatIdentity] {
    var seen = Set<String>()
    return m["replyParticipantIds"].items.map(\.text)
      .filter { !$0.isEmpty && seen.insert($0).inserted }.prefix(5)
      .map { id -> ChatIdentity in
        if let agent = agents.first(where: { $0.id == id }) {
          return ChatIdentity.agent(agent, name: agent.label)
        }
        if let entry = mentions.identities[id] { return ChatIdentity.person(entry) }
        return ChatIdentity(name: "?", userID: id)
      }
  }
  private func startJump(_ id: String) {
    jumpSerial += 1
    jumpRequest = JumpRequest(id: id, serial: jumpSerial)
  }
  /// Brings one message into view and marks it for a few seconds. Older pages are read until it
  /// is found; a message that is not in this conversation is looked up for its reply thread.
  @MainActor private func performJump(_ request: JumpRequest, _ scroll: ScrollViewProxy) async {
    defer { if jumpRequest == request { jumpRequest = nil } }
    var pages = 0
    var resolved = false
    while !Task.isCancelled {
      if let found = displayRows.first(where: { $0.id == request.id }) {
        if found.isDeleted {
          error = L("This message is no longer available to you.")
          return
        }
        await Task.yield()
        scroll.scrollTo(request.id, anchor: .center)
        try? await Task.sleep(nanoseconds: 150_000_000)
        scroll.scrollTo(request.id, anchor: .center)
        highlight = request.id
        try? await Task.sleep(nanoseconds: 5_000_000_000)
        if highlight == request.id { highlight = nil }
        return
      }
      if !resolved {
        resolved = true
        // A reply sits in its root's conversation, not in the channel's feed.
        if let message = try? await api.get(base + "/messages/" + request.id)["message"], message != .null {
          let owner = message["rootMessageId"].text
          if !owner.isEmpty, owner != root {
            navigate(roomPath + "/replies/" + owner + "?message=" + request.id)
            return
          }
        }
      }
      guard store.cursor != nil, pages < 60 else {
        error = L("This message is no longer available to you.")
        return
      }
      pages += 1
      await store.loadOlder()
      if store.olderFailed {
        error = L("Could not load this message.")
        return
      }
    }
  }
  @MainActor private func jump(to card: ChatWaitingCard) {
    if card.root.isEmpty || card.root == root || card.message == card.root {
      startJump(card.message)
    } else {
      navigate(roomPath + "/replies/" + card.root + "?message=" + card.message)
    }
  }
  /// The first place the transcript rests: the linked message, the first unread one, or the end.
  @MainActor private func place(_ scroll: ScrollViewProxy) async {
    if let targetMessage, handledTarget != targetMessage {
      handledTarget = targetMessage
      startJump(targetMessage)
      return
    }
    await Task.yield()
    if unreadAnchor != nil { scroll.scrollTo("unread", anchor: .top) } else { scroll.scrollTo("end", anchor: .bottom) }
    // Rows below the first screen have only estimated heights until they are drawn.
    try? await Task.sleep(nanoseconds: 120_000_000)
    if unreadAnchor != nil { scroll.scrollTo("unread", anchor: .top) } else { scroll.scrollTo("end", anchor: .bottom) }
  }
  /// The end follows new messages while the person is there, and always follows their own.
  @MainActor private func follow(_ scroll: ScrollViewProxy) async {
    guard positioned, let last = rows.last else { return }
    let mine = last["userId"].text == api.userID
    guard atEnd || mine else { return }
    await Task.yield()
    scroll.scrollTo("end", anchor: .bottom)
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
          if let date = chatDate(m["createdAt"].text) { Text(ChatTranscript.clock(date)) }
        }.font(.caption).foregroundStyle(palette.textMuted).padding(.horizontal, 18).padding(.vertical, 4)
      }
    } else {
      message(m).background(highlight == m.id ? palette.controlSurface : Color.clear)
        .animation(.easeOut(duration: 0.25), value: highlight)
    }
  }

  private func badge(_ text: String) -> some View {
    Text(text).font(.caption2.weight(.semibold)).foregroundStyle(palette.textMuted)
      .padding(.horizontal, 6).padding(.vertical, 1)
      .overlay(RoundedRectangle(cornerRadius: 4).stroke(palette.divider, lineWidth: 1))
  }

  private func message(_ m: ChatValue) -> some View {
    let author = name(m)
    let who = identity(m)
    let reactions = m["reactions"].items
    let user = m["userId"].text == api.userID || m["author"].id == api.userID
    let thoughtID = m["metadata"]["postedByRunId"].text
    let readable = !m["restricted"].yes && m["deletedAt"] == .null
    let requiresConfirmation = m["requiresConfirmation"].yes
    let readOnly = channel["viewerCanPost"] == .flag(false)
    let openable = m["role"].text != "system"
    return HStack(alignment: .top, spacing: 10) {
      Button {
        if openable { self.author = who }
      } label: {
        ChatAuthorAvatar(api: api, identity: who, size: 34)
      }.buttonStyle(.plain).disabled(!openable)
        .accessibilityLabel(String(format: L("Open %@"), author))
      VStack(alignment: .leading, spacing: 5) {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          Button {
            if openable { self.author = who }
          } label: {
            Text(author).font(.subheadline.bold()).foregroundStyle(palette.text)
          }.buttonStyle(.plain).disabled(!openable)
          if who.webhook {
            badge(L("webhook"))
          } else if m["role"].text == "assistant" && channel["type"].text != "dm" {
            badge(L("agent"))
          }
          if let date = chatDate(m["createdAt"].text) {
            Text(ChatTranscript.clock(date)).font(.caption).foregroundStyle(palette.textMuted)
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
              .padding(.leading, m["role"].text == "assistant" ? 8 : 0)
              .overlay(alignment: .leading) {
                if m["role"].text == "assistant" {
                  Rectangle().fill(palette.contentAccent).frame(width: 2)
                }
              }
          }
          ChatCards(channel: channel, api: api, message: m, navigate: navigate)
          if m["attachmentCount"] != .number(0) { MessageFiles(api: api, messageID: m.id) }
          if m.continuableRun != nil || m.restartableRun != nil {
            ChatRunNotice(api: api, message: m) { store.requestRefresh() }
          }
          if let origin = m.broadcastRoot, root == nil {
            Button(L("from a thread")) { navigate(roomPath + "/replies/" + origin) }
              .font(.caption2.weight(.semibold)).foregroundStyle(palette.link)
              .padding(.horizontal, 8).padding(.vertical, 3)
              .background(palette.controlSurface, in: Capsule())
          }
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
          ChatReplySummary(api: api, message: m, participants: participants(m)) {
            navigate(roomPath + "/replies/" + m.id)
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
  private var composer: some View {
    let placeholder = root == nil ? String(format: L("Message #%@"), channel.label) : L("Reply to thread")
    return VStack(alignment: .leading, spacing: 6) {
      if root != nil {
        Toggle(String(format: L("Also send to #%@"), channel.label), isOn: $composerDraft.alsoSend)
          .font(.caption)
          .foregroundStyle(palette.text).tint(palette.contentAccent)
          .fixedSize().disabled(composerDraft.sending)
      }
      if let prefix = mentionPrefix {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack {
            ForEach(
              agents.filter { prefix.isEmpty || $0.label.localizedCaseInsensitiveContains(prefix) }
                .prefix(8), id: \.id
            ) { agent in
              Button("@" + agent.label) {
                composerDraft.text =
                  String(composerDraft.text.dropLast(prefix.count + 1)) + "@" + agent.label + " "
                composerDraft.mentions[agent.id] = agent.label
              }.tint(palette.link).disabled(composerDraft.sending)
            }
          }
        }
      }
      ForEach(composerDraft.attachments, id: \.id) { f in
        HStack {
          Label(f["filename"].text, systemImage: "paperclip").font(.footnote).foregroundStyle(palette.text)
          Button {
            composerDraft.attachmentBusy = true
            work {
              defer { composerDraft.attachmentBusy = false }
              try await api.get("/api/attachments/" + f.id, "DELETE")
              composerDraft.attachments.removeAll { $0.id == f.id }
            }
          } label: {
            Image(systemName: "xmark.circle").foregroundStyle(palette.text).frame(width: 44, height: 44)
          }.accessibilityLabel(L("Remove attachment"))
            .disabled(composerDraft.sending || composerDraft.attachmentBusy)
        }
      }
      HStack(alignment: .bottom, spacing: 8) {
        Button {
          more = true
        } label: {
          Image(systemName: "plus.circle").font(.title2).foregroundStyle(palette.text).frame(width: 44, height: 44)
        }.accessibilityLabel(L("Add to message"))
          .disabled(composerDraft.sending || composerDraft.attachmentBusy)
        TextField(
          placeholder,
          text: $composerDraft.text,
          prompt: Text(placeholder).foregroundColor(palette.textMuted),
          axis: .vertical
        )
        .foregroundStyle(palette.text).tint(palette.link)
        .focused($composing).lineLimit(1...6).padding(.vertical, 6).disabled(composerDraft.sending)
        if composerDraft.attachmentBusy {
          ProgressView().tint(palette.link).frame(width: 44, height: 44)
        } else if composerDraft.text.isEmpty && composerDraft.attachments.isEmpty {
          Button {
            listen()
          } label: {
            Image(systemName: recorder == nil ? "mic" : "stop.circle.fill").font(.title2)
              .foregroundStyle(recorder == nil ? palette.text : palette.danger)
              .frame(width: 44, height: 44)
          }.accessibilityLabel(L(recorder == nil ? "Record voice message" : "Stop recording"))
        } else {
          Button(action: send) {
            Image(systemName: "arrow.up").font(.headline).foregroundStyle(palette.contentOnAccent)
              .frame(width: 36, height: 36).background(palette.contentAccent, in: Circle())
              .frame(width: 44, height: 44).contentShape(Rectangle())
          }
          .disabled(composerDraft.sending || !canPost).accessibilityLabel(L("Send message"))
        }
      }.padding(8).background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 20))
    }.padding(.horizontal, 12).padding(.vertical, 6)
      .confirmationDialog(L("Add to message"), isPresented: $more) {
        Button(L("Photos and videos")) { showPhotos = true }
        Button(L("Choose file")) { showFiles = true }
        Button(L("Emoji")) { emoji = .init(id: "draft") }
      }
  }
  private var liveRuns: [ChatLiveRun] { live.runs.filter { $0.root == (root ?? "") } }
  private func stop(_ run: ChatLiveRun) {
    live.markStopping(run.id, true)
    work {
      do {
        try await api.get("/api/runs/" + run.id + "/cancel", "POST", [:])
      } catch {
        live.markStopping(run.id, false)
        throw error
      }
    }
  }
  private func pause(_ run: ChatLiveRun) {
    work { try await api.get("/api/runs/" + run.id + "/pause", "POST", [:]) }
  }

  @ViewBuilder private func transcriptStack<Content: View>(
    @ViewBuilder _ content: () -> Content
  ) -> some View {
    if inline {
      VStack(alignment: .leading, spacing: 0) { content() }
    } else {
      LazyVStack(alignment: .leading, spacing: 0) { content() }
    }
  }

  private var transcript: some View {
    let items = ChatTranscript.items(displayRows, unreadAnchor: unreadAnchor, visible: isVisible)
    let runs = liveRuns
    let isEmpty = items.isEmpty && runs.isEmpty && live.documents.isEmpty
    return transcriptStack {
      if let error {
        HStack {
          Text(error).font(.caption).foregroundStyle(palette.danger)
          Spacer()
          Button(L("Dismiss")) { self.error = nil }
        }.padding(.horizontal, 12)
      }
      if store.phase != .ready || isEmpty {
        ChatTranscriptPlaceholder(phase: store.phase, isEmpty: isEmpty) { store.retry() }
      }
      if cursor != nil {
        if store.loadingOlder {
          HStack(spacing: 8) {
            ProgressView().tint(palette.link)
            Text(L("Loading earlier messages…")).font(.footnote).foregroundStyle(palette.textMuted)
          }.frame(maxWidth: .infinity).padding()
        } else if store.olderFailed {
          VStack(spacing: 4) {
            Text(L("Earlier messages could not be loaded.")).font(.footnote).foregroundStyle(palette.danger)
            Button(L("Try again")) { work { try await refresh(older: true) } }
          }.frame(maxWidth: .infinity).padding()
        } else {
          Button(L("Earlier messages")) { work { try await refresh(older: true) } }
            .frame(maxWidth: .infinity, minHeight: 44).padding(.vertical, 4)
        }
      }
      ForEach(items) { item in
        switch item {
        case .day(_, let label): ChatDayDivider(label: label)
        case .unread: ChatUnreadDivider()
        case .tombstone: ChatTombstone()
        case .message(let m): transcriptRow(m)
        }
      }
      ForEach(runs) { run in
        if !run.text.isEmpty {
          ChatStreamingRow(api: api, run: run, identity: runIdentity(run), mentions: mentions)
        }
        ChatThinkingBubble(
          api: api, run: run, identity: runIdentity(run), open: { thought = .init(id: run.id) },
          pause: { pause(run) }, stop: { stop(run) })
      }
      if showsLiveness { ChatLivenessRow() }
      ForEach(live.documents) { ChatDocumentRow(title: $0.title) }
      Color.clear.frame(height: 1).id("end")
        .onAppear { atEnd = true }
        .onDisappear { atEnd = false }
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
              .task(id: [store.fresh, unreadResolved]) {
                guard !positioned, store.fresh, unreadResolved else { return }
                positioned = true
                await place(scroll)
              }
              .task(id: rows.last?.id) { await follow(scroll) }
              .task(id: jumpRequest) {
                if let request = jumpRequest { await performJump(request, scroll) }
              }
              .task(id: targetMessage) {
                guard positioned, let target = targetMessage, handledTarget != target else { return }
                handledTarget = target
                startJump(target)
              }
              .onChange(of: live.runs.map { $0.text.count + $0.thoughts.count }) { _, _ in
                if atEnd { scroll.scrollTo("end", anchor: .bottom) }
              }
            }
          }
        case .composer:
          if !inline && channel["viewerIsMember"] != .flag(false) {
            ChatWaitingBanner(
              api: api, channel: channel.id, thread: thread, root: root,
              revision: String(waitingRevision), jump: jump(to:), navigate: navigate)
          }
          if canPost { composer }
        }
      }
    }
    .foregroundStyle(palette.text).tint(palette.link)
    .background(palette.surface)
    .environment(\.chatCardRevisions, cardRevisions)
    .task(id: [api.owner, thread, root ?? "", scenePhase == .active ? "active" : "inactive"]) {
      guard scenePhase == .active else { return }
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
    .task(id: store.fresh) {
      // Before the conversation is marked read: which message was the first one unread.
      if !inline, store.fresh { await resolveUnreadAnchor() }
    }
    .task(id: [rows.last?.id ?? "", unreadResolved ? "resolved" : "pending", scenePhase == .active ? "on" : "off"]) {
      guard !inline, scenePhase == .active else { return }
      do { try await acknowledgeTranscript() } catch where !Task.isCancelled && api.isActive {
        self.error = error.localizedDescription
      } catch {}
    }
    .task(id: livenessBaseline) {
      guard let baseline = livenessBaseline else { return }
      // Silence is a valid answer: the hint goes away unless an agent said it is working.
      do { try await Task.sleep(nanoseconds: 60_000_000_000) } catch { return }
      if liveness(rows).working <= baseline.working { livenessBaseline = nil }
    }
    .onChange(of: showsLiveness) { _, visible in
      if !visible { livenessBaseline = nil }
    }
    .sheet(item: $author) { identity in
      ChatAuthorSheet(
        api: api, identity: identity, message: { openMention(identity.userID) },
        openRoom: { navigate("/channels/" + $0) })
    }
    .onDisappear {
      store.stop()
      if let recorder {
        recorder.stop()
        try? FileManager.default.removeItem(at: recorder.url)
        try? AVAudioSession.sharedInstance().setActive(false)
        self.recorder = nil
      }
    }
    .fileImporter(isPresented: $showFiles, allowedContentTypes: [.item]) { result in
      guard case .success(let url) = result else { return }
      composerDraft.attachmentBusy = true
      work {
        defer { composerDraft.attachmentBusy = false }
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        try await upload(
          Data(contentsOf: url), name: url.lastPathComponent,
          mime: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
            ?? "application/octet-stream")
      }
    }
    .photosPicker(
      isPresented: $showPhotos, selection: $photo, matching: .any(of: [.images, .videos])
    )
    .onChange(of: photo) { item in
      guard let item else { return }
      composerDraft.attachmentBusy = true
      work {
        defer {
          composerDraft.attachmentBusy = false
          photo = nil
        }
        guard let bytes = try await item.loadTransferable(type: Data.self) else {
          throw ChatFailure(message: L("Could not read the selected file."))
        }
        let type = item.supportedContentTypes.first ?? .data
        try await upload(
          bytes, name: "attachment." + (type.preferredFilenameExtension ?? "bin"),
          mime: type.preferredMIMEType ?? "application/octet-stream")
      }
    }
    .sheet(item: $emoji) { target in
      ChatEmojiSheet { glyph in
        if target.id == "draft" { composerDraft.text += glyph } else { react(target.id, glyph) }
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
  if let date = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(text) { return date }
  return try? Date.ISO8601FormatStyle().parse(text)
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
