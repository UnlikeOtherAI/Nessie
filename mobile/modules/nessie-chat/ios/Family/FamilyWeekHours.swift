import NessieFamilyUI
import NessieUI
import SwiftUI

/// The days against the clock (`admin/src/family/calendar/HoursView.tsx`): one on a phone, seven
/// beside each other on a tablet. What has no time, a whole day or a job, stands above the hours
/// under "To do". Two things at once for one person are said in a sentence first, then drawn side
/// by side. A press on an empty day adds to it.
struct FamilyWeekHours: View {
  let days: [FamilyWeekDay]
  let faces: [String: FamilyFace]
  /// Only this person's clashes, when the screen shows one person's week.
  let who: String?
  /// A child's screen: the reader is spoken to as a child is.
  let child: Bool
  let today: Date
  /// The entry just added, drawn marked.
  let marked: String?
  /// The day in hand, drawn wider than the others in a week.
  let wide: String
  let add: (Date) -> Void
  let open: (FamilyWeekEntry) -> Void

  var body: some View {
    TimelineView(.everyMinute) { clock in
      VStack(alignment: .leading, spacing: FamSpace.inner) {
        ForEach(days) { day in
          let ahead = day.entries.filter { $0.end > clock.date }
          ForEach(FamilyClashWords.sentences(ahead, who: who, faces: faces, child: child), id: \.self) { line in
            FamNotice(line, note: days.count > 1 ? FamilyDay.longDay(day.date) : nil, icon: .warning, tone: .alert)
          }
        }
        if days.count == 1, days[0].entries.isEmpty { FamQuiet(familyText("calendar.nothingOn")) }
        FamHours(
          days.map { drawn($0, now: clock.date) }, shelfLabel: familyText("calendar.item.toDo"),
          now: Self.minutes(clock.date, in: today), wide: wide,
          earlierLabel: { familyText("calendar.earlierHours", ["number": String($0)]) }, hourLabel: Self.hour)
      }
    }
  }

  private static func hour(_ value: Int) -> String {
    FamilyDay.calendar.date(bySettingHour: value, minute: 0, second: 0, of: Date()).map(FamilyDay.hour) ?? ""
  }

  /// Minutes from a day's midnight, below nought and past 24 hours for what crosses it.
  private static func minutes(_ date: Date, in day: Date) -> Int {
    let clock = FamilyDay.calendar.dateComponents([.hour, .minute], from: date)
    let days = FamilyDay.calendar.dateComponents([.day], from: day, to: FamilyDay.startOfDay(date)).day ?? 0
    return days * FamHourMath.day + (clock.hour ?? 0) * 60 + (clock.minute ?? 0)
  }

  private func drawn(_ day: FamilyWeekDay, now: Date) -> FamHoursDay {
    let timed = day.entries.filter { !$0.allDay && $0.kind != .item }
    return FamHoursDay(
      id: day.id, name: FamilyDay.weekday(day.date), date: FamilyDay.dayNumber(day.date),
      isToday: day.date == today,
      shelf: day.entries.filter { $0.allDay || $0.kind == .item }.map { block($0, day: day.date, now: now) },
      entries: timed.map { block($0, day: day.date, now: now) },
      addLabel: familyText("calendar.addTo", ["day": FamilyDay.longDay(day.date)]), add: { add(day.date) })
  }

  private func block(_ entry: FamilyWeekEntry, day: Date, now: Date) -> FamHourEntry {
    let words = FamilyEntryWords(entry, faces: faces, marked: entry.id == marked)
    let onShelf = entry.allDay || entry.kind == .item
    var block = FamHourEntry(
      id: entry.id, words.title, time: entry.allDay ? nil : words.when,
      start: onShelf ? 0 : Self.minutes(entry.start, in: day), end: onShelf ? 0 : Self.minutes(entry.end, in: day),
      colour: words.colour, label: words.label, action: entry.opens ? { open(entry) } : nil)
    block.isJob = entry.kind == .item
    block.isDone = entry.done
    block.isOver = !onShelf && entry.end <= now
    block.isClash = entry.clash
    block.isMarked = entry.id == marked
    return block
  }
}

/// Moving through the days (`admin/src/family/calendar/WeekStrip.tsx`): the dates shown, which
/// open the month to jump far ahead, arrows for seven days, and "Today" to come back. On a phone
/// the seven days stand below, each with a dot for everybody who has something that day.
struct FamilyWeekStrip: View {
  let days: [FamilyWeekDay]
  let faces: [String: FamilyFace]
  let today: Date
  /// The day shown; nil where the whole week is.
  let chosen: String?
  let choose: (String) -> Void
  let moveBy: (Int) -> Void
  let jump: (Date) -> Void
  /// Nil while the screen shows the seven days from today.
  let backToToday: (() -> Void)?

  private var range: String {
    guard let first = days.first, let last = days.last else { return "" }
    return familyText("calendar.range", [
      "start": FamilyDay.dayAndMonth(first.date), "end": FamilyDay.dayAndMonth(last.date)
    ])
  }

  /// Whose colours a day shows: everybody with something that day, once each.
  private func colours(_ day: FamilyWeekDay) -> [FamPersonColour] {
    var seen: [String] = []
    for person in day.entries.flatMap({ $0.named.isEmpty ? [""] : $0.named }) where !seen.contains(person) {
      seen.append(person)
    }
    return seen.map { faces[$0]?.colour ?? .family }
  }

  var body: some View {
    VStack(spacing: FamSpace.small) {
      HStack(spacing: FamSpace.tight) {
        FamDateJump(
          range, label: familyText("calendar.jumpFrom", ["range": range]), date: days.first?.date ?? today, jump: jump)
        Spacer(minLength: 0)
        if let backToToday {
          FamButton(familyText("calendar.today"), tone: .quiet, isCompact: true, action: backToToday)
        }
        FamRoundButton(.chevronLeft, label: familyText("calendar.earlier")) { moveBy(-7) }
        FamRoundButton(.chevronRight, label: familyText("calendar.later")) { moveBy(7) }
      }
      if let chosen {
        FamDayStrip(days.map { day in
          FamDay(
            id: day.id, name: FamilyDay.weekday(day.date), date: FamilyDay.dayNumber(day.date),
            label: FamilyDay.longDay(day.date), isToday: day.date == today, colours: colours(day))
        }, chosen: chosen, choose: choose)
        .accessibilityLabel(familyText("calendar.weekStrip"))
      }
    }
  }
}
