import NessieUI
import SwiftUI

/// The listing the person is adding to the team, for the install sheet.
struct StoreInstallTarget: Equatable {
  let slug: String
  var name = ""

  /// The sheet's heading, naming the agent and the team it joins when both are known.
  func title(team: String) -> String {
    if name.isEmpty { return adminText("agentStore.listing.addToTeam") }
    if team.isEmpty { return adminText("agentStore.install.titleNoTeam", ["name": name]) }
    return adminText("agentStore.install.title", ["name": name, "team": team])
  }
}

/// `/admin/agent-store`: browse the shelves, or see what you have published.
struct AgentStoreScreen: View {
  let session: AdminSession
  @State private var view: String
  @State private var installing: StoreInstallTarget?
  @State private var picking = false

  init(session: AdminSession) {
    self.session = session
    _view = State(initialValue: session.query["view"] == "yours" ? "yours" : "browse")
    let slug = session.query["install"] ?? ""
    _installing = State(initialValue: slug.isEmpty ? nil : StoreInstallTarget(slug: slug))
  }

  var body: some View {
    AdminScreen(title: adminText("agents.list.title"), path: session.route.path) {
      StoreHomeTabs(session: session, selected: "/admin/agent-store")
      StoreBlock {
        NessieSegmentedControl(
          adminText("agentStore.store.viewsLabel"), selection: $view,
          options: [
            NessieOption("browse", adminText("agentStore.store.browse")),
            NessieOption("yours", adminText("agentStore.store.yours"))
          ])
        NessieButton(adminText("agentStore.store.publishAgent"), variant: .primary, fullWidth: true) { picking = true }
      }
      if view == "yours" {
        StoreMineList(session: session)
      } else {
        StoreBrowse(session: session, install: { installing = $0 })
      }
    }
    .nessieSheet(adminText("agentStore.picker.title"), isPresented: $picking, size: .large) {
      StorePublishPicker(session: session, close: { picking = false })
    }
    .nessieSheet(
      installing?.title(team: session.viewer.teamName) ?? "",
      isPresented: Binding(get: { installing != nil }, set: { if !$0 { installing = nil } }), size: .large
    ) {
      if let installing {
        StoreInstallForm(session: session, slug: installing.slug, close: { self.installing = nil })
      }
    }
  }
}
