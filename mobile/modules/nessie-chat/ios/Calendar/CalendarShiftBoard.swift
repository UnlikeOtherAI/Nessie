import NessieUI
import SwiftUI

/// What a row of the shifts is called, how full it is, and where it opens.
struct ShiftRowWords {
  let range: PlanRange
  let by: String
  let people: [ChatValue]
  let reader: String
  let navigate: (String) -> Void

  func name(_ row: ShiftRow) -> String {
    if row.id == ShiftRow.open { return planText("rows.open") }
    if row.id == ShiftRow.none { return planText("rows.none." + by) }
    return row.person == nil ? row.name : planName(row.id, people, reader: reader)
  }

  func leading(_ row: ShiftRow) -> NessieRowLeading {
    switch by {
    case "person": return .avatar(NessieAvatar(name: row.name.isEmpty ? planText("someone") : row.name))
    case "crew": return .icon(.users)
    case "project": return .icon(.folder)
    case "place": return .icon(.pin)
    default: return .icon(.tools)
    }
  }

  /// A person's planned hours beside the hours they work, when they work any; anything else's shifts.
  func load(_ row: ShiftRow) -> String? {
    guard let person = row.person else {
      let count = row.events.filter { $0["kind"].text == "shift" }.count
      return count > 0 ? planCount("rows.shifts", count) : nil
    }
    let planned = CalendarPlan.plannedMinutes(row.events, user: row.id, in: range.span)
    if let hours = CalendarPlan.workingMinutes(person, in: range.span), hours > 0 {
      return planText("rows.hours", ["planned": PlanClock.duration(planned), "hours": PlanClock.duration(hours)])
    }
    return planned > 0 ? PlanClock.duration(planned) : nil
  }

  func open(_ row: ShiftRow) {
    switch by {
    // A person opens as their whole week: shifts beside everything else they show the team.
    case "person":
      navigate(ClientsLink.path(["calendar"], query: [
        "tab": "team", "view": "week", "day": ClientsCalendarClock.dayKey(range.first), "people": row.id
      ]))
    case "project": navigate(ClientsLink.path(["projects", row.id]))
    default: navigate(ClientsLink.path(["calendar", by + "s", row.id]))
    }
  }

  func entries(_ row: ShiftRow, _ now: Date) -> [PlanEntry] {
    row.events.compactMap { CalendarPlan.entry($0, user: reader, now: now) }.sorted { $0.start < $1.start }
  }
}

/// Everybody, or everything, over the same hours or the same days: who works when, and who has nothing on.
struct ShiftRoster: View {
  let rows: [ShiftRow]
  let words: ShiftRowWords
  let warnings: [String: String]
  let now: Date

  var body: some View {
    let timed = rows.flatMap(\.events).filter { !$0["allDay"].yes }.compactMap(ClientsCalendarClock.range)
    let axis = PlanAxis(words.range.days, timed: timed)
    PlanLanes(
      lanes: rows.filter { $0.named || !$0.events.isEmpty }.map { row in
        PlanLane(
          label: words.name(row), detail: words.load(row), axis: axis,
          working: row.person.flatMap { CalendarPlan.workingTime($0, in: words.range.span) },
          entries: words.entries(row, now), openLabel: row.named ? { words.open(row) } : nil)
      }, now: now, tone: { warnings[$0.id] == nil ? shiftTone($0) : .warning }
    ) { $0.address.map(words.navigate) }
  }
}

/// The same rows with everything their shifts say.
struct ShiftSections: View {
  let rows: [ShiftRow]
  let words: ShiftRowWords
  let warnings: [String: String]
  let now: Date
  /// Plans a shift for a row; nil for somebody who does not plan.
  let begin: ((String) -> Void)?

  var body: some View {
    ForEach(rows.filter { !$0.events.isEmpty }) { row in
      NessieSection(row.named ? nil : words.name(row)) {
        if row.named {
          NessieListRow(
            words.name(row), subtitle: words.load(row), leading: words.leading(row), accessory: .chevron,
            isEmphasized: true
          ) { words.open(row) }
            .accessibilityHint(planText("resource.open", ["name": words.name(row)]))
        }
        ForEach(words.entries(row, now)) { entry in
          PlanRow(
            entry: entry, day: words.range.view == "day" ? words.range.first : nil, people: words.people,
            reader: words.reader, warning: warnings[entry.id]
          ) { $0.address.map(words.navigate) }
        }
      }
    }
    let quiet = rows.filter { $0.events.isEmpty && $0.named }
    if !quiet.isEmpty {
      NessieSection(planText("rows.nothing")) {
        ForEach(quiet) { row in
          NessieListRow(
            words.name(row), subtitle: words.load(row), leading: words.leading(row),
            accessory: begin == nil ? .chevron : .value(planText("new.shift"))
          ) {
            if let begin { begin(row.id) } else { words.open(row) }
          }
        }
      }
    }
  }
}

/// Shifts day by day: the day chosen in a month, or every day of a list that has one.
struct ShiftDays: View {
  let range: PlanRange
  let entries: [PlanEntry]
  let people: [ChatValue]
  let warnings: [String: String]
  let reader: String
  let navigate: (String) -> Void
  let begin: (() -> Void)?

  var body: some View {
    let days = range.view == "month" ? [range.shown]
      : range.days.filter { !CalendarPlan.entries(entries, on: $0).isEmpty }
    ForEach(days, id: \.self) { day in
      let on = CalendarPlan.entries(entries, on: day)
      NessieSection(PlanClock.long(day)) {
        ForEach(on) { entry in
          PlanRow(entry: entry, day: day, people: people, reader: reader, warning: warnings[entry.id]) {
            $0.address.map(navigate)
          }
        }
        if on.isEmpty {
          NessieListRow(
            planText("shifts.noneOnDay"), leading: .icon(begin == nil ? .calendar : .plus),
            accessory: begin == nil ? .none : .value(planText("new.shift")), action: begin)
        }
      }
    }
  }
}
