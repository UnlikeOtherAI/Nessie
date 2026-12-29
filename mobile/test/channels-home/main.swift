import Foundation

// Host check of what the iPhone Channels home composes: product assistants, presence, readiness
// dots, the long-press actions and Archived channels. Built with ChatWire, Catalogue.generated and ChannelsHome*
// (docs/plans/2026-11-26-native-channels-home.md); no simulator.

func L(_ key: String) -> String { key }
func localizedText(_ key: String, table: String) -> String { key }
enum ChatTranscript {
  static func relative(_ text: String) -> String? { text }
}
func chatDate(_ text: String) -> Date? {
  try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(text)
}
struct MenuContextItem: Identifiable {
  let id: String
  let label: String
  let symbol: String
}
final class ChatAPI {
  func get(_ path: String, _ method: String = "GET", _ body: [String: Any]? = nil) async throws -> ChatValue { .null }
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
  precondition(decoded.paths == ["/api/v1/identity/users/user-1/avatar", "/api/attachments/att-1"])
  precondition(decoded.remote == "https://cdn.example.com/u.png")
} else { preconditionFailure("person avatar spec should encode and decode") }

if let subEncoded = ChatAvatarSpec.person(id: "", uoaSub: "sub-2"),
   let decoded = ChatAvatarSpec(decoding: subEncoded) {
  precondition(decoded.paths == ["/api/v1/identity/team/members/sub-2/avatar"])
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

precondition(ChatAvatarSpec(decoding: "/api/auth/me") == nil)
precondition(ChatAvatarSpec(decoding: "/api/attachments/%2E%2E") == nil)
precondition(ChatAvatarSpec(decoding: "/api/v1/messaging/users/user-1/avatar") == nil)
precondition(ChatAvatarSpec(decoding: "/api/v1/identity/team/members/%2F/avatar") == nil)
precondition(ChatAvatarSpec(decoding: "/api/v1/identity/users/user-1/avatar?other=1") == nil)

// Disk cache: display-only menu snapshot persists by team scope, strips presence & mutating actions,
// rejects stale/corrupt snapshots, and clears completely on sign-out.
let cacheDir = FileManager.default.temporaryDirectory
  .appendingPathComponent("nessie-channels-cache-test-" + UUID().uuidString, isDirectory: true)
let suiteName = "works.nessie.channels-cache-test." + UUID().uuidString
let testDefaults = UserDefaults(suiteName: suiteName)!
defer {
  try? FileManager.default.removeItem(at: cacheDir)
  testDefaults.removePersistentDomain(forName: suiteName)
}
let cache = ChannelsHomeCache(directory: cacheDir, defaults: testDefaults)
let apiOrigin = "https://api.nessie.works"
var cacheData = home()
cacheData.presence = [me: json(#"{"userId": "\#(me)", "state": "online"}"#)]
let liveMenu = cacheData.menu(collapsed: [], now: now)
let snapshotA = CachedChannelsHome.from(
  data: cacheData, menu: liveMenu,
  scope: CachedHomeScope(endpoint: apiOrigin, userID: me, organizationID: "org-1", teamID: "team-a"),
  now: now
)
precondition(snapshotA.menu.entries.allSatisfy { $0.presence == nil }, "cached entries must strip live presence dots")
precondition(snapshotA.routes["channels#read"] == nil, "mutating mark-read actions must not be cached")
precondition(snapshotA.routes["channel:" + sharedRoom + "#star"] == nil, "mutating star actions must not be cached")
precondition(snapshotA.routes["channel:" + sharedRoom + "#open"] == .path("/channels/" + sharedRoom))
precondition(snapshotA.routes["inbox:mail:connect#open"] == .web("/settings/accounts"))
precondition(!CachedHomeRoute.path("//evil.example/channels").isValid)
precondition(!CachedHomeRoute.web("/settings\n/evil").isValid)

cache.saveSync(snapshotA)
precondition(cache.hasLastActive(endpoint: apiOrigin, now: now))
precondition(!cache.hasLastActive(endpoint: "https://other.nessie.works", now: now))
let loadedA = cache.loadLastActive(endpoint: apiOrigin, now: now)
precondition(loadedA == snapshotA, "cached Channels home must round-trip cleanly")
let restoredMenu = loadedA!.toChannelsHomeMenu()
precondition(restoredMenu.context.isEmpty, "cached menu has no mutating context actions until live reload")
if case .open(.path(let restoredPath))? = restoredMenu.actions["channel:" + sharedRoom + "#open"] {
  precondition(restoredPath == "/channels/" + sharedRoom)
} else { preconditionFailure("restored cached menu must preserve channel open route") }

// Switching teams updates last-active to team-b while retaining team-a by explicit scope.
let snapshotB = CachedChannelsHome.from(
  data: cacheData, menu: liveMenu,
  scope: CachedHomeScope(endpoint: apiOrigin, userID: me, organizationID: "org-1", teamID: "team-b"),
  now: now
)
cache.saveSync(snapshotB)
precondition(cache.loadLastActive(endpoint: apiOrigin, now: now)?.teamID == "team-b")
precondition(cache.load(endpoint: apiOrigin, userID: me, organizationID: "org-1", teamID: "team-a", now: now)?.teamID == "team-a")

// Expired snapshot is discarded.
let afterExpiry = now.addingTimeInterval(CachedChannelsHome.maxAge + 10)
precondition(cache.loadLastActive(endpoint: apiOrigin, now: afterExpiry) == nil)

// Startup chrome helpers persist synchronously, decode colour tokens for Swift boot, and clear on sign-out.
cache.saveSync(snapshotA)
cache.saveStartupTheme(##"{"type":"theme","accent":"#853a8c","accentStrong":"#d9a7df","background":"#562d57","focusModeEnabled":false,"headerSurface":"#3d123e","headerText":"#fbf0fd","listSurface":"#562d57","listText":"#fbf0fd","listTextMuted":"#e7d6ee","onAccent":"#ffffff","surface":"#633b65","text":"#fbf0fd","textMuted":"#e7d6ee","chatColors":{"surface":"#ffffff","text":"#1d1d1d","link":"#0266fa"}}"##)
cache.saveStartupTabs(#"[{"id":"channels","path":"/channels","title":"Channels"}]"#)
precondition(cache.readStartupTheme() != nil && cache.readStartupTabs() != nil)
let startupPalette = cache.readStartupPalette()
precondition(startupPalette["rail"] == "#3d123e")
precondition(startupPalette["railInk"] == "#fbf0fd")
precondition(startupPalette["list"] == "#562d57")
precondition(startupPalette["ink"] == "#fbf0fd")
precondition(startupPalette["muted"] == "#e7d6ee")
precondition(startupPalette["surface"] == "#ffffff")
precondition(startupPalette["text"] == "#1d1d1d")
precondition(startupPalette["link"] == "#0266fa")
precondition(startupPalette["accent"] == "#853a8c")
precondition(startupPalette["focus"] == "false")
precondition(startupPalette["teamName"] == nil && startupPalette["userName"] == nil)
cache.clearAll()
precondition(!cache.hasLastActive(endpoint: apiOrigin, now: now))
precondition(cache.readStartupTheme() == nil && cache.readStartupTabs() == nil)
precondition(cache.readStartupPalette().isEmpty)

// Archived channels is the last section, folded until opened, and lists only the archived rooms.
data = home()
precondition(titles(data.menu(collapsed: [], now: now)).last == "Archived channels")
precondition(titles(data.menu(collapsed: [], expandedInbox: ["archived"], now: now)).last == "Loading…")
data.archivedChannels = data.channels + [
  json(#"{"id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "type": "channel", "scope": "standalone", "projectId": "p", "projectName": "P", "label": "old", "archivedAt": "2026-02-01T00:00:00.000Z"}"#),
]
menu = data.menu(collapsed: [], expandedInbox: ["archived"], now: now)
precondition(Array(titles(menu).suffix(2)) == ["Archived channels", "old"])
if case .toggleInbox(let section)? = menu.actions["archived#toggle"] { precondition(section == "archived") }
else { preconditionFailure("the section opens and closes") }

// Fast JSONSerialization-backed ChatValue.decodeJSON matches JSONDecoder across every JSON type.
let sampleJSON = Data(#"{"str":"hello","flagTrue":true,"flagFalse":false,"zero":0,"num":42.5,"nil":null,"arr":[1,true,"x",null,{"nested":false}]}"#.utf8)
let decodedSlow = try! JSONDecoder().decode(ChatValue.self, from: sampleJSON)
let decodedFast = ChatValue.decodeJSON(sampleJSON)
precondition(decodedFast == decodedSlow, "ChatValue.decodeJSON must match JSONDecoder exactly")
precondition(decodedFast?["flagTrue"] == .flag(true) && decodedFast?["zero"] == .number(0))

// A page can contain no visible rows and still point at earlier conversations.
let host = ChannelsTreeHost(agentID: localAgent, channelID: localRoom, name: "Local")
var branch = ChannelsTreeBranch(host: host)
branch.chats = ChannelsTreeHalf(depth: 1)
branch.ongoing = ChannelsTreeHalf(cursor: "earlier", depth: 1)
let anchor = "agent:" + localAgent
func treeMenu(_ branch: ChannelsTreeBranch) -> ChannelsHomeMenu {
  var menu = home().menu(collapsed: [], now: now)
  let state = ChannelsTreeState(opened: [localAgent: true], branches: [localAgent: branch])
  ChannelsHomeTree.grow(&menu, hosts: [anchor: host], state: state, selectedPath: nil)
  return menu
}
precondition(titles(treeMenu(branch)).contains("Show more"))
branch.ongoing.rows = [json(#"{"id":"new","title":"October","source":{"kind":"schedule"}}"#)]
branch.ongoing = branch.ongoing.afterFailure(ChatFailure(message: "offline", status: 503), appending: true)
let olderFailed = treeMenu(branch)
precondition(branch.ongoing.cursor == "earlier" && !titles(olderFailed).contains("Show more"))
precondition(entry(olderFailed, anchor + "#tree:conversation:new") != nil)
guard case .tree(.showMore(let agent))? = olderFailed.actions[anchor + "#tree:ongoing:failed#do"],
  agent == localAgent else { fatalError("Retry must request the older page") }
branch.standing = json(#"{"id":"pinned","source":{"kind":"schedule"}}"#)
for status in [401, 403, 404] {
  var denied = branch
  denied.ongoing = branch.ongoing.afterFailure(ChatFailure(message: "denied", status: status), appending: true)
  precondition(denied.ongoingRows.isEmpty && denied.ongoing.cursor == nil && !denied.nothingYet)
  guard case .tree(.retry)? = treeMenu(denied).actions[anchor + "#tree:ongoing:failed#do"]
  else { fatalError("Retry must reopen the list") }
}
print("channels home checks passed")
