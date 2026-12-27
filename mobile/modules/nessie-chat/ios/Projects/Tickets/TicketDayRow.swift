import NessieUI
import SwiftUI

/// A whole day of a ticket, its deadline or a field's: the picker with a way to clear it. A day nobody chose
/// shows as a dash, never as today; pressing it chooses today, which the picker then changes.
struct TicketDayRow: View {
  let name: String
  /// "2026-12-24"; empty for none.
  let day: String
  let editable: Bool
  /// "2026-12-24", or nil to clear.
  let change: (String?) -> Void

  var body: some View {
    if let day = TicketDay.picked(day) {
      NessieRowLayout {
        EmptyView()
      } content: {
        NessieDateField(name, selection: Binding(get: { day }, set: { change(TicketDay.localKey($0)) }))
      } trailing: {
        if editable {
          NessieIconButton(.close, label: projectsText("common.delete") + ", " + name, size: .compact) { change(nil) }
        }
      }
      .disabled(!editable)
    } else {
      NessieListRow(name, accessory: .value("—"), action: editable ? { change(TicketDay.localKey(Date())) } : nil)
    }
  }
}
