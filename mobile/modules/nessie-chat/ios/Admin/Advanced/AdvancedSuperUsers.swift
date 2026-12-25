import NessieUI
import SwiftUI

/// The way into every screen that looks after this whole installation.
struct AdvancedSuperUsersScreen: View {
  private struct Door: Identifiable {
    let name: String
    let icon: NessieIconName
    let label: String
    var id: String { name }
  }

  let session: AdminSession

  private var doors: [Door] {
    [
      Door(name: "skills", icon: .book, label: adminText("shell.adminNav.adminNavigation.items.skills")),
      Door(
        name: "access-rules", icon: .accessRules,
        label: adminText("shell.adminNav.adminNavigation.items.accessRules")),
      Door(name: "browsers", icon: .apps, label: adminText("shell.adminNav.adminNavigation.items.cloudBrowsers")),
      Door(name: "pricing", icon: .pricing, label: adminText("shell.adminNav.adminNavigation.items.modelPricing")),
      Door(name: "models", icon: .aiModels, label: adminText("shell.adminNav.adminNavigation.items.superModels")),
      Door(
        name: "model-profiles", icon: .bookmark,
        label: adminText("shell.adminNav.adminNavigation.items.modelProfiles")),
      Door(name: "telemetry", icon: .telemetry, label: adminText("shell.adminNav.adminNavigation.items.telemetry")),
      Door(
        name: "announcements", icon: .announcements,
        label: adminText("shell.adminNav.adminNavigation.items.announcements")),
      Door(name: "health", icon: .health, label: adminText("shell.adminNav.adminNavigation.items.systemHealth")),
      Door(name: "tool-feedback", icon: .tools, label: adminText("shell.adminNav.adminNavigation.items.toolFeedback")),
      Door(
        name: "agent-templates", icon: .agentStore,
        label: adminText("shell.adminNav.adminNavigation.items.agentTemplates")),
      Door(
        name: "agent-store-review", icon: .shieldCheck,
        label: adminText("shell.adminNav.adminNavigation.items.agentStoreReview")),
      Door(
        name: "safeguarding", icon: .shieldCheck,
        label: adminText("shell.adminNav.adminNavigation.items.safeguarding")),
      Door(name: "push", icon: .mobilePush, label: adminText("shell.adminNav.adminNavigation.items.mobilePush")),
      Door(name: "debug", icon: .debug, label: adminText("shell.adminNav.adminNavigation.items.sessionDebug"))
    ].filter { $0.name != "safeguarding" || session.viewer.safeguardingReviewer }
  }

  var body: some View {
    AdminScreen(title: adminText("shell.adminNav.adminNavigation.items.superUsers"), path: session.route.path) {
      NessieSection {
        ForEach(doors) { door in
          NessieListRow(door.label, leading: .icon(door.icon), accessory: .chevron) {
            session.open("/admin/advanced/" + door.name)
          }
        }
      }
    }
  }
}
