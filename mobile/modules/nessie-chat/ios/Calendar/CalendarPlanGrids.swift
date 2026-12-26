import NessieUI
import SwiftUI

/// The weeks one day is chosen from, each day saying what is on it. A week has none chosen: any of them opens,
/// and so does any day of a month that is a door to its days.
struct PlanDayChoice: View {
  let range: PlanRange
  let now: Date
  let entries: [PlanEntry]
  var tone: (PlanEntry) -> NessieTone = planTone
  var isDoor = false
  let choose: (Date) -> Void

  var body: some View {
    let days = range.weeks
    let chosen = days.firstIndex { ClientsCalendarClock.local.isDate($0, inSameDayAs: range.shown) }
    NessieDayGrid(
      weekdays: days.prefix(7).map(PlanClock.weekday), days: days.map(day),
      selection: range.isChosen && !isDoor ? chosen : nil
    ) { choose(days[$0]) }
      .nessiePageMargin()
  }

  private func day(_ day: Date) -> NessieDay {
    let on = CalendarPlan.work(CalendarPlan.entries(entries, on: day))
    return NessieDay(
      String(ClientsCalendarClock.local.component(.day, from: day)),
      accessibilityLabel: ([PlanClock.long(day)] + on.map(planBlockTitle)).joined(separator: ", "),
      marks: on.map { NessieDayMark(planBlockTitle($0), tone: tone($0)) },
      isToday: ClientsCalendarClock.local.isDate(day, inSameDayAs: now),
      isMuted: range.view == "month" && !range.span.contains(day))
  }
}

/// One line of a plan: whose or what it is, the hours worked in it, and what is on it.
struct PlanLane {
  let label: String
  var detail: String?
  let axis: PlanAxis
  /// Nil for a line that says nothing of working hours.
  let working: [Range<Date>]?
  let entries: [PlanEntry]
  var openLabel: (() -> Void)?
}

/// Lines of a plan over the same hours, or over the same days. Everything on them opens. With the room of an iPad,
/// the days are a board: each block takes its day whole and says what it is.
struct PlanLanes: View {
  let lanes: [PlanLane]
  /// Left out where the lines are not the same day.
  var now: Date?
  var tone: (PlanEntry) -> NessieTone = planTone
  let open: (PlanEntry) -> Void
  @Environment(\.horizontalSizeClass) private var width

  var body: some View {
    if let axis = lanes.first?.axis {
      NessieCalendarGrid(
        ticks: axis.marks.map {
          NessieCalendarTick(CGFloat(axis.at($0)), axis.days.count == 1 ? PlanClock.time($0) : PlanClock.weekday($0))
        },
        lanes: lanes.map(lane), now: now.flatMap { axis.holds($0) ? CGFloat(axis.at($0)) : nil })
        .nessiePageMargin()
    }
  }

  private func lane(_ lane: PlanLane) -> NessieCalendarLane {
    let day = lane.axis.days.count == 1 ? lane.axis.days.first : nil
    let isNamed = day != nil || width == .regular
    let blocks = lane.entries.map { entry in
      NessieCalendarBlock(
        span(entry.start, entry.end, lane.axis),
        label: (entry.event.map { planTitle($0) } ?? entry.title) + ", " + PlanClock.on(entry, day),
        title: isNamed ? planBlockTitle(entry) : nil,
        detail: PlanClock.on(entry, day ?? ClientsCalendarClock.local.startOfDay(for: entry.start)),
        tone: tone(entry), action: entry.opens ? { open(entry) } : nil)
    }
    let working = lane.working?.map { span($0.lowerBound, $0.upperBound, lane.axis) } ?? [NessieCalendarSpan(0, 1)]
    return NessieCalendarLane(
      lane.label, detail: lane.detail ?? "", working: working, blocks: blocks, onLabel: lane.openLabel)
  }

  private func span(_ start: Date, _ end: Date, _ axis: PlanAxis) -> NessieCalendarSpan {
    let isBoard = axis.days.count > 1 && width == .regular
    let span = isBoard ? axis.cells(start, end) : (axis.at(start), axis.at(end))
    return NessieCalendarSpan(CGFloat(span.0), CGFloat(span.1))
  }
}
