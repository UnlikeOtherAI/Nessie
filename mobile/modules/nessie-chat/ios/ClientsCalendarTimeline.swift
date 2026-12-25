import NessieUI
import SwiftUI

/// Adapts only the entries disclosed for this lane to the shared elapsed-time scale.
struct ClientsCalendarTimeline: View {
  let day: Date
  let events: [ChatValue]
  var away: [ChatValue] = []
  var hours: ChatValue = .null
  var free: [Range<Date>] = []
  var openEvent: ((ChatValue) -> Void)?
  var meeting: ((Date) -> Void)?

  var body: some View {
    let range = ClientsCalendarClock.dayRange(day)
    let ticks = [0, 6, 12, 18].compactMap { hour -> NessieCalendarTick? in
      guard let value = ClientsCalendarClock.local.date(bySettingHour: hour, minute: 0, second: 0, of: day),
            range.contains(value) else { return nil }
      return NessieCalendarTick(position(value, in: range), value.formatted(date: .omitted, time: .shortened))
    }
    // Shading means outside working hours, so a row without hours has none.
    let working = hours == .null ? [NessieCalendarSpan(0, 1)]
      : ClientsCalendarClock.working(hours, within: range).map { span($0, in: range) }
    let eventBlocks = events.compactMap { event -> NessieCalendarBlock? in
      guard let interval = ClientsCalendarClock.range(event), interval.overlaps(range) else { return nil }
      let title = ClientsCalendarDay.title(event)
      let action: (() -> Void)? = openEvent.map { open in { open(event) } }
      return block(interval, in: range, title: title, tone: ClientsCalendarLegend.tone(event), action: action)
    }
    let awayBlocks = away.compactMap { event -> NessieCalendarBlock? in
      guard let interval = ClientsCalendarClock.range(event), interval.overlaps(range) else { return nil }
      return block(interval, in: range, title: calendarText("away"), tone: .warning)
    }
    let freeBlocks = free.filter { $0.overlaps(range) }.map { slot in
      let action: (() -> Void)? = meeting.map { schedule in { schedule(max(slot.lowerBound, range.lowerBound)) } }
      return block(slot, in: range, title: calendarText("freeTime.title"), tone: .success, action: action)
    }
    NessieCalendarGrid(ticks: ticks, lanes: [
      NessieCalendarLane("", working: working, blocks: eventBlocks + awayBlocks + freeBlocks)
    ], now: position(Date(), in: range))
  }

  private func position(_ date: Date, in range: Range<Date>) -> CGFloat {
    CGFloat(date.timeIntervalSince(range.lowerBound) / range.upperBound.timeIntervalSince(range.lowerBound))
  }

  private func span(_ interval: Range<Date>, in range: Range<Date>) -> NessieCalendarSpan {
    NessieCalendarSpan(position(interval.lowerBound, in: range), position(interval.upperBound, in: range))
  }

  private func block(_ interval: Range<Date>, in range: Range<Date>, title: String,
                     tone: NessieTone, action: (() -> Void)? = nil) -> NessieCalendarBlock {
    let times = ClientsCalendarClock.times(interval.clamped(to: range), includingDate: false)
    return NessieCalendarBlock(span(interval, in: range), label: title + " · " + times, tone: tone, action: action)
  }
}
