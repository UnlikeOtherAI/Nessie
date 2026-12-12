import SwiftUI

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
    let base = "/api/v1/messaging/threads/" + thread + "/messages"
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
    var seed: ChatTranscriptPage?
    var seedIsFresh = false
    if let page = api.preparedTranscript, page.thread == thread, page.root == root {
      seed = page
      seedIsFresh = true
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
  private var isPresentingSheet: Bool {
    author != nil || emoji != nil || thought != nil || edit != nil || deleting != nil || sections
  }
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
  @MainActor private func openAgentMention(_ agentID: String) {
    let record = agents.first { $0.id == agentID } ?? mentions.identities[agentID] ?? .null
    author = ChatIdentity.agent(
      record, name: record.label.isEmpty ? L("Assistant") : record.label, viewerID: api.userID)
  }
  @MainActor private func openAgentConversation(_ agentID: String) {
    guard !openingMention else { return }
    openingMention = true
    Task {
      defer { openingMention = false }
      do {
        navigate(try await api.agentConversationPath(for: agentID))
      } catch {
        if api.isActive { self.error = error.localizedDescription }
      }
    }
  }
  private var scopedMentions: ChatMentions {
    let me = (api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation))?.me ?? .null
    return mentions.scoped(
      to: channel, viewerID: api.userID, ownAssistant: L("Personal Assistant"),
      policy: ChatComposerPolicy.forSession(me))
  }
  private var base: String { "/api/v1/messaging/threads/" + thread }
  private var roomPath: String { "/channels/" + channel.id + "/threads/" + thread }
  private var displayRows: [ChatValue] { (parent.map { [$0] } ?? []) + rows }
  /// The send this conversation's composer holds, while the transcript has no row of its own for it.
  private var pendingSendID: String? {
    let draft = api.drafts.composer(channel: channel.id, thread: thread, replyRoot: root)
    return ChatSendReconciliation.pendingRow(
      attempt: draft.attempt, sending: draft.sending, transcript: rows, userID: api.userID)?.id
  }
  @MainActor private func refresh(older: Bool = false) async throws {
    if older { await store.loadOlder() } else { try await store.refresh() }
  }
  private func isVisible(_ m: ChatValue) -> Bool {
    if m["role"].text != "system" { return true }
    let event = m["metadata"]["ticketWorkEvent"]
    return ChatCards.plan(m).components.contains("TicketWorkEvent")
      && workEventLabel(event["kind"].text) != nil && !event["summary"].text.isEmpty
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
      count = (try? await api.get("/api/v1/messaging/channels/" + channel.id))?["unreadCount"].count ?? 0
    } else {
      count = parent?["unreadReplyCount"].count ?? 0
    }
    unreadAnchor = ChatTranscript.unreadAnchor(
      rows, count: count, viewer: api.userID, visible: isVisible)
  }
  @MainActor private func observe() async {
    guard api.isActive else { return }
    // An active conversation refreshes after a return from the background even if it already has rows.
    store.requestRefresh()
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
      || rows.contains { $0["role"].text == "assistant" }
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
        record, name: name(m), viewerID: api.userID, withoutPortrait: !behalf.isEmpty && behalf != api.userID)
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
    return ChatIdentity.agent(
      record, name: record.label.isEmpty ? L("Assistant") : record.label, viewerID: api.userID)
  }
  private func participants(_ m: ChatValue) -> [ChatIdentity] {
    var seen = Set<String>()
    return m["replyParticipantIds"].items.map(\.text)
      .filter { !$0.isEmpty && seen.insert($0).inserted }.prefix(5)
      .map { id -> ChatIdentity in
        if let agent = agents.first(where: { $0.id == id }) {
          return ChatIdentity.agent(agent, name: agent.label, viewerID: api.userID)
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
    let scrollToUnread = root == nil && unreadAnchor != nil
    await Task.yield()
    if scrollToUnread { scroll.scrollTo("unread", anchor: .top) } else { scroll.scrollTo("end", anchor: .bottom) }
    // Rows below the first screen have only estimated heights until they are drawn.
    try? await Task.sleep(nanoseconds: 120_000_000)
    if scrollToUnread { scroll.scrollTo("unread", anchor: .top) } else { scroll.scrollTo("end", anchor: .bottom) }
    if !scrollToUnread {
      try? await Task.sleep(nanoseconds: 200_000_000)
      if atEnd { scroll.scrollTo("end", anchor: .bottom) }
    }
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
          let plan = ChatCards.plan(m)
          if ChatCards.needsTextVersion(plan) || (!m["content"].text.isEmpty && !ChatCards.replacesText(plan)) {
            ChatMessageProse(message: m, plan: plan, api: api, store: store, recheck: store.cardTextRecheck,
              mentions: scopedMentions, openMention: openMention, openAgentMention: openAgentMention)
          }
          ChatCards(channel: channel, api: api, message: m, plan: plan, navigate: navigate,
            runChanged: store.requestRefresh)
          if m["attachmentCount"] != .number(0) { MessageFiles(api: api, messageID: m.id) }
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
            Button(L("Copy text")) { UIPasteboard.general.string = chatMessageText(m) }
          }
          if let link = api.messageLink(channelID: channel.id, message: m) {
            Button(L("Copy link to message")) { UIPasteboard.general.string = link.absoluteString }
          }
          if channel["viewerIsMember"] != .flag(false) {
            Button(L("Mark as unread")) { markUnread(m) }.disabled(markingUnread.contains(m.id))
          }
          if !thoughtID.isEmpty {
            Button(L("Thought process")) {
              thought = NamedSheet(id: thoughtID)
            }
          }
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
  private var liveRuns: [ChatLiveRun] { live.runs.filter { $0.root == (root ?? "") } }
  private func stop(_ run: ChatLiveRun) {
    live.markStopping(run.id, true)
    work {
      do {
        try await api.get("/api/v1/agents/runs/" + run.id + "/cancel", "POST", [:])
      } catch {
        live.markStopping(run.id, false)
        throw error
      }
    }
  }
  private func pause(_ run: ChatLiveRun) {
    work { try await api.get("/api/v1/agents/runs/" + run.id + "/pause", "POST", [:]) }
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
      ChatPendingSendRow(api: api, channel: channel.id, thread: thread, root: root, transcript: rows)
      ForEach(runs) { run in
        if !run.text.isEmpty {
          ChatStreamingRow(api: api, run: run, identity: runIdentity(run), mentions: scopedMentions)
        }
        ChatThinkingBubble(
          api: api, run: run, identity: runIdentity(run), open: {
            thought = NamedSheet(id: run.id)
          },
          pause: { pause(run) }, stop: { stop(run) })
      }
      if showsLiveness { ChatLivenessRow() }
      ForEach(live.documents) { ChatDocumentRow(title: $0.title) }
      Color.clear.frame(height: 1).id("end")
        .onAppear { atEnd = true }
        .onDisappear { if !isPresentingSheet { atEnd = false } }
    }
  }
  private var transcriptScroller: some View {
    ScrollViewReader { scroll in
      ScrollView {
        transcript
          .background(
            ChatTranscriptScrollStabilizer(
              isSheetPresented: isPresentingSheet,
              atEnd: atEnd,
              itemCount: rows.count + live.runs.count
            )
          )
      }
      .defaultScrollAnchor(targetMessage == nil ? .bottom : .top)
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
      .task(id: pendingSendID) {
        guard pendingSendID != nil else { return }
        await Task.yield()
        if !Task.isCancelled { scroll.scrollTo("end", anchor: .bottom) }
      }
    }
  }
  var body: some View {
    VStack(spacing: 0) {
      ForEach(ConversationStackSlot.allCases, id: \.self) { slot in
        switch slot {
        case .tabs:
          // The section strip and its panels wrap the whole conversation (`ConversationChrome`).
          EmptyView()
        case .transcript:
          if inline {
            transcript
          } else {
            transcriptScroller
          }
        case .composer:
          if !inline && channel["viewerIsMember"] != .flag(false) {
            ChatWaitingBanner(
              api: api, channel: channel.id, thread: thread, root: root,
              revision: String(waitingRevision), jump: jump(to:), navigate: navigate)
          }
          ChatComposerSlot(
            api: api, channel: channel, thread: thread, root: root, parent: parent, agents: agents,
            mentions: mentions, navigate: navigate, refresh: { attempt in
              if let attempt, hasRespondingAgent || !attempt.agentIds.isEmpty { livenessBaseline = liveness(rows) }
              try await refresh()
            })
        }
      }
    }
    .foregroundStyle(palette.text).tint(palette.link)
    .background { palette.surface.ignoresSafeArea(edges: .bottom) }
    .environment(\.chatCardRevisions, cardRevisions)
    .task(id: [api.owner, thread, root ?? ""]) {
      if !store.fresh { store.requestRefresh() }
    }
    .task(id: [api.owner, thread, root ?? "", String(api.credentialRevision), scenePhase == .active ? "active" : "inactive"]) {
      guard scenePhase == .active else { return }
      if inline {
        do { try await refresh() } catch  where !Task.isCancelled {
          self.error = error.localizedDescription
        } catch {}
      } else {
        await observe()
      }
    }
    .task(id: [api.owner, thread, root ?? "", String(api.credentialRevision), scenePhase == .active ? "active" : "inactive"]) {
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
        openAgent: { openAgentConversation($0) }, openRoom: { navigate("/channels/" + $0) })
        .environment(\.colorScheme, palette.contentScheme)
        .presentationBackground(palette.surface)
    }
    .onDisappear { store.stop() }
    .sheet(item: $emoji) { target in
      ChatEmojiSheet { glyph in
        react(target.id, glyph)
        emoji = nil
      }.presentationDetents([.medium, .large]).presentationDragIndicator(.visible)
        .environment(\.colorScheme, palette.contentScheme)
    }
    .sheet(item: $thought) { target in
      ThoughtLog(api: api, live: live, thread: thread, run: target.id)
        .environment(\.colorScheme, palette.contentScheme)
        .presentationBackground(palette.surface)
    }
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
        .toolbarBackground(palette.surface, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(palette.contentScheme, for: .navigationBar)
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
      .environment(\.colorScheme, palette.contentScheme)
      .presentationBackground(palette.surface)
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
  @ObservedObject var api: ChatAPI
  @ObservedObject var live: ChatLiveState
  let thread: String
  let run: String
  @State private var record: ChatValue = .null
  @State private var loading = true
  @State private var withheld = false
  @State private var error: String?
  @State private var retrySerial = 0
  @State private var steer = ""
  @State private var sending = false
  @Environment(\.dismiss) private var dismiss

  private var mergedBlocks: [ChatThoughtBlock] {
    guard record["run"] != .null else { return [] }
    let liveEntries = live.run(run)?.thoughts.map {
      ChatThoughtLogEntry(id: $0.id, kind: $0.kind, text: $0.text)
    } ?? []
    let server = record["entries"].items.map { item in
      let rawKind = item["kind"].text
      return ChatThoughtLogEntry(
        id: item["id"].text, kind: rawKind.isEmpty ? "reasoning" : rawKind, text: item["content"].text)
    }
    return ChatThoughtLogMerger.blocks(from: ChatThoughtLogMerger.merge(base: liveEntries, incoming: server))
  }

  var body: some View {
    let blocks = mergedBlocks
    let runStatus = record["run"]["status"].text
    let requester = record["steeringRequesterUserId"].text
    let isRunning = runStatus == "running"
    NavigationStack {
      List {
        if let error {
          VStack(alignment: .leading, spacing: 8) {
            Text(error).foregroundStyle(palette.danger)
            Button(L("Try again")) {
              retrySerial += 1
            }.tint(palette.link)
          }.listRowBackground(palette.surface)
        } else if withheld && blocks.isEmpty {
          VStack(alignment: .leading, spacing: 8) {
            Text(L("This thought process isn’t available to you.")).foregroundStyle(palette.textMuted)
            Button(L("Try again")) {
              retrySerial += 1
            }.tint(palette.link)
          }.listRowBackground(palette.surface)
        }
        ForEach(blocks) { block in
          Text(block.kind == "message" && block.text.isEmpty ? L("Reading new messages…") : block.text)
            .foregroundStyle(palette.text).listRowBackground(palette.surface)
        }
        if blocks.isEmpty && !withheld && error == nil {
          if loading {
            HStack {
              Spacer()
              ProgressView().tint(palette.link)
              Spacer()
            }.listRowBackground(palette.surface)
          } else {
            Text(L(["running", "queued"].contains(runStatus)
              ? "No thought process recorded yet."
              : "No thought process was recorded."))
              .foregroundStyle(palette.textMuted).listRowBackground(palette.surface)
          }
        }
        if requester == api.userID && isRunning {
          TextField(L("Add a thought"), text: $steer, prompt: Text(L("Add a thought")).foregroundColor(palette.textMuted))
            .foregroundStyle(palette.text).listRowBackground(palette.controlSurface)
          Button(L("Send")) {
            Task {
              sending = true
              defer { sending = false }
              let encodedRun = run.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? run
              do {
                try await api.get(
                  "/api/v1/agents/runs/" + encodedRun + "/steer", "POST",
                  ["content": steer, "id": UUID().uuidString])
                steer = ""
              } catch { self.error = error.localizedDescription }
            }
          }.disabled(steer.isEmpty || sending).listRowBackground(palette.surface)
        }
      }
      .scrollContentBackground(.hidden).background(palette.surface).tint(palette.link)
      .navigationTitle(L("Thought process")).toolbar { Button(L("Done")) { dismiss() } }
    }.task(id: [run, String(api.credentialRevision), String(retrySerial)]) {
      error = nil
      withheld = false
      record = .null
      loading = true
      var transientFailures = 0
      while !Task.isCancelled {
        let encodedThread = thread.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? thread
        let encodedRun = run.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? run
        do {
          let next = try await api.get("/api/v1/messaging/threads/" + encodedThread + "/runs/" + encodedRun + "/thinking")
          guard !Task.isCancelled else { return }
          record = next
          error = nil
          withheld = false
          loading = false
          transientFailures = 0
          if !["running", "queued"].contains(next["run"]["status"].text) { return }
          try await Task.sleep(nanoseconds: 1_500_000_000)
        } catch where Task.isCancelled {
          return
        } catch {
          let status = (error as? ChatFailure)?.status
          if status == 404 || status == 403 || status == 401 {
            record = .null
            if status != 404 || transientFailures >= 2 {
              loading = false
              withheld = true
              return
            }
          }
          transientFailures += 1
          if transientFailures < 3 {
            do { try await Task.sleep(nanoseconds: 1_500_000_000) } catch { return }
            continue
          }
          loading = false
          self.error = L("Could not load the thought process.")
          return
        }
      }
    }
  }
}
