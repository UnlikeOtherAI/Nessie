import Foundation

// Run against the same matcher that admits installed SwiftUI screens.
let task = "0a1b2c3d-0000-4000-8000-00000000000a"
let examples: [(String, DevSection)] = [
  ("/dev", .work),
  ("/dev/deeptest", .deepTest),
  ("/dev/deeptest/agreement", .deepAgreement),
  ("/dev/deeptest/example", .deepExample),
  ("/dev/deeptest/example/findings/f-1", .deepExample),
  ("/dev/builderella?fleet=flt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", .fleetDashboard),
  ("/dev/work", .work),
  ("/dev/work?view=done", .work),
  ("/dev/t3/" + task + "/review%2Fcart", .t3Session),
  ("/dev/work/" + task, .ticket),
  ("/dev/work/" + task + "/sessions/" + task, .sessionLog),
  ("/dev/machines", .machines),
  ("/dev/machines?view=capacity", .machines),
  ("/dev/computers/" + task + "?view=availability", .machine)
]
for (address, expected) in examples {
  precondition(DevRoute(path: address)?.section == expected, address)
}
for address in [
  "/dev/machines?view=builds", "/dev/builds/job_00000000000000000000000000000001",
  "/dev/failing-ci", "/dev/" + task + "/" + task, "/dev/machines?view=monitor",
  "/dev/computers/" + task, "/dev/computers/" + task + "?view=monitor", "/dev/computers/" + task + "?view=sessions",
  "/dev/work?source=codex", "/dev/model-preferences", "/dev/builderella", "/dev/t3/" + task + "/thread"
] {
  precondition(DevRoute(path: address) != nil, address)
}
for address in [
  "/dev/builderella?fleet=test", "/dev/deeptest?kyc=return", "/dev/deeptest/agreement?sign=1",
  "/dev/builderella?fleet=flt_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&fleet=x", "/dev/machines?view=unknown",
  "/dev/work?source=unknown", "/dev/work?view=open&view=done",
  "/dev/work?view=open&x=1", "/dev/work/" + task + "?x=1", "/dev//work", "/dev/work#top", "/comms/inbox"
] {
  precondition(DevRoute(path: address) == nil, address)
}
precondition(DevRoute.sessionLog(task, "a b/c") == "/dev/work/" + task + "/sessions/a%20b%2Fc")
precondition(DevRoute(path: DevRoute.sessionLog(task, "a b/c"))?.value(4) == "a b/c")
precondition(DevRoute(path: DevRoute.machine(task))?.value(2) == task)

// The settings model sends what the server's schema takes, and holds back what it refuses.
func value(_ json: String) -> ChatValue {
  (try? JSONDecoder().decode(ChatValue.self, from: Data(json.utf8))) ?? .null
}
let stored = value("""
  {"kind":"personal","maxSessions":3,"lendToTeam":true,
   "sessions":{"enabled":true,"hours":{"mode":"outside","hours":{"timeZone":"Europe/Prague","days":
     {"mon":{"start":"07:00","end":"20:00"},"tue":null,"wed":null,"thu":null,"fri":null,"sat":null,"sun":null}}}},
   "builds":{"enabled":false,"hours":null}}
  """)
var settings = DevSettings(stored)
precondition(settings.valid && settings.kind == "personal" && settings.maxSessions == 3 && settings.lendToTeam)
precondition(settings.sessions.mode == "outside" && settings.sessions.week?.hours["mon"]?.end == "20:00")
precondition(settings.builds.mode == "any" && settings.builds.week == nil && !settings.builds.enabled)
let sent = try JSONSerialization.data(withJSONObject: settings.sessions.json, options: [.sortedKeys])
let back = DevUseSetting((try? JSONDecoder().decode(ChatValue.self, from: sent)) ?? .null)
precondition(back == settings.sessions, "a use round-trips through its own JSON")
let off = try JSONSerialization.data(withJSONObject: settings.builds.json, options: [.sortedKeys])
precondition(String(data: off, encoding: .utf8) == #"{"enabled":false,"hours":null}"#)

settings.sessions.week?.hours["mon"] = DevDayHours(start: "20:00", end: "07:00")
precondition(!settings.valid, "a day that ends before it starts waits")
do {
  var saved = DevSettings(stored)
  var draft = DevSettingsDraft()
  draft.sessions = .init(value: settings.sessions)
  let builds = DevSettingsDraft.Edit(value: saved.builds.switching(to: true, saved: saved.builds))
  draft.builds = builds
  let pending = draft.applying(to: saved)
  precondition(!pending.sessions.valid && pending.builds.enabled && pending.builds.valid)
  saved.builds = builds.value
  draft.settle(\.builds, builds)
  let refreshed = draft.applying(to: saved)
  precondition(draft.builds == nil && refreshed.builds.enabled && !refreshed.sessions.valid)
  let disabled = refreshed.sessions.switching(to: false, saved: saved.sessions)
  precondition(!disabled.enabled && disabled.valid && disabled.mode == "outside")
  precondition(disabled.week == saved.sessions.week, "turning off preserves the saved schedule")

  let first = DevSettingsDraft.Edit(value: 4)
  draft.maxSessions = first
  draft.maxSessions = .init(value: 3)
  let last = DevSettingsDraft.Edit(value: 4)
  draft.maxSessions = last
  draft.settle(\.maxSessions, first)
  precondition(draft.applying(to: saved).maxSessions == 4, "a late reply must not clear a later edit")
  draft.settle(\.maxSessions, last)
  precondition(draft.applying(to: saved).maxSessions == 3, "a refused limit restores the saved value")
  precondition(!draft.applying(to: saved).sessions.valid)
}
settings.sessions.week?.hours = [:]
precondition(!settings.valid, "a schedule with no day waits")
settings.sessions.mode = "any"
precondition(settings.valid, "any time needs no hours")
settings.maxSessions = 65
precondition(!settings.valid)

precondition(DevWeekHours().valid && DevWeekHours().hours.count == 5)
precondition(DevClock.time(DevClock.date("07:05")) == "07:05" && DevClock.time(DevClock.date("23:59")) == "23:59")

let view = value("""
  {"canInteract":true,"screen":{"ansi":"private"},"conversation":{"requests":[{"id":"r"}]},
   "canSend":true,"canOrganize":true,"stop":{"proof":"private"},"canEdit":true}
  """).devDisplay
precondition(!view["canInteract"].yes && !view["canSend"].yes && !view["canOrganize"].yes && !view["canEdit"].yes)
precondition(view["screen"] == .null && view["stop"] == .null && view["conversation"]["requests"] == .null)
let prior = value("""
  {"environmentId":"one","threadId":"a","snapshotSequence":8,"messages":[{"id":"m1"},{"id":"m2"}],
   "historyCursor":"earlier","hasMoreHistory":true,"canSend":true}
  """)
let latest = value("""
  {"environmentId":"one","threadId":"a","snapshotSequence":9,"messages":[{"id":"m2","text":"edited"},{"id":"m3"}],
   "historyCursor":"later","hasMoreHistory":true}
  """)
let route = "/api/v1/executors/a/t3-sessions/t"
let merged = DevSync.refresh(prior, latest, path: route)
precondition(merged["messages"].items.map(\.id) == ["m1", "m2", "m3"])
precondition(merged["messages"].items[1]["text"].text == "edited" && merged["historyCursor"].text == "earlier")
precondition(DevSync.refresh(merged, prior, path: route)["snapshotSequence"].count == 9)
// A matching catalogue key saves a download for this session only.
let favorites = value(#"{"settings":{"favorites":[{"provider":"work","model":"opus"}]}}"#)
let starred = prior.devReplacing(["catalog": favorites, "catalogKey": .string("one")])
let same = latest.devReplacing(["catalogKey": .string("one")])
let held = DevSync.refresh(starred, same, path: route)
precondition(DevSync.heldCatalog(held) == "one" && held["catalog"] == favorites)
for update in [["environmentId": ChatValue.string("office")], ["threadId": .string("b")], ["catalogKey": .string("two")]] {
  precondition(DevSync.heldCatalog(DevSync.refresh(starred, same.devReplacing(update), path: route)).isEmpty)
}
let unstarred = latest.devReplacing(["catalog": value(#"{"settings":{"favorites":[]}}"#), "catalogKey": .string("two")])
precondition(DevSync.refresh(held, unstarred, path: route)["catalog"] == unstarred["catalog"])

// Why the computer could not be read survives the merge that keeps the saved conversation.
let refused = value("""
  {"environmentId":"one","threadId":"a","messages":[],"bridgeReady":false,
   "bridgeError":"T3 Code is not running on this computer.","bridgeErrorCode":"t3_offline"}
  """)
precondition(DevSync.refresh(prior, refused, path: route)["bridgeErrorCode"].text == "t3_offline")
precondition(DevSync.bridgeReason("t3_offline") == "native.bridge.offline")
precondition(DevSync.bridgeReason("") == "native.bridge.failed")
// A short gap leaves the session as it was read; a long one does not, and an answer starts the count again.
var grace = DevGrace()
let missed = Date(timeIntervalSince1970: 100)
precondition(grace.covers(missed) && grace.covers(missed.addingTimeInterval(9.9)))
precondition(!grace.covers(missed.addingTimeInterval(10)) && !grace.covers(missed.addingTimeInterval(14)))
grace.end()
precondition(grace.covers(missed.addingTimeInterval(20)))
let changed = latest.devReplacing(["environmentId": .string("other")])
precondition(DevSync.refresh(prior, changed, path: route) == changed)
let earlier = DevSync.prepend(value("""
  {"messages":[{"id":"m0"},{"id":"m1"}],"nextCursor":"before+2=/","hasMoreHistory":true}
  """), to: merged)
let reloaded = DevSync.refresh(earlier, latest, path: route)
precondition(reloaded["historyCursor"].text == "before+2=/")
let oldest = DevSync.prepend(value("""
  {"messages":[{"id":"first"},{"id":"m0"}],"nextCursor":null,"hasMoreHistory":false}
  """), to: reloaded)
let complete = DevSync.refresh(oldest, latest, path: route)
precondition(complete["messages"].items.map(\.id) == ["first", "m0", "m1", "m2", "m3"])
precondition(complete["historyCursor"] == .null && !complete["hasMoreHistory"].yes)
let events = DevSync.refresh(value(#"{"cursor":3,"events":[{"seq":1},{"seq":2},{"seq":3}]}"#),
  value(#"{"cursor":4,"oldest":1,"events":[{"seq":3},{"seq":4}]}"#), path: "/session/transcript")
precondition(events["events"].items.map { $0["seq"].count } == [2, 3, 4])

let feedPath = "/api/v1/executors/dev/machines/t3-sessions"
let feed = value("""
  [{"executorId":"m","enabled":true,"available":true,"snapshotSequence":"18446744073709551619",
    "snapshot":{"environmentId":"env","observedAt":"2026-12-22T10:00:00Z",
      "rows":[{"id":"first","canOrganize":true,"running":true,"section":"working","status":"working"}]}}]
  """)
let behind = value("""
  [{"executorId":"m","enabled":true,"available":true,"snapshotSequence":"18446744073709551618",
    "snapshot":{"environmentId":"env","observedAt":"2026-12-22T09:00:00Z","rows":[]}}]
  """)
let retained = DevSync.refresh(feed, behind, path: feedPath).items[0]
precondition(retained["snapshot"]["rows"].items.first?.id == "first")
precondition(!retained["snapshot"]["rows"].items[0]["canOrganize"].yes)
precondition(retained["snapshot"]["rows"].items[0]["status"].text == "working")
let asleep = value(#"[{"executorId":"m","enabled":true,"available":false,"snapshot":null}]"#)
let kept = DevSync.refresh(feed, asleep, path: feedPath).items[0]["snapshot"]["rows"].items
precondition(kept.map(\.id) == ["first"], "the last sessions stay while a computer is off")
precondition(kept[0]["status"].text == "ready" && kept[0]["section"].text == "active" && !kept[0]["running"].yes)
let restarted = value("""
  [{"executorId":"m","enabled":true,"available":true,"snapshotSequence":"1",
    "snapshot":{"environmentId":"env","observedAt":"2026-12-22T11:00:00Z","rows":[]}}]
  """)
precondition(DevSync.refresh(feed, restarted, path: feedPath) == restarted, "a restarted feed counts from one again")
let disabled = value(#"[{"executorId":"m","enabled":false,"available":true,"snapshot":null}]"#)
precondition(DevSync.refresh(feed, disabled, path: feedPath) == disabled)
let other = value("""
  [{"executorId":"m","enabled":true,"available":true,"snapshotSequence":"1",
    "snapshot":{"environmentId":"different","rows":[]}}]
  """)
precondition(DevSync.refresh(feed, other, path: feedPath) == other)

let anchor = value("""
  {"sourceThreadId":"a","sourceItemId":"m2","item":{"ordinal":2,"deferredWork":{"cursor":"more","lastOrdinal":4}}}
  """)
let expandedPage = value("""
  {"items":[{"sourceThreadId":"a","sourceItemId":"m4","item":{"ordinal":4}},
            {"sourceThreadId":"other","sourceItemId":"m3","item":{"ordinal":3}},
            {"sourceThreadId":"a","sourceItemId":"m5","item":{"ordinal":5}}],"nextCursor":null}
  """)
let withWork = DevExpanded.apply(expandedPage, row: anchor, cursor: "more",
                                 to: latest.devReplacing(["items": .array([anchor])]))
let resumedWork = DevSync.refresh(withWork, latest.devReplacing(["items": .array([anchor])]), path: route)
precondition(DevExpanded.rows(resumedWork).map(DevSync.key) == ["a:m2", "a:m4"])
precondition(DevExpanded.workCursor(anchor, resumedWork["expandedItems"][anchor.devItemKey]).isEmpty)

// An inherited item and a local item can have identical T3 ids.
let inherited = anchor.devReplacing(["sourceThreadId": .string("parent")])
let projected = anchor.devReplacing(["id": .string("local-projection")])
precondition(DevSync.join([inherited], [anchor, projected]).items.map(\.devItemKey)
  == ["parent:m2", "a:m2", "local-projection"])
precondition(DevRoute(path: "/dev/t3/" + task + "/review%2Fcart")?.value(3) == "review/cart")

let alert = value("""
  {"kind":"executor_session","executorId":"studio","executorSession":{"sessionId":"paper/one"}}
  """)
let target = ChatAlertRoute.destination(alert)
precondition(target == "/dev/studio/paper%2Fone")
precondition(target.flatMap { DevRoute(path: $0) }?.value(2) == "paper/one")
precondition(ChatAlertRoute.destination(value(#"{"kind":"executor_session"}"#)) == "/dev")
let concern = value(#"{"kind":"supervisor_concern","supervisorConcern":{"memberUserId":"ada","threadId":"talk"}}"#)
precondition(ChatAlertRoute.destination(concern) == "/admin/people/ada/conversations?conversation=talk")
let busyChat = value(
  #"{"kind":"clients_attention","commsEndpointId":"site","clientsAttention":{"reason":"website_chat_busy"}}"#)
precondition(ChatAlertRoute.destination(busyChat) == "/comms/accounts/site")
