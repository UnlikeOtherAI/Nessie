import NessieUI
import SwiftUI

/// Domain A8: AI Models, Security & Advanced/Super-Admin tools.
struct AdminAdvancedRouter: View {
  let session: AdminSession

  var body: some View {
    AdminScreen(title: adminText("operations.adminPages.models"), path: session.route.path) {
      NessieSpinner()
    }
  }
}
