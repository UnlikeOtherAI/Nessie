import NessieUI
import SwiftUI

struct LeadingOption<Value: Hashable>: Identifiable {
  let value: Value
  let name: String
  var detail: String?
  let leading: NessieRowLeading
  var id: Value { value }
}

/// A choice whose options each have a mark: the row shows the chosen one, the sheet lists them all. A system
/// picker cannot draw the library's marks.
struct LeadingPicker<Value: Hashable>: View {
  let title: String
  let value: Value
  let options: [LeadingOption<Value>]
  let onPick: (Value) -> Void
  @State private var picking = false

  var body: some View {
    let current = options.first { $0.value == value }
    NessieListRow(
      title, subtitle: current.map { devDetails($0.name, $0.detail ?? "") }, leading: current?.leading ?? .none,
      accessory: .chevron
    ) { picking = true }
    .nessieSheet(title, isPresented: $picking) {
      ForEach(options) { option in
        NessieListRow(
          option.name, subtitle: option.detail, leading: option.leading,
          accessory: option.value == value ? .check : .none, isSelected: option.value == value
        ) {
          onPick(option.value)
          picking = false
        }
      }
    }
  }
}
