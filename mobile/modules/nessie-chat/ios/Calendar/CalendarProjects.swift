/// Only an explicit team selection can create a team calendar after its project disappears.
struct CalendarProjects {
  let open: [ChatValue]

  init(_ projects: [ChatValue]) {
    open = projects.filter { $0["archivedAt"] == .null && $0["viewerCanWrite"] != .flag(false) }
  }

  func allows(_ selection: String) -> Bool {
    selection.isEmpty || open.contains { $0.id == selection }
  }
}
