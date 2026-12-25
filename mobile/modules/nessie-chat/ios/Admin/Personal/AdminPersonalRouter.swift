import NessieUI
import SwiftUI

/// Domain A1: Personal settings (`/admin/personal/*` & `/settings/*`).
struct AdminPersonalRouter: View {
  let session: AdminSession

  var body: some View {
    AdminScreen(title: adminText("settings.profile.title"), path: session.route.path) {
      NessieSpinner()
    }
  }
}
