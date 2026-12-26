import NessieUI
import SwiftUI

/// A month of the team: who is away and what is planned on each day, then how full everybody's days are.
/// A day opens with its hours, and a name opens that person's week.
struct ClientsCalendarMonth: View {
  let range: PlanRange
  let now: Date
  let people: [ChatValue]
  let calendars: [ChatValue]
  let focused: ChatValue?
  let slots: [Range<Date>]
  let openDay: (Date) -> Void
  let openPerson: (ChatValue) -> Void

  var body: some View {
    let shown = people.filter { ClientsCalendarDay.holds(focused, $0) }
    let entries = TeamMonth.entries(
      people: focused == nil ? people : [],
      calendars: focused.map { [$0] } ?? calendars.filter { $0["kind"].text != "person" }, now: now,
      name: calendarPerson, untitled: planText("untitled"))
    PlanDayChoice(
      range: range, now: now, entries: entries, tone: { $0.away ? .warning : .accent }, isDoor: true, choose: openDay)
    NessieCalendarGrid(ticks: ticks, lanes: (focused == nil ? [free] : []) + shown.map(lane), now: today)
      .nessiePageMargin()
  }

  private var days: [Date] { range.days }
  private var today: CGFloat? {
    guard let index = days.lastIndex(where: { $0 <= now }), range.span.contains(now) else { return nil }
    return (CGFloat(index) + CGFloat(now.timeIntervalSince(days[index]) / 86_400)) / CGFloat(days.count)
  }
  /// The first day of each week is named: a phone has no room for more.
  private var ticks: [NessieCalendarTick] {
    days.enumerated().filter { ClientsCalendarClock.monday(of: $0.element) == $0.element }.map {
      NessieCalendarTick(CGFloat($0.offset) / CGFloat(days.count), PlanClock.date($0.element))
    }
  }

  /// A day's block is as long as the day is full, from its start.
  private func span(_ index: Int, _ taken: Double) -> NessieCalendarSpan {
    let least = 0.2
    return NessieCalendarSpan(
      CGFloat(index) / CGFloat(days.count), (CGFloat(index) + CGFloat(max(least, taken))) / CGFloat(days.count))
  }

  private var free: NessieCalendarLane {
    let checked = people.filter { $0["calendar"].text == "connected" }.count
    let blocks = TeamMonth.free(slots, days).enumerated().filter { $0.element.minutes > 0 }.map { index, day in
      NessieCalendarBlock(
        span(index, day.taken), label: PlanClock.long(day.day) + ", "
          + calendarText("month.free", ["time": PlanClock.duration(day.minutes)]), tone: .success)
    }
    return NessieCalendarLane(
      calendarText("freeTime.title"), detail: calendarText(checked == 0 ? "freeTime.nobody" : "freeTime.checked", [
        "checked": String(checked), "total": String(people.count)
      ]), working: [NessieCalendarSpan(0, 1)], blocks: blocks)
  }

  private func lane(_ person: ChatValue) -> NessieCalendarLane {
    let plan = Array(TeamMonth.days(person, days).enumerated())
    let blocks = plan.filter { $0.element.away != nil || $0.element.minutes > 0 }.map { index, day in
      NessieCalendarBlock(
        span(index, day.away == .whole ? 1 : day.away == .part ? max(0.5, day.taken) : day.taken), label: words(day),
        tone: day.away == nil ? .accent : .warning)
    }
    return NessieCalendarLane(
      calendarPerson(person), detail: ClientsCalendarDay.reason(person) ?? "",
      working: plan.filter { !$0.element.off }.map { span($0.offset, 1) }, blocks: blocks,
      onLabel: { openPerson(person) })
  }

  private func words(_ day: TeamMonthDay) -> String {
    let away = day.away.map { calendarText($0 == .whole ? "away" : "month.partlyAway") }
    let busy = day.allDay ? calendarText("busy") + ", " + calendarText("allDay")
      : day.minutes > 0 ? calendarText("month.busyFor", ["time": PlanClock.duration(day.minutes)]) : nil
    return ([PlanClock.long(day.day), away, busy].compactMap { $0 } + day.titles).joined(separator: ", ")
  }
}
