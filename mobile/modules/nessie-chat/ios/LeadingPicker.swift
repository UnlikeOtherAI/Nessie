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
  var compact = false
  let onPick: (Value) -> Void
  @State private var picking = false

  var body: some View {
    let current = options.first { $0.value == value }
    Group {
      if compact, let current {
        Button { picking = true } label: {
          HStack(spacing: NessieSpace.s6) {
            switch current.leading {
            case .mark(let mark): NessieBrandMark(mark, size: .sm)
            case .icon(let icon, _): NessieIcon(icon, size: .sm)
            default: EmptyView()
            }
            Text(current.detail ?? current.name).nessieText(.footnote, .ink).lineLimit(1)
            NessieIcon(.chevronDown, size: .sm, role: .inkMuted)
          }.frame(minHeight: NessieSize.touchTarget)
        }
        .accessibilityLabel(devDetails(title, current.name, current.detail ?? ""))
        .buttonStyle(.nessieFade)
      } else {
        NessieListRow(
          title, subtitle: current.map { devDetails($0.name, $0.detail ?? "") }, leading: current?.leading ?? .none,
          accessory: .chevron
        ) { picking = true }
      }
    }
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
