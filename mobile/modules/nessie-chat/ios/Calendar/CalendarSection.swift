import SwiftUI

/// Every page of the calendar: its four parts, and the event, crew, place or vehicle an address names.
struct CalendarSection: View {
  static let tabs = ["mine", "team", "shifts", "setup"]
  /// Named only by the availability grid, which was the whole page before it had parts.
  private static let teamOnly = ["people", "calendar", "account", "length", "schedule", "guest"]

  let api: ChatAPI
  let path: String
  let route: ClientsRoute
  let navigate: (String) -> Void
  let back: () -> Void

  /// The part an address opens. One written before the parts existed names what only the team's grid has.
  static func tab(_ query: [String: String]) -> String {
    if let asked = query["tab"], tabs.contains(asked) { return asked }
    return teamOnly.contains { query[$0] != nil } ? "team" : "mine"
  }

  var body: some View {
    if let id = route.part(2)?.removingPercentEncoding, let kind = route.part(1) {
      if kind == "events" {
        CalendarEventPage(api: api, eventID: id, navigate: navigate, back: back).id(id)
      } else {
        CalendarResourcePage(api: api, kind: kind, thingID: id, navigate: navigate, back: back).id(id)
      }
    } else {
      switch Self.tab(route.query) {
      case "team": ClientsCalendarPage(api: api, route: path, navigate: navigate)
      case "shifts": CalendarShiftsPage(api: api, route: route, navigate: navigate)
      case "setup": CalendarSetUpPage(api: api, route: route, navigate: navigate)
      default: CalendarMinePage(api: api, route: route, navigate: navigate)
      }
    }
  }
}
