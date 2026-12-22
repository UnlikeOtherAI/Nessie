import Foundation

// Host check of what the iPhone keeps of the tabs' lists and headers, so a tab shows its rows before
// the page is there. Built with SectionMenuCache and StackBarModel; no simulator.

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
  func get(_ path: String, _ method: String = "GET", _ body: [String: Any]? = nil) async throws -> ChatValue { .null }
}

func column(_ entries: String) -> MenuColumn {
  let wire = Data(#"{"id": "projects", "label": "Projects", "entries": [\#(entries)]}"#.utf8)
  guard let column = try? JSONDecoder().decode(MenuColumn.self, from: wire) else { fatalError("unreadable column") }
  return column
}

func row(_ title: String, _ command: String, address: String? = nil, more: String = "") -> String {
  let leads = address.map { #""address": "\#($0)","# } ?? ""
  return #"{"id": "row-\#(command)", "kind": "row", \#(leads) "depth": 0, "title": "\#(title)", \#(more)"#
    + #" "commands": [{"id": "\#(command)", "label": "\#(title)", "role": "select", "disabled": false}]}"#
}

let folder = FileManager.default.temporaryDirectory.appendingPathComponent("section-menus-" + UUID().uuidString)
defer { try? FileManager.default.removeItem(at: folder) }
let mine = CachedHomeScope(endpoint: "https://api.example", userID: "me", organizationID: "org", teamID: "team")
let other = CachedHomeScope(endpoint: "https://api.example", userID: "me", organizationID: "org", teamID: "other")
let now = Date(timeIntervalSince1970: 1_800_000_000)

func item(_ id: String, badge: Int = 0) -> StackBar.Item {
  StackBar.Item(id: id, kind: "button", label: id, symbol: "bell", primary: false, disabled: false, selected: false,
                checked: false, danger: false, badge: badge, entries: [])
}
func header(_ title: String, _ items: [StackBar.Item], leading: String? = "team") -> StackBar {
  StackBar(title: title, subtitle: nil, leading: leading, leadingLabel: "Studio", items: items, overflow: [])
}

// A list comes back in the next launch, for the person and team it was published for.
let list = column(row("Website", "c1", address: "/projects/website", more: #""selected": true, "presence": "online","#))
let cache = SectionMenuCache(directory: folder)
precondition(cache.section("/projects", scope: mine, now: now) == nil)
cache.save("/projects", scope: mine, menu: list, bar: header("Projects", [item("alerts", badge: 2)]), now: now)
cache.flush()
let relaunched = SectionMenuCache(directory: folder)
let kept = relaunched.section("/projects", scope: mine, now: now)
precondition(kept?.menu.entries.map(\.title) == ["Website"] && kept?.menu.entries.first?.address == "/projects/website")
precondition(kept?.bar?.title == "Projects")
precondition(relaunched.section("/projects", scope: other, now: now) == nil, "another team's rows are never shown")
precondition(relaunched.section("/comms", scope: mine, now: now) == nil)

// What only the page can vouch for is not kept.
precondition(kept?.menu.entries.first?.selected == nil && kept?.menu.entries.first?.presence == nil)

// A new header keeps the rows, a list on its way does not replace them, and old rows are let go.
relaunched.save("/projects", scope: mine, bar: header("All projects", []), now: now)
precondition(relaunched.section("/projects", scope: mine, now: now)?.bar?.title == "All projects")
precondition(relaunched.section("/projects", scope: mine, now: now)?.menu == kept?.menu)
relaunched.save("/projects", scope: mine, menu: column(""), now: now)
precondition(relaunched.section("/projects", scope: mine, now: now)?.menu.entries.count == 1)
precondition(relaunched.section("/projects", scope: mine, now: now.addingTimeInterval(8 * 24 * 3600)) == nil)
let status = #"{"id": "l", "kind": "status", "depth": 0, "title": "Loading", "commands": []}"#
let loading = column(row("Website", "c1") + ", " + status)
precondition(!loading.isSettled && list.isSettled)

// What a tab's own screen read is kept beside the lists, for the same person and team only.
let projectRows = Data(#"{"projects":[]}"#.utf8)
relaunched.save("/projects", scope: mine, read: projectRows, now: now)
relaunched.flush()
let again = SectionMenuCache(directory: folder)
precondition(again.read("/projects", scope: mine, now: now) == projectRows)
precondition(again.section("/projects", scope: mine, now: now)?.menu.entries.count == 1)
precondition(again.read("/projects", scope: mine, now: now.addingTimeInterval(8 * 24 * 3600)) == nil)
precondition(again.read("/knowledge-base", scope: mine, now: now) == nil)
let elsewhere = CachedHomeScope(endpoint: mine.endpoint, userID: mine.userID, organizationID: "org", teamID: "other")
precondition(again.read("/projects", scope: elsewhere, now: now) == nil)

// Signing out leaves nothing behind.
relaunched.clearAll()
precondition(SectionMenuCache(directory: folder).read("/projects", scope: mine, now: now) == nil)
precondition(SectionMenuCache(directory: folder).section("/projects", scope: mine, now: now) == nil)
precondition(!FileManager.default.fileExists(atPath: folder.path))

// Nothing is kept for a session nobody is known to have.
let nobody = CachedHomeScope(endpoint: "https://api.example", userID: "", organizationID: "org", teamID: "team")
cache.save("/projects", scope: nobody, menu: list, now: now)
precondition(cache.section("/projects", scope: nobody, now: now) == nil)

// An address that leaves the app is not kept with its row.
for (address, safe) in [("/projects/a", true), ("//elsewhere.example", false), ("https://elsewhere.example", false),
                        ("/a\\b", false), ("/a\nb", false)] {
  precondition(SectionAddress.isSafe(address) == safe, address)
}
let unsafe = column(row("Elsewhere", "c1", address: "//elsewhere.example"))
precondition(unsafe.forDisplay.entries.first?.address == nil)

// A press on a kept row finds the same row of the live list, whose commands have new names.
let earlier = column([row("Website", "a1"), row("Website", "a2"), row("Shop", "a3")].joined(separator: ","))
let live = column([row("Shop", "b9"), row("Website", "b1"), row("Website", "b2")].joined(separator: ","))
precondition(live.command(matching: "a3", on: earlier) == "b9")
precondition(live.command(matching: "a2", on: earlier) == "b2", "rows that read alike keep their order")
precondition(column(row("Shop", "b9")).command(matching: "a1", on: earlier) == nil, "a row that is gone does nothing")
precondition(live.command(matching: "missing", on: earlier) == nil)

// Addresses tell the tabs apart without the page's routes.
precondition(SectionAddress.path("/projects/?sort=name") == "/projects" && SectionAddress.path("/") == "/")
precondition(SectionAddress.contains("/projects/website", in: "/projects"))
precondition(!SectionAddress.contains("/projects-old", in: "/projects"))
precondition(SectionAddress.isRoot("/dev") && !SectionAddress.isRoot("/dev/machines"))
precondition(SectionAddress.lists.contains("/dev"), "Dev's menu is a list the page publishes, kept like the others")
precondition(SectionAddress.isRoot("/finance") && !SectionAddress.lists.contains("/finance"), "the app's own menu")

// The header is the app's own on every tab. A page adds only what is its own, also what it had folded away.
let projects = header("Projects", ["recents", "alerts", "new", "focus", "account"].map { item($0) })
precondition(projects.own.map(\.id) == ["new"])
let folded = StackBar(
  title: "Docs", subtitle: nil, leading: "team", leadingLabel: nil, items: [item("alerts", badge: 5)],
  overflow: [item("site-agent-help"), item("recents")])
precondition(folded.own.map(\.id) == ["site-agent-help"])

// Rows move only when a group opens or closes, not when others arrive.
let group = #"{"id": "g", "kind": "heading", "depth": 0, "title": "Mine", "expanded": %@, "commands": []}"#
let opened = column(group.replacingOccurrences(of: "%@", with: "true") + "," + row("Website", "c1"))
let closed = column(group.replacingOccurrences(of: "%@", with: "false"))
precondition(opened.openGroups.count == 1 && closed.openGroups.isEmpty && live.openGroups.isEmpty)

// A row stays the same row under another publisher, whose ids are new. Rows that read alike keep their order.
precondition(Set(earlier.identities) == Set(live.identities) && Set(earlier.identities).count == 3)
precondition(live.lacksRows(of: earlier) == false && closed.lacksRows(of: opened))
print("section menus: kept rows, headers and addresses check out")
