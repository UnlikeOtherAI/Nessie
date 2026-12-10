import Foundation

// Host check of what the iPhone Channels home composes: product assistants, presence, readiness
// dots and the long-press actions. Built with ChatWire, Catalogue.generated and ChannelsHome
// (docs/plans/2026-11-26-native-channels-home.md); no simulator.

func L(_ key: String) -> String { key }
func chatDate(_ text: String) -> Date? {
  try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(text)
}
struct MenuContextItem: Identifiable {
  let id: String
  let label: String
  let symbol: String
}
final class ChatAPI {
  private let lock = NSLock()
  private var recordedRequests: [String] = []
  var handlers: [String: () async throws -> ChatValue] = [:]
  var requests: [String] { lock.withLock { recordedRequests } }
  func get(_ path: String, _ method: String = "GET", _ body: [String: Any]? = nil) async throws -> ChatValue {
    lock.withLock { recordedRequests.append(path) }
    if let handler = handlers[path] { return try await handler() }
    return .null
  }
}

func json(_ text: String) -> ChatValue {
  try! JSONDecoder().decode(ChatValue.self, from: Data(text.utf8))
}

let me = "11111111-1111-1111-1111-111111111111"
let other = "22222222-2222-2222-2222-222222222222"
let assistantRoom = "33333333-3333-3333-3333-333333333333"
let productRoom = "44444444-4444-4444-4444-444444444444"
let sharedRoom = "55555555-5555-5555-5555-555555555555"
let localAgent = "66666666-6666-6666-6666-666666666666"
let localRoom = "77777777-7777-7777-7777-777777777777"
let now = Date(timeIntervalSince1970: 1_800_000_000)

func home() -> ChannelsHomeData {
  var data = ChannelsHomeData()
  data.me = json(#"{"user": {"id": "\#(me)", "displayName": "Me", "preferences": {"starred": []}}}"#)
  data.users = [json(#"{"id": "\#(me)", "displayName": "Me"}"#), json(#"{"id": "\#(other)", "displayName": "Other"}"#)]
  data.channels = [
    json(#"{"id": "\#(assistantRoom)", "type": "dm", "systemChannelType": "personal_assistant", "label": "Assistant"}"#),
    json(#"{"id": "\#(productRoom)", "type": "dm", "systemChannelType": "external_agent", "label": "DeepSignal", "unreadCount": 2}"#),
    json(#"{"id": "\#(sharedRoom)", "type": "channel", "scope": "standalone", "projectId": "p", "projectName": "P", "label": "general", "unreadCount": 3, "createdAt": "2026-01-01"}"#),
    json(#"{"id": "\#(localRoom)", "type": "dm", "systemChannelType": "", "label": "Local", "lastMessageAt": "2026-12-01T10:00:00.000Z"}"#),
  ]
  data.agents = [json(#"{"id": "\#(localAgent)", "name": "Local", "provider": "local/ollama", "channelIds": ["\#(localRoom)"]}"#)]
  data.products = [json(#"""
    {"slug": "deepsignal", "name": "DeepSignal", "accountLink": {"status": "linked"}, "teamEnablement": {"enabled": true},
     "capabilities": [], "surfaces": [{"type": "chat_assistant", "productSlug": "deepsignal", "label": "Signal", "iconGlyph": "S",
     "requires": {"linked": true, "teamEnabled": true}}]}
    """#)]
  return data
}

func titles(_ menu: ChannelsHomeMenu) -> [String] { menu.column.entries.map(\.title) }
func entry(_ menu: ChannelsHomeMenu, _ id: String) -> MenuEntry? { menu.column.entries.first { $0.id == id } }

// A product assistant sits under the viewer's own conversation, once, with its glyph.
var data = home()
var menu = data.menu(collapsed: [], now: now)
let direct = titles(menu)
precondition(direct.firstIndex(of: "Signal")! > direct.firstIndex(of: "Me")!, "assistant follows the viewer")
precondition(direct.filter { $0 == "Signal" }.count == 1 && !direct.contains("DeepSignal"), "listed once")
precondition(entry(menu, "assistant:deepsignal")?.glyph == "S" && entry(menu, "assistant:deepsignal")?.presence == nil)

// An unlinked product shows nothing of its own and falls back to the generic row only once started.
data = home()
data.products = [json(#"{"slug": "deepsignal", "name": "DeepSignal", "accountLink": {"status": "none"}, "teamEnablement": {"enabled": true}, "capabilities": [], "surfaces": [{"type": "chat_assistant", "productSlug": "deepsignal", "label": "Signal", "requires": {"linked": true}}]}"#)]
menu = data.menu(collapsed: [], now: now)
precondition(entry(menu, "assistant:deepsignal") == nil)

// People: the viewer is online unless they chose Away; others are what the server says, else offline.
data = home()
precondition(data.presenceState(of: me) == "online" && data.presenceState(of: other) == "offline")
data.presence = [me: json(#"{"userId": "\#(me)", "state": "offline", "manualState": "away"}"#),
  other: json(#"{"userId": "\#(other)", "state": "away"}"#)]
precondition(data.presenceState(of: me) == "away" && data.presenceState(of: other) == "away")
precondition(data.bar.presence == "away")
data.presence = [:]
precondition(data.bar.presence == "online", "the bar has no \"active\" state any more")

// A local agent: online, down, an answer that has expired, and nothing known yet.
data = home()
func dot(_ data: ChannelsHomeData) -> String? { entry(data.menu(collapsed: [], now: now), "agent:" + localAgent)?.presence }
precondition(dot(data) == "unknown")
data.availability[localAgent] = .init(state: "online", until: now.addingTimeInterval(30))
precondition(dot(data) == "online")
data.availability[localAgent] = .init(state: "offline", until: now.addingTimeInterval(30))
precondition(dot(data) == "unavailable")
data.availability[localAgent] = .init(state: "online", until: now.addingTimeInterval(-1))
precondition(dot(data) == "unknown")

// Long press: a room with something unread offers read and star; one without offers star only.
data = home()
menu = data.menu(collapsed: [], now: now)
precondition(menu.context["channel:" + sharedRoom]?.map(\.label) == ["Mark all as read", "Add to Starred"])
precondition(menu.context["agent:" + localAgent]?.map(\.label) == ["Add to Starred"])
precondition(menu.context["inbox:threads"] == nil, "no threads waiting, nothing to mark")
precondition(menu.context["channels"]?.map(\.label) == ["Mark all as read"], "the section header marks its rooms")
if case .web(let connectPath)? = menu.actions["inbox:mail:connect#open"] {
  precondition(connectPath == "/settings/accounts")
} else { preconditionFailure("empty mail section must offer settings/accounts") }
data.inboxUnread = json(#"{"projectsUnreadTotal": 0, "directUnreadTotal": 0, "sharedUnreadTotal": 3, "projects": [], "direct": [], "shared": [{"channelId": "\#(sharedRoom)", "label": "general", "unreadCount": 3, "href": "/channels/\#(sharedRoom)"}]}"#)
data.threadsUnread = 2
menu = data.menu(collapsed: [], now: now)
precondition(menu.context["inbox:shared"]?.map(\.label) == ["Mark all as read"])
precondition(menu.context["inbox:threads"]?.map(\.label) == ["Mark all as read"])
if case .markRead(.messages(let channels, let projects))? = menu.actions["channels#read"] {
  precondition(channels == [sharedRoom] && projects.isEmpty)
} else { preconditionFailure("section scope") }

// A starred room offers to unstar, and a project offers its settings.
data = home()
data.me = json(#"{"user": {"id": "\#(me)", "displayName": "Me", "preferences": {"starred": [{"type": "channel", "id": "\#(sharedRoom)"}]}}}"#)
menu = data.menu(collapsed: [], now: now)
precondition(menu.context["starred:channel:" + sharedRoom]?.map(\.label) == ["Mark all as read", "Remove from Starred"])
if case .star(let type, let id, _, let on)? = menu.actions["starred:channel:" + sharedRoom + "#star"] {
  precondition(type == "channel" && id == sharedRoom && !on)
} else { preconditionFailure("unstar") }
data = home()
data.channels.append(json(#"{"id": "88888888-8888-8888-8888-888888888888", "type": "channel", "scope": "project", "projectId": "p1", "projectName": "Alpha", "label": "build", "createdAt": "2026-01-02"}"#))
menu = data.menu(collapsed: [], now: now)
precondition(menu.context["project:p1"]?.map(\.label) == ["Add to Starred", "Add channel", "Project settings"])
if case .create(let target)? = menu.actions["project:p1#add-channel"] { precondition(target == "channel:p1") }
else { preconditionFailure("add-channel") }
if case .web(let path)? = menu.actions["project:p1#settings"] { precondition(path == "/projects/p1/settings") }
else { preconditionFailure("settings") }

// A starred agent without an existing DM opens natively via Destination.agent rather than a web route,
// and an agent with homeChannelId resolves its room without duplicate channelIds entries.
let unlinkedAgent = "99999999-9999-4999-8999-999999999999"
let homeAgent = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
let homeRoom = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
data = home()
data.agents.append(json(#"{"id": "\#(unlinkedAgent)", "name": "Unlinked", "provider": "anthropic"}"#))
data.agents.append(json(#"{"id": "\#(homeAgent)", "name": "HomeAgent", "homeChannelId": "\#(homeRoom)"}"#))
data.channels.append(json(#"{"id": "\#(homeRoom)", "type": "dm", "systemChannelType": "", "label": "HomeAgent"}"#))
data.me = json(#"{"user": {"id": "\#(me)", "displayName": "Me", "preferences": {"starred": [{"type": "agent", "id": "\#(unlinkedAgent)"}, {"type": "agent", "id": "\#(homeAgent)"}]}}}"#)
menu = data.menu(collapsed: [], now: now)
if case .open(.agent(agentID: let openedID))? = menu.actions["starred:agent:" + unlinkedAgent + "#open"] {
  precondition(openedID == unlinkedAgent)
} else { preconditionFailure("starred agent without room must open natively") }
if case .open(.path(let homePath))? = menu.actions["starred:agent:" + homeAgent + "#open"] {
  precondition(homePath == "/channels/" + homeRoom)
} else { preconditionFailure("homeChannelId should resolve agent DM room") }

if let personEncoded = ChatAvatarSpec.person(
  id: "user-1", uoaSub: "sub-1", attachment: "att-1", remote: "https://cdn.example.com/u.png"
), let decoded = ChatAvatarSpec(decoding: personEncoded) {
  precondition(decoded.paths == ["/api/users/user-1/avatar", "/api/attachments/att-1"])
  precondition(decoded.remote == "https://cdn.example.com/u.png")
} else { preconditionFailure("person avatar spec should encode and decode") }

if let subEncoded = ChatAvatarSpec.person(id: "", uoaSub: "sub-2"),
   let decoded = ChatAvatarSpec(decoding: subEncoded) {
  precondition(decoded.paths == ["/api/team/members/sub-2/avatar"])
} else { preconditionFailure("uoaSub member avatar spec should relay through team members route") }

let foreignPA = json(#"{"id":"pa-1","role":"researcher","avatarAttachmentId":"att-pa","avatarUrl":"https://cdn.example.com/pa.png","personalAssistantPrincipalId":"owner-1"}"#)
if let paEncoded = ChatAvatarSpec.agent(foreignPA, viewerID: "other-viewer"),
   let decoded = ChatAvatarSpec(decoding: paEncoded) {
  precondition(decoded.paths.isEmpty && decoded.remote.isEmpty)
  precondition(decoded.background == ChatIdentityArt.fallbackAgentBackground("pa-1"))
  precondition(ChatIdentityArt.agentGlyph(role: "researcher") == "🔍")
} else { preconditionFailure("foreign PA agent spec must omit portrait and retain pastel background") }

if let projEncoded = ChatAvatarSpec.attachment("proj-att"),
   let decoded = ChatAvatarSpec(decoding: projEncoded) {
  precondition(decoded.paths == ["/api/attachments/proj-att"])
} else { preconditionFailure("project attachment avatar spec should encode") }

print("channels home checks passed")

precondition(ChatAvatarSpec(decoding: "/api/auth/me") == nil)
precondition(ChatAvatarSpec(decoding: "/api/attachments/%2E%2E") == nil)

// Snapshot round-trips through JSONEncoder/JSONDecoder cleanly.
let original = home()
let encodedSnapshot = try! JSONEncoder().encode(original.snapshot(at: now))
let decodedSnapshot = try! JSONDecoder().decode(ChannelsHomeData.Snapshot.self, from: encodedSnapshot)
let restored = ChannelsHomeData(snapshot: decodedSnapshot)
precondition(restored.viewerID == me && restored.channels.count == original.channels.count)

// Progressive load: skips /api/auth/me when seededMe is provided, fires onCore before slow secondary reads,
// and skips /api/threads/activity when /api/channels/inbox/unread answers.
var asyncDone = false
Task {
  let api = ChatAPI()
  var secondaryFinished = false
  var coreFiredBeforeSecondary = false
  api.handlers["/api/channels"] = { json(#"[{"id":"\#(sharedRoom)","type":"channel","scope":"standalone","projectId":"p","projectName":"P","label":"general","unreadCount":1,"createdAt":"2026-01-01"}]"#) }
  api.handlers["/api/projects"] = { json("[]") }
  api.handlers["/api/users"] = { json(#"[{"id":"\#(me)","displayName":"Me"}]"#) }
  api.handlers["/api/agents?scope=all"] = { json("[]") }
  api.handlers["/api/favorites"] = { json("[]") }
  api.handlers["/api/channels/inbox/unread"] = { json(#"{"threadsUnreadTotal":4}"#) }
  api.handlers["/api/mail/accounts/summary"] = {
    try? await Task.sleep(for: .milliseconds(80))
    secondaryFinished = true
    return json(#"{"unreadTotal":2}"#)
  }
  let seeded = json(#"{"user":{"id":"\#(me)","displayName":"Me","preferences":{"starred":[]}},"context":{"teamId":"team-1"}}"#)
  let loaded = try! await ChannelsHomeData.read(api, seededMe: seeded, onCore: { core in
    coreFiredBeforeSecondary = !secondaryFinished && core.channels.count == 1
  })
  precondition(coreFiredBeforeSecondary, "onCore must publish core channels before slow secondary reads finish")
  precondition(secondaryFinished, "full read waits for secondary enrichment")
  precondition(loaded.threadsUnread == 4, "threadsUnread comes from inbox/unread")
  precondition(!api.requests.contains("/api/auth/me"), "seededMe must avoid redundant /api/auth/me")
  precondition(!api.requests.contains("/api/threads/activity?unread=true"), "inbox/unread must avoid redundant threads/activity")
  await MainActor.run { asyncDone = true }
}
let deadline = Date().addingTimeInterval(5)
while !asyncDone && Date() < deadline {
  RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.01))
}
precondition(asyncDone, "progressive channels home check timed out")

print("channels home progressive load & snapshot checks passed")
