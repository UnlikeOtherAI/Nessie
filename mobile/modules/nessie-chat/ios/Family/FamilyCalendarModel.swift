import Foundation

/// One thing on the family's week (`admin/src/family/calendar/week.ts`).
struct FamilyWeekEntry: Identifiable, Equatable {
  /// `event`: on a person's connected calendar. `entry`: on a calendar kept in Nessie, which the
  /// family adds to and changes here. `item`: a dated to-do.
  enum Kind { case event, entry, item }

  let id: String
  let kind: Kind
  /// The one person it belongs to; nil when it is for several people or the whole family.
  let userID: String?
  /// Everyone it is for, when that is more than one person and not the whole family.
  let people: [String]
  let allDay: Bool
  /// Instants for a timed entry; the day's own bounds for an all-day one.
  let start: Date
  let end: Date
  /// Nil for a busy block: the reader may know only the time.
  let title: String?
  let location: String
  let done: Bool
  /// The entry as its calendar holds it, for opening and changing it.
  let calendar: ChatValue
  let event: ChatValue
  /// Overlaps another timed entry of a person it is for.
  var clash = false

  /// Whether pressing it shows more than its row already says.
  var opens: Bool { kind == .entry || (kind == .event && title != nil) }
  /// A busy block: its owner shows the family only that they are busy.
  var isBusy: Bool { kind == .event && title == nil }
  /// The people it names; none when it is the whole family's.
  var named: [String] { userID.map { [$0] } ?? people }

  /// Whether it is for this person: theirs alone, one of several, or the whole family's.
  func isFor(_ person: String) -> Bool {
    userID == person || (userID == nil && (people.isEmpty || people.contains(person)))
  }
}

/// Two timed entries at once for the same person. A to-do and a whole day never clash.
struct FamilyClash: Identifiable, Equatable {
  let userID: String
  let first: FamilyWeekEntry
  let second: FamilyWeekEntry
  let start: Date
  let end: Date
  var id: String { userID + ":" + first.id + ":" + second.id }
}

struct FamilyWeekDay: Identifiable, Equatable {
  let date: Date
  let entries: [FamilyWeekEntry]
  var id: String { FamilyDay.key(date) }

  /// One person's day: what is theirs, what they share, and the whole family's. Nil is everyone's.
  func shown(for person: String?) -> FamilyWeekDay {
    guard let person else { return self }
    return FamilyWeekDay(date: date, entries: entries.filter { $0.isFor(person) })
  }
}

/// The days as the list draws them: a day with something stands alone, and so does one that is
/// always open (today and tomorrow, so an empty one still says so). A run of later days with
/// nothing on is one quiet line.
enum FamilyDayGroup: Identifiable {
  case day(FamilyWeekDay)
  case quiet([FamilyWeekDay])

  var id: String {
    switch self {
    case .day(let day): return day.id
    case .quiet(let days): return "quiet:" + (days.first?.id ?? "")
    }
  }

  /// Whether a day (`YYYY-MM-DD`) is drawn in this group.
  func holds(_ day: String) -> Bool {
    switch self {
    case .day(let own): return own.id == day
    case .quiet(let days): return days.contains { $0.id == day }
    }
  }
}

/// The part of the day an instant falls in, as a young child is told it: a sun or a moon.
enum FamilyDayPart {
  case morning, afternoon, evening, night

  init(_ date: Date) {
    switch FamilyDay.calendar.component(.hour, from: date) {
    case 5..<12: self = .morning
    case 12..<17: self = .afternoon
    case 17..<20: self = .evening
    default: self = .night
    }
  }

  var isDaylight: Bool { self == .morning || self == .afternoon }

  var words: String {
    switch self {
    case .morning: return familyText("calendar.young.part.morning")
    case .afternoon: return familyText("calendar.young.part.afternoon")
    case .evening: return familyText("calendar.young.part.evening")
    case .night: return familyText("calendar.young.part.night")
    }
  }
}

/// One card of a young child's day.
struct FamilyYoungMoment: Identifiable, Equatable {
  enum When { case allDay, now, next, later }
  let entry: FamilyWeekEntry
  let when: When
  var id: String { entry.id }
}

/// The family's days laid out for drawing: which entries fall on which local day, which of a
/// person's timed entries overlap, and what the days on screen do and do not cover.
enum FamilyWeek {
  private static let dayLength: TimeInterval = 24 * 60 * 60

  /// The local midnight of an all-day event's date (`YYYY-MM-DD…`).
  private static func localDate(_ value: String) -> Date? { FamilyDay.date(of: String(value.prefix(10))) }

  private static func eventEntries(_ person: ChatValue) -> [FamilyWeekEntry] {
    person["events"].items.compactMap { event in
      let allDay = event["allDay"].yes
      guard let start = allDay ? localDate(event["start"].text) : FamilyDay.instant(event["start"].text),
        let rawEnd = allDay ? localDate(event["end"].text) : FamilyDay.instant(event["end"].text)
      else { return nil }
      let title: String? = { if case .string(let text) = event["title"] { return text } else { return nil } }()
      return FamilyWeekEntry(
        id: person["userId"].text + ":" + event.id, kind: .event, userID: person["userId"].text, people: [],
        allDay: allDay, start: start, end: rawEnd > start ? rawEnd : start.addingTimeInterval(allDay ? dayLength : 0),
        title: title, location: event["location"].text, done: false, calendar: .null, event: .null)
    }
  }

  /// A person's own calendar is theirs; the family's names the people an entry is for, or everyone.
  private static func calendarEntries(
    _ calendar: ChatValue, viewer: String?, members: Set<String>
  ) -> [FamilyWeekEntry] {
    calendar["events"].items.compactMap { event in
      guard let start = FamilyDay.instant(event["start"].text), let rawEnd = FamilyDay.instant(event["end"].text)
      else { return nil }
      let allDay = event["allDay"].yes
      let people: [String]
      if calendar["kind"].text == "person" {
        people = calendar["mine"].yes ? [viewer].compactMap { $0 } : []
      } else {
        people = event["everyone"].yes ? [] : event["attendees"].items.map(\.text).filter(members.contains)
      }
      return FamilyWeekEntry(
        id: "entry:" + event.id, kind: .entry, userID: people.count == 1 ? people[0] : nil,
        people: people.count > 1 ? people : [], allDay: allDay, start: start,
        end: rawEnd > start ? rawEnd : start.addingTimeInterval(allDay ? dayLength : 0),
        title: event["title"].text, location: event["location"].text, done: false, calendar: calendar, event: event)
    }
  }

  /// A dated item is a point in time; at local midnight it is a day's item rather than an
  /// appointment at 00:00, which is how the family adds one without a time.
  private static func itemEntry(_ item: ChatValue, members: Set<String>) -> FamilyWeekEntry? {
    guard let due = FamilyDay.instant(item["due"].text) else { return nil }
    let allDay = FamilyDay.isMidnight(due)
    let dayStart = FamilyDay.startOfDay(due)
    let assignee = item["assigneeUserId"].text
    return FamilyWeekEntry(
      id: "item:" + item.id, kind: .item, userID: members.contains(assignee) ? assignee : nil, people: [],
      allDay: allDay, start: allDay ? dayStart : due, end: allDay ? dayStart.addingTimeInterval(dayLength) : due,
      title: item["title"].text, location: "", done: item["done"].yes, calendar: .null, event: .null)
  }

  private static func touches(_ entry: FamilyWeekEntry, _ dayStart: Date) -> Bool {
    let dayEnd = FamilyDay.adding(days: 1, to: dayStart)
    // A point-in-time item belongs to the day it is due on.
    if entry.start == entry.end { return entry.start >= dayStart && entry.start < dayEnd }
    return entry.start < dayEnd && entry.end > dayStart
  }

  /// Every pair of timed entries that overlap for a person both name, earliest first. An entry
  /// for the whole family names nobody, so it never clashes: it would mark every evening the
  /// family spends together.
  static func clashes(_ entries: [FamilyWeekEntry]) -> [FamilyClash] {
    let timed = entries.filter { $0.kind != .item && !$0.allDay && !$0.named.isEmpty }
    var found: [FamilyClash] = []
    for (offset, first) in timed.enumerated() {
      for second in timed.dropFirst(offset + 1) where first.start < second.end && second.start < first.end {
        for person in first.named where second.named.contains(person) {
          found.append(FamilyClash(
            userID: person, first: first, second: second, start: max(first.start, second.start),
            end: min(first.end, second.end)))
        }
      }
    }
    return found.sorted { $0.start < $1.start }
  }

  /// Everybody in the family, whoever's calendar was read: the roster, else the people read.
  static func roster(_ week: ChatValue) -> [ChatValue] {
    week["roster"].items.isEmpty ? week["people"].items : week["roster"].items
  }

  /// The first word of a name: a family calls its people by it.
  static func firstName(_ displayName: String) -> String {
    displayName.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? displayName
  }

  /// `count` days from `start`, each with what falls on it, whole days first and then by time.
  static func layout(_ week: ChatValue, start: Date, count: Int = 7) -> [FamilyWeekDay] {
    let members = week["roster"].items + week["people"].items
    let memberIDs = Set(members.map { $0["userId"].text })
    let viewer = members.first { $0["self"].yes }?["userId"].text
    var entries = week["people"].items.flatMap(eventEntries)
      + week["calendars"].items.flatMap { calendarEntries($0, viewer: viewer, members: memberIDs) }
      + week["items"].items.compactMap { itemEntry($0, members: memberIDs) }
    let clashing = Set(clashes(entries).flatMap { [$0.first.id, $0.second.id] })
    for index in entries.indices where clashing.contains(entries[index].id) { entries[index].clash = true }
    return (0..<count).map { offset in
      let date = FamilyDay.adding(days: offset, to: start)
      let day = entries.filter { touches($0, date) }.sorted {
        $0.allDay != $1.allDay ? $0.allDay : $0.start < $1.start
      }
      return FamilyWeekDay(date: date, entries: day)
    }
  }

  static func groups(_ days: [FamilyWeekDay], alwaysOpen: Set<String>) -> [FamilyDayGroup] {
    var groups: [FamilyDayGroup] = []
    for day in days {
      if !day.entries.isEmpty || alwaysOpen.contains(day.id) {
        groups.append(.day(day))
      } else if case .quiet(let run) = groups.last {
        groups[groups.count - 1] = .quiet(run + [day])
      } else {
        groups.append(.quiet([day]))
      }
    }
    return groups
  }

  /// What the days on screen cover besides the family's own calendar: the people whose connected
  /// calendar is drawn, and those whose calendar could not be read. A quiet week is then never
  /// mistaken for everybody's whole week.
  static func coverage(_ week: ChatValue) -> (connected: [ChatValue], failing: [ChatValue]) {
    let people = week["people"].items
    return (
      people.filter { $0["calendar"].text == "connected" }, people.filter { $0["calendar"].text == "unavailable" })
  }

  /// The first of the seven days to show so that `day` is among them; unchanged when it already is.
  static func rangeStart(_ start: Date, showing day: Date) -> Date {
    day >= start && day < FamilyDay.adding(days: 7, to: start) ? start : day
  }

  /// A young child's day, in order: what lasts the whole day, what is on now, what is next and
  /// what comes later. What is over is left out, and so is a to-do, which Home lists as a job.
  static func youngMoments(_ entries: [FamilyWeekEntry], now: Date) -> [FamilyYoungMoment] {
    var moments: [FamilyYoungMoment] = []
    var nextGiven = false
    for entry in entries where entry.kind != .item {
      if entry.allDay {
        moments.append(FamilyYoungMoment(entry: entry, when: .allDay))
      } else if entry.end > now {
        let when: FamilyYoungMoment.When = entry.start <= now ? .now : nextGiven ? .later : .next
        if when == .next { nextGiven = true }
        moments.append(FamilyYoungMoment(entry: entry, when: when))
      }
    }
    return moments
  }

  /// The calendar the family adds to: the team's oldest calendar kept in Nessie that the reader
  /// may change. Nil until the family has one; the first entry anybody adds makes it.
  static func familyCalendar(_ week: ChatValue) -> ChatValue? {
    week["calendars"].items.first { $0["kind"].text == "team" && $0["canChange"].yes }
  }
}
