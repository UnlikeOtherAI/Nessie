import NessieUI
import SwiftUI

/// Domain A3: Agent Store, Site Agents & Agent Templates.
struct AdminStoreRouter: View {
  let session: AdminSession

  var body: some View {
    AdminScreen(title: adminText("shell.adminNav.adminNavigation.items.agentStore"), path: session.route.path) {
      NessieSpinner()
    }
  }
}
