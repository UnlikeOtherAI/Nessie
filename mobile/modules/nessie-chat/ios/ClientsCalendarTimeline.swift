import SwiftUI

/// Every lane uses the same elapsed-time scale, including short and long daylight-saving days.
struct ClientsCalendarTimeline: View {
  let day: Date
  let events: [ChatValue]
  var away: [ChatValue] = []
  var hours: ChatValue = .null
  var free: [Range<Date>] = []
  var unknown = false

  var body: some View {
    let range = ClientsCalendarClock.dayRange(day)
    let duration = range.upperBound.timeIntervalSince(day)
    VStack(spacing: 2) {
      GeometryReader { geometry in
        let width = geometry.size.width
        ZStack(alignment: .leading) {
          Rectangle().fill(Color.secondary.opacity(hours == .null && !unknown ? 0.08 : 0.22))
          strips(ClientsCalendarClock.working(hours, within: range), color: Color(uiColor: .systemBackground), width: width)
          strips(free, color: .green, width: width)
          ForEach(events, id: \.self) { event in
            if let value = ClientsCalendarClock.range(event) {
              strips([value], color: event["away"].yes ? .orange : event["free"].yes ? .green : .accentColor, width: width)
            }
          }
          strips(away.compactMap(ClientsCalendarClock.range), color: .orange, width: width)
          ForEach([6, 12, 18], id: \.self) { hour in
            if let mark = ClientsCalendarClock.local.date(bySettingHour: hour, minute: 0, second: 0, of: day) {
              Rectangle().fill(.secondary.opacity(0.45)).frame(width: 1)
                .offset(x: width * mark.timeIntervalSince(day) / duration)
            }
          }
          if range.contains(Date()) {
            Rectangle().fill(.red).frame(width: 2).offset(x: width * Date().timeIntervalSince(day) / duration)
          }
        }
        .clipShape(RoundedRectangle(cornerRadius: 3))
      }.frame(height: 12)
      HStack {
        Text(verbatim: "0")
        Spacer()
        Text(verbatim: "6")
        Spacer()
        Text(verbatim: "12")
        Spacer()
        Text(verbatim: "18")
        Spacer()
        Text(verbatim: "24")
      }.font(.caption2).foregroundStyle(.secondary)
    }.accessibilityHidden(true)
  }

  private func strips(_ intervals: [Range<Date>], color: Color, width: CGFloat) -> some View {
    let range = ClientsCalendarClock.dayRange(day)
    let duration = range.upperBound.timeIntervalSince(day)
    let blocks = intervals.filter { $0.overlaps(range) }.map { $0.clamped(to: range) }
    return ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
      Rectangle().fill(color)
        .frame(width: max(1, width * block.upperBound.timeIntervalSince(block.lowerBound) / duration))
        .offset(x: width * block.lowerBound.timeIntervalSince(day) / duration)
    }
  }
}
