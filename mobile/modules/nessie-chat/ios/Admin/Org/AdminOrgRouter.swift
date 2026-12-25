import NessieUI
import SwiftUI

/// Domain A7: Overview, Organisation, Enterprise, Teams, People, Billing, Usage & Phone Numbers.
struct AdminOrgRouter: View {
  let session: AdminSession

  var body: some View {
    AdminScreen(title: adminText("operations.adminPages.people"), path: session.route.path) {
      NessieSpinner()
    }
  }
}
