import NessieUI
import SwiftUI

/// Domain A6: Automations, Triggers, Batch Jobs & Workflow Designer.
struct AdminAutomationsRouter: View {
  let session: AdminSession

  var body: some View {
    AdminScreen(title: adminText("shell.adminNav.adminNavigation.items.automations"), path: session.route.path) {
      NessieSpinner()
    }
  }
}
