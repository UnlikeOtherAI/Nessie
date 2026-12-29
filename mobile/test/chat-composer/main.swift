import Foundation

// Regression checks for the iPhone composer's contract with the web composer and the API: what a refusal of a
// retry proves, what a retry sends, which agent a mention addresses, what a restart keeps, and what the
// transcript shows for a send. They compile against the shipped sources, no app and no network.

var failures = 0
func check(_ condition: @autoclosure () -> Bool, _ message: String, line: UInt = #line) {
  if !condition() {
    print("FAIL (line \(line)): \(message)")
    failures += 1
  }
}

let me = "11111111-1111-4111-8111-111111111111"
let alex = "22222222-2222-4222-8222-222222222222"
let other = "33333333-3333-4333-8333-333333333333"
let outsider = "44444444-4444-4444-8444-444444444444"
let paAgent = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
let helper = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
let cfo = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
let sam = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
let samSmith = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
let project = "55555555-5555-4555-8555-555555555555"
let roomA = "66666666-6666-4666-8666-666666666666"
let roomB = "77777777-7777-4777-8777-777777777777"

func text(_ value: String) -> ChatValue { .string(value) }
func object(_ pairs: [String: ChatValue]) -> ChatValue { .object(pairs) }
func person(_ id: String, _ name: String) -> ChatValue {
  object(["id": text(id), "displayName": text(name), "deactivatedAt": .null])
}
func agent(_ id: String, _ name: String, kind: String = "shared", managed: Bool = false) -> ChatValue {
  object(["id": text(id), "name": text(name), "agentKind": text(kind), "systemManaged": .flag(managed)])
}
func presence(_ principal: String, mention: String, display: String) -> ChatValue {
  object([
    "agentId": text(paAgent), "principalUserId": text(principal), "mentionName": text(mention),
    "displayName": text(display),
  ])
}
func room(_ id: String, _ presences: [ChatValue]) -> ChatValue {
  object(["id": text(id), "personalAssistantPresences": .array(presences)])
}

// MARK: Addressing the agent from its panel

func panelMessage(_ text: String, retry: ChatAgentPanelMessage? = nil) -> ChatAgentPanelMessage {
  ChatAgentPanelMessage(text: text, agentID: helper, name: "Sam", limit: 4000, retry: retry)
}
let originalPanel = panelMessage("Hi")
let originalKey = originalPanel.body["clientMessageId"] as? String
check(originalPanel.body["content"] as? String == "@Sam Hi", "the room sees the agent's name")
check(originalPanel.body["channelMentionUserIds"] as? [String] == [], "a human Sam is not notified")
check((originalPanel.body["agentMentions"] as? [[String: String]])?.first?["agentId"] == helper, "agent ID retained")
check(panelMessage("Hi", retry: originalPanel).body["clientMessageId"] as? String == originalKey, "same message retries")
let editedPanel = panelMessage("Hi @Alex", retry: originalPanel)
check(editedPanel.body["clientMessageId"] as? String != originalKey, "an edit after failure needs a fresh key")
check(editedPanel.body["channelMentionUserIds"] == nil, "an explicit person can still be notified")
let fullPanel = String(repeating: "🦊", count: 2000)
check(panelMessage(fullPanel).body["content"] as? String == fullPanel, "the display label cannot exceed the wire limit")

// MARK: Leaving a writable composer while a file or audience check is pending

var visit = ChatComposerVisit()
visit.enter()
let beforeLock = visit.id!
visit.enter()
check(visit.accepts(beforeLock), "the mounted composer keeps its in-flight check")
visit.leave()
check(!visit.accepts(beforeLock), "a read-only conversation cannot accept a late upload")
visit.enter()
check(!visit.accepts(beforeLock), "regaining access does not send a previous draft automatically")
check(!visit.accepts(visit.id!, hasAttempt: true), "another composer has already taken the draft")
check(visit.accepts(visit.id!), "the new composer may start a fresh send")

// MARK: What a refusal settles

let refused = ChatFailure(message: "Not allowed", status: 403, code: "FORBIDDEN")
let gone = ChatFailure(message: "Thread not found", status: 404, code: "THREAD_NOT_FOUND")
let busy = ChatFailure(message: "Slow down", status: 429)
let broken = ChatFailure(message: "Server error", status: 503)
let offline = URLError(.timedOut)

check(
  ChatSendReconciliation.settlement(gone, mayHaveBeenAccepted: false, sourcePosted: false)
    == .unlock("Thread not found"), "a refusal of the first request unlocks the draft")
check(
  ChatSendReconciliation.settlement(gone, mayHaveBeenAccepted: true, sourcePosted: false) == .keep(notice: nil),
  "a 4xx on a retry does not prove the original request failed")
check(
  ChatSendReconciliation.settlement(refused, mayHaveBeenAccepted: true, sourcePosted: false)
    == .keep(notice: "Not allowed"), "an access refusal of a retry is said, and the attempt stays")
check(
  ChatSendReconciliation.settlement(busy, mayHaveBeenAccepted: false, sourcePosted: false) == .keep(notice: nil),
  "a 429 is not a refusal of the message")
check(
  ChatSendReconciliation.settlement(broken, mayHaveBeenAccepted: false, sourcePosted: false) == .keep(notice: nil),
  "a 5xx leaves the outcome unknown")
check(
  ChatSendReconciliation.settlement(offline, mayHaveBeenAccepted: false, sourcePosted: false) == .keep(notice: nil),
  "a transport failure leaves the outcome unknown")
check(
  ChatSendReconciliation.settlement(gone, mayHaveBeenAccepted: false, sourcePosted: true) == .keep(notice: nil),
  "once the source is accepted nothing unlocks")
check(
  ChatSendReconciliation.settlement(
    ChatSourceChanged(message: "The message changed"), mayHaveBeenAccepted: true, sourcePosted: true)
    == .keep(notice: "The message changed"), "an accepted source that changed keeps the attempt and says so")

// MARK: The attempt, its request, and a restart

func attempt(requested: Bool? = false, posted: Bool = false) -> ChatSendAttempt {
  ChatSendAttempt(
    clientMessageId: "key-1", content: "hello @Alex Example – PA", attachmentIds: ["file-1"], agentIds: [helper],
    rootMessageId: nil, alsoSendToChannel: false, channelMentionUserIds: [alex],
    directCopies: [.init(userId: outsider, clientMessageId: "copy-1")], sourcePosted: posted,
    explicitGoalIntent: false, requiresConfirmation: false, kelpieDeviceId: nil,
    presenceMentions: [.init(agentId: paAgent, principalUserId: alex)], requested: requested)
}

func canonical(_ body: [String: Any]) -> String {
  String(data: try! JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]), encoding: .utf8)!
}

let first = attempt()
let restored = try! JSONDecoder().decode(ChatSendAttempt.self, from: JSONEncoder().encode(first))
check(restored == first, "an attempt survives being stored")
var opening = first
opening.targetThreadId = project
opening.targetChannelId = roomA
opening.nativeBrowserClientId = "bbbbbbbb-0000-4000-8000-000000000088"
let restoredOpening = try! JSONDecoder().decode(ChatSendAttempt.self, from: JSONEncoder().encode(opening))
check(restoredOpening.targetThreadId == project, "opening target thread survives restart")
check(restoredOpening.targetChannelId == roomA, "an opening retry returns to its room without another lookup")
check(ChatSendReconciliation.requestBody(restoredOpening)["targetChannelId"] == nil, "the room stays local")
check(ChatSendReconciliation.requestBody(restoredOpening)["nativeBrowserClientId"] as? String
  == opening.nativeBrowserClientId, "a retry retains the original browser document")
check(ChatSendReconciliation.requestBody(first)["nativeBrowserClientId"] == nil,
      "a send without a browser leaves the choice to Nessie")
check(
  canonical(ChatSendReconciliation.requestBody(first)) == canonical(ChatSendReconciliation.requestBody(restored)),
  "a retry after a restart repeats the same request")
let body = ChatSendReconciliation.requestBody(first)
check(body["clientMessageId"] as? String == "key-1", "the retry key is the attempt's own")
check(body["channelMentionUserIds"] as? [String] == [alex], "the audience is kept")
let sentMentions = body["agentMentions"] as? [[String: String]] ?? []
check(
  sentMentions.contains(["type": "agent", "agentId": paAgent, "principalUserId": alex]),
  "an assistant is addressed by agent and principal together")
check(
  sentMentions.contains(["type": "agent", "agentId": helper]), "an ordinary agent is addressed by its id alone")

let legacy = Data(
  """
  {"clientMessageId":"old","content":"hi","attachmentIds":[],"agentIds":[],"alsoSendToChannel":false,\
  "directCopies":[],"sourcePosted":false,"explicitGoalIntent":false,"requiresConfirmation":false}
  """.utf8)
let old = try! JSONDecoder().decode(ChatSendAttempt.self, from: legacy)
check(old.requested != false, "an attempt stored before the request was recorded is treated as requested")
check(old.presenceMentions == nil, "an older stored attempt still reads")

// The draft keeps the attempt across a relaunch and lets it go only when told to.
let scope = ChatDraftScope(
  endpoint: URL(string: "https://example.test")!, generation: "g", user: UUID().uuidString, organization: "o",
  team: "t")
let store = ChatDraftStore(scope: scope)
let destination = "room/thread/-"
let before = ChatComposerDraft()
before.restore(from: store, destination: destination)
before.text = "hello @Alex Example – PA"
before.attempt = first
before.flush()
let after = ChatComposerDraft()
after.restore(from: store, destination: destination)
check(after.attempt == first && after.locked, "a relaunch finds the attempt and the draft stays locked")
check(after.text == before.text, "a relaunch finds the words")
after.clear()
let cleared = ChatComposerDraft()
cleared.restore(from: store, destination: destination)
check(cleared.attempt == nil && cleared.text.isEmpty, "an acknowledged send leaves nothing on the device")

let newMessage = ChatComposerDraft()
let composeDestination = "compose:new/-/-"
newMessage.restore(from: store, destination: composeDestination)
newMessage.changeAddress {
  $0.people[alex] = "Sam"
  $0.agents[helper] = "Sam"
}
let originalAddress = newMessage.address
check(originalAddress.body == ["userIds": [alex], "agentIds": [helper]], "names cannot select a different recipient")
newMessage.text = opening.content
newMessage.busyFiles = 1
newMessage.changeAddress { $0.people[other] = "Taylor" }
check(newMessage.address == originalAddress, "the address cannot change while a paste uploads")
newMessage.busyFiles = 0
newMessage.attempt = first
newMessage.flush()
let interrupted = ChatComposerDraft()
interrupted.restore(from: store, destination: composeDestination)
check(!interrupted.locked && interrupted.text == first.content && interrupted.address == originalAddress,
  "interrupted room lookup restores an editable draft with the same address")
check(!newMessage.releaseUnsentOpening("other"), "an older lookup cannot settle a newer attempt")
check(newMessage.releaseUnsentOpening(first.clientMessageId), "a failed room lookup unlocks the draft")
newMessage.attempt = attempt(requested: true)
check(!newMessage.releaseUnsentOpening(first.clientMessageId), "a possible post stays locked")
newMessage.attempt = opening
check(!newMessage.releaseUnsentOpening(opening.clientMessageId), "a resolved thread stays with its retry")
newMessage.changeAddress { $0.people.removeAll() }
newMessage.flush()
let reopened = ChatComposerDraft()
reopened.restore(from: store, destination: composeDestination)
check(reopened.address == originalAddress && reopened.attempt == opening, "a retry shows exactly the original people")
reopened.changeAddress { $0 = ChatMessageAddress() }
check(reopened.address == originalAddress, "a lost response keeps the picker locked after reopening")
reopened.clear()
check(reopened.address.count == 0 && store.read(composeDestination) == nil, "delivery clears the address too")

// MARK: The row in the transcript

func message(
  user: String, content: String, key: String? = nil, role: String = "user",
  deleted: Bool = false, restricted: Bool = false
) -> ChatValue {
  object([
    "role": text(role), "userId": text(user), "content": text(content),
    "createdAt": text(ISO8601DateFormatter().string(from: Date())),
    "clientMessageId": key.map(text) ?? .null, "restricted": restricted ? .flag(true) : .null,
    "deletedAt": deleted ? text("2026-12-02T00:00:00Z") : .null,
  ])
}

let sent = attempt()
func row(_ transcript: [ChatValue], sending: Bool = false, _ candidate: ChatSendAttempt? = sent)
  -> ChatSendReconciliation.PendingRow?
{
  ChatSendReconciliation.pendingRow(attempt: candidate, sending: sending, transcript: transcript, userID: me)
}
let words = sent.content
check(row([])?.state == .unconfirmed, "an attempt with no answer is shown as not confirmed")
check(row([], sending: true)?.state == .sending, "an attempt with its request out is shown as sending")
check(row([])?.id == "key-1" && row([])?.content == words, "the row is drawn from the attempt itself")
let previousSend = message(user: me, content: words, key: "key-earlier")
check(row([previousSend]) != nil, "a recent send with the same words and author leaves the current attempt pending")
check(
  row([previousSend, message(user: me, content: words, key: "key-1")]) == nil,
  "the row for this attempt's key replaces the pending one")
check(
  row([message(user: me, content: "edited", key: "key-1")]) == nil,
  "the same send still owns its transcript row after an edit")
check(
  row([message(user: me, content: words)]) != nil,
  "an unkeyed row from an older server leaves the attempt pending until an acknowledgment")
check(
  row([message(user: alex, content: words, key: "key-1")]) != nil,
  "another author's row leaves the attempt pending even with the same key")
check(
  row([message(user: me, content: words, key: "key-1", deleted: true)]) != nil,
  "a deleted row does not stand for the send")
check(
  row([message(user: me, content: words, key: "key-1", restricted: true)]) != nil,
  "a withheld row does not stand for the send")
check(
  row([message(user: me, content: words, key: "key-1", role: "assistant")]) != nil,
  "only a person's own message stands for the send")
check(row([], attempt(posted: true)) == nil, "once the source is accepted the transcript owns it")
check(row([], nil) == nil, "no attempt, no row")
var empty = attempt()
empty = ChatSendAttempt(
  clientMessageId: "files", content: "", attachmentIds: ["f"], agentIds: [], rootMessageId: nil,
  alsoSendToChannel: false, channelMentionUserIds: nil, directCopies: [], sourcePosted: false,
  explicitGoalIntent: false, requiresConfirmation: false, kelpieDeviceId: nil)
check(row([], empty) == nil, "a send of files alone appears with the refetch")

// MARK: Who an @ addresses

let people = [person(me, "Me Myself"), person(alex, "Alex Example"), person(other, "Alex Example")]
let agents = [
  agent(helper, "Helper"), agent(paAgent, "Personal Assistant", kind: "personal_assistant"),
  agent(cfo, "CFO", managed: true), agent(sam, "Sam"), agent(samSmith, "Sam Smith"),
]
let own = presence(me, mention: "Me Myself – PA", display: "Personal Assistant")
let alexPA = presence(alex, mention: "Alex Example – PA", display: "Alex Example – PA")
let otherPA = presence(other, mention: "Alex Example – PA", display: "Alex Example – PA")
let directory = ChatMentions(people: people, agents: agents)
let inA = directory.scoped(
  to: room(roomA, [own, alexPA, otherPA]), viewerID: me, ownAssistant: "Personal Assistant", policy: .work)
let inB = directory.scoped(to: room(roomB, []), viewerID: me, ownAssistant: "Personal Assistant", policy: .work)

check(
  directory.candidates.allSatisfy { $0.principalUserID == nil },
  "a directory without a room offers no assistant presence")
check(
  inA.candidates.filter { $0.isAgent && $0.principalUserID == nil }.map(\.label).sorted()
    == ["CFO", "Helper", "Sam", "Sam Smith"],
  "a Personal Assistant is never offered as an ordinary agent")
let presences = inA.candidates.filter { $0.principalUserID != nil }
check(presences.count == 3, "the room's assistants are offered, one per person")
check(Set(presences.map(\.id)).count == 3, "two assistants of the same agent keep distinct identities")
let ownCandidate = presences.first { $0.principalUserID == me }
check(ownCandidate?.label == "Personal Assistant", "the viewer's own assistant is listed by its role")
check(ownCandidate?.inserted == "Me Myself – PA", "it is written with its owner's name")
check(inB.candidates.allSatisfy { $0.principalUserID == nil }, "another room's assistants are not offered here")
check(inA.suggestions(for: "Personal").contains { $0.id == ownCandidate?.id }, "the list finds an assistant by its role")
check(inA.suggestions(for: "Me Myself").contains { $0.id == ownCandidate?.id }, "and by its owner's name")

let ownKey = paAgent + ":" + me
let alexKey = paAgent + ":" + alex
let otherKey = paAgent + ":" + other
let ownOnly = inA.addressedAgents(in: "hi @Me Myself – PA please", picked: [ownKey: "Me Myself – PA"])
check(
  ownOnly.presences == [.init(agentId: paAgent, principalUserId: me)] && ownOnly.plain.isEmpty,
  "a picked assistant is addressed by agent and principal")
let twoSameName = [alexKey: "Alex Example – PA", otherKey: "Alex Example – PA"]
check(
  inA.addressedAgents(in: "ask @Alex Example – PA", picked: twoSameName).ambiguous,
  "two picks that share words and one place in the text address nobody")
let both = inA.addressedAgents(in: "@Alex Example – PA and @Alex Example – PA", picked: twoSameName)
check(!both.ambiguous && both.presences.count == 2, "each pick with its own place in the text is addressed")
check(
  inA.addressedAgents(in: "no mention left", picked: [ownKey: "Me Myself – PA"]).presences.isEmpty,
  "a pick whose words were deleted addresses nobody")
check(
  inB.addressedAgents(in: "@Me Myself – PA", picked: [ownKey: "Me Myself – PA"]).missing,
  "an assistant that is not in this room is reported, not dropped")
let shortLong = inA.addressedAgents(in: "@Sam Smith hello", picked: [sam: "Sam", samSmith: "Sam Smith"])
let namesakes = ChatMentions(people: [person(alex, "Sam"), person(other, "Zoë")], agents: agents)
check(namesakes.addressedPeople(in: "@Sam", picked: [:], agents: [sam: "Sam"]).ids.isEmpty,
  "a chosen agent cannot also notify a person by name")
check(namesakes.addressedPeople(in: "@Sam @Sam", picked: [:], agents: [sam: "Sam"]).ids.isEmpty,
  "picking the same agent twice still only addresses the agent")
check(namesakes.addressedPeople(in: "@Sam a @Zoë", picked: [:], agents: [sam: "Sam"]).ids == [other],
  "the other typed person is still addressed")
check(namesakes.addressedPeople(in: "@Sam @Sam", picked: [alex: "Sam"], agents: [sam: "Sam"]).ids == [alex],
  "two distinct picks can address both namesakes")
check(namesakes.addressedPeople(in: "@Sam", picked: [alex: "Sam"], agents: [sam: "Sam"]).ambiguous,
  "deleting one of two identical picks must not silently choose which one remained")
check(namesakes.addressedAgents(in: "@Sam Smith", picked: [sam: "Sam"], people: [alex: "Sam Smith"]).plain.isEmpty,
  "a longer person tag cannot also notify the agent")
check(shortLong.plain == [samSmith], "a short name is not found inside a longer pick's words")
check(
  inA.addressedAgents(in: "mail me@Helper.test", picked: [helper: "Helper"]).plain.isEmpty,
  "a name inside another word is not a mention")
check(
  inA.addressedAgents(in: "@Helperx", picked: [helper: "Helper"]).plain.isEmpty,
  "a name that continues is not a mention")
check(
  inA.addressedAgents(in: "(@Helper), hi", picked: [helper: "Helper"]).plain == [helper],
  "punctuation around a mention still addresses it")

let plain = ChatComposerPolicy(plain: true)
let plainList = ChatMentions(people: people, agents: agents, policy: plain)
check(
  plainList.candidates.filter(\.isAgent).map(\.label).sorted() == ["Helper", "Sam", "Sam Smith"],
  "a plain box offers no work agent")
check(ChatComposerPolicy.forSession(object(["context": object(["teamInterface": text("family")])])).plain, "a family team's chats are plain")
check(!ChatComposerPolicy.forSession(object(["context": object(["teamInterface": text("work")])])).plain, "a work team's are not")
check(!ChatComposerPolicy.forSession(.null).plain, "an answer without an interface reads as work")
let guestBox = ChatComposerPolicy.forSession(object(["context": object(["standing": text("guest")])]))
check(!guestBox.workTools && !guestBox.plain, "a guest of the team has no research, computers or browser")
check(ChatComposerPolicy.forSession(.null).workTools, "everyone else has them")
check(
  plain.offers(agent: agent(paAgent, "Personal Assistant", kind: "personal_assistant", managed: true)),
  "a plain box still offers the person's own assistant")

// MARK: A ticket's work thread

func gate(_ pairs: [String: ChatValue]) -> ChatTicketWorkGate? {
  var fields: [String: ChatValue] = [
    "taskId": text("TASK 1/x"), "projectId": text(project), "taskTitle": text("Fix it"),
    "viewerCanPost": .flag(true), "messageOutcome": text("wakes"),
  ]
  for (key, value) in pairs { fields[key] = value }
  return ChatTicketWorkGate(object(fields))
}
check(gate([:])?.notice == nil && gate([:])?.viewerCanPost == true, "a message that wakes the agent needs no notice")
check(gate(["viewerCanPost": .flag(false)])?.notice == .readOnly, "someone who cannot edit the board gets no box")
check(gate(["messageOutcome": text("work_ended")])?.notice == .workEnded, "a finished work says so before a message")
check(gate(["messageOutcome": text("not_followed")])?.notice == .notFollowed, "a trigger that ignores messages says so")
check(gate(["messageOutcome": text("trigger_disabled")])?.notice == .triggerDisabled, "a trigger that is off says so")
check(gate(["messageOutcome": text("config_invalid")])?.notice == .configInvalid, "a trigger that no longer fits says so")
check(
  gate(["viewerCanPost": .flag(false), "messageOutcome": text("work_ended")])?.notice == .readOnly,
  "the read-only sentence comes first")
check(ChatTicketWorkGate(.null) == nil, "an ordinary thread has no gate")
check(gate(["projectId": text("not-a-project")]) == nil, "an answer that cannot be read has no gate")
check(
  gate([:])?.ticketPath == "/projects/" + project + "/board?task=TASK%201/x",
  "the notice points at the ticket on its board")

let mentionMarked = inA.markedUp(
  ChatMentions.markdown("Ask @Me Myself, @Helper and @Me Myself – PA"),
  message: .null
)
let mentionTargets = mentionMarked.runs.compactMap { run -> String? in
  guard let link = run.link, link.scheme == ChatMentions.scheme else { return nil }
  return link.absoluteString
}
check(
  mentionTargets == [
    "nessie-chat-mention://person/\(me)",
    "nessie-chat-mention://agent/\(helper)",
    "nessie-chat-mention://agent/\(paAgent)",
  ],
  "unambiguous person, agent and PA mentions link with their chat schemes"
)

let disambiguatedMarked = inA.markedUp(
  ChatMentions.markdown("Ask @Alex Example"),
  message: object([
    "metadata": object(["mentions": object(["userIds": .array([text(alex)])])]),
    "editedAt": .null,
  ])
)
let disambiguatedTargets = disambiguatedMarked.runs.compactMap { run -> String? in
  guard let link = run.link, link.scheme == ChatMentions.scheme else { return nil }
  return link.absoluteString
}
check(
  disambiguatedTargets == ["nessie-chat-mention://person/\(alex)"],
  "duplicate person names disambiguate through message mention metadata"
)

if failures > 0 {
  print("\(failures) composer contract check(s) failed")
  exit(1)
}
print("iPhone composer contract: refusal and replay, request body, restart, transcript row, assistant scope, plain policy and work-thread notices passed")
