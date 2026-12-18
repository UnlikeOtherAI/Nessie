import SwiftUI

struct NamedSheet: Identifiable { let id: String }
struct JumpRequest: Equatable {
  let id: String
  let serial: Int
}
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
  @EnvironmentObject var palette: ChatPalette
  @Environment(\.scenePhase) var scenePhase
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
    } else if !inline, let page = ChatSeeds.shared.transcript(api.generation, thread: thread, root: root) {
      // The messages from the last visit show at once; the first read replaces them.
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
  /// The first message this person had not seen when they opened the conversation.
  @State var unreadAnchor: String?
  @State var unreadResolved = false
  @State var positioned = false
  @State var atEnd = true
  @State var highlight: String?
  @State var jumpRequest: JumpRequest?
  @State var jumpSerial = 0
  @State var handledTarget: String?
  @State var cardRevisions = ChatCardRevisions()
  @State var waitingRevision = 0
  @State var livenessBaseline: Liveness?
  @State var author: ChatIdentity?
  @State var error: String?
  @State var openingMention = false
  @State var emoji: NamedSheet?
  @State var thought: NamedSheet?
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
  var isPresentingSheet: Bool {
    author != nil || emoji != nil || thought != nil || edit != nil || deleting != nil || confirmTicket || sections
  }
  @ViewBuilder func transcriptRow(_ m: ChatValue) -> some View {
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
            runChanged: store.requestRefresh, activityOnly: activityOnly)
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
          } else if ConversationRules.deleteTicketCard(m, room: channel, agentID: directAgentID) {
            Button(L("Delete message"), role: .destructive) {
              ticketMessageID = m.id
              confirmTicket = true
            }
          }
        } label: {
          Image(systemName: "ellipsis").foregroundStyle(palette.text).padding(5)
        }.accessibilityLabel(L("Message actions"))
      }
    }.padding(.horizontal, 14).padding(.vertical, 7)
  }
  var liveRuns: [ChatLiveRun] { live.runs.filter { $0.root == (root ?? "") } }
  func stop(_ run: ChatLiveRun) {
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
  func pause(_ run: ChatLiveRun) {
    work { try await api.get("/api/v1/agents/runs/" + run.id + "/pause", "POST", [:]) }
  }
}
