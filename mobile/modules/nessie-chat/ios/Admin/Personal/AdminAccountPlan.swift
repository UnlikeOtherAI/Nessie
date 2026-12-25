import NessieUI
import SwiftUI

/// A linked AI plan: its models, re-linking and disconnecting.
struct AdminAccountPlan: View {
  let session: AdminSession
  let subscriptionID: String
  let onGone: () -> Void
  @StateObject var runner = AdminPersonalRunner()
  @State var linking = false
  @State var disconnecting = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalLoad(
        key: "plan-\(subscriptionID)-\(runner.version)",
        failure: adminText("settingsConnections.accountPage.loadError"),
        load: {
          let subscriptions = try await session.get(adminSubscriptionPath)
          let providers = try? await session.get(adminSubscriptionPath + "/providers")
          return .object(["subscriptions": subscriptions, "providers": providers ?? .null])
        }
      ) { data in
        if let subscription = data["subscriptions"].items.first(where: { $0.id == subscriptionID }) {
          plan(subscription, providers: data["providers"]["providers"].items)
        }
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  @ViewBuilder private func plan(_ subscription: ChatValue, providers: [ChatValue]) -> some View {
    let provider = providers.first { $0["key"].text == subscription["provider"].text }
    models(subscription)
    NessieButtonRow {
      NessieButton(
        adminText("settingsConnections.subscription.refreshModels"), icon: .refresh, isLoading: runner.isBusy
      ) { refreshModels() }
      .disabled(subscription["status"].text != "active")
      if provider != nil {
        NessieButton(adminText("settingsConnections.subscription.link"), icon: .key) { linking = true }
      }
      NessieButton(adminText("settingsConnections.subscription.disconnect"), destructive: true) {
        disconnecting = true
      }
    }
    .nessiePageMargin()
    .nessieConfirm(
      adminText(
        "settingsConnections.subscription.disconnectTitle",
        ["provider": subscription["displayName"].text]),
      isPresented: $disconnecting, message: adminText("settingsConnections.subscription.disconnectBody"),
      confirmTitle: adminText("settingsConnections.subscription.disconnect"),
      cancelTitle: adminText("common.cancel"), destructive: true
    ) { disconnect() }
    .nessieSheet(linkTitle(provider), isPresented: $linking, size: .large) {
      if let provider {
        AdminPlanLink(session: session, provider: provider, subscriptionID: subscriptionID) {
          linking = false
          runner.refresh()
        }
      }
    }
  }

  private func linkTitle(_ provider: ChatValue?) -> String {
    adminText(
      "settingsConnections.subscription.linkTitle", ["provider": provider?["displayName"].text ?? ""])
  }

  @ViewBuilder private func models(_ subscription: ChatValue) -> some View {
    NessieSectionHeader(adminText("settingsConnections.subscription.models"))
    AdminPersonalHint(text: adminText("settingsConnections.subscription.listingNotice"))
    if !subscription["error"].text.isEmpty {
      NessieNotice(subscription["error"].text, tone: .danger)
        .nessiePageMargin()
    } else if subscription["models"].items.isEmpty {
      NessieEmptyState(adminText("settingsConnections.subscription.noModels"))
    }
    if !subscription["models"].items.isEmpty {
      NessieSection {
        ForEach(subscription["models"].items, id: \.self) { model in
          NessieListRow(model["displayName"].text, subtitle: detail(model), subtitleLines: 8)
        }
      }
    }
  }

  private func availability(_ value: String) -> String {
    switch value {
    case "listed": return adminText("settingsConnections.subscription.modelListed")
    case "unavailable": return adminText("settingsConnections.subscription.modelUnavailable")
    default: return adminText("settingsConnections.subscription.modelUnverified")
    }
  }

  private func detail(_ model: ChatValue) -> String {
    [
      model["model"].text, availability(model["availability"].text), model["description"].text,
      model["accessReason"].text
    ].filter { !$0.isEmpty }.joined(separator: "\n")
  }

  private func refreshModels() {
    runner.run {
      _ = try await session.post(
        adminSubscriptionPath + "/" + adminSegment(subscriptionID) + "/models/refresh")
    }
  }

  private func disconnect() {
    runner.run(reload: false) {
      _ = try await session.delete(adminSubscriptionPath + "/" + adminSegment(subscriptionID))
      onGone()
    }
  }
}
