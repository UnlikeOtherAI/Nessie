import Foundation

// The ticket's calendar arithmetic, run without an app: a deadline is a whole UTC day on the wire.
var failures = 0
func expect(_ name: String, _ got: String, _ want: String) {
  if got == want { return }
  failures += 1
  print("FAIL \(name): got \(got.debugDescription), wanted \(want.debugDescription)")
}

// The day is read in UTC whatever the device's zone: 23:30 UTC is that day, 01:00 the next one the next.
expect("key keeps the UTC day", TicketDay.key("2026-12-24T23:30:00.000Z"), "2026-12-24")
expect("key without fractions", TicketDay.key("2026-12-24T23:30:00Z"), "2026-12-24")
expect("key of the next day", TicketDay.key("2026-12-25T01:00:00.000Z"), "2026-12-25")
expect("key of nothing", TicketDay.key(""), "")
expect("key of what is no date", TicketDay.key("soon"), "")
expect("instant of a day", TicketDay.instant(of: "2026-12-24") ?? "", "2026-12-24T00:00:00.000Z")
expect("instant of nothing", TicketDay.instant(of: "") ?? "made one", "made one")

// A day written and read again is the same day.
if let written = TicketDay.instant(of: "2026-12-24") {
  expect("round trip", TicketDay.key(written), "2026-12-24")
}

// A picker hands a local time: it is that day where it was picked, and the same day goes up in UTC.
// `run.mjs` runs this in Auckland, which is ahead of UTC: at 08:00 there it is still the day before in UTC.
guard let morning = Calendar.current.date(from: DateComponents(year: 2026, month: 12, day: 24, hour: 8)) else {
  print("The instant the check needs could not be made")
  exit(1)
}
expect("picked day in its own zone", TicketDay.localKey(morning), "2026-12-24")
expect("picked day read in UTC", TicketDay.key(ISO8601DateFormatter().string(from: morning)), "2026-12-23")
if let written = TicketDay.instant(of: TicketDay.localKey(morning)) {
  expect("the day sent is the day picked", TicketDay.key(written), "2026-12-24")
}

// A held day opens the picker on that day in any zone, and an unset one on none.
expect("a held day in the picker", TicketDay.picked("2026-12-24").map(TicketDay.localKey) ?? "", "2026-12-24")
expect("no day in the picker", TicketDay.picked("").map(TicketDay.localKey) ?? "none", "none")

// Whole days compare as text: a deadline before today is past, today and tomorrow are not.
let format = ISO8601DateFormatter()
let now = format.string(from: Date())
expect("nothing is not past", TicketDay.isPast("") ? "past" : "open", "open")
expect("today is not past", TicketDay.isPast(now) ? "past" : "open", "open")
if let yesterday = Calendar.current.date(byAdding: .day, value: -1, to: Date()) {
  expect("yesterday is past", TicketDay.isPast(format.string(from: yesterday)) ? "past" : "open", "past")
}
if let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: Date()),
  let ahead = TicketDay.instant(of: TicketDay.localKey(tomorrow)) {
  expect("tomorrow is not past", TicketDay.isPast(ahead) ? "past" : "open", "open")
}

// A number keeps its fraction and its sign; anything else is no number.
expect("fraction", ticketsNumber(.number(3.5)).map { String($0) } ?? "none", "3.5")
expect("negative", ticketsNumber(.number(-2)).map { String($0) } ?? "none", "-2.0")
expect("a string is no number", ticketsNumber(.string("3")) == nil ? "none" : "number", "none")

// Reloads follow edits to the epic. Only a continuation carries previous rows forward.
func epicPage(_ ids: [String], next: String? = nil) -> ChatValue {
  .object([
    "data": .array(ids.map { .object(["id": .string($0)]) }),
    "meta": .object(["hasMore": .flag(next != nil), "nextCursor": .string(next ?? "")])
  ])
}
var pages = TicketEpicPages()
func epicIDs() -> String { (pages.tickets ?? []).map(\.id).joined(separator: ",") }
pages.accept(epicPage(["a", "b"], next: "after-b"), after: nil)
expect("first cursor", pages.next ?? "", "after-b")
expect("move down puts the following ticket first", pages.move("a", by: 1)?.taskID ?? "", "b")
expect("anchor is the ticket moved down", pages.move("a", by: 1)?.beforeID ?? "", "a")
expect("no predecessor", pages.move("a", by: -1)?.taskID ?? "", "")
expect("never append past an unloaded page", pages.move("b", by: 1)?.taskID ?? "", "")
pages.accept(epicPage(["b", "c", "c"]), after: pages.next)
expect("overlap on next page", epicIDs(), "a,b,c")
expect("no page after last", pages.next ?? "", "")
expect("refresh depth after paging", String(pages.loadedPages), "2")
expect("move down across pages", pages.move("b", by: 1)?.taskID ?? "", "c")
expect("move up across pages", pages.move("c", by: -1)?.beforeID ?? "", "b")
pages.accept(epicPage(["a", "b"], next: "after-b"), after: nil)
expect("reset depth on replacement", String(pages.loadedPages), "1")
expect("refresh keeps unchanged children", epicIDs(), "a,b")
pages.accept(epicPage(["b", "d"]), after: nil)
expect("refresh after removing and adding a ticket", epicIDs(), "b,d")
pages.accept(epicPage([]), after: nil)
expect("last child removed", epicIDs(), "")

if failures > 0 {
  print("ticket day checks failed: \(failures)")
  exit(1)
}
print("ticket day checks pass")
