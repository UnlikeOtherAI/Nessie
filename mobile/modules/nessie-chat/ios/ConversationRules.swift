import Foundation

/// Only the already admitted directory may identify the person’s DM. In particular, the PA and
/// global homes can have a hidden system team in channel.teamId. The selected team owns their project.
enum ConversationRules {
  static func agent(in room: ChatValue, roster: [ChatValue], assistant: ChatValue) -> ChatValue? {
    guard !room.id.isEmpty, room["type"].text == "dm", !room["isGroupDm"].yes,
      room["dashboardId"].text.isEmpty,
      room["dmUserId"].text.isEmpty, room["viewerIsMember"] != .flag(false),
      room["archivedAt"] == .null, room["deletedAt"] == .null
    else { return nil }
    let personal = assistant["channel"].id == room.id
    let subject = assistant["agent"]
    let kind = room["systemChannelType"].text
    guard ["", "personal_assistant", "system_agent"].contains(kind),
      kind != "personal_assistant" || personal else { return nil }
    if personal && subject.id.isEmpty { return nil }
    var candidates = roster.filter { !$0.id.isEmpty && $0.servesChannel(room.id) }
    if personal { candidates.append(subject) }
    guard Set(candidates.map(\.id)).count == 1, let agent = candidates.first, agent["deletedAt"] == .null,
      agent["agentKind"].text != "personal_assistant" || personal else { return nil }
    return personal ? subject : agent
  }

  /// Selecting a different thread in the same DM keeps the detail that opened it beneath it on iPad.
  static func pushesThread(from: String, to: String) -> Bool {
    let previous = ChatPath.parts(from)
    let next = ChatPath.parts(to)
    return previous.count == 4 && next.count == 4 && previous[0] == "channels" && next[0] == "channels"
      && previous[1] == next[1] && previous[2] == "threads" && next[2] == "threads" && previous[3] != next[3]
  }

  static func sourceLabel(_ kind: String) -> String? {
    switch kind {
    case "schedule": L("Scheduled updates")
    case "event": L("Event updates")
    case "project": L("Project work")
    case "workflow": L("Workflow updates")
    case "crm_watches": L("Watched records")
    case "newsletter_subscribers": L("Newsletter subscribers")
    case "manual": L("Manual trigger")
    default: nil
    }
  }

  static func title(_ record: ChatValue) -> String {
    let kind = record["source"]["kind"].text
    if record["titleFrom"].text == "sourceLabel", !kind.isEmpty {
      return sourceLabel(kind) ?? record["title"].text
    }
    return record["titleIsDefault"].yes ? L("New conversation") : record["title"].text
  }

  static func deleteTicketCard(_ message: ChatValue, room: ChatValue, agentID: String?) -> Bool {
    guard let agentID, !agentID.isEmpty, room["type"].text == "dm", !room["isGroupDm"].yes,
      room["viewerCanPost"] != .flag(false), message["deletedAt"] == .null, !message["restricted"].yes,
      message["rootMessageId"] == .null, message["agentId"] == .string(agentID)
    else { return false }
    return ChatCardCatalogue.carries(
      "TicketWorkStarted", message["metadata"], role: message["role"].text, integrationCount: 0)
  }

  /// Channel events without a channel (e.g. a read or a disclosure change) can name an unloaded
  /// thread. A home re-reads through its scoped query, never through event payload content.
  static func refresh(_ event: String, data: ChatValue, channel: String, thread: String? = nil) -> Bool {
    if event == "realtime.gap" { return true }
    guard data["channelId"].text.isEmpty || data["channelId"].text == channel else { return false }
    switch event {
    case "conversation.updated", "message.new", "message.reply", "message.reply.meta", "message.updated",
      "message.deleted", "message.disclosure.changed", "thread.read":
      return thread == nil || data["threadId"].text == thread
    default: return false
    }
  }

  static func directoryChanged(_ event: String) -> Bool {
    ["agent.updated", "channel.updated", "directory.updated", "agent.deleted", "channel.deleted"].contains(event)
  }
}

/// A thread record must belong to this exact conversation, not just to a channel the user can read.
struct DirectConversation: Equatable {
  let channel: String
  let thread: String
  let agent: String
  let source: ChatValue

  init?(room: ChatValue, thread: String, agent: ChatValue?, record: ChatValue?) {
    guard let agent, let record, !agent.id.isEmpty, !thread.isEmpty, thread != room["defaultThreadId"].text,
      record.id == thread, record["agentId"].text == agent.id, record["channel"].id == room.id,
      record["isGeneral"] == .flag(false), room["type"].text == "dm", !room["isGroupDm"].yes
    else { return nil }
    self.channel = room.id
    self.thread = thread
    self.agent = agent.id
    source = record["source"]
  }

  var offersMove: Bool { !source["kind"].text.isEmpty }
  var offersTickets: Bool { source["kind"].text == "project" && source["projectId"].isUUID }

  enum Presentation: Equatable {
    case web(String)
    case channelSection(String)
  }

  func present(_ section: String, from path: String, homeOwned: Bool, panel: ChannelPanel?) -> Presentation? {
    guard homeOwned || panel?.conversationChoices(at: path)?.contains(where: { $0.id == section }) == true,
      let target = webPath(section, from: path) else { return nil }
    return homeOwned || section == "triggers" ? .web(target) : .channelSection(section)
  }

  func webPath(_ section: String, from path: String) -> String? {
    let clean = "/channels/" + channel + "/threads/" + thread
    guard ChatPath.pathname(path) == clean, ChatPath.canOpenFromChannels(path),
      section == "triggers" || (section == "tickets" && offersTickets) else { return nil }
    return clean + "?tab=" + section
  }
}

extension ChannelPanel {
  func conversationChoices(at path: String) -> [ChannelControl]? {
    guard layout == .picker, id == ChatPath.pathname(path) else { return nil }
    var seen = Set<String>()
    return controls.filter { $0.role == .choice && $0.disabled != true && seen.insert($0.id).inserted }
  }
}

struct ConversationTriggerAccess: Hashable {
  enum Reader: Hashable { case manager, personal, dmPerson }
  let reader: Reader?
  let sources: Bool
  let emailSetup: Bool

  init(agent: ChatValue, admin: Bool, own: Bool, dashboard: Bool, session: ChatValue) {
    let personal = agent["agentKind"].text == "personal_assistant"
    let holds = !agent["systemManaged"].yes || personal
    sources = own && !dashboard
    let context = session["context"]
    let allowed = context["allowedSections"]
    let sections = Set(allowed.items.map(\.text))
    let canSetUp = allowed == .null || sections.isSuperset(of: ["admin", "comms"])
    emailSetup = sources && personal && agent["systemSlug"].text.isEmpty
      && context["standing"].text != "guest" && canSetUp
    if dashboard { reader = nil }
    else if admin { reader = holds || !own ? .manager : nil }
    else if personal { reader = .personal }
    else { reader = own ? .dmPerson : nil }
  }

  func opensPage(_ trigger: ChatValue) -> Bool {
    if reader == .manager || reader == .dmPerson { return true }
    guard reader == .personal else { return false }
    return trigger["watchState"] != .null || (trigger["type"].text == "event"
      && trigger["config"]["events"].items == [.string("comms.email.received")])
  }

  static func live(_ rows: [ChatValue], thread: String) -> [ChatValue] {
    rows.filter { !$0["done"].yes && (thread.isEmpty || $0["targetThreadId"].text == thread) }
  }

  static func completed(_ entries: [ChatValue], thread: String, after earlier: [ChatValue]) -> [ChatValue] {
    var ids = Set(earlier.map(\.id))
    return earlier + entries.compactMap { entry in
      let trigger = entry["trigger"]
      guard trigger["done"].yes, !trigger.id.isEmpty, thread.isEmpty || trigger["targetThreadId"].text == thread,
        ids.insert(trigger.id).inserted else { return nil }
      return trigger
    }
  }

  static func other(_ rows: [ChatValue], thread: String, live: [ChatValue]) -> [ChatValue] {
    var shown = Set(live.map(\.id))
    return rows.filter { $0["threadId"].text == thread && !$0.id.isEmpty && shown.insert($0.id).inserted }
  }
}
