import Foundation

func calendarText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "ClientsCalendar")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

/// Why the calendar refused, in the person's language: this app's own sentence, else one that says to try again.
/// The server's words are English and are never shown.
func calendarReason(_ error: Error, loading: Bool = false) -> String {
  if let failure = error as? ChatFailure, failure.status == nil { return failure.message }
  return loading ? L("Something went wrong") : calendarText("saveFailed")
}

func calendarPerson(_ person: ChatValue) -> String {
  if person["self"].yes { return calendarText("you") }
  return person.label.isEmpty ? calendarText("unknownUser") : person.label
}

/// A meeting needs the reader's own write access, even when their calendar is absent from the week.
enum CalendarMeetingAccess: Equatable {
  case checking, ready, setup(String), unavailable, failed

  static func refusal(_ reason: String) -> String? {
    ["not_connected", "needs_permission", "needs_reauthorization", "ambiguous"].contains(reason) ? reason : nil
  }

  init(_ answer: ChatValue) {
    guard case .object(let fields) = answer, let value = fields["refusal"] else {
      self = .failed
      return
    }
    if value == .null { self = .ready }
    else if value.text == "no_provider" { self = .unavailable }
    else if let reason = Self.refusal(value.text) { self = .setup(reason) }
    else { self = .failed }
  }
}

enum ClientsCalendarClock {
  static var local: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .current
    return calendar
  }
  static let weekdays = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
  static func add(_ days: Int, to day: Date) -> Date {
    local.date(byAdding: .day, value: days, to: day) ?? day
  }
  static func dayKey(_ date: Date) -> String {
    let parts = local.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", parts.year!, parts.month!, parts.day!)
  }
  static func date(_ text: String) -> Date? {
    if text.count == 10 {
      let parts = text.split(separator: "-").compactMap { Int($0) }
      guard parts.count == 3,
        let result = local.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2])),
        dayKey(result) == text else { return nil }
      return result
    }
    return (try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(text))
      ?? (try? Date.ISO8601FormatStyle().parse(text))
  }
  static func range(_ value: ChatValue) -> Range<Date>? {
    guard let start = date(value["start"].text), let end = date(value["end"].text),
      end > start else { return nil }
    return value["allDay"].yes ? ownDays(start..<end) : start..<end
  }
  /// Whole days are kept as their author's: from their midnight to a later one. Somebody in another zone reads them as
  /// the same days of their own, so a holiday from Monday to Tuesday says so in Prague and in London.
  static func ownDays(_ days: Range<Date>) -> Range<Date> {
    func nearestMidnight(_ at: Date) -> Date { local.startOfDay(for: at.addingTimeInterval(12 * 3600)) }
    let start = nearestMidnight(days.lowerBound)
    let end = nearestMidnight(days.upperBound)
    return start < end ? start..<end : days
  }
  static func roundedNow(_ seconds: Double) -> Date {
    Date(timeIntervalSince1970: ceil(Date().timeIntervalSince1970 / seconds) * seconds)
  }
  static func dayRange(_ day: Date) -> Range<Date> {
    day..<add(1, to: day)
  }
  static func hour(_ hour: Int, of day: Date) -> Date {
    local.date(bySettingHour: hour, minute: 0, second: 0, of: day) ?? day
  }
  static func monday(of day: Date) -> Date {
    let start = local.startOfDay(for: day)
    return add(-((local.component(.weekday, from: start) + 5) % 7), to: start)
  }
  /// What is left of a stretch once something is on it.
  static func subtract(_ block: Range<Date>, from slot: Range<Date>) -> [Range<Date>] {
    guard slot.overlaps(block) else { return [slot] }
    var left: [Range<Date>] = []
    if block.lowerBound > slot.lowerBound { left.append(slot.lowerBound..<block.lowerBound) }
    if block.upperBound < slot.upperBound { left.append(block.upperBound..<slot.upperBound) }
    return left
  }

  /// Working intervals expressed in the worker's zone and clipped to the viewer's range.
  static func working(_ hours: ChatValue, within range: Range<Date>) -> [Range<Date>] {
    guard hours != .null, let zone = TimeZone(identifier: hours["timeZone"].text) else { return [] }
    var calendar = local
    calendar.timeZone = zone
    var day = calendar.startOfDay(for: range.lowerBound)
    var result: [Range<Date>] = []
    while day < range.upperBound {
      let key = weekdays[(calendar.component(.weekday, from: day) + 5) % 7]
      let hours = hours["days"][key]
      func instant(_ key: String) -> Date? {
        let parts = hours[key].text.split(separator: ":").compactMap { Int($0) }
        guard parts.count == 2 else { return nil }
        return calendar.date(bySettingHour: parts[0], minute: parts[1], second: 0, of: day)
      }
      if let start = instant("start"), let end = instant("end"),
        max(start, range.lowerBound) < min(end, range.upperBound) {
        result.append(max(start, range.lowerBound)..<min(end, range.upperBound))
      }
      guard let next = calendar.date(byAdding: .day, value: 1, to: day), next > day else { break }
      day = next
    }
    return result
  }

  static func free(_ people: [ChatValue], fallback: ChatValue, range: Range<Date>, minutes: Int) -> [Range<Date>] {
    let known = people.filter { $0["calendar"].text == "connected" }
    let start = max(roundedNow(900), range.lowerBound)
    guard !known.isEmpty, start < range.upperBound else { return [] }
    var slots = [start..<range.upperBound]
    for person in known {
      let hours = person["workingHours"] == .null ? fallback : person["workingHours"]
      if hours != .null {
        let intervals = working(hours, within: range)
        slots = slots.flatMap { slot in intervals.filter { $0.overlaps(slot) }.map { $0.clamped(to: slot) } }
      }
      let taken = person["timeOff"].items + person["events"].items.filter { !$0["free"].yes }
      for block in taken.compactMap(Self.range) {
        slots = slots.flatMap { subtract(block, from: $0) }
      }
    }
    return slots.filter { $0.upperBound.timeIntervalSince($0.lowerBound) >= Double(minutes * 60) }
  }

  static func status(_ person: ChatValue, now: Date) -> String? {
    let connected = person["calendar"].text == "connected"
    let events = connected ? person["events"].items : []
    let off = person["timeOff"].items
    func until(_ key: String, _ instant: Date) -> String {
      let today = local.isDate(instant, inSameDayAs: now)
      let style = Date.FormatStyle(date: today ? .omitted : .abbreviated, time: .shortened, locale: chatLocale())
      return calendarText(key, ["time": instant.formatted(style)])
    }
    func covering(_ blocks: [Range<Date>]) -> Date? {
      var end = now
      for block in blocks.sorted(by: { $0.lowerBound < $1.lowerBound }) {
        if block.lowerBound > end { break }
        end = max(end, block.upperBound)
      }
      return end > now ? end : nil
    }
    let away = (off + events.filter { $0["away"].yes }).compactMap(range)
    if let end = covering(away) { return until("now.awayUntil", end) }
    guard connected else { return nil }
    let busy = (off + events.filter { !$0["free"].yes }).compactMap(range)
    if let end = covering(busy) { return until("now.busyUntil", end) }
    let hours = person["workingHours"]
    let next = busy.map(\.lowerBound).filter { $0 > now }.min()
    if hours != .null {
      let upcoming = working(hours, within: now..<add(8, to: now))
      guard let first = upcoming.first else { return calendarText("notWorking") }
      if first.lowerBound > now { return until("now.notWorkingUntil", first.lowerBound) }
      return until("now.freeUntil", min(next ?? first.upperBound, first.upperBound))
    }
    if let next, local.isDate(next, inSameDayAs: now) { return until("now.freeUntil", next) }
    return calendarText("now.freeToday")
  }
}

struct ClientsCalendarAddress {
  let route: String
  private var items: [URLQueryItem] { URLComponents(string: route)?.queryItems ?? [] }
  subscript(_ name: String) -> String? { items.first { $0.name == name }?.value }
  var minutes: Int { [30, 120].contains(Int(self["length"] ?? "") ?? 0) ? Int(self["length"]!)! : 60 }
  var day: Date { ClientsCalendarClock.local.startOfDay(for: self["day"].flatMap(ClientsCalendarClock.date) ?? Date()) }
  static let views = ["day", "week", "month"]
  var plan: PlanRange {
    PlanRange(["view": Self.views.first { $0 == self["view"] } ?? "day", "day": ClientsCalendarClock.dayKey(day)])
  }
  /// A month says something of the days beside it too.
  var range: Range<Date> { plan.view == "month" ? plan.read : plan.span }
  var people: [String] {
    var seen = Set<String>()
    return (self["people"] ?? "").split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }
      .filter { UUID(uuidString: $0) != nil && seen.insert($0).inserted }
  }
  func changing(_ changes: [String: String?]) -> String {
    var next = URLComponents()
    next.path = "/calendar"
    let updated = items.filter { !changes.keys.contains($0.name) } + changes.sorted { $0.key < $1.key }.compactMap { key, value in
      value.map { URLQueryItem(name: key, value: $0) }
    }
    next.queryItems = updated.isEmpty ? nil : updated
    return next.string ?? "/calendar"
  }
  var request: String {
    var query = URLComponents()
    query.path = "/api/v1/comms/calendar/team-week"
    query.queryItems = [.init(name: "from", value: range.lowerBound.ISO8601Format()),
                        .init(name: "to", value: range.upperBound.ISO8601Format())]
    if !people.isEmpty { query.queryItems?.append(.init(name: "people", value: people.joined(separator: ","))) }
    return query.string!
  }
}
