import Foundation

/// What the entry form holds, and the event it writes (`entryWriteOf` in
/// `admin/src/family/calendar/week.ts`).
struct FamilyEntryDraft: Equatable {
  var title = ""
  var day = Date()
  var hasLastDay = false
  var lastDay = Date()
  /// Off for the whole day.
  var timed = false
  var start = Date()
  var end = Date()
  var location = ""
  var notes = ""
  /// Empty for everyone.
  var people: Set<String> = []
  /// Whether somebody said who it is for. A new entry starts unanswered unless the page was
  /// showing one person's week: "everyone" by default puts nobody in charge, and "me" is wrong
  /// whenever a parent adds for a child.
  var whoChosen = false

  enum Problem { case title, lastDay, time, who }

  /// A new entry on a day: for the person whose week was showing, otherwise still to be said.
  init(day: Date, person: String?) {
    self.day = FamilyDay.startOfDay(day)
    lastDay = self.day
    // A time somebody would pick: the next whole hour, and an hour of it.
    let hour = FamilyDay.calendar.component(.hour, from: Date())
    start = FamilyDay.calendar.date(bySettingHour: min(hour + 1, 23), minute: 0, second: 0, of: self.day) ?? self.day
    end = start.addingTimeInterval(60 * 60)
    if let person {
      people = [person]
      whoChosen = true
    }
  }

  init(event: ChatValue) {
    let span = ClientsCalendarClock.range(event)
    let first = span?.lowerBound ?? Date()
    let last = span?.upperBound ?? first
    let allDay = event["allDay"].yes
    title = event["title"].text
    day = FamilyDay.startOfDay(first)
    // A whole day ends at the midnight after its last day.
    lastDay = FamilyDay.startOfDay(allDay ? last.addingTimeInterval(-1) : last)
    hasLastDay = lastDay != day
    timed = !allDay
    start = first
    end = allDay ? first.addingTimeInterval(60 * 60) : last
    location = event["location"].text
    notes = event["notes"].text
    people = event["everyone"].yes ? [] : Set(event["attendees"].items.map(\.text))
    whoChosen = true
  }

  /// No time is whole days, from local midnight of the first to the midnight after the last.
  /// With no last day, an end at or before the start is the next day's (a sleepover that ends in
  /// the morning). A person's own calendar names nobody: its entries are that person's time.
  func write(personal: Bool) -> Result<[String: Any], ProblemError> {
    let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty else { return .failure(ProblemError(problem: .title)) }
    let last = hasLastDay ? FamilyDay.startOfDay(lastDay) : day
    guard last >= day else { return .failure(ProblemError(problem: .lastDay)) }
    guard personal || whoChosen else { return .failure(ProblemError(problem: .who)) }
    var body: [String: Any] = [
      "title": name, "away": false, "everyone": !personal && people.isEmpty,
      "attendees": personal ? [String]() : people.sorted()
    ]
    let place = location.trimmingCharacters(in: .whitespacesAndNewlines)
    if !place.isEmpty { body["location"] = place }
    let note = notes.trimmingCharacters(in: .whitespacesAndNewlines)
    if !note.isEmpty { body["notes"] = note }
    guard timed else {
      body["allDay"] = true
      body["start"] = FamilyDay.iso(day)
      body["end"] = FamilyDay.iso(FamilyDay.adding(days: 1, to: last))
      return .success(body)
    }
    let from = FamilyDay.joining(day: day, time: start)
    var until = FamilyDay.joining(day: last, time: end)
    if until <= from {
      if hasLastDay { return .failure(ProblemError(problem: .time)) }
      until = FamilyDay.adding(days: 1, to: until)
    }
    body["allDay"] = false
    body["start"] = FamilyDay.iso(from)
    body["end"] = FamilyDay.iso(until)
    return .success(body)
  }

  struct ProblemError: Error { let problem: Problem }
}
