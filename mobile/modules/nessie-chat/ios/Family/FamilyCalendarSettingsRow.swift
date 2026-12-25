import NessieUI
import SwiftUI

/// The reader's own calendar, behind one row: how it stands, and the way to connect one and
/// choose what the family sees of it. The row says so when an account needs its owner. Absent
/// where it would offer nothing: no calendar of theirs and none to connect here.
struct FamilyCalendarSettingsRow: View {
  let api: ChatAPI
  let week: ChatValue
  /// This installation offers a calendar to connect.
  let offersCalendar: Bool
  /// A calendar was connected or what the family sees changed.
  let changed: () -> Void
  @State private var settings = false

  private var connections: [ChatValue] {
    week["people"].items.first { $0["self"].yes }?["connections"].items ?? []
  }

  private var line: String {
    if let waiting = connections.first(where: { $0["state"].text != "connected" }) {
      let key: String
      switch waiting["state"].text {
      case "needs_permission": key = "calendar.yours.needsPermission"
      case "needs_reauthorization": key = "calendar.yours.needsReconnect"
      default: key = "calendar.yours.unavailable"
      }
      return familyText(key, ["account": waiting["account"].text])
    }
    if let shown = connections.first {
      return familyText("calendar.yours.connected", ["account": shown["account"].text])
    }
    return familyText("calendar.yours.notConnected")
  }

  var body: some View {
    if !connections.isEmpty || offersCalendar {
      // An account that cannot be read mends itself; one that waits for its owner says so.
      let needsOwner = connections.contains { !["connected", "unavailable"].contains($0["state"].text) }
      NessieSection {
        NessieListRow(
          familyText(needsOwner ? "calendar.settings.attention" : "calendar.settings.open"), subtitle: line,
          leading: .icon(needsOwner ? .warning : .settings, tone: needsOwner ? .warning : .neutral),
          accessory: .chevron, subtitleLines: 3
        ) { settings = true }
      }
      .sheet(isPresented: $settings) {
        FamilyCalendarSettingsSheet(api: api, connections: connections, changed: changed) { settings = false }
      }
    }
  }
}
