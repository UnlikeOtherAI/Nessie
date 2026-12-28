import Foundation

struct PlanTravel: Equatable {
  var isOn = false
  var minutes = "30"
  var place = ""
  var location = ""
  var driver = ""
  var km = ""
}

struct PlanRepeat: Equatable {
  var every = "never"
  var interval = "1"
  var days: [String]
  var on = "4"
  var off = "4"
  /// The last day it may start on.
  var until: Date
}

struct PlanTicket: Equatable {
  let id: String
  let title: String
}

struct PlanCustomer: Hashable {
  let provider: String
  let team: String
  let object: String
  let record: String

  init(provider: String, team: String, object: String, record: String) {
    self.provider = provider
    self.team = team
    self.object = object
    self.record = record
  }

  init?(_ value: ChatValue) {
    guard !value["recordId"].text.isEmpty else { return nil }
    self.init(
      provider: value["provider"].text, team: value["teamId"].text, object: value["objectId"].text,
      record: value["recordId"].text)
  }

  var value: ChatValue {
    .object(["provider": .string(provider), "teamId": .string(team), "objectId": .string(object),
             "recordId": .string(record)])
  }
  /// The record as `calendar/linked` asks for it.
  var key: String { [provider, ClientsLink.segment(object), ClientsLink.segment(record)].joined(separator: ":") }
  var scope: RecordsScope { RecordsScope(kind: "objects", provider: provider, team: team, object: object) }
  var address: String { scope.detail(object, record) }
  var recordPath: String { scope.recordPath(record) }
}

struct PlanCustomerResults {
  struct Match: Identifiable {
    let id: PlanCustomer
    let name: String
  }

  let query: String
  var failed = false
  private(set) var hasDirectory = false
  var matches: [Match] = []

  mutating func include(_ page: ChatValue) {
    if !page["scopes"].items.isEmpty { hasDirectory = true }
    if page["scopes"].items.contains(where: { $0["status"].text != "ready" }) { failed = true }
    matches += page["records"].items.map { row in
      let id = PlanCustomer(
        provider: row["provider"].text, team: row["teamId"].text, object: row["objectId"].text, record: row.id)
      return Match(id: id, name: row["displayName"].text)
    }
  }
}

/// The event sheet's fields as values, and what saving them sends. The rules are the web's
/// (`event-form.ts`) and Android's (`CalendarEventForm.kt`): what each kind asks for, what a new crew
/// brings, and that a change sends only what differs. No screen, so they are tested without one.
struct PlanForm: Equatable {
  var kind: String
  /// A calendar's id, or `mine` or `schedule`: the two that are made with their first event.
  var calendar: String
  var start: Date
  /// The end as its field shows it: an all-day event names its last day.
  var end: Date
  var allDay = false
  var title = ""
  var everyone = false
  var attendees: [String] = []
  var away = false
  var crew = ""
  var lead = ""
  var headcount = ""
  var breakMinutes = ""
  var project = ""
  var ticket: PlanTicket?
  var customer: PlanCustomer?
  var place = ""
  var location = ""
  var fromPlace = ""
  var fromLocation = ""
  var km = ""
  var bookables: [String] = []
  var there = PlanTravel()
  var back = PlanTravel()
  var repeats: PlanRepeat
  var notes = ""

  init(kind: String, calendar: String, start: Date, end: Date) {
    self.kind = kind
    self.calendar = calendar
    self.start = start
    self.end = end
    repeats = PlanRepeat(days: [Self.weekday(start)], until: ClientsCalendarClock.add(28, to: start))
  }

  static func weekday(_ day: Date) -> String {
    ClientsCalendarClock.weekdays[(ClientsCalendarClock.local.component(.weekday, from: day) + 5) % 7]
  }

  /// When something planned with no day on screen starts: a shift tomorrow morning, else the next full hour.
  static func nextSpan(_ kind: String, now: Date) -> Range<Date> {
    if kind == "shift" {
      let day = ClientsCalendarClock.add(1, to: ClientsCalendarClock.local.startOfDay(for: now))
      return ClientsCalendarClock.hour(8, of: day)..<ClientsCalendarClock.hour(16, of: day)
    }
    let start = Date(timeIntervalSince1970: (now.timeIntervalSince1970 / 3600).rounded(.down) * 3600 + 3600)
    return start..<start.addingTimeInterval(3600)
  }

  var from: Date { allDay ? ClientsCalendarClock.local.startOfDay(for: start) : start }
  var until: Date {
    allDay ? ClientsCalendarClock.add(1, to: ClientsCalendarClock.local.startOfDay(for: end)) : end
  }

  /// A new start keeps the length: the end moves with it. A weekly repeat on the day it started on follows that day.
  mutating func move(to next: Date) {
    if repeats.days == [Self.weekday(start)] { repeats.days = [Self.weekday(next)] }
    if end >= start {
      let clock = ClientsCalendarClock.local
      // Whole days are counted as days: one of them is 23 or 25 hours long when the clocks change.
      let days = clock.dateComponents([.day], from: clock.startOfDay(for: start), to: clock.startOfDay(for: end)).day
      end = allDay
        ? ClientsCalendarClock.add(days ?? 0, to: next) : next.addingTimeInterval(end.timeIntervalSince(start))
    }
    start = next
  }

  /// The form of an event that is there, with the journeys beside it.
  init?(detail: ChatValue) {
    let event = detail["event"]
    guard let range = ClientsCalendarClock.range(event) else { return nil }
    let allDay = event["allDay"].yes
    self.init(
      kind: event["kind"].text.isEmpty ? "event" : event["kind"].text, calendar: event["calendarId"].text,
      start: range.lowerBound, end: allDay ? ClientsCalendarClock.add(-1, to: range.upperBound) : range.upperBound)
    self.allDay = allDay
    title = event["title"].text
    everyone = event["everyone"].yes
    attendees = CalendarPlan.people(on: event)
    away = event["away"].yes
    crew = event["crew"].id
    lead = event["leadUserId"].text
    headcount = Self.number(event["headcount"])
    breakMinutes = Self.number(event["breakMinutes"])
    project = event["project"].id
    if !event["task"].id.isEmpty { ticket = PlanTicket(id: event["task"].id, title: event["task"]["title"].text) }
    customer = PlanCustomer(event["client"])
    place = event["place"].id
    location = event["location"].text
    fromPlace = event["fromPlace"].id
    fromLocation = event["fromLocation"].text
    km = Self.number(event["distanceKm"])
    bookables = event["bookables"].items.map(\.id)
    there = Self.travel(detail["journeys"].items.first { $0["leg"].text == "there" }, there: true)
    back = Self.travel(detail["journeys"].items.first { $0["leg"].text == "back" }, there: false)
    notes = event["notes"].text
    let kept = event["repeat"]
    guard kept != .null else { return }
    repeats.every = kept["every"].text
    if let until = ClientsCalendarClock.date(kept["until"].text) { repeats.until = until }
    if kept["interval"] != .null { repeats.interval = Self.number(kept["interval"]) }
    if !kept["days"].items.isEmpty { repeats.days = kept["days"].items.map(\.text) }
    if kept["on"] != .null { repeats.on = Self.number(kept["on"]) }
    if kept["off"] != .null { repeats.off = Self.number(kept["off"]) }
  }

  static func number(_ value: ChatValue) -> String {
    guard case .number(let number) = value else { return "" }
    return number == number.rounded() ? String(Int(number)) : String(number)
  }

  private static func travel(_ journey: ChatValue?, there: Bool) -> PlanTravel {
    guard let journey, let range = ClientsCalendarClock.range(journey) else { return PlanTravel() }
    return PlanTravel(
      isOn: true, minutes: String(CalendarPlan.minutes([range])),
      place: journey[there ? "fromPlace" : "place"].id, location: journey[there ? "fromLocation" : "location"].text,
      driver: journey["leadUserId"].text, km: number(journey["distanceKm"]))
  }
}

/// What the sheet asks for. A person's own calendar names nobody; travel to a shift is the shift's to say.
struct PlanFields {
  static let bookableKinds = ["vehicle", "equipment", "room"]

  let kind: String
  let personal: Bool
  var leg: String?

  var ofShift: Bool { leg != nil }
  var editableStart: Bool { leg != "back" }
  var editableEnd: Bool { leg != "there" }

  var people: Bool { !personal && !ofShift }
  var crew: Bool { people && kind != "block" }
  var lead: String? {
    if personal { return nil }
    return kind == "journey" ? "field.driver" : kind == "shift" && !ofShift ? "field.lead" : nil
  }
  var headcount: Bool { kind == "shift" }
  var away: Bool { kind == "event" && !personal }
  var links: Bool { !ofShift }
  var from: Bool { kind == "journey" }
  var bookables: Bool { !ofShift && kind != "block" }
  var travel: Bool { kind == "shift" }
  var repeats: Bool { !ofShift }
}
