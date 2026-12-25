import NessieUI
import SwiftUI

/// Domain A5: Computers & Computer Sessions.
struct AdminComputersRouter: View {
  let session: AdminSession

  var body: some View {
    AdminScreen(title: adminText("shell.adminNav.adminNavigation.items.computers"), path: session.route.path) {
      NessieSpinner()
    }
  }
}
