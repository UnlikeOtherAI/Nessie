import SwiftUI

extension ChatConversation {
  @MainActor func openMention(_ user: String) {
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
  @MainActor func openAgentMention(_ agentID: String) {
    let record = agents.first { $0.id == agentID } ?? mentions.identities[agentID] ?? .null
    author = ChatIdentity.agent(
      record, name: record.label.isEmpty ? L("Assistant") : record.label, viewerID: api.userID)
  }
  @MainActor func openAgentConversation(_ agentID: String) {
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
  var scopedMentions: ChatMentions {
    let me = (api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation))?.me ?? .null
    return mentions.scoped(
      to: channel, viewerID: api.userID, policy: ChatComposerPolicy.forSession(me))
  }
  var base: String { "/api/v1/messaging/threads/" + thread }
  var roomPath: String { "/channels/" + channel.id + "/threads/" + thread }
  var displayRows: [ChatValue] {
    if let feed = surfaceCopy.agentFeed { return rows.filter(feed.shows) }
    return (parent.map { [$0] } ?? []) + (surfaceCopy.excerpt.map { Array(rows.suffix($0.replies)) } ?? rows)
  }
  /// The send this conversation's composer holds, while the transcript has no row of its own for it.
  var pendingSendID: String? {
    let draft = api.drafts.composer(channel: channel.id, thread: thread, replyRoot: root)
    return ChatSendReconciliation.pendingRow(
      attempt: draft.attempt, sending: draft.sending, transcript: rows, userID: api.userID)?.id
  }
  @MainActor func refresh(older: Bool = false) async throws {
    if older { await store.loadOlder() } else { try await store.refresh() }
  }
  func isVisible(_ m: ChatValue) -> Bool {
    if m["role"].text != "system" { return true }
    let event = m["metadata"]["ticketWorkEvent"]
    return ChatCards.plan(m).components.contains("TicketWorkEvent")
      && workEventLabel(event["kind"].text) != nil && !event["summary"].text.isEmpty
  }
  /// Which message the person had not read when they came here. Taken before the conversation is
  /// marked read, from the room's own count; a room's count includes its threads' replies, so
  /// this can land a little early, never after a message that was unread.
  @MainActor func resolveUnreadAnchor() async {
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
  @MainActor func observe() async {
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
          if name == "realtime.gap" {
            store.requestRefresh()
          } else if live.receive(name, data: data) || name.hasPrefix("message.") {
            store.requestRefresh()
          }
        }
      } catch where Task.isCancelled { return } catch {}
      pause = Date().timeIntervalSince(began) > 10 ? 1_500_000_000 : min(pause * 2, 15_000_000_000)
      do { try await Task.sleep(nanoseconds: pause) } catch { return }
      store.requestRefresh()
    }
  }
  @MainActor func acknowledgeTranscript() async throws {
    try Task.checkCancellation()
    guard api.isActive, unreadResolved, store.fresh, channel["viewerIsMember"] != .flag(false),
      let latest = ChatTranscriptRead.latest(rows, parent: parent, root: root),
      latest != lastAcknowledgedMessage
    else { return }
    let read = ChatTranscriptRead.body(root: root, latest: latest, continuing: preserveUnreadMarks)
    preserveUnreadMarks = true
    let previous = lastAcknowledgedMessage
    lastAcknowledgedMessage = latest
    do {
      try await api.get(base + "/read", "POST", read)
    } catch {
      if lastAcknowledgedMessage == latest { lastAcknowledgedMessage = previous }
      throw error
    }
  }
  @MainActor func routeChannelEvent(_ name: String, _ data: ChatValue) {
    let here = data["threadId"].text == thread
    if directAgentID != nil && root == nil {
      if ConversationRules.directoryChanged(name) {
        conversationChanged(true)
      } else if ConversationRules.refresh(name, data: data, channel: channel.id, thread: thread) {
        conversationChanged(name == "realtime.gap")
      }
    }
    switch name {
    case "executor.lease.changed":
      NotificationCenter.default.post(name: .chatExecutorLeasesChanged, object: nil)
    case "realtime.gap":
      NotificationCenter.default.post(name: .chatExecutorLeasesChanged, object: nil)
      NotificationCenter.default.post(name: .chatCallChanged, object: nil)
      cardRevisions.bump(nil)
      waitingRevision += 1
      store.requestRefresh()
    case "message.new", "message.reply", "message.reply.meta", "message.updated", "message.deleted",
      "message.reaction", "message.disclosure.changed":
      let reactionMatches = name == "message.reaction" && data["threadId"].text.isEmpty
        && rows.contains(where: { $0.id == data["messageId"].text })
      guard here || reactionMatches else { return }
      if name == "message.updated" || name == "message.disclosure.changed" { cardRevisions.bump(nil) }
      waitingRevision += 1
      store.requestRefresh()
    case "thread.read":
      guard here || data["channelId"].text == channel.id else { return }
      store.requestRefresh()
    case "card.updated":
      cardRevisions.bump(data["cardId"].text)
      waitingRevision += 1
    case "approval.needed", "approval.resolved", "call.updated", "call.invite.updated":
      if name.hasPrefix("call.") { NotificationCenter.default.post(name: .chatCallChanged, object: nil) }
      // These name a call or an approval, not the message that shows it: read again.
      cardRevisions.bump(nil)
      waitingRevision += 1
      store.requestRefresh()
    default:
      break
    }
  }
  @MainActor func observeChannelEvents() async {
    var firstConnection = true
    await api.followChannels(after: channelEventID, connected: {
      // The initial directory and transcript reads are already running on entry.
      if firstConnection { firstConnection = false; return }
      store.requestRefresh()
      if directAgentID != nil && root == nil { conversationChanged(true) }
    }) { event, id, data in
      if !id.isEmpty { channelEventID = id }
      routeChannelEvent(event, data)
    }
  }
  func work(_ op: @escaping @MainActor () async throws -> Void) {
    Task {
      do { try await op() } catch  where !Task.isCancelled {
        self.error = error.localizedDescription
      } catch {}
    }
  }
  func deleteMessage(_ id: String) {
    work {
      try await api.get(base + "/messages/" + id, "DELETE")
      try await refresh()
    }
  }

  func react(_ id: String, _ glyph: String) {
    work {
      try await api.get(base + "/messages/" + id + "/reactions", "POST", ["emoji": glyph])
      try await refresh()
    }
  }
  func name(_ message: ChatValue) -> String {
    if let sender = message.webhookSender ?? message.smsSender { return sender }
    // A family calls its assistant Nessie, whatever name the message or its record carries (`assistant-name.ts`).
    if mentions.family, message["role"].text == "assistant",
      let assistant = agents.first(where: { $0.id == message["agentId"].text }),
      assistant["agentKind"].text == "personal_assistant" { return assistant.label }
    if let presence = assistantPresence(message) {
      return presence["principalUserId"].text == api.userID ? L("Personal Assistant") : presence["displayName"].text
    }
    if !message["author"].label.isEmpty { return message["author"].label }
    if let agent = agents.first(where: { $0.id == message["agentId"].text }) { return agent.label }
    return L(message["role"].text == "assistant" ? "Assistant" : "Member")
  }
  func markUnread(_ m: ChatValue) {
    guard markingUnread.insert(m.id).inserted else { return }
    let origin = m["rootMessageId"].text
    work {
      defer { markingUnread.remove(m.id) }
      try await api.get(base + "/read", "POST", [
        "rootMessageId": origin.isEmpty ? m.id : origin,
        "lastReadMessageId": m.id, "unread": true,
      ])
      preserveUnreadMarks = true
    }
  }

  func workEventLabel(_ kind: String) -> String? {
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
  var hasRespondingAgent: Bool {
    agents.contains { $0["channelIds"].items.contains(.string(channel.id)) }
      || rows.contains { $0["role"].text == "assistant" }
  }
  func liveness(_ rows: [ChatValue]) -> Liveness {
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
  var showsLiveness: Bool {
    guard let baseline = livenessBaseline, live.runs.isEmpty else { return false }
    let current = liveness(rows)
    return current.foreign == baseline.foreign && current.agentReactions == baseline.agentReactions
  }
  func identity(_ m: ChatValue) -> ChatIdentity {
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
      var identity = ChatIdentity.agent(
        record, name: name(m), viewerID: api.userID, withoutPortrait: !behalf.isEmpty && behalf != api.userID)
      identity.assistantPresence = assistantPresence(m) != nil
      return identity
    case "system":
      return ChatIdentity(name: name(m))
    default:
      let author = m["author"]
      let userID = m["userId"].text.isEmpty ? author.id : m["userId"].text
      let entry = author.id.isEmpty ? (mentions.identities[userID] ?? .null) : author
      var identity = ChatIdentity.person(entry, fallbackName: name(m))
      identity.userID = userID
      identity.name = name(m)
      identity.guest = mentions.identities[userID]?["guest"].yes ?? false
      return identity
    }
  }
  func runIdentity(_ run: ChatLiveRun) -> ChatIdentity {
    let record = agents.first { $0.id == run.agent } ?? mentions.identities[run.agent] ?? .null
    return ChatIdentity.agent(
      record, name: record.label.isEmpty ? L("Assistant") : record.label, viewerID: api.userID)
  }
  /// Who wrote something a run read: an agent of the roster, else a person of the team.
  func thoughtIdentity(_ userID: String, _ agentID: String) -> ChatIdentity {
    if !agentID.isEmpty {
      let record = agents.first { $0.id == agentID } ?? mentions.identities[agentID] ?? .null
      return ChatIdentity.agent(
        record, name: record.label.isEmpty ? L("Agent") : record.label, viewerID: api.userID)
    }
    if let person = mentions.identities[userID] { return ChatIdentity.person(person) }
    return ChatIdentity(name: L("Someone"), userID: userID)
  }
  func participants(_ m: ChatValue) -> [ChatIdentity] {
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
  func startJump(_ id: String) {
    foldedDays = []
    highlight = nil
    jumpSerial += 1
    jumpRequest = JumpRequest(id: id, serial: jumpSerial)
  }
  /// Brings one message into view and marks it for a few seconds. Older pages are read until it
  /// is found; a message that is not in this conversation is looked up for its reply thread.
  @MainActor func performJump(_ request: JumpRequest, _ scroll: ScrollViewProxy) async {
    defer { if jumpRequest == request { jumpRequest = nil } }
    var pages = 0
    var resolved = false
    while request.isCurrent(jumpRequest) {
      if let found = displayRows.first(where: { $0.id == request.id }) {
        if found.isDeleted {
          error = L("This message is no longer available to you.")
          return
        }
        await Task.yield()
        guard request.isCurrent(jumpRequest) else { return }
        scroll.scrollTo(request.id, anchor: .center)
        try? await Task.sleep(nanoseconds: 150_000_000)
        guard request.isCurrent(jumpRequest) else { return }
        scroll.scrollTo(request.id, anchor: .center)
        highlight = request.id
        try? await Task.sleep(nanoseconds: 5_000_000_000)
        if jumpRequest == request { highlight = nil }
        return
      }
      if !resolved {
        resolved = true
        // A reply sits in its root's conversation, not in the channel's feed.
        let message = try? await api.get(base + "/messages/" + request.id)["message"]
        guard request.isCurrent(jumpRequest) else { return }
        if let message, message != .null {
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
      guard request.isCurrent(jumpRequest) else { return }
      if store.olderFailed {
        error = L("Could not load this message.")
        return
      }
    }
  }
  /// A reply's link to the earlier message it is about goes to it when it is loaded here,
  /// and otherwise to that message's reply panel, as the card asks.
  func referenceNavigate(_ message: ChatValue) -> (String) -> Void {
    let earlier = message["metadata"]["messageRef"]["messageId"].text
    return { path in
      if !earlier.isEmpty, path.hasSuffix("/replies/" + earlier), displayRows.contains(where: { $0.id == earlier }) {
        startJump(earlier)
      } else {
        navigate(path)
      }
    }
  }
  @MainActor func jump(to card: ChatWaitingCard) {
    if card.root.isEmpty || card.root == root || card.message == card.root {
      startJump(card.message)
    } else {
      navigate(roomPath + "/replies/" + card.root + "?message=" + card.message)
    }
  }
  /// The first place the transcript rests: the linked message, the first unread one, or the end.
  @MainActor func place(_ scroll: ScrollViewProxy) async {
    if let targetMessage, handledTarget != targetMessage {
      handledTarget = targetMessage
      startJump(targetMessage)
      return
    }
    let scrollToUnread = root == nil && unreadAnchor != nil
    let initial = jumpSerial
    await Task.yield()
    guard !Task.isCancelled, jumpSerial == initial else { return }
    if scrollToUnread { scroll.scrollTo("unread", anchor: .top) } else { scroll.scrollTo("end", anchor: .bottom) }
    // Rows below the first screen have only estimated heights until they are drawn.
    try? await Task.sleep(nanoseconds: 120_000_000)
    guard !Task.isCancelled, jumpSerial == initial else { return }
    if scrollToUnread { scroll.scrollTo("unread", anchor: .top) } else { scroll.scrollTo("end", anchor: .bottom) }
    if !scrollToUnread {
      try? await Task.sleep(nanoseconds: 200_000_000)
      guard !Task.isCancelled, jumpSerial == initial else { return }
      if end.isShown { scroll.scrollTo("end", anchor: .bottom) }
    }
  }
  /// The end follows new messages while the person is there, and always follows their own.
  @MainActor func follow(_ scroll: ScrollViewProxy) async {
    guard positioned, let last = rows.last else { return }
    let mine = last["userId"].text == api.userID
    guard end.isShown || mine else { return }
    await Task.yield()
    guard !Task.isCancelled, api.isActive, rows.last?.id == last.id else { return }
    scroll.scrollTo("end", anchor: .bottom)
  }
}
