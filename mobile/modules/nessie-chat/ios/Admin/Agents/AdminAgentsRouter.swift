import NessieUI
import SwiftUI

/// Domain A2: Agents & agent sub-pages (`/admin/agents*`).
struct AdminAgentsRouter: View {
  let session: AdminSession

  var body: some View {
    AdminScreen(title: adminText("agents.list.title"), path: session.route.path) {
      NessieSpinner()
    }
  }
}
