import NessieUI
import SwiftUI

/// Domain A4: Apps, Integrations, Company Connections & Email Addresses.
struct AdminAppsRouter: View {
  let session: AdminSession

  var body: some View {
    AdminScreen(title: adminText("shell.adminNav.adminNavigation.items.apps"), path: session.route.path) {
      NessieSpinner()
    }
  }
}
