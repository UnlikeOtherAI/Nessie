import SwiftUI

/// A setting's switch: it moves as soon as it is pressed and moves back when the server refuses (`refused`).
struct ClientsOptimisticToggle: View {
  let title: String
  let value: Bool
  let refused: String?
  let change: (Bool) -> Void
  @State private var pressed: Bool?

  var body: some View {
    Toggle(title, isOn: Binding(get: { pressed ?? value }, set: { wanted in
      pressed = wanted
      change(wanted)
    }))
    .onChange(of: value) { pressed = nil }
    .onChange(of: refused) { _, reason in
      if reason != nil { pressed = nil }
    }
  }
}
