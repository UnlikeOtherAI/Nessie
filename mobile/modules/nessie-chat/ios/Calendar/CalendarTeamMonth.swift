import Foundation

/// One of a person's days in the team's month: how much of it is taken, and whether they are away.
struct TeamMonthDay {
  enum Away { case whole, part }

  let day: Date
  /// They work on other days, by the hours they set.
  let off: Bool
  /// Away for all of the time they would work, or for some of it.
  let away: Away?
  /// Minutes taken, and how much of a working day that is, 0 to 1.
  let minutes: Int
  let taken: Double
  /// Something lasts the whole day, so its minutes say nothing.
  let allDay: Bool
  /// What it is, where its owner says.
  let titles: [String]
}

/// A month of the team, a day at a time. The rules are the web's (`month.ts`) and Android's
/// (`CalendarTeamMonth.kt`). No screen, so they are tested without one.
enum TeamMonth {
  /// The working day a share is measured against, for somebody who set no hours or does not work that day.
  private static let usualDay = 8 * 60

  static func days(_ person: ChatValue, _ days: [Date]) -> [TeamMonthDay] {
    let events = person["events"].items.compactMap { event in
      ClientsCalendarClock.range(event).map { (event: event, range: $0) }
    }.sorted { $0.range.lowerBound < $1.range.lowerBound }
    let away = events.filter { $0.event["away"].yes }.map(\.range)
      + person["timeOff"].items.compactMap(ClientsCalendarClock.range)
    let busy = events.filter { !$0.event["away"].yes && !$0.event["free"].yes }.map(\.range)
    let hours = person["workingHours"]
    return days.map { day in
      let whole = ClientsCalendarClock.dayRange(day)
      let working = hours == .null ? nil : ClientsCalendarClock.working(hours, within: whole)
      let worked = working.flatMap { $0.isEmpty ? nil : $0 }
      let left = without(busy, [whole])
      let minutes = CalendarPlan.minutes([whole]) - CalendarPlan.minutes(left)
      var titles: [String] = []
      for title in events.filter({ $0.range.overlaps(whole) }).map({ $0.event["title"].text })
      where !title.isEmpty && !titles.contains(title) { titles.append(title) }
      return TeamMonthDay(
        day: day, off: working?.isEmpty == true,
        away: !away.contains { $0.overlaps(whole) } ? nil : without(away, worked ?? [whole]).isEmpty ? .whole : .part,
        minutes: minutes, taken: share(minutes, of: worked.map(CalendarPlan.minutes)), allDay: left.isEmpty,
        titles: titles)
    }
  }

  /// How long everybody is free together on each day, as a share of a working day.
  static func free(_ slots: [Range<Date>], _ days: [Date]) -> [(day: Date, minutes: Int, taken: Double)] {
    days.map { day in
      let whole = ClientsCalendarClock.dayRange(day)
      let minutes = CalendarPlan.minutes(slots.filter { $0.overlaps(whole) }.map { $0.clamped(to: whole) })
      return (day, minutes, share(minutes, of: nil))
    }
  }

  /// What the month names on its days: who is away, and what the calendars kept in Nessie hold. An absence kept
  /// on one of those is also the time off of everybody it names, so it is named there and not again by the person.
  static func entries(
    people: [ChatValue], calendars: [ChatValue], now: Date, name: (ChatValue) -> String, untitled: String
  ) -> [PlanEntry] {
    let events = calendars.flatMap { $0["events"].items }
    let gone = events.filter { $0["away"].yes }
    let held = events.filter { $0["shiftId"].text.isEmpty }.compactMap { event -> PlanEntry? in
      guard let entry = CalendarPlan.entry(event, user: "", now: now) else { return nil }
      return entry.title.isEmpty ? PlanEntry(
        id: entry.id, kind: entry.kind, title: untitled, start: entry.start, end: entry.end, allDay: entry.allDay,
        away: entry.away, draft: entry.draft, event: event, address: entry.address) : entry
    }
    let absent = people.flatMap { person -> [PlanEntry] in
      let user = person["userId"].text
      let told = gone.filter { $0["everyone"].yes || CalendarPlan.people(on: $0).contains(user) }
      let away = (person["events"].items.filter { $0["away"].yes } + person["timeOff"].items).filter { stretch in
        !told.contains { $0["start"] == stretch["start"] && $0["end"] == stretch["end"] }
      }
      return away.enumerated().compactMap { index, stretch in
        ClientsCalendarClock.range(stretch).map {
          PlanEntry(
            id: "away:" + user + ":" + String(index), kind: "off", title: name(person),
            start: $0.lowerBound, end: $0.upperBound, allDay: true, away: true)
        }
      }
    }
    return absent + held
  }

  private static func without(_ blocks: [Range<Date>], _ ranges: [Range<Date>]) -> [Range<Date>] {
    blocks.reduce(ranges) { left, block in left.flatMap { ClientsCalendarClock.subtract(block, from: $0) } }
  }
  private static func share(_ minutes: Int, of worked: Int?) -> Double {
    min(1, Double(minutes) / Double(max(1, worked ?? usualDay)))
  }
}
