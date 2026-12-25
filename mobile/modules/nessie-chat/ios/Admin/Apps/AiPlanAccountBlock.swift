import NessieUI
import SwiftUI

/// A personal AI plan: the models it lists, linking it again and disconnecting it.
struct AiPlanAccountBlock: View {
  let session: AdminSession
  let subscriptionID: String
  let onGone: () -> Void

  @State private var providers: [ChatValue] = []
  @State private var linking = false
  @State private var disconnecting = false
  @State private var turn = 0
  @StateObject private var write = AppsWrite()

  private var path: String {
    "/api/v1/inference/model-subscriptions/\(adminSegment(subscriptionID))"
  }

  var body: some View {
    AppsRead(
      session, key: "plan-\(subscriptionID)-\(turn)",
      fallback: adminText("settingsConnections.accountPage.loadError")
    ) {
      try await session.get("/api/v1/inference/model-subscriptions")
    } content: { data, _ in
      if let row = data.items.first(where: { $0.id == subscriptionID }) {
        content(row)
      }
    }
    .task {
      let answer = try? await session.get("/api/v1/inference/model-subscriptions/providers")
      providers = answer?["providers"].items ?? []
    }
  }

  private func availability(_ word: String) -> String {
    switch word {
    case "listed": return adminText("settingsConnections.subscription.modelListed")
    case "unavailable": return adminText("settingsConnections.subscription.modelUnavailable")
    default: return adminText("settingsConnections.subscription.modelUnverified")
    }
  }

  private func content(_ row: ChatValue) -> some View {
    let provider = providers.first { $0["key"].text == row["provider"].text }
    let models = row["models"].items
    let disconnect = adminText("settingsConnections.subscription.disconnect")
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("settingsConnections.subscription.models"))
      AppsProse(text: adminText("settingsConnections.subscription.listingNotice"))
      if let error = row["error"].appsText {
        NessieNotice(error, tone: .danger).nessiePageMargin()
      } else if models.isEmpty {
        AppsProse(text: adminText("settingsConnections.subscription.noModels"))
      }
      if !models.isEmpty {
        NessieSection {
          ForEach(models, id: \.self) { model in
            let lines = [
              model["model"].text, availability(model["availability"].text),
              model["description"].text, model["accessReason"].text,
            ]
            NessieListRow(
              model["displayName"].text,
              subtitle: lines.filter { !$0.isEmpty }.joined(separator: "\n"), subtitleLines: 8)
          }
        }
      }
      AppsFailure(message: write.failure)
      AppsAction(
        title: write.busy
          ? adminText("settingsConnections.subscription.refreshingModels")
          : adminText("settingsConnections.subscription.refreshModels"),
        disabled: write.busy || row["status"].text != "active", action: refreshModels)
      if provider != nil {
        AppsAction(title: adminText("settingsConnections.subscription.link"), variant: .primary) {
          linking = true
        }
      }
      AppsAction(title: disconnect, destructive: true, disabled: write.busy) { disconnecting = true }
    }
    .nessieConfirm(
      adminText(
        "settingsConnections.subscription.disconnectTitle", ["provider": row["displayName"].text]),
      isPresented: $disconnecting,
      message: adminText("settingsConnections.subscription.disconnectBody"),
      confirmTitle: disconnect, cancelTitle: adminText("common.cancel")
    ) { remove() }
    .nessieSheet(linkTitle(provider), isPresented: $linking) {
      if linking, let provider {
        if provider["authStrategy"].text == "oauth_device" {
          AiPlanDeviceSignIn(
            session: session, provider: provider, subscriptionID: subscriptionID, onClose: finished)
        } else {
          AiPlanKeyForm(
            session: session, provider: provider, subscriptionID: subscriptionID, onClose: finished)
        }
      }
    }
  }

  private func linkTitle(_ provider: ChatValue?) -> String {
    let name = ["provider": provider?["displayName"].text ?? ""]
    return provider?["authStrategy"].text == "oauth_device"
      ? adminText("settingsConnections.device.title", name)
      : adminText("settingsConnections.subscription.linkTitle", name)
  }

  private func finished() {
    linking = false
    turn += 1
  }

  private func refreshModels() {
    write.run(session, fallback: adminText("common.forms.actionFailed")) {
      try await session.post("\(path)/models/refresh")
      turn += 1
    }
  }

  private func remove() {
    write.run(session, fallback: adminText("common.forms.actionFailed")) {
      try await session.delete(path)
      onGone()
    }
  }
}
