import Foundation
import NessieUI

/// The words of Mine, Shifts and Set up. The web's `calendarPlan` namespace and this table are one text.
func planText(_ key: String, _ values: [String: String] = [:]) -> String {
  planFilled(localizedText(key, table: "CalendarPlan"), values)
}

/// A counted sentence, in the form the language has for that count.
func planCount(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
  planFilled(String(format: localizedText(key, table: "CalendarPlan"), locale: chatLocale(), Int64(count)), values)
}

private func planFilled(_ text: String, _ values: [String: String]) -> String {
  values.reduce(text) { $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value) }
}

/// What an event is called where only its name is told: a shift's journey is named after it, so it says which way.
func planTitle(_ event: ChatValue) -> String {
  let title = event["title"].text
  let leg = event["leg"].text
  return title.isEmpty || leg.isEmpty ? title : title + ", " + planText("travel." + leg)
}

/// The same on a block, which cuts a long name off at its end: which way comes first.
func planBlockTitle(_ entry: PlanEntry) -> String {
  let leg = entry.event?["leg"].text ?? ""
  return entry.title.isEmpty || leg.isEmpty ? entry.title : planText("travel." + leg) + ", " + entry.title
}

/// What a person is called on the calendar: "You" for the reader.
func planName(_ user: String, _ people: [ChatValue], reader: String) -> String {
  if !user.isEmpty, user == reader { return planText("you") }
  let person = people.first { $0["userId"].text == user } ?? .null
  if person["self"].yes { return planText("you") }
  let name = person["displayName"].text.trimmingCharacters(in: .whitespaces)
  return name.isEmpty ? planText("someone") : name
}

/// Names for a row: everybody, or as many as fit it, then how many more.
func planNames(_ event: ChatValue, _ people: [ChatValue], reader: String) -> String {
  if event["everyone"].yes { return planText("everyone") }
  let names = CalendarPlan.people(on: event).map { planName($0, people, reader: reader) }
  return names.count <= 3 ? names.joined(separator: ", ")
    : names.prefix(2).joined(separator: ", ") + " +" + String(names.count - 2)
}

func planCalendarName(_ calendar: ChatValue) -> String {
  if calendar["kind"].text == "person" { return planText("calendar.mine") }
  // The calendar for shifts is named by what it is until somebody names it.
  let name = calendar["name"].text
  return name.isEmpty && calendar["schedule"].yes ? planText("calendar.schedule") : name
}

/// The same calendar in the Team part, which says whose a person's own is in words of its own.
func calendarName(_ calendar: ChatValue) -> String {
  calendar["kind"].text == "person" ? calendarText("nessie.kind.person") : planCalendarName(calendar)
}

/// Dates, times and lengths as the calendar writes them, in the reader's language.
enum PlanClock {
  private static var plain: Date.FormatStyle { Date.FormatStyle(locale: chatLocale()) }

  static func time(_ date: Date) -> String {
    date.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: chatLocale()))
  }
  static func day(_ date: Date) -> String { date.formatted(plain.weekday(.abbreviated).day().month(.abbreviated)) }
  static func long(_ date: Date) -> String { date.formatted(plain.weekday(.wide).day().month(.wide)) }
  static func weekday(_ date: Date) -> String { date.formatted(plain.weekday(.abbreviated)) }
  static func month(_ date: Date) -> String { date.formatted(plain.month(.wide).year()) }
  static func stamp(_ date: Date) -> String {
    date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale()))
  }
  static func date(_ date: Date) -> String { date.formatted(plain.day().month(.abbreviated)) }
  static func week(_ first: Date) -> String { between(date(first), date(ClientsCalendarClock.add(6, to: first))) }
  /// What the days shown are called, beside a button that says the date itself.
  static func heading(_ range: PlanRange) -> String {
    switch range.view {
    case "day": return range.first.formatted(plain.weekday(.wide))
    case "month": return month(range.first)
    default: return between(date(range.first), date(ClientsCalendarClock.add(-1, to: range.end)))
    }
  }
  static func between(_ start: String, _ end: String) -> String { planText("between", ["start": start, "end": end]) }
  static func hours(_ start: Date, _ end: Date) -> String { between(time(start), time(end)) }
  /// The hours of a stretch inside one day, or that it takes the day whole.
  static func hours(_ range: Range<Date>, on day: Date) -> String {
    range == ClientsCalendarClock.dayRange(day) ? planText("allDay") : hours(range.lowerBound, range.upperBound)
  }
  /// Time off, which is kept in hours and mostly taken in days.
  static func away(_ start: Date, _ end: Date) -> String {
    let days = [start, end].allSatisfy { ClientsCalendarClock.local.startOfDay(for: $0) == $0 }
    return whole(start, end, allDay: days)
  }

  static func duration(_ minutes: Int) -> String {
    let hours = max(0, minutes) / 60
    let rest = max(0, minutes) % 60
    if hours == 0 { return planText("duration.minutes", ["minutes": String(rest)]) }
    if rest == 0 { return planText("duration.hours", ["hours": String(hours)]) }
    return planText("duration.both", ["hours": String(hours), "minutes": String(rest)])
  }

  /// When something is, whole: its day, and its hours or the days it covers.
  static func whole(_ start: Date, _ end: Date, allDay: Bool) -> String {
    let last = allDay ? ClientsCalendarClock.add(-1, to: end) : end
    let oneDay = ClientsCalendarClock.dayKey(last) <= ClientsCalendarClock.dayKey(start)
    if allDay { return oneDay ? planText("when.allDay", ["day": long(start)]) : between(day(start), day(last)) }
    if oneDay { return planText("when.timed", ["day": long(start), "start": time(start), "end": time(end)]) }
    return between(day(start) + " " + time(start), day(end) + " " + time(end))
  }

  static func whole(_ event: ChatValue) -> String {
    ClientsCalendarClock.range(event).map { whole($0.lowerBound, $0.upperBound, allDay: event["allDay"].yes) } ?? ""
  }

  /// What a row says of an entry on one day: the hours that are on it. With no day it says the day too.
  static func on(_ entry: PlanEntry, _ shown: Date?) -> String {
    let all = planText(entry.kind == "due" ? "kind.due" : "allDay")
    guard let shown else {
      if !entry.allDay { return day(entry.start) + ", " + hours(entry.start, entry.end) }
      return entry.end > ClientsCalendarClock.add(1, to: entry.start)
        ? between(day(entry.start), day(ClientsCalendarClock.add(-1, to: entry.end))) : day(entry.start) + ", " + all
    }
    if entry.allDay { return all }
    if entry.start < shown {
      let covered = entry.end >= ClientsCalendarClock.add(1, to: shown)
      return covered ? planText("allDay") : planText("until", ["time": time(entry.end)])
    }
    return hours(entry.start, entry.end)
  }
}

func planIcon(_ kind: String) -> NessieIconName {
  switch kind {
  case "shift": return .briefcase
  case "journey": return .arrowRightLeft
  case "block": return .clock
  case "due": return .ticket
  case "off": return .sun
  default: return .calendar
  }
}

func planTone(_ entry: PlanEntry) -> NessieTone {
  if entry.unanswered || entry.away { return .warning }
  if entry.draft || entry.free || entry.done { return .neutral }
  return entry.kind == "busy" ? .info : .accent
}

/// How a team's shift is drawn: what still needs people stands out, a draft steps back.
func shiftTone(_ entry: PlanEntry) -> NessieTone {
  if entry.event.map(CalendarPlan.openPlaces) ?? 0 > 0 || entry.away { return .warning }
  return entry.draft ? .neutral : .accent
}

/// The warnings that count from when the other event ends; the rest say when it starts.
private let afterTheOther: Set = ["rest", "late_journey"]

/// One warning about a plan, as a sentence. The server finds them; the words are the page's.
func planCheckSentence(
  _ check: ChatValue, people: [ChatValue], bookables: [ChatValue], events: [ChatValue], reader: String
) -> String {
  let other = events.first { !$0.id.isEmpty && $0.id == check["otherEventId"].text }
  let kind = check["kind"].text
  let at = other.flatMap { ClientsCalendarClock.date($0[afterTheOther.contains(kind) ? "end" : "start"].text) }
  var values = [
    "name": planName(check["userId"].text, people, reader: reader),
    "other": planText("check.somethingElse"),
    "thing": bookables.first { $0.id == check["bookableId"].text }?["name"].text ?? planText("check.something"),
    "time": PlanClock.duration(check["minutes"].count)
  ]
  if let other, let at {
    values["other"] = planText("check.other", ["title": other["title"].text, "time": PlanClock.time(at)])
  }
  return ["short", "seats"].contains(kind)
    ? planCount("check." + kind, check["count"].count, values) : planText("check." + kind, values)
}
