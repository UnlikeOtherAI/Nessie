import NessieUI
import SwiftUI

/// The AI tab: personal plans linked with a key or a sign-in, then the plans and models a person's own
/// computers serve.
struct AdminAccountsPlans: View {
  let session: AdminSession
  @ObservedObject var parent: AdminPersonalRunner
  @State var linking: ChatValue?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("settingsConnections.subscription.title"))
      AdminPersonalHint(text: adminText("settingsConnections.subscription.description"))
      AdminPersonalLoad(
        key: "plan-providers", failure: adminText("settingsConnections.subscription.loadError"),
        load: { try await session.get(adminSubscriptionPath + "/providers") }
      ) { data in
        providers(data)
      }
      AdminAccountsList(session: session, parent: parent, purpose: "ai")
      AdminInferenceHosts(session: session, role: "chatgpt")
      AdminInferenceHosts(session: session, role: "local_weights")
    }
    .nessieSheet(sheetTitle, isPresented: sheetShown, size: .large) {
      if let linking {
        AdminPlanLink(session: session, provider: linking) {
          self.linking = nil
          parent.refresh()
        }
      }
    }
  }

  @ViewBuilder private func providers(_ data: ChatValue) -> some View {
    if data["available"].yes {
      NessieSection {
        ForEach(data["providers"].items, id: \.self) { provider in
          NessieListRow(
            adminText(
              "settingsConnections.subscription.linkProvider", ["provider": provider["displayName"].text]),
            leading: .icon(.plus)
          ) { linking = provider }
        }
      }
    } else {
      NessieEmptyState(
        adminText("settingsConnections.subscription.notAvailable"),
        message: adminText("settingsConnections.subscription.vaultNotice"))
    }
  }

  private var sheetTitle: String {
    adminText(
      "settingsConnections.subscription.linkTitle", ["provider": linking?["displayName"].text ?? ""])
  }

  private var sheetShown: Binding<Bool> {
    Binding(get: { linking != nil }, set: { if !$0 { linking = nil } })
  }
}
