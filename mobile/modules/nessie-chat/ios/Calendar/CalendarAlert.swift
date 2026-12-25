import Foundation

/// The bell's sentence about a shift. The title and time are what they were when it happened: a removed shift has
/// nothing left to read.
enum CalendarAlert {
  static func sentence(_ shift: ChatValue, actor: String) -> String {
    let start = ClientsCalendarClock.date(shift["start"].text)
    let day = start.map { shift["allDay"].yes ? PlanClock.day($0) : PlanClock.stamp($0) } ?? ""
    let what = [shift["title"].text, day, shift["where"].text].filter { !$0.isEmpty }.joined(separator: " · ")
    let more = shift["count"].count - 1
    let note = shift["note"].text
    let said = (more > 0 ? String(format: L("%@, and %lld more"), what, Int64(more)) : what)
      + (note.isEmpty ? "" : " (" + note + ")")
    switch shift["reason"].text {
    case "published": return String(format: L("New on your calendar: %@"), said)
    case "changed": return String(format: L("Changed on your calendar: %@"), said)
    case "removed": return String(format: L("Taken off your calendar: %@"), said)
    case "declined": return String(format: L("%@ can't make it: %@"), actor, said)
    case "taken": return String(format: L("%@ took a place: %@"), actor, said)
    default: return L("Something changed on your calendar")
    }
  }
}
