import Foundation

/// One thing on somebody's days, whichever source it came from.
struct PlanEntry: Identifiable {
  let id: String
  let kind: String
  let title: String
  let start: Date
  let end: Date
  let allDay: Bool
  var place = ""
  var free = false
  var away = false
  var draft = false
  var done = false
  var unanswered = false
  /// The reader said they cannot: shown, and takes none of their time.
  var declined = false
  /// The event itself, for one kept in Nessie.
  var event: ChatValue?
  /// The event of the reader's own connected calendar.
  var connected: ChatValue?
  /// Where it opens.
  var address: String?

  var opens: Bool { address != nil || connected != nil }
}

/// What an entry is called when its owner said nothing, or nothing the reader may see.
struct PlanNames {
  let untitled, busy, away: String
}

/// A person's days and a team's shifts as values. The rules are the web's (`plan-entries.ts` and
/// `shift-rows.ts`) and Android's (`CalendarPlanModel.kt`): what is on a day, what takes time, which
/// rows the shifts have. No screen, so they are tested without one.
enum CalendarPlan {
  static func address(event id: String) -> String { "/calendar/events/" + ClientsLink.segment(id) }

  /// A ticket's own page on its board.
  static func address(ticket id: String, project: String) -> String? {
    project.isEmpty ? nil : "/projects/" + ClientsLink.segment(project) + "/board?task=" + ClientsLink.segment(id)
  }

  static func place(_ event: ChatValue) -> String {
    let kept = event["place"]["name"].text
    return kept.isEmpty ? event["location"].text : kept
  }

  static func people(on event: ChatValue) -> [String] { event["attendees"].items.map(\.text) }

  static func answer(_ event: ChatValue, _ user: String) -> ChatValue {
    event["answers"].items.first { $0["userId"].text == user } ?? .null
  }

  /// Where a named person stands with a shift: finished, started, accepted, declined, or nothing yet.
  static func standing(_ event: ChatValue, _ user: String) -> String? {
    let answer = answer(event, user)
    if !answer["finishedAt"].text.isEmpty { return "finished" }
    if !answer["startedAt"].text.isEmpty { return "started" }
    return answer["answer"].text.isEmpty ? nil : answer["answer"].text
  }

  /// Work somebody was put on and has not answered yet, while an answer still helps.
  static func awaitsAnswer(_ event: ChatValue, _ user: String, now: Date) -> Bool {
    event["kind"].text == "shift" && !event["draft"].yes && !event["everyone"].yes
      && people(on: event).contains(user) && answer(event, user)["answer"].text.isEmpty
      && (ClientsCalendarClock.date(event["end"].text) ?? .distantPast) > now
  }

  /// How many more people a shift needs. Somebody who said they cannot does not count.
  static func openPlaces(_ event: ChatValue) -> Int {
    if event["everyone"].yes || event["headcount"] == .null { return 0 }
    let coming = people(on: event).filter { answer(event, $0)["answer"].text != "declined" }
    return max(0, event["headcount"].count - coming.count)
  }

  static func entry(_ event: ChatValue, user: String, now: Date) -> PlanEntry? {
    guard let range = ClientsCalendarClock.range(event) else { return nil }
    let kind = event["kind"].text
    return PlanEntry(
      id: event.id, kind: kind.isEmpty ? "event" : kind, title: event["title"].text,
      start: range.lowerBound, end: range.upperBound, allDay: event["allDay"].yes, place: place(event),
      away: event["away"].yes, draft: event["draft"].yes, done: event["task"]["done"].yes,
      unanswered: awaitsAnswer(event, user, now: now), event: event, address: address(event: event.id))
  }

  /// Everything on the reader's own days. A Nessie event comes whole; the same event on the reader's row
  /// of the team's week is left out, so nothing is shown twice.
  static func own(_ week: ChatValue, names: PlanNames, now: Date) -> [PlanEntry] {
    guard let person = week["people"].items.first(where: { $0["self"].yes }) else { return [] }
    let user = person["userId"].text
    var kept = Set<String>()
    let nessie = ownEvents(week).filter { kept.insert($0.id).inserted }.compactMap { event -> PlanEntry? in
      var own = entry(event, user: user, now: now)
      if answer(event, user)["answer"].text == "declined" {
        own?.declined = true
        own?.free = true
      }
      return own
    }
    let connected = person["events"].items.compactMap { event -> PlanEntry? in
      guard !kept.contains(event.id), !kept.contains(event["eventId"].text),
        let range = ClientsCalendarClock.range(event) else { return nil }
      let said = event["title"].text.trimmingCharacters(in: .whitespaces)
      let title = !said.isEmpty ? said : event["away"].yes ? names.away
        : event["title"] == .null ? names.busy : names.untitled
      return PlanEntry(
        id: "connected:" + event.id, kind: "busy", title: title, start: range.lowerBound, end: range.upperBound,
        allDay: event["allDay"].yes, place: event["location"].text, free: event["free"].yes,
        away: event["away"].yes, connected: event)
    }
    let due = week["items"].items.compactMap { item -> PlanEntry? in
      guard item["assigneeUserId"].text == user,
        let day = dueDay(item["due"].text) else { return nil }
      return PlanEntry(
        id: "due:" + item.id, kind: "due", title: item["title"].text, start: day,
        end: ClientsCalendarClock.add(1, to: day), allDay: true, done: item["done"].yes,
        address: address(ticket: item.id, project: item["projectId"].text))
    }
    let off = person["timeOff"].items.enumerated().compactMap { index, stretch -> PlanEntry? in
      guard let range = ClientsCalendarClock.range(stretch) else { return nil }
      return PlanEntry(
        id: "off:" + (stretch.id.isEmpty ? String(index) : stretch.id), kind: "off", title: names.away,
        start: range.lowerBound, end: range.upperBound, allDay: true, away: true)
    }
    return nessie + connected + due + off
  }

  /// The reader's own Nessie events of a week: what they were put on, and what they keep for themselves.
  static func ownEvents(_ week: ChatValue) -> [ChatValue] {
    week["mine"].items + week["calendars"].items.filter { $0["mine"].yes }.flatMap { $0["events"].items }
  }

  /// One day's entries: what covers the day first, then the rest as the day goes.
  static func entries(_ entries: [PlanEntry], on day: Date) -> [PlanEntry] {
    let next = ClientsCalendarClock.add(1, to: day)
    func covers(_ entry: PlanEntry) -> Bool {
      entry.allDay || entry.end.timeIntervalSince(entry.start) >= 24 * 3600
    }
    return entries.filter { $0.start < next && $0.end > day }.sorted {
      if covers($0) != covers($1) { return covers($0) }
      return $0.start == $1.start ? $0.title < $1.title : $0.start < $1.start
    }
  }

  /// What a day of a month names: the work, with a shift's own journeys folded into it.
  static func work(_ entries: [PlanEntry]) -> [PlanEntry] {
    let on = Set(entries.map(\.id))
    return entries.filter { !on.contains($0.event?["shiftId"].text ?? "") }
  }

  /// What takes the person's time. A due date does not, nor what is marked free or not yet published.
  static func takesTime(_ entry: PlanEntry) -> Bool {
    entry.kind != "due" && !entry.free && !entry.draft && !(entry.allDay && entry.kind != "off" && !entry.away)
  }

  private static func left(of ranges: [Range<Date>], beside entries: [PlanEntry]) -> [Range<Date>] {
    entries.filter(takesTime).reduce(ranges) { left, entry in
      left.flatMap { ClientsCalendarClock.subtract(entry.start..<max(entry.start, entry.end), from: $0) }
    }
  }

  static func minutes(_ ranges: [Range<Date>]) -> Int {
    Int(ranges.reduce(0) { $0 + $1.upperBound.timeIntervalSince($1.lowerBound) } / 60)
  }

  /// Minutes of the day's working hours still free; nil for somebody with no hours, or on a day they do not work.
  static func freeMinutes(_ entries: [PlanEntry], hours: ChatValue, on day: Date, now: Date) -> Int? {
    let working = ClientsCalendarClock.working(hours, within: ClientsCalendarClock.dayRange(day))
    guard !working.isEmpty else { return nil }
    let ahead = now > day ? working.flatMap { ClientsCalendarClock.subtract(day..<now, from: $0) } : working
    return minutes(left(of: ahead, beside: entries))
  }

  /// The first stretch of the person's working time that holds `minutes`. With no hours set, the day is nine to five.
  static func nextGap(
    _ entries: [PlanEntry], hours: ChatValue, from: Date, days: Int, minutes: Int
  ) -> Range<Date>? {
    let first = ClientsCalendarClock.local.startOfDay(for: from)
    for offset in 0..<days {
      let day = ClientsCalendarClock.add(offset, to: first)
      let working: [Range<Date>]
      if hours != .null {
        working = ClientsCalendarClock.working(hours, within: ClientsCalendarClock.dayRange(day))
      } else {
        let weekend = ClientsCalendarClock.local.isDateInWeekend(day)
        working = weekend ? [] : [ClientsCalendarClock.hour(9, of: day)..<ClientsCalendarClock.hour(17, of: day)]
      }
      for gap in left(of: working, beside: entries).sorted(by: { $0.lowerBound < $1.lowerBound }) {
        let quarter = max(gap.lowerBound, from).timeIntervalSince1970 / 900
        let start = Date(timeIntervalSince1970: quarter.rounded(.up) * 900)
        let end = start.addingTimeInterval(Double(minutes * 60))
        if end <= gap.upperBound { return start..<end }
      }
    }
    return nil
  }

  private static let closedTickets: Set = ["done", "failed", "cancelled"]

  /// The day a ticket is due, at its local midnight: it is kept as that day's midnight in UTC.
  static func dueDay(_ due: String) -> Date? { ClientsCalendarClock.date(String(due.prefix(10))) }

  /// The reader's open tickets with no time set aside from now on: late, then due within the week, then the rest.
  static func ticketsToPlan(_ tickets: [ChatValue], planned: [ChatValue], now: Date) -> [String: [ChatValue]] {
    let kept = Set(planned.filter {
      !$0["draft"].yes && (ClientsCalendarClock.date($0["end"].text) ?? .distantPast) > now
    }.map { $0["task"].id })
    let today = ClientsCalendarClock.local.startOfDay(for: now)
    let until = ClientsCalendarClock.add(7, to: today)
    func due(_ ticket: ChatValue) -> Date { dueDay(ticket["dueDate"].text) ?? .distantFuture }
    let open = tickets.filter {
      $0["archivedAt"] == .null && !closedTickets.contains($0["status"].text) && !kept.contains($0.id)
    }
    return Dictionary(grouping: open.sorted { due($0) < due($1) }) { ticket in
      due(ticket) >= until ? "later" : due(ticket) < today ? "late" : "due"
    }
  }
}
