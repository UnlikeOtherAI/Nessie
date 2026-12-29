import Foundation

/// The plan as the event sheet reads it: the people, crews, places and vehicles to choose from. The reader's own
/// calendar and the shifts have a name of their own until they exist.
struct PlanAround {
  let schedule: ChatValue
  var calendars: [ChatValue] { schedule["calendars"].items }
  var own: String? { calendars.first { $0["mine"].yes }?.id }
  var shifts: String {
    schedule["scheduleCalendarId"].text.isEmpty ? "schedule" : schedule["scheduleCalendarId"].text
  }
  var canPlan: Bool { schedule["canPlan"].yes }
  var people: [ChatValue] { schedule["people"].items }
  var places: [ChatValue] { schedule["places"].items }
  var crews: [ChatValue] { schedule["crews"].items }
  var bookables: [ChatValue] { schedule["bookables"].items }

  /// A cached list can show existing accounts. Only a completed read can say there are none.
  static func accounts(in directory: ChatValue?, checking: Bool) -> [ChatValue]? {
    guard let directory, case .array(let accounts) = directory["accounts"] else { return nil }
    return checking && accounts.isEmpty ? nil : accounts
  }

  func personal(_ form: PlanForm) -> Bool { form.calendar == "mine" || form.calendar == own }

  /// The kinds a calendar can hold: a shift is work somebody is put on, so a person's own calendar has none.
  static func kinds(personal: Bool) -> [String] {
    personal ? ["block", "event", "journey"] : ["event", "shift", "journey"]
  }

  /// Another kind goes where that kind is kept: a shift with the shifts, time for oneself on one's own calendar.
  func with(kind: String, _ form: PlanForm) -> PlanForm {
    var next = form
    let mine = own ?? "mine"
    if kind == "block" {
      next.calendar = mine
    } else if personal(form), !Self.kinds(personal: true).contains(kind) {
      next.calendar = shifts
    } else if kind != "event", personal(form) {
      next.calendar = mine
    }
    next.kind = kind
    return next
  }

  func with(calendar: String, _ form: PlanForm) -> PlanForm {
    var next = form
    next.calendar = calendar
    if !Self.kinds(personal: calendar == "mine" || calendar == own).contains(form.kind) { next.kind = "event" }
    return next
  }

  /// A crew brings its people, who leads them, and what they take. The crew before it takes its own away.
  func with(crew id: String, _ form: PlanForm) -> PlanForm {
    func list(_ row: ChatValue?, _ key: String) -> [String] { row?[key].items.map(\.text) ?? [] }
    func people(_ row: ChatValue?) -> [String] {
      list(row, "members") + [row?["leadUserId"].text ?? ""].filter { !$0.isEmpty }
    }
    let before = crews.first { $0.id == form.crew }
    let kept = form.attendees.filter { !people(before).contains($0) }
    let taken = form.bookables.filter { !list(before, "bookableIds").contains($0) }
    var next = form
    guard let crew = crews.first(where: { $0.id == id }) else {
      next.crew = ""
      next.attendees = kept
      next.bookables = taken
      if !kept.contains(form.lead) { next.lead = "" }
      return next
    }
    next.crew = id
    next.everyone = false
    next.lead = crew["leadUserId"].text
    next.attendees = Self.once(people(crew) + kept)
    next.bookables = Self.once(taken + list(crew, "bookableIds"))
    return next
  }

  private static func once(_ values: [String]) -> [String] {
    var seen = Set<String>()
    return values.filter { seen.insert($0).inserted }
  }

  /// The way between two places takes what it last took, until somebody says otherwise.
  func with(place: String, location: String, _ way: PlanTravel, of form: PlanForm) -> PlanTravel {
    var next = way
    next.place = place
    next.location = location
    guard !place.isEmpty, !form.place.isEmpty else { return next }
    let ends: Set = [place, form.place]
    guard let known = schedule["travel"].items.first(where: {
      Set([$0["fromPlaceId"].text, $0["toPlaceId"].text]) == ends
    }) else { return next }
    next.minutes = PlanForm.number(known["minutes"])
    if known["distanceKm"] != .null { next.km = PlanForm.number(known["distanceKm"]) }
    return next
  }

  /// The way back is the way there, turned round, and a crew sets out from its own place.
  func turned(_ isOn: Bool, _ way: PlanTravel, other: PlanTravel, of form: PlanForm) -> PlanTravel {
    var next = way
    next.isOn = isOn
    guard isOn, way.place.isEmpty, way.location.isEmpty else { return next }
    if other.isOn { return other }
    let base = crews.first { $0.id == form.crew }?["placeId"].text ?? ""
    return with(place: base, location: "", next, of: form)
  }
}

/// What is sent. The wire's value is kept as a `ChatValue`, so two of them can be compared.
extension PlanForm {
  private static func decimal(_ text: String) -> Double? {
    Double(text.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: "."))
  }
  private static func whole(_ text: String) -> Int? { decimal(text).flatMap { Int(exactly: $0.rounded()) } }
  private static func named(_ text: String) -> ChatValue {
    let said = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return said.isEmpty ? .null : .string(said)
  }
  private static func count(_ text: String, _ asked: Bool = true) -> ChatValue {
    asked ? whole(text).map { .number(Double($0)) } ?? .null : .null
  }
  private static func distance(_ text: String, _ asked: Bool = true) -> ChatValue {
    asked ? decimal(text).map { .number($0) } ?? .null : .null
  }
  private static func list(_ values: [String]) -> ChatValue { .array(values.map { .string($0) }) }

  private static func body(_ way: PlanTravel) -> ChatValue {
    guard way.isOn else { return .null }
    return .object([
      "minutes": .number(Double(whole(way.minutes) ?? 0)), "fromPlaceId": named(way.place),
      "fromLocation": way.place.isEmpty ? named(way.location) : .null, "driverUserId": named(way.driver),
      "distanceKm": distance(way.km)
    ])
  }

  private var repeatBody: ChatValue {
    if repeats.every == "never" { return .null }
    var body: [String: ChatValue] = [
      "every": .string(repeats.every), "until": .string(ClientsCalendarClock.dayKey(repeats.until))
    ]
    if repeats.every == "rota" {
      body["on"] = .number(Double(Self.whole(repeats.on) ?? 0))
      body["off"] = .number(Double(Self.whole(repeats.off) ?? 0))
    } else {
      body["interval"] = .number(Double(Self.whole(repeats.interval) ?? 1))
    }
    if repeats.every == "week" { body["days"] = Self.list(ClientsCalendarClock.weekdays.filter(repeats.days.contains)) }
    return .object(body)
  }

  private var repeatIsSound: Bool {
    if repeats.every == "never" { return true }
    let first = ClientsCalendarClock.local.startOfDay(for: start)
    let last = ClientsCalendarClock.local.startOfDay(for: repeats.until)
    guard last > first, last <= ClientsCalendarClock.add(366, to: first) else { return false }
    func within(_ text: String, _ most: Int) -> Bool { Self.whole(text).map { (1...most).contains($0) } ?? false }
    switch repeats.every {
    case "rota": return within(repeats.on, 31) && within(repeats.off, 31)
    case "week": return within(repeats.interval, 12) && !repeats.days.isEmpty
    case "day": return within(repeats.interval, 30)
    default: return within(repeats.interval, 12)
    }
  }

  /// What has to be put right before it can be saved, as the word the page has for it.
  func problem(personal: Bool) -> String? {
    let fields = PlanFields(kind: kind, personal: personal)
    if title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { return "title" }
    if until <= from { return "time" }
    if !repeatIsSound { return "repeat" }
    let ways = fields.travel ? [there, back].filter(\.isOn) : []
    if ways.contains(where: { !(1...1440).contains(Self.whole($0.minutes) ?? 0) }) { return "travel" }
    let numbers = (fields.headcount ? [headcount, breakMinutes] : []) + (fields.from ? [km] : [])
    let wrong = numbers.contains { !$0.trimmingCharacters(in: .whitespaces).isEmpty && Self.decimal($0) == nil }
    return wrong ? "other" : nil
  }

  /// Everything the form says, as a new event.
  func body(personal: Bool, draft: Bool) -> [String: ChatValue] {
    let fields = PlanFields(kind: kind, personal: personal)
    var body: [String: ChatValue] = [
      "kind": .string(kind), "title": .string(title.trimmingCharacters(in: .whitespacesAndNewlines)),
      "start": .string(from.ISO8601Format()), "end": .string(until.ISO8601Format()), "allDay": .flag(allDay),
      "location": .string(place.isEmpty ? location.trimmingCharacters(in: .whitespaces) : ""),
      "placeId": Self.named(place), "notes": .string(notes.trimmingCharacters(in: .whitespacesAndNewlines)),
      "away": .flag(fields.away && away), "everyone": .flag(fields.people && everyone),
      "attendees": Self.list(fields.people && !everyone ? attendees : []),
      "crewId": fields.crew ? Self.named(crew) : .null, "leadUserId": fields.lead == nil ? .null : Self.named(lead),
      "headcount": Self.count(headcount, fields.headcount), "breakMinutes": Self.count(breakMinutes, fields.headcount),
      "projectId": Self.named(project), "taskId": Self.named(ticket?.id ?? ""), "client": customer?.value ?? .null,
      "fromPlaceId": fields.from ? Self.named(fromPlace) : .null,
      "fromLocation": fields.from && fromPlace.isEmpty ? Self.named(fromLocation) : .null,
      "distanceKm": Self.distance(km, fields.from), "bookableIds": Self.list(fields.bookables ? bookables : []),
      "repeat": repeatBody
    ]
    if fields.travel { body["travel"] = .object(["there": Self.body(there), "back": Self.body(back)]) }
    if draft, !personal { body["draft"] = .flag(true) }
    return body
  }

  /// How long ahead the plan is ever read at once (`TEAM_CALENDAR_MAX_RANGE_DAYS`).
  private static let mostDays = 42

  /// The work as it stands, for what it would run into; nil while there is nothing to ask about.
  func trying(_ event: ChatValue?, personal: Bool) -> [String: ChatValue]? {
    guard !personal, ["shift", "journey"].contains(kind), until > from,
      until <= ClientsCalendarClock.add(Self.mostDays, to: from) else { return nil }
    let asked: Set = ["kind", "start", "end", "allDay", "everyone", "attendees", "placeId", "bookableIds"]
    var trying = body(personal: personal, draft: false).filter { asked.contains($0.key) }
    if let id = event?.id, !id.isEmpty { trying["eventId"] = .string(id) }
    return trying
  }

  /// Only what differs from the event as it was opened, so two people changing different things both keep theirs.
  func patch(from before: PlanForm, personal: Bool, scope: String, publish: Bool) -> [String: ChatValue] {
    let next = body(personal: personal, draft: false)
    let old = before.body(personal: personal, draft: false)
    var patch = next.filter { old[$0.key] != $0.value }
    // A start and an end go together: one of them alone would move or stretch the event.
    if patch["start"] != nil || patch["end"] != nil {
      patch["start"] = next["start"]
      patch["end"] = next["end"]
    }
    if calendar != before.calendar { patch["calendarId"] = .string(calendar) }
    if publish { patch["draft"] = .flag(false) }
    if !patch.isEmpty { patch["scope"] = .string(scope) }
    return patch
  }
}
