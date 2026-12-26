import Foundation

/// One row of the shifts: what it is for, and its events. The open and the none row have no name of their own.
struct ShiftRow: Identifiable {
  static let open = "open"
  static let none = "none"
  let id: String
  let name: String
  let events: [ChatValue]
  var person: ChatValue?

  var named: Bool { id != Self.open && id != Self.none }
}

/// The shifts of a team as rows, warnings and minutes (`shift-rows.ts` on the web, `CalendarPlanModel.kt` on Android).
extension CalendarPlan {
  static let rowKinds = ["person", "crew", "project", "place", "bookable"]

  /// Everything planned the reader may see in the range, once each.
  static func scheduled(_ schedule: ChatValue, in range: Range<Date>) -> [ChatValue] {
    var seen = Set<String>()
    let all = schedule["calendars"].items.flatMap { $0["events"].items } + schedule["mine"].items
    return all.filter { seen.insert($0.id).inserted && ClientsCalendarClock.range($0)?.overlaps(range) == true }
      .sorted { $0["start"].text < $1["start"].text }
  }

  static func isWork(_ event: ChatValue) -> Bool { ["shift", "journey"].contains(event["kind"].text) }

  static func rows(_ schedule: ChatValue, _ events: [ChatValue], by: String) -> [ShiftRow] {
    let work = events.filter(isWork)
    let open = ShiftRow(id: ShiftRow.open, name: "", events: work.filter { openPlaces($0) > 0 })
    if by == "person" {
      let shown = events.filter { isWork($0) || $0["away"].yes }
      let named = schedule["people"].items.map { person in
        let user = person["userId"].text
        return ShiftRow(id: user, name: person["displayName"].text, events: shown.filter {
          $0["everyone"].yes || people(on: $0).contains(user)
        }, person: person)
      }
      // Work with nobody on it is on no person's row: a journey stands beside its shift that needs people, the rest
      // by itself.
      let needed = Set(open.events.map(\.id))
      let held = Set(named.flatMap(\.events).map(\.id)).union(needed)
      let left = work.filter { !held.contains($0.id) }
      let beside = Set(left.filter { needed.contains($0["shiftId"].text) }.map(\.id))
      let nobody = left.filter { !beside.contains($0.id) }
      return [
        ShiftRow(id: ShiftRow.open, name: "", events: work.filter { needed.contains($0.id) || beside.contains($0.id) })
      ] + (nobody.isEmpty ? [] : [ShiftRow(id: ShiftRow.none, name: "", events: nobody)]) + named
    }
    func linked(_ event: ChatValue) -> [ChatValue] {
      by == "bookable" ? event["bookables"].items : [event[by]].filter { !$0.id.isEmpty }
    }
    let things: [ChatValue]
    switch by {
    case "crew": things = schedule["crews"].items
    case "bookable": things = schedule["bookables"].items
    // Only what something is planned for: a team keeps hundreds of places, and a row of nothing says nothing.
    default:
      var seen = Set<String>()
      things = work.flatMap(linked).filter { seen.insert($0.id).inserted }
        .sorted { $0["name"].text.localizedCaseInsensitiveCompare($1["name"].text) == .orderedAscending }
    }
    let rest = work.filter { linked($0).isEmpty }
    return [open] + things.map { thing in
      ShiftRow(id: thing.id, name: thing["name"].text, events: work.filter { event in
        linked(event).contains { $0.id == thing.id }
      })
    } + (rest.isEmpty ? [] : [ShiftRow(id: ShiftRow.none, name: "", events: rest)])
  }

  /// What is still a draft in the range and is the reader's to publish. A journey is published with its shift.
  static func drafts(_ schedule: ChatValue, _ events: [ChatValue]) -> [ChatValue] {
    let changeable = Set(schedule["calendars"].items.filter { $0["canChange"].yes }.map(\.id))
    return events.filter {
      $0["draft"].yes && $0["shiftId"].text.isEmpty && changeable.contains($0["calendarId"].text)
    }
  }

  /// The minutes of shifts in the range, less their breaks. Time counted twice on the clock is counted once here.
  static func plannedMinutes(_ events: [ChatValue], user: String, in range: Range<Date>) -> Int {
    let shifts = events.filter {
      $0["kind"].text == "shift" && !$0["allDay"].yes && answer($0, user)["answer"].text != "declined"
    }
    var total: TimeInterval = 0
    var until = range.lowerBound
    let spans = shifts.compactMap(ClientsCalendarClock.range).filter { $0.overlaps(range) }
      .map { $0.clamped(to: range) }
    for span in spans.sorted(by: { $0.lowerBound < $1.lowerBound }) {
      let from = max(span.lowerBound, until)
      if span.upperBound > from { total += span.upperBound.timeIntervalSince(from) }
      until = max(until, span.upperBound)
    }
    let rest = shifts.filter { ClientsCalendarClock.date($0["start"].text).map(range.contains) == true }
      .reduce(0) { $0 + $1["breakMinutes"].count }
    return max(0, Int(total / 60) - rest)
  }

  /// The hours the person works in the range, less their time off; nil when they set none.
  static func workingTime(_ person: ChatValue, in range: Range<Date>) -> [Range<Date>]? {
    guard person["workingHours"] != .null else { return nil }
    let off = person["timeOff"].items.compactMap(ClientsCalendarClock.range)
    return off.reduce(ClientsCalendarClock.working(person["workingHours"], within: range)) { left, stretch in
      left.flatMap { ClientsCalendarClock.subtract(stretch, from: $0) }
    }
  }
  static func workingMinutes(_ person: ChatValue, in range: Range<Date>) -> Int? {
    workingTime(person, in: range).map(minutes)
  }

  /// Clashes with people's own connected calendars. The schedule is answered without asking one, so they are
  /// found here, from the team week this reader is shown (`checksWithBusy` on the web).
  static func busyChecks(_ events: [ChatValue], everyone: [String], week: [ChatValue]) -> [ChatValue] {
    let kept = Set(events.map(\.id))
    var busy: [String: [Range<Date>]] = [:]
    for person in week {
      busy[person["userId"].text] = person["events"].items.filter {
        $0["eventId"].text.isEmpty && !kept.contains($0.id) && !$0["free"].yes
      }.compactMap(ClientsCalendarClock.range)
    }
    // A shift before its journeys, so a journey caught in the same clash only says it again.
    let work = events.filter { isWork($0) && !$0["allDay"].yes }
    var said: Set<String> = []
    return (work.filter { $0["shiftId"].text.isEmpty } + work.filter { !$0["shiftId"].text.isEmpty }).flatMap {
      event -> [ChatValue] in
      guard let span = ClientsCalendarClock.range(event) else { return [] }
      let shift = event["shiftId"].text.isEmpty ? event.id : event["shiftId"].text
      return (event["everyone"].yes ? everyone : people(on: event)).filter { user in
        answer(event, user)["answer"].text != "declined" && (busy[user] ?? []).contains { $0.overlaps(span) }
      }.map { user in
        var check: [String: ChatValue] = [
          "kind": .string("busy"), "eventId": .string(event.id), "userId": .string(user)
        ]
        if !said.insert(user + "|" + shift).inserted { check["repeats"] = .flag(true) }
        return .object(check)
      }
    }
  }

  /// The checks a list names: one said again, from a clash's other side or by a shift's own journey, only marks
  /// its event. When only the events `shown` are asked about, a clash with another one is said here first.
  static func listed(_ checks: [ChatValue], among shown: Set<String>? = nil) -> [ChatValue] {
    checks.filter { check in
      let other = check["otherEventId"].text
      return !check["repeats"].yes || !other.isEmpty && shown?.contains(other) == false
    }
  }
}
