import NessieUI
import SwiftUI

struct NamedSheet: Identifiable { let id: String }
/// What shows that someone else has answered since this person sent a message.
struct Liveness: Equatable {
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
  let syncAt: String?

  init(
    thread: String, root: String?, messages: [ChatValue],
    parent: ChatValue?, cursor: String?, syncAt: String? = nil
  ) {
    self.thread = thread
    self.root = root
    self.messages = messages
    self.parent = parent
    self.cursor = cursor
    self.syncAt = syncAt
  }

  static func messagesPath(
    thread: String, root: String?, before: String? = nil,
    updatedSince: String? = nil, fromCreatedAt: String? = nil
  ) -> String {
    let base = "/api/v1/messaging/threads/" + thread + "/messages"
    var components = URLComponents()
    var query: [URLQueryItem] = []
    if let root { query.append(.init(name: "rootMessageId", value: root)) }
    if let before { query.append(.init(name: "before", value: before)) }
    if let updatedSince { query.append(.init(name: "updatedSince", value: updatedSince)) }
    if let fromCreatedAt, !fromCreatedAt.isEmpty {
      query.append(.init(name: "fromCreatedAt", value: fromCreatedAt))
    }
    components.queryItems = query.isEmpty ? nil : query
    return base + (components.string ?? "")
  }

  static func cached(_ api: ChatAPI, thread: String, root: String?) -> Self? {
    let path = messagesPath(thread: thread, root: root)
    guard let record = ChatReadCache.shared.record(scope: api.cacheScope, path: path) else { return nil }
    let result = record.value
    var ids = Set<String>()
    let messages = result["data"].items.filter { ids.insert($0.id).inserted }.sorted {
      ($0["createdAt"].text, $0.id) < ($1["createdAt"].text, $1.id)
    }
    let parent = root.flatMap { api.cachedGet("/api/v1/messaging/threads/\(thread)/messages/\($0)")?["message"] }
    return Self(
      thread: thread, root: root, messages: messages, parent: parent,
      cursor: result["meta"]["hasMore"].yes ? result["meta"]["nextCursor"].text : nil,
      syncAt: record.syncAt
    )
  }

  static func read(
    _ api: ChatAPI, thread: String, root: String?, before: String? = nil, forceNetwork: Bool = false
  ) async throws -> Self {
    let path = messagesPath(thread: thread, root: root, before: before)
    let (result, syncAt) = try await api.pageWithSync(path, "GET", nil, forceNetwork: forceNetwork)
    var parent: ChatValue?
    if let root, before == nil {
      parent = try await api.get(
        "/api/v1/messaging/threads/\(thread)/messages/\(root)", forceNetwork: forceNetwork
      )["message"]
    }
    try Task.checkCancellation()
    var ids = Set<String>()
    let messages = result["data"].items.filter { ids.insert($0.id).inserted }.sorted {
      ($0["createdAt"].text, $0.id) < ($1["createdAt"].text, $1.id)
    }
    return Self(thread: thread, root: root, messages: messages, parent: parent,
      cursor: result["meta"]["hasMore"].yes ? result["meta"]["nextCursor"].text : nil,
      syncAt: syncAt)
  }

  static func readDelta(
    _ api: ChatAPI, thread: String, root: String?, updatedSince: String, fromCreatedAt: String?
  ) async throws -> (messages: [ChatValue], parent: ChatValue?, hasMore: Bool, syncAt: String?) {
    let path = messagesPath(
      thread: thread, root: root, updatedSince: updatedSince, fromCreatedAt: fromCreatedAt
    )
    let (result, syncAt) = try await api.pageWithSync(path, "GET", nil, forceNetwork: true)
    var parent: ChatValue?
    if let root {
      parent = try await api.get(
        "/api/v1/messaging/threads/\(thread)/messages/\(root)", forceNetwork: true
      )["message"]
    }
    try Task.checkCancellation()
    return (result["data"].items, parent, result["meta"]["hasMore"].yes, syncAt)
  }
}

struct ChatConversation: View {
  @EnvironmentObject var palette: ChatPalette
  @Environment(\.scenePhase) var scenePhase
  @Environment(\.chatSurfaceCopy) var surfaceCopy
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
  let directAgentID: String?
  let activityOnly: Bool
  let conversationChanged: (Bool) -> Void

  init(
    api: ChatAPI, channel: ChatValue, thread: String, root: String?, agents: [ChatValue],
    mentions: ChatMentions, navigate: @escaping (String) -> Void, inline: Bool = false,
    targetMessage: String? = nil, directAgentID: String? = nil, activityOnly: Bool = false,
    conversationChanged: @escaping (Bool) -> Void = { _ in }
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
    self.directAgentID = directAgentID
    self.activityOnly = activityOnly
    self.conversationChanged = conversationChanged
    var seed: ChatTranscriptPage?
    var seedIsFresh = false
    if let page = api.preparedTranscript, page.thread == thread, page.root == root {
      seed = page
      seedIsFresh = true
    } else if !inline, let page = ChatSeeds.shared.transcript(api.generation, thread: thread, root: root)
      ?? ChatTranscriptPage.cached(api, thread: thread, root: root) {
      // The messages from the last visit or disk cache show at once; the delta read updates them.
      seed = page
    }
    _store = StateObject(
      wrappedValue: ChatTranscriptStore(
        api: api, thread: thread, root: root, remember: !inline, seed: seed, fresh: seedIsFresh))
    _live = StateObject(wrappedValue: ChatLiveState())
  }
  @StateObject var store: ChatTranscriptStore
  @StateObject var live: ChatLiveState
  var rows: [ChatValue] { store.rows }
  var parent: ChatValue? { store.parent }
  var cursor: String? { store.cursor }
  @State var lastAcknowledgedMessage: String?
  @State var preserveUnreadMarks = false
  /// The first message this person had not seen when they opened the conversation.
  @State var unreadAnchor: String?
  @State var unreadResolved = false
  @State var positioned = false
  @State var end = ChatTranscriptEnd()
  @State var highlight: String?
  @State var foldedDays: Set<String> = []
  @State var jumpRequest: JumpRequest?
  @State var jumpSerial = 0
  @State var handledTarget: String?
  @State var cardRevisions = ChatCardRevisions()
  @State var waitingRevision = 0
  @State var livenessBaseline: Liveness?
  @State var statuses: [String: String] = [:]
  @State var author: ChatIdentity?
  @State var error: String?
  @State var openingMention = false
  @State var emoji: NamedSheet?
  @State var reactorsOf: NamedSheet?
  @State var thought: NamedSheet?
  @State var written: NamedSheet?
  @State var edit: NamedSheet?
  @State var edited = ""
  @State var deleting: NamedSheet?
  @State var ticketMessageID = ""
  @State var confirmTicket = false
  @State var eventID = ""
  @State var channelEventID = ""
  @State var editingMessage = false
  @State var editError: String?
  @State var markingUnread: Set<String> = []
  @State var sections = false
  /// The part of the window the transcript's own scroller occupies.
  @State var visibleRegion: CGRect = .null
  var isPresentingSheet: Bool {
    author != nil || emoji != nil || reactorsOf != nil || thought != nil || written != nil || edit != nil || deleting != nil || confirmTicket || sections
  }
  @ViewBuilder func transcriptRow(_ m: ChatValue, readOnly: Bool) -> some View {
    if m["role"].text == "system" && !m["restricted"].yes
      && ChatAccessNotice.events.contains(m["metadata"]["channelAccess"].text) {
      ChatAccessNotice(
        api: api, channelID: channel.id, message: m,
        canGrant: !inline && !activityOnly && channel["viewerIsMember"].yes && channel["archivedAt"] == .null
          && channel["visibility"].text == "protected",
        granted: store.requestRefresh)
    } else if m["role"].text == "system" {
      let event = m["metadata"]["ticketWorkEvent"]
      if let label = workEventLabel(event["kind"].text), !event["summary"].text.isEmpty {
        HStack(alignment: .top) {
          VStack(alignment: .leading) {
            Text(label).fontWeight(.semibold)
            Text(event["summary"].text)
          }
          Spacer()
          if let date = chatDate(m.transcriptTime) { Text(ChatTranscript.clock(date)) }
        }.font(.caption).foregroundStyle(palette.textMuted).padding(.horizontal, 18).padding(.vertical, 4)
      }
    } else {
      message(m, readOnly: readOnly)
    }
  }

  private func message(_ m: ChatValue, readOnly: Bool) -> some View {
    let who = identity(m)
    let display = name(m)
    let open = { self.author = who }
    let portrait = Button(action: open) {
      ChatAuthorAvatar(api: api, identity: who, size: 34)
    }.buttonStyle(.plain).accessibilityLabel(String(format: L("Open %@"), display))
    let readable = !m["restricted"].yes && m["deletedAt"] == .null
    let agent = m["role"].text == "assistant" && channel["type"].text != "dm"
    let tag = who.webhook ? L("webhook") : (agent ? L("agent") : (who.guest ? L("guest") : nil))
    let actions = readable ? messageActions(m, readOnly: readOnly) : []
    let side = side(m)
    return NessieMessageRow(
      author: statuses[m["userId"].text].map { display + " " + $0 } ?? display,
      time: chatDate(m.transcriptTime).map { ChatTranscript.clock($0) } ?? "",
      avatar: portrait, tag: tag,
      note: readable ? m.watchNote ?? (m["editedAt"] != .null ? L("(edited)") : nil) : nil,
      isHighlighted: highlight == m.id, side: side, menu: side == .row || actions.isEmpty ? [] : [actions],
      onAuthor: open, trailing: actions.isEmpty || side != .row ? nil : AnyView(
        NessieMoreButton(items: actions).accessibilityLabel(L("Message actions")))
    ) {
      if m["restricted"].yes {
        // Who cannot reach a reply's sources reads why it is missing, and whom to ask.
        let withheld = ChatCardContext(api: api, channel: channel, message: m, navigate: navigate)
        ChatRestrictedMessageCard(card: withheld, mode: .withheld, changed: {})
      } else if m["deletedAt"] != .null {
        Text(L("Message deleted")).foregroundStyle(palette.textMuted)
      } else {
        let plan = ChatCards.plan(m)
        if ChatCreditRecoveryNotice.isCreditRefusal(m) {
          // The agent's own words for a credit refusal give way to the notice and what it offers.
          ChatCreditRecoveryNotice(api: api)
        } else if ChatCards.needsTextVersion(plan) || (!m["content"].text.isEmpty && !ChatCards.replacesText(plan)) {
          let prose = ChatFoldingText(older: m.id != rows.last?.id) {
            ChatMessageProse(message: m, plan: plan, api: api, store: store, recheck: store.cardTextRecheck,
              mentions: scopedMentions, openMention: openMention, openAgentMention: openAgentMention)
          }
          if side == .mine {
            NessieBubble(isMine: true) { prose.environmentObject(palette.onBubble) }
          } else if side == .row {
            prose
          } else {
            NessieBubble(isMine: false) { prose }
          }
        }
        ChatCards(channel: channel, api: api, message: m, plan: plan, navigate: referenceNavigate(m),
          runChanged: store.requestRefresh, activityOnly: activityOnly)
          .environment(\.chatEarlierMessage, earlierMessage)
        if m["attachmentCount"] != .number(0) { MessageFiles(api: api, messageID: m.id, navigate: navigate) }
        if let origin = m.broadcastRoot, root == nil {
          Button(L("from a thread")) { navigate(roomPath + "/replies/" + origin) }
            .font(.caption2.weight(.semibold)).foregroundStyle(palette.link)
            .padding(.horizontal, 8).padding(.vertical, 3)
            .background(palette.controlSurface, in: Capsule())
        }
      }
      if readable && !m["reactions"].items.isEmpty {
        reactionChips(m, readOnly: readOnly)
      }
      if root == nil && !m["requiresConfirmation"].yes && m["replyCount"].count > 0 {
        ChatReplySummary(api: api, message: m, participants: participants(m)) {
          navigate(roomPath + "/replies/" + m.id)
        }
      }
    }
  }

  /// Where messages stand in bubbles: the reader's own on the right, and with one other in the chat
  /// nobody's name, which the screen's title already says.
  private func side(_ m: ChatValue) -> NessieMessageSide {
    guard palette.bubbles else { return .row }
    if m["role"].text == "user", m["userId"].text == api.userID || m["author"].id == api.userID { return .mine }
    return .theirs(named: channel["type"].text != "dm" || channel["isGroupDm"].yes)
  }

  private func reactionChips(_ message: ChatValue, readOnly: Bool) -> some View {
    let reactions = message["reactions"].items
    let byEmoji = Dictionary(grouping: reactions) { $0["emoji"].text }
    var seen = Set<String>()
    let glyphs = reactions.map { $0["emoji"].text }.filter { !$0.isEmpty && seen.insert($0).inserted }
    return ScrollView(.horizontal, showsIndicators: false) {
      HStack(spacing: NessieSpace.s6) {
        ForEach(glyphs, id: \.self) { glyph in
          let matches = byEmoji[glyph] ?? []
          let mine = matches.contains { $0["userId"].text == api.userID }
          NessieReactionChip(
            NessieReaction(glyph, count: matches.count, isMine: mine),
            accessibilityLabel: L("Reaction") + " " + glyph + " " + String(matches.count),
            isDisabled: readOnly
          ) { if !readOnly { react(message.id, glyph) } }
        }
      }
    }
  }

  private func messageActions(_ m: ChatValue, readOnly: Bool) -> [NessieMenuItem] {
    let user = m["userId"].text == api.userID || m["author"].id == api.userID
    let thoughtID = m["metadata"]["postedByRunId"].text
    let requiresConfirmation = m["requiresConfirmation"].yes
    var actions: [NessieMenuItem] = []
    if root == nil && !requiresConfirmation && !readOnly {
      actions.append(NessieMenuItem(L("Reply in thread")) {
        ChatComposerArrival.expect(m.id)
        navigate(roomPath + "/replies/" + m.id)
      })
    }
    if !readOnly { actions.append(NessieMenuItem(L("Add reaction")) { emoji = .init(id: m.id) }) }
    if !m["reactions"].items.isEmpty {
      actions.append(NessieMenuItem(L("Who reacted")) { reactorsOf = .init(id: m.id) })
    }
    if !m["content"].text.isEmpty {
      actions.append(NessieMenuItem(L("Copy text")) { UIPasteboard.general.string = chatMessageText(m) })
    }
    if let link = api.messageLink(channelID: channel.id, message: m) {
      actions.append(NessieMenuItem(L("Copy link to message")) { UIPasteboard.general.string = link.absoluteString })
    }
    if channel["viewerIsMember"] != .flag(false) {
      actions.append(NessieMenuItem(L("Mark as unread"), disabled: markingUnread.contains(m.id)) { markUnread(m) })
    }
    if !thoughtID.isEmpty {
      actions.append(NessieMenuItem(L("Thought process")) { thought = NamedSheet(id: thoughtID) })
    }
    if user && !readOnly && m["role"].text == "user" {
      if !requiresConfirmation {
        actions.append(NessieMenuItem(L("Edit message")) {
          edited = m["content"].text
          editError = nil
          edit = .init(id: m.id)
        })
      }
      actions.append(NessieMenuItem(L("Delete message"), destructive: true) { deleting = .init(id: m.id) })
    } else if !readOnly && ConversationRules.deleteTicketCard(m, room: channel, agentID: directAgentID) {
      actions.append(NessieMenuItem(L("Delete message"), destructive: true) {
        ticketMessageID = m.id
        confirmTicket = true
      })
    }
    return actions
  }
  var liveRuns: [ChatLiveRun] {
    live.runs.filter { run in
      run.root == (root ?? "") && (surfaceCopy.agentFeed.map { $0.id == run.agent } ?? true) && !rows.contains {
        !$0.replyStartedAt.isEmpty && $0["metadata"]["postedByRunId"].text == run.id
      }
    }
  }
  func stop(_ run: ChatLiveRun) { control(run, "stop", path: "cancel") }
  func pause(_ run: ChatLiveRun) { control(run, "pause", path: "pause") }
  /// Both controls are cooperative: the pressed one is said until the run goes, and a refusal gives it back.
  private func control(_ run: ChatLiveRun, _ control: String, path: String) {
    live.markControl(run.id, pressed: control)
    work {
      do {
        try await api.get("/api/v1/agents/runs/" + run.id + "/" + path, "POST", [:])
      } catch where !Task.isCancelled {
        live.markControl(run.id, pressed: "", refused: control)
      }
    }
  }
}
