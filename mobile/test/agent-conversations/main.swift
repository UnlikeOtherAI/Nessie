import Foundation

// Only the generation-scoped handoff in ChatSeeds is needed for these model checks.
struct ChatTranscriptPage { let thread: String; let root: String? }
struct ChatDirectory {}
func L(_ key: String) -> String { "translated " + key }

extension ChatValue {
  func setting(_ key: String, _ value: ChatValue) -> ChatValue {
    guard case .object(var object) = self else { fatalError("Not an object") }
    object[key] = value
    return .object(object)
  }
}

let channel = UUID().uuidString
let agentID = UUID().uuidString
let thread = UUID().uuidString
let destination = UUID().uuidString
let room: ChatValue = .object([
  "id": .string(channel), "type": .string("dm"), "viewerIsMember": .flag(true),
  "teamId": .string("hidden-global-home"), "viewerCanPost": .flag(true),
])
let agent: ChatValue = .object(["id": .string(agentID), "homeChannelId": .string(channel)])
let group = room.setting("isGroupDm", .flag(true))
let personal = agent.setting("agentKind", .string("personal_assistant"))
let assistant = ChatValue.object(["agent": personal, "channel": room])
let otherAgent = agent.setting("id", .string(UUID().uuidString))
let source = ChatValue.object(["kind": .string("project"), "projectId": .string(UUID().uuidString)])
let record: ChatValue = .object([
  "id": .string(thread), "channel": room, "agentId": .string(agentID), "source": source,
  "isGeneral": .flag(false), "title": .string("New conversation"),
])
func direct(_ value: ChatValue) -> DirectConversation? {
  DirectConversation(room: room, thread: thread, agent: agent, record: value)
}
guard let origin = direct(record) else { fatalError("missing direct conversation") }

func identityAndTitles() {
  func resolve(_ value: ChatValue, _ roster: [ChatValue], _ state: ChatValue = .null) -> ChatValue? {
    ConversationRules.agent(in: value, roster: roster, assistant: state)
  }
  precondition(resolve(room, [agent]) == agent)
  precondition(resolve(room.setting("dashboardId", .string(channel)), [agent]) == nil)
  precondition(resolve(room.setting("systemChannelType", .string("system_agent")), [agent]) == agent)
  precondition(resolve(room.setting("systemChannelType", .string("personal_assistant")), [agent]) == nil)
  precondition(resolve(room.setting("systemChannelType", .string("external_agent")), [agent]) == nil)
  precondition(resolve(room, [agent, otherAgent]) == nil)
  precondition(resolve(room, [personal], assistant) == personal)
  precondition(resolve(room, [], assistant) == personal)
  precondition(resolve(room, [personal]) == nil)
  precondition(resolve(room, [otherAgent], assistant) == nil)
  for value in [group, room.setting("type", .string("standard")), room.setting("viewerIsMember", .flag(false)),
    room.setting("dmUserId", .string("someone"))] {
    precondition(resolve(value, [agent]) == nil)
  }

  precondition(ConversationRules.title(record) == "New conversation")
  precondition(ConversationRules.title(record.setting("titleIsDefault", .flag(true))) == L("New conversation"))
  precondition(ConversationRules.title(record.setting("titleFrom", .string("projectName"))) == "New conversation")
  let generated = record.setting("titleFrom", .string("sourceLabel"))
  for (kind, label) in [
    "schedule": "Scheduled updates", "event": "Event updates", "project": "Project work",
    "workflow": "Workflow updates", "crm_watches": "Watched records",
    "newsletter_subscribers": "Newsletter subscribers", "manual": "Manual trigger",
  ] {
    let value = generated.setting("source", source.setting("kind", .string(kind)))
    precondition(ConversationRules.title(value) == L(label))
  }
  let future = generated.setting("source", source.setting("kind", .string("future")))
  precondition(ConversationRules.title(future) == "New conversation")
}

func renameTitles() {
  let displayed = ConversationRules.title(record.setting("titleIsDefault", .flag(true)))
  func submit(_ value: String) -> String? {
    ConversationRules.rename(value, opened: displayed, current: "Current")
  }
  precondition(submit("  " + displayed + " ") == nil)
  precondition(submit("Current ") == nil)
  precondition(submit("  \n") == nil)
  precondition(submit("  Plán  ") == "Plán")
  let limit = String(repeating: "📝", count: 40)
  precondition(submit(" " + limit + " ") == limit)
  precondition(submit(limit + "x") == nil)
  precondition(submit(String(repeating: "x", count: 81)) == nil)
}

func conversationStars() {
  let person = ConversationStar(channel: room.setting("dmUserId", .string("reader")), agent: nil)
  precondition(person.path == "/api/v1/messaging/favorites/user/reader")
  precondition(ConversationStar(channel: room, agent: agent).id == agentID)
  precondition(ConversationStar(channel: group, agent: agent).type == "channel")
  let project: ChatValue = .object(["type": .string("project"), "id": .string(channel)])
  let legacy: ChatValue = .object(["type": .string("channel"), "id": .string(channel)])
  let preferences: ChatValue = .object(["starred": .array([project, legacy])])
  let me: ChatValue = .object(["user": .object(["preferences": preferences])])
  precondition(person.isStarred(me: me, favorites: []))
  precondition(person.removingPreference(from: me) == [["type": "project", "id": channel]])
  let other: ChatValue = .object(["targetType": .string("agent"), "targetId": .string(agentID)])
  let added = person.applying(true, to: [other])
  precondition(person.isStarred(me: .null, favorites: added))
  precondition(person.applying(true, to: added) == added)
  precondition(person.applying(false, to: added) == [other])
  let web: ChatValue = .object(["targetType": .string("channel"), "targetId": .string(channel)])
  let roomPath = "/api/v1/messaging/favorites/channel/" + channel
  precondition(person.isStarred(me: .null, favorites: [web]))
  precondition(person.paths(adding: false, favorites: [web]) == [roomPath])
  precondition(person.paths(adding: false, favorites: [web] + added) == [roomPath, person.path])
  precondition(person.applying(false, to: [web] + added) == [other])
  let agentChat = ConversationStar(channel: room, agent: agent)
  precondition(agentChat.isStarred(me: .null, favorites: [web]))
  precondition(agentChat.paths(adding: false, favorites: [web, other]) == [roomPath, agentChat.path])
  let managed = agent.setting("systemManaged", .flag(true))
  precondition(ConversationStar(channel: room, agent: managed).path == roomPath)
  let builtin = room.setting("systemChannelType", .string("system_agent"))
  precondition(ConversationStar(channel: builtin, agent: agent).path == roomPath)
  let pa = room.setting("systemChannelType", .string("personal_assistant"))
  precondition(ConversationStar(channel: pa, agent: managed).type == "agent")
  let different = agent.setting("homeChannelId", .string("different"))
  precondition(!ConversationStar(channel: room, agent: different).isStarred(me: .null, favorites: [other]))

  var write = ConversationStarWrite()
  let previous = write.revision
  precondition(write.begin())
  precondition(!write.begin())
  precondition(!write.acceptsRead(previous))
  write.finish()
  precondition(!write.acceptsRead(previous))
  precondition(write.acceptsRead(write.revision))
  precondition(write.begin())
}

func eligibility() {
  precondition(origin.offersTickets && origin.offersMove)
  precondition(direct(record.setting("source", .null))?.offersMove == false)
  precondition(direct(record.setting("source", source.setting("projectId", .null)))?.offersTickets == false)
  precondition(direct(record.setting("isGeneral", .flag(true))) == nil)
  precondition(direct(record.setting("agentId", .string("wrong"))) == nil)
  precondition(direct(record.setting("channel", .null)) == nil)
  precondition(direct(record.setting("id", .string(destination))) == nil)
  let path = "/channels/" + channel + "/threads/" + thread
  let message = path + "?message=" + UUID().uuidString
  precondition(ConversationRules.pushesThread(from: message, to: "/channels/" + channel + "/threads/" + destination))
  precondition(!ConversationRules.pushesThread(from: path, to: path + "?tab=triggers"))
  precondition(ConversationRules.pushesThread(
    from: path + "?tab=triggers", to: "/channels/" + channel + "/threads/" + destination))
  precondition(!ConversationRules.pushesThread(from: path, to: "/channels/other/threads/" + destination))
  precondition(ChatPath.retainedKey(message) == path)
  precondition(ChatPath.retainedKey(path + "?tab=triggers") == path)
  precondition(ChatPath.retainedKey(path + "/info?section=agents") == path + "/info?section=agents")
  precondition(ChatPath.canOpenFromChannels(path + "?tab=tickets"))
  precondition(!ChatPath.canOpenFromChannels(path + "/info?tab=tickets"))
  precondition(!ChatPath.canOpenFromChannels(path + "?tab=unknown"))

  let builtIn = agent.setting("systemManaged", .flag(true))
  func access(_ value: ChatValue, admin: Bool = false, own: Bool = true) -> ConversationTriggerAccess {
    ConversationTriggerAccess(agent: value, admin: admin, own: own, dashboard: false, session: .null)
  }
  precondition(access(agent, admin: true).reader == .manager)
  precondition(access(builtIn, admin: true).reader == nil && access(builtIn, admin: true).sources)
  precondition(access(builtIn).reader == .dmPerson && access(builtIn).sources)
  precondition(access(personal).reader == .personal && access(personal).emailSetup)
  for context in [ChatValue.object(["standing": .string("guest")]),
                  .object(["allowedSections": .array([.string("admin")])]),
                  .object(["allowedSections": .array([.string("comms")])])] {
    let limited = ConversationTriggerAccess(agent: personal, admin: false, own: true, dashboard: false,
      session: .object(["context": context]))
    precondition(limited.reader == .personal && limited.sources && !limited.emailSetup)
  }
  precondition(access(personal).opensPage(.object(["watchState": .string("arrived")])))
  precondition(access(personal).opensPage(.object(["type": .string("event"),
    "config": .object(["events": .array([.string("comms.email.received")])])])))
  precondition(!access(personal).opensPage(.object(["type": .string("scheduled")])))
  precondition(access(personal, admin: true).reader == .manager)
  precondition(access(agent, own: false).reader == nil && !access(agent, own: false).sources)
  precondition(!access(personal, own: false).emailSetup)
  let trigger = ChatValue.object(["id": .string("live"), "targetThreadId": .string(thread)])
  let live = ConversationTriggerAccess.live(
    [trigger, trigger.setting("done", .flag(true)), trigger.setting("targetThreadId", .string(destination))],
    thread: thread)
  precondition(live == [trigger])
  let done = trigger.setting("done", .flag(true))
  let history = ConversationTriggerAccess.completed([
    .object(["trigger": trigger]), .object(["trigger": done]), .object(["trigger": done]),
    .object(["trigger": done.setting("targetThreadId", .string(destination)).setting("id", .string("other"))]),
  ], thread: thread, after: [])
  precondition(history == [done])
  precondition(ConversationTriggerAccess.completed([.object(["trigger": done])], thread: thread, after: history) == history)
  let represented = trigger.setting("threadId", .string(thread))
  let extra = represented.setting("id", .string("source"))
  let rows = ConversationTriggerAccess.other(
    [represented, extra, extra, extra.setting("threadId", .string(destination))], thread: thread, live: live)
  precondition(rows == [extra])
}

func ticketCard() {
  let marker = ChatValue.object([
    "schemaVersion": .number(1), "workId": .string(UUID().uuidString), "taskId": .string(UUID().uuidString),
  ])
  let card = ChatValue.object([
    "role": .string("assistant"), "agentId": .string(agentID), "metadata": .object(["ticketWorkStarted": marker]),
  ])
  func allowed(_ message: ChatValue, in channel: ChatValue = room) -> Bool {
    ConversationRules.deleteTicketCard(message, room: channel, agentID: agentID)
  }
  precondition(allowed(card))
  precondition(!allowed(card, in: group))
  precondition(!allowed(card, in: room.setting("viewerCanPost", .flag(false))))
  precondition(!ConversationRules.deleteTicketCard(card, room: room, agentID: nil))
  for key in ["rootMessageId", "role", "deletedAt", "agentId"] {
    precondition(!allowed(card.setting(key, .string("wrong"))))
  }
  for invalid in [marker.setting("schemaVersion", .number(2)), marker.setting("extra", .flag(true)),
    marker.setting("taskId", .string("bad")), marker.setting("workId", .null)] {
    precondition(!allowed(card.setting("metadata", .object(["ticketWorkStarted": invalid]))))
  }
}

func moving() {
  let press = ConversationMove(origin)
  precondition(ConversationMove.press(press, eligible: origin) == nil)
  let failures: [Error] = [URLError(.timedOut), ChatFailure(message: "", status: 401),
    ChatFailure(message: "", status: 408),
    ChatFailure(message: "", status: 429), ChatFailure(message: "", status: 503)]
  for failure in failures {
    var retry = press
    retry.fail(failure)
    precondition(retry.status == .failed(L("We couldn’t confirm whether the updates moved.")))
    precondition(ConversationMove.press(retry, eligible: nil)?.requestID == press.requestID)
  }
  var retained = press
  retained.transportRetired()
  precondition(ConversationMove.press(retained, eligible: nil)?.requestID == press.requestID)
  var refused = press
  refused.fail(ChatFailure(message: "server", status: 409, code: "NOTHING_TO_MOVE"))
  precondition(refused.status == .refused(L("Nothing reports into this conversation now.")))
  precondition(ConversationMove.press(refused, eligible: nil) == nil)
  precondition(ConversationMove.press(refused, eligible: origin)?.requestID != press.requestID)
  refused.fail(ChatFailure(message: "server", status: 403))
  precondition(refused.status == .refused(L("The updates were not moved.")))

  let item = ChatValue.object([
    "id": .string(UUID().uuidString), "threadId": .string(thread),
    "reason": .string("skip_when_empty"), "kind": .string("schedule"),
  ])
  let response = ChatValue.object([
    "channelId": .string(channel), "agentId": .string(agentID), "threadId": .string(destination),
    "repeated": .flag(false), "keptBehind": .array([item]),
  ])
  var first = press
  first.answer(response)
  first.transportRetired()
  guard case .moved(let answer) = first.status, let kept = answer.kept else { fatalError("missing notice") }
  precondition(answer.thread == destination && kept.from == thread && kept.items == [item])
  precondition(first.destination(channel: channel, thread: thread, agent: agentID, visible: false) == nil)
  precondition(first.destination(channel: channel, thread: destination, agent: agentID, visible: true) == nil)
  precondition(first.destination(channel: channel, thread: thread, agent: agentID, visible: true) == answer)
  var again = press
  again.answer(response.setting("repeated", .flag(true)))
  precondition(again.status == .moved(answer))
  again.answer(response.setting("channelId", .string("wrong")))
  guard case .failed = again.status else { fatalError("different channel accepted") }
  let store = ChatSeeds()
  func key(user: String = "me", team: String = "A", generation: String = "1",
           room: String = channel, id: String = destination) -> ConversationMove.Arrival {
    .init(user: user, team: team, generation: generation, channel: room, thread: id)
  }
  store.carry(kept, to: key())
  for address in [key(user: "other"), key(team: "B"), key(generation: "2"), key(room: "other"), key(id: thread)] {
    precondition(store.take(address) == nil)
  }
  precondition(store.take(key()) == kept)
  precondition(store.take(key()) == nil)
  store.carry(kept, to: key())
  store.clear("1")
  precondition(store.take(key()) == nil)
}

func realtime() {
  let event: ChatValue = .object(["threadId": .string(thread)])
  for name in ["conversation.updated", "message.new", "message.reply", "message.reply.meta",
    "message.updated", "message.deleted", "message.disclosure.changed", "thread.read"] {
    precondition(ConversationRules.refresh(name, data: event, channel: channel))
    precondition(ConversationRules.refresh(name, data: event, channel: channel, thread: thread))
    precondition(!ConversationRules.refresh(name, data: event, channel: channel, thread: destination))
    precondition(!ConversationRules.refresh(name, data: event.setting("channelId", .string("other")), channel: channel))
  }
  precondition(ConversationRules.refresh("realtime.gap", data: .null, channel: channel))
}

func page(_ rows: [ChatValue], next: String? = nil) -> ChatValue {
  .object(["data": .array(rows), "meta": .object([
    "nextCursor": next.map(ChatValue.string) ?? .null, "hasMore": .flag(next != nil),
  ])])
}

@MainActor func lists() async throws {
  let seeds = ChatSeeds()
  let snapshot = ChatTranscriptPage(thread: thread, root: nil)
  seeds.remember(snapshot, generation: "first")
  seeds.remember(snapshot, generation: "second")
  seeds.rememberComposerHeight(74, generation: "first", thread: thread, root: nil)
  precondition(seeds.composerHeight("first", thread: thread, root: nil) == 74)
  precondition(seeds.composerHeight("second", thread: thread, root: nil) == 0)
  seeds.forgetTranscript("first", thread: thread, root: nil)
  precondition(seeds.composerHeight("first", thread: thread, root: nil) == 0)
  precondition(seeds.transcript("first", thread: thread, root: nil) == nil)
  precondition(seeds.transcript("second", thread: thread, root: nil)?.thread == thread)
  let bound = (0..<15).map { record.setting("id", .string(String($0))) }
  let plain = record.setting("source", .null)
  var pages = ConversationPages()
  try pages.append(page([], next: "earlier"), part: .ongoing, agent: agentID)
  precondition(pages.rows.isEmpty && pages.fetchOnExpand(expanded: false, shown: 0))
  try pages.append(page([plain], next: "ignored"), part: .ongoing, agent: agentID)
  precondition(pages.settled && pages.rows.isEmpty && pages.cursor == nil)
  try pages.append(page(bound + [plain, bound[1]], next: "a"), part: .ongoing, agent: agentID)
  precondition(pages.window(expanded: false, active: nil).count == 5)
  precondition(pages.window(expanded: false, active: "7").count == 8)
  precondition(pages.window(expanded: true, active: "7").count == 15)
  precondition(!pages.fetchOnExpand(expanded: false, shown: 5))
  precondition(pages.fetchOnExpand(expanded: false, shown: 15))
  precondition(pages.fetchOnExpand(expanded: true, shown: 15))

  let list = AgentConversationList()
  let firstOwner = NSObject()
  let nextOwner = NSObject()
  func query(_ owner: NSObject, search: String = "a+b & c") -> AgentConversationList.Query {
    .init(owner: ObjectIdentifier(owner), generation: "1", channel: channel, agent: agentID, search: search, split: true)
  }
  var paths: [String] = []
  var fail = true
  var cursor = "first"
  let read: AgentConversationList.Read = { path in
    paths.append(path)
    // One history reaches all of the agent's rooms.
    precondition(ChatPath.query(path, "channelId") == nil)
    precondition(ChatPath.query(path, "q") == "a+b & c")
    if ChatPath.query(path, "bound") == "only" {
      precondition(ChatPath.query(path, "limit") == "15")
      if let after = ChatPath.query(path, "cursor") {
        precondition(after == cursor)
        return page([bound[14], record.setting("id", .string("16"))])
      }
      return page(bound, next: cursor)
    }
    precondition(ChatPath.query(path, "bound") == "exclude")
    if fail { throw URLError(.networkConnectionLost) }
    return page([bound[0], plain])
  }
  await list.start(query(firstOwner), read: read)
  precondition(list.ongoing.rows == bound && list.chats.failed && !list.empty)
  fail = false
  await list.load(.chats, read: read)
  precondition(list.chatRows == [plain] && !list.chats.failed)
  list.expanded = true
  await list.load(.ongoing, append: true) { _ in throw URLError(.notConnectedToInternet) }
  precondition(list.ongoing.retryAppend && list.ongoing.rows == bound)
  await list.load(.ongoing, read: read)
  precondition(list.ongoing.failed && list.ongoing.retryAppend && list.ongoing.cursor == cursor)
  await list.load(.ongoing, append: true, read: read)
  precondition(!list.ongoing.failed && list.ongoing.rows.count == 16 && list.ongoing.depth == 2)
  cursor = "refreshed"
  paths.removeAll()
  await list.start(query(nextOwner)) { path in
    // Replacing the transport on Back must leave the old window fully usable.
    precondition(list.ongoing.settled && list.chats.settled)
    precondition(list.expanded && list.ongoing.rows.count == 16 && list.chatRows == [plain])
    return try await read(path)
  }
  precondition(paths.count == 3 && list.expanded && list.ongoing.rows.count == 16)
  await list.start(query(nextOwner, search: "")) { _ in page([]) }
  precondition(!list.expanded && list.empty)
  await list.refresh { _ in
    precondition(list.empty && !list.chats.loading && !list.ongoing.loading)
    return page([])
  }
  let restored = AgentConversationList()
  await restored.start(query(nextOwner, search: ""), cached: { path in
    page(ChatPath.query(path, "bound") == "only" ? bound : [plain])
  }) { _ in
    precondition(restored.ongoing.rows == bound && restored.chatRows == [plain])
    precondition(restored.chats.settled && restored.ongoing.settled)
    return page(bound + [plain])
  }
  restored.stop()
  await list.start(query(nextOwner, search: "other")) { path in
    if ChatPath.query(path, "bound") == "only" { throw URLError(.timedOut) }
    return page([])
  }
  precondition(!list.empty && list.ongoing.failed && list.chats.settled)
  await list.load(.ongoing) { _ in page([]) }
  precondition(list.empty)
  await list.start(query(firstOwner, search: "")) { path in
    page([], next: ChatPath.query(path, "bound") == "exclude" ? "older" : nil)
  }
  precondition(!list.empty)
  list.stop()
  await list.load(.ongoing) { _ in fatalError("read after the home disappeared") }
}

@MainActor func latePages() async {
  let list = AgentConversationList()
  let owner = NSObject()
  func query(_ generation: String) -> AgentConversationList.Query {
    .init(owner: ObjectIdentifier(owner), generation: generation, channel: channel, agent: agentID, search: "", split: true)
  }
  var pending: [CheckedContinuation<ChatValue, Never>] = []
  let superseded = Task { @MainActor in
    await list.start(query("old")) { _ in
      await withCheckedContinuation { pending.append($0) }
    }
  }
  while pending.count < 2 { await Task.yield() }
  await list.start(query("new")) { _ in page([]) }
  for waiter in pending { waiter.resume(returning: page([record])) }
  await superseded.value
  precondition(list.empty && list.query?.generation == "new")
}

@MainActor func exchangePages() async {
  let list = AgentExchangeList()
  let owner = NSObject()
  func query(_ generation: String, _ search: String = "a+b") -> AgentConversationList.Query {
    .init(
      owner: ObjectIdentifier(owner), generation: generation, channel: "", agent: agentID, search: search, split: true)
  }
  func answer(_ items: [ChatValue], next: String? = nil) -> ChatValue {
    page([], next: next).setting("data", .object(["items": .array(items)]))
  }
  let current = query("one")
  var attempts = 0
  let read: AgentConversationList.Read = { path in
    precondition(ChatPath.query(path, "q") == "a+b")
    guard let cursor = ChatPath.query(path, "cursor") else { return answer([], next: "older") }
    precondition(cursor == "older")
    attempts += 1
    if attempts == 1 { throw URLError(.timedOut) }
    return answer([record])
  }
  await list.load(current, read: read)
  precondition(list.rows.isEmpty && list.hasMore && !list.empty)
  await list.load(current, deeper: true, read: read)
  precondition(list.failed && !list.empty && attempts == 1)
  await list.load(current, read: read)
  precondition(list.rows == [record] && !list.hasMore && !list.failed && attempts == 2)
  await list.load(current) { _ in
    precondition(list.rows == [record] && !list.loading)
    await list.load(current) { _ in preconditionFailure("Duplicate refresh") }
    return answer([record])
  }
  await list.load(current) { _ in throw ChatFailure(message: "refused", status: 403) }
  precondition(list.empty)

  // A slow request cannot block the next search or finish in a different session.
  for next in [query("one", "new"), query("two")] {
    var held: CheckedContinuation<ChatValue, Never>?
    let old = Task { @MainActor in
      await list.load(current) { _ in await withCheckedContinuation { held = $0 } }
    }
    while held == nil { await Task.yield() }
    precondition(list.loading && !list.empty)
    await list.load(next) { _ in answer([record]) }
    precondition(list.rows == [record] && !list.loading)
    held?.resume(returning: answer([]))
    await old.value
    precondition(list.query == next && list.rows == [record] && !list.failed)
  }
}

identityAndTitles()
renameTitles()
conversationStars()
eligibility()
ticketCard()
moving()
realtime()
Task { @MainActor in
  do { try await lists() } catch { fatalError(error.localizedDescription) }
  await latePages()
  await exchangePages()
  print("Agent conversations passed")
  exit(0)
}
dispatchMain()
