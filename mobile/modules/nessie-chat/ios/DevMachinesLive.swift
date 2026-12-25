import NessieUI
import SwiftUI

let devRoot = "/api/v1/executors/dev"

struct DevMachineTabs: View {
  let machine: String?
  let current: String
  let navigate: (String) -> Void

  var body: some View {
    Picker(devText("machines.views"), selection: Binding(get: { current }, set: { next in
      if let machine { navigate(DevRoute.machine(machine, view: next)) } else { navigate("/dev/machines?view=" + next) }
    })) {
      if machine != nil {
        Text(devText("native.machine.sessions")).tag("sessions")
        Text(devText("availability.tab")).tag("availability")
      } else {
        Text(devText("machines.view.capacity")).tag("capacity")
        Text(devText("machines.columns.builds")).tag("builds")
      }
      Text(devText("machines.view.monitor")).tag("monitor")
    }.pickerStyle(.segmented)
  }
}
