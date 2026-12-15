import Foundation

// Run against the same matcher that admits installed SwiftUI screens.
let task = "0a1b2c3d-0000-4000-8000-00000000000a"
let examples: [(String, DevSection)] = [
  ("/dev", .work),
  ("/dev/work", .work),
  ("/dev/work?view=done", .work),
  ("/dev/work/" + task, .ticket),
  ("/dev/work/" + task + "/sessions/" + task, .sessionLog),
  ("/dev/machines", .machines),
  ("/dev/machines?view=capacity", .machines),
  ("/dev/computers/" + task + "?view=availability", .machine),
]
for (address, expected) in examples {
  precondition(DevRoute(path: address)?.section == expected, address)
}
// The page keeps these: failing CI, a native session's own screen, and the tabs of the
// Machines pages the app does not draw.
for address in [
  "/dev/machines?view=builds", "/dev/builds/job_00000000000000000000000000000001",
  "/dev/failing-ci", "/dev/" + task + "/" + task, "/dev/machines?view=monitor",
  "/dev/computers/" + task, "/dev/computers/" + task + "?view=monitor", "/dev/computers/" + task + "?view=sessions",
  "/dev/work?view=open&x=1", "/dev/work/" + task + "?x=1", "/dev//work", "/dev/work#top", "/comms/inbox",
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
precondition(String(decoding: off, as: UTF8.self) == #"{"enabled":false,"hours":null}"#)

settings.sessions.week?.hours["mon"] = DevDayHours(start: "20:00", end: "07:00")
precondition(!settings.valid, "a day that ends before it starts waits")
settings.sessions.week?.hours = [:]
precondition(!settings.valid, "a schedule with no day waits")
settings.sessions.mode = "any"
precondition(settings.valid, "any time needs no hours")
settings.maxSessions = 65
precondition(!settings.valid)

precondition(DevWeekHours().valid && DevWeekHours().hours.count == 5)
precondition(DevClock.time(DevClock.date("07:05")) == "07:05" && DevClock.time(DevClock.date("23:59")) == "23:59")
