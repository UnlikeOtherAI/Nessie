import Foundation

/// The days on screen, for how much of the calendar the reader looks at. The rules are the web's
/// (`calendar-address.ts`) and Android's (`CalendarPlanDays.kt`). No screen, so they are tested without one.
struct PlanRange: Equatable {
  static let views = ["day", "week", "month", "list"]
  /// How many days a list runs for.
  static let listDays = 28
  let view: String
  let shown: Date

  init(_ query: [String: String], usual: String = "day") {
    view = Self.views.first { $0 == query["view"] } ?? usual
    shown = ClientsCalendarClock.local.startOfDay(
      for: query["day"].flatMap(ClientsCalendarClock.date) ?? Date())
  }

  var first: Date {
    switch view {
    case "week": return ClientsCalendarClock.monday(of: shown)
    case "month":
      let calendar = ClientsCalendarClock.local
      return calendar.date(from: calendar.dateComponents([.year, .month], from: shown)) ?? shown
    default: return shown
    }
  }
  var end: Date {
    switch view {
    case "week": return ClientsCalendarClock.add(7, to: first)
    case "month": return ClientsCalendarClock.local.date(byAdding: .month, value: 1, to: first) ?? first
    case "list": return ClientsCalendarClock.add(Self.listDays, to: first)
    default: return ClientsCalendarClock.add(1, to: first)
    }
  }
  var span: Range<Date> { first..<end }
  var days: [Date] { Self.days(span) }

  /// The whole weeks one day is chosen from: its own beside a day, all the month reaches into beside a month.
  var weeks: [Date] {
    let last = ClientsCalendarClock.monday(of: ClientsCalendarClock.add(-1, to: end))
    return Self.days(ClientsCalendarClock.monday(of: first)..<ClientsCalendarClock.add(7, to: last))
  }
  var isChosen: Bool { view == "day" || view == "month" }
  /// What a page reads: every day it says something of.
  var read: Range<Date> { isChosen ? weeks[0]..<ClientsCalendarClock.add(1, to: weeks[weeks.count - 1]) : span }

  /// The day shown `steps` on: the next month's same day, or its last when that month is shorter.
  func move(_ steps: Int) -> Date {
    switch view {
    case "week": return ClientsCalendarClock.add(7 * steps, to: shown)
    case "month": return ClientsCalendarClock.local.date(byAdding: .month, value: steps, to: shown) ?? shown
    case "list": return ClientsCalendarClock.add(Self.listDays * steps, to: shown)
    default: return ClientsCalendarClock.add(steps, to: shown)
    }
  }

  /// Whether the reader looks at today already. A list says so only when it starts today.
  func showsToday(_ now: Date) -> Bool {
    view == "list" ? ClientsCalendarClock.local.isDate(shown, inSameDayAs: now) : span.contains(now)
  }

  /// The day something new starts on: the chosen one, else today while it is on screen.
  func newDay(_ now: Date) -> Date {
    if isChosen { return shown }
    return span.contains(now) ? ClientsCalendarClock.local.startOfDay(for: now) : first
  }

  private static func days(_ range: Range<Date>) -> [Date] {
    let count = ClientsCalendarClock.local.dateComponents([.day], from: range.lowerBound, to: range.upperBound).day ?? 1
    return (0..<max(1, count)).map { ClientsCalendarClock.add($0, to: range.lowerBound) }
  }
}

/// Days beside each other on one line, each drawn as the hours worth drawing: what is planned with an hour around
/// it, and never less than a working day (`hoursShown` on the web).
struct PlanAxis {
  let days: [Date]
  let from: Int
  let until: Int

  init(_ days: [Date], timed: [Range<Date>]) {
    var from = 8
    var until = 17
    for day in days {
      let whole = ClientsCalendarClock.dayRange(day)
      for span in timed where span.overlaps(whole) {
        from = min(from, span.lowerBound < day ? 0 : Self.clock(span.lowerBound).hour)
        let end = Self.clock(span.upperBound)
        until = max(until, span.upperBound >= whole.upperBound ? 24 : end.hour + (end.minute > 0 ? 1 : 0))
      }
    }
    self.init(days: days, from: max(0, from - 1), until: min(24, until + 1))
  }

  private init(days: [Date], from: Int, until: Int) {
    self.days = days
    self.from = from
    self.until = until
  }

  /// One of its days alone, as the same hours.
  func only(_ day: Date) -> PlanAxis { PlanAxis(days: [day], from: from, until: until) }

  /// Where an instant stands on the line, from 0 to 1. A time outside the hours drawn stands at their edge.
  func at(_ date: Date) -> Double {
    guard let index = days.lastIndex(where: { $0 <= date }) else { return 0 }
    let drawn = hours(of: days[index])
    let length = drawn.upperBound.timeIntervalSince(drawn.lowerBound)
    let within = length > 0 ? date.timeIntervalSince(drawn.lowerBound) / length : 0
    return (Double(index) + min(max(within, 0), 1)) / Double(days.count)
  }

  /// The days something is on, each taken whole: a week as a board of days, whatever the hour.
  func cells(_ start: Date, _ end: Date) -> (from: Double, until: Double) {
    let first = days.lastIndex { $0 <= start } ?? 0
    let last = max(first, days.lastIndex { $0 < end } ?? 0)
    return (Double(first) / Double(days.count), Double(last + 1) / Double(days.count))
  }

  func holds(_ date: Date) -> Bool { days.contains { hours(of: $0).contains(date) } }

  /// What there is to name along the line: the days, or for a single one its hours.
  var marks: [Date] {
    guard days.count == 1, let day = days.first else { return days }
    let every = until - from > 15 ? 6 : 3
    return (from..<until).filter { $0 % every == 0 }.map { ClientsCalendarClock.hour($0, of: day) }
  }

  private func hours(of day: Date) -> Range<Date> {
    ClientsCalendarClock.hour(from, of: day)
      ..< (until == 24 ? ClientsCalendarClock.add(1, to: day) : ClientsCalendarClock.hour(until, of: day))
  }

  private static func clock(_ date: Date) -> (hour: Int, minute: Int) {
    let parts = ClientsCalendarClock.local.dateComponents([.hour, .minute], from: date)
    return (parts.hour ?? 0, parts.minute ?? 0)
  }
}
