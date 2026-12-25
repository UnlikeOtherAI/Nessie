import NessieUI
import SwiftUI

/// The calendar day a message belongs to when it opens one, in the viewer's time zone; nil otherwise.
func inboxDayOpening(_ message: ChatValue, after previous: ChatValue?, now: Date = Date()) -> String? {
  guard let date = inboxDate(message["occurredAt"].text) else { return nil }
  let calendar = Calendar.current
  if let earlier = previous.flatMap({ inboxDate($0["occurredAt"].text) }), calendar.isDate(date, inSameDayAs: earlier) { return nil }
  // "Today", "Yesterday", or the date, with the year only when it differs, as on the web.
  if calendar.isDate(date, inSameDayAs: now) { return inboxText("timeline.today") }
  if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
    return inboxText("timeline.yesterday")
  }
  let style = Date.FormatStyle(locale: chatLocale(), calendar: calendar).day().month(.abbreviated)
  return date.formatted(calendar.component(.year, from: date) == calendar.component(.year, from: now) ? style : style.year())
}
