import NessieUI
import SwiftUI

/// The one Browserbase account behind the cloud browsers of this Nessie installation.
/// The provider's rate is set in UnlikeOtherAI; an App Store app does not link to where money is managed.
struct AdvancedCloudBrowsersScreen: View {
  let session: AdminSession
  @StateObject private var actions = AdvancedActions()
  @State private var connecting = false
  @State private var disconnecting = false

  private let path = "/api/v1/executors/browser-cloud/connections"

  var body: some View {
    AdminScreen(
      title: adminText("browserCloud.platform.title"), path: session.route.path,
      onRefresh: { await actions.refresh() }
    ) {
      AdvancedNotice(adminText("browserCloud.platform.operatorHelp"))
      AdvancedOutcome(actions: actions)
      AdvancedRead(
        key: "connections", version: actions.version,
        failure: adminText("browserCloud.cloud.accountsLoadFailed"),
        load: { try await session.get(path)["connections"].items.first { $0["scope"].text == "platform" } ?? .null },
        content: { account in connection(account) })
    }
  }

  private func connection(_ account: ChatValue) -> some View {
    let status = account["status"].text
    let connect = status == "active" ? adminText("browserCloud.connection.replace")
      : account.advancedIsNull ? adminText("browserCloud.connection.connect")
      : adminText("browserCloud.connection.reconnect")
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieListRow(
          adminText("browserCloud.platform.title"), subtitle: usage(account), accessory: standing(status),
          subtitleLines: 4)
      }
      AdvancedButton(connect, variant: .primary) { connecting = true }
      if !account.advancedIsNull && status != "disabled" {
        AdvancedButton(
          adminText("browserCloud.cloud.disconnect"), destructive: true, loading: actions.busy == "disconnect"
        ) { disconnecting = true }
      }
    }
    .nessieSheet(connect, isPresented: $connecting, size: .large) {
      AdvancedBrowserKey(session: session, account: account, title: connect) { notice in
        connecting = false
        actions.refresh()
        actions.notice = notice
      }
    }
    .nessieConfirm(
      adminText("browserCloud.cloud.disconnectTitle"), isPresented: $disconnecting,
      message: adminText("browserCloud.platform.disconnectWarning"),
      confirmTitle: adminText("browserCloud.cloud.disconnect"), cancelTitle: adminText("common.cancel")
    ) {
      actions.run("disconnect", saying: adminText("browserCloud.cloud.disconnectFailed")) {
        try await session.delete(path + "/" + advancedSegment(account.id))
        actions.refresh()
      }
    }
  }

  private func usage(_ account: ChatValue) -> String? {
    if account.advancedIsNull { return nil }
    return adminText("browserCloud.platform.usageStatus", [
      "running": AdvancedCopy.number(account["liveSessions"].advancedNumber ?? 0),
      "pending": AdvancedCopy.number(account["pendingBillingSessions"].advancedNumber ?? 0),
      "review": AdvancedCopy.number(account["reconciliationSessions"].advancedNumber ?? 0)
    ])
  }

  private func standing(_ status: String) -> NessieRowAccessory {
    switch status {
    case "active": return .pill(adminText("browserCloud.cloud.connected"), tone: .success)
    case "needs_attention": return .pill(adminText("browserCloud.cloud.needsAttention"), tone: .warning)
    default: return .pill(adminText("browserCloud.cloud.disconnected"), tone: .neutral)
    }
  }
}

/// Checks and keeps the provider's key. The key stays in this view until the server has it.
private struct AdvancedBrowserKey: View {
  let session: AdminSession
  let account: ChatValue
  let title: String
  let saved: (String) -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var key = ""
  @State private var project = ""
  @State private var tried = false

  private var connected: Bool { account["status"].text == "active" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedNotice(adminText("browserCloud.platform.keyHelp"))
      AdvancedOutcome(actions: actions)
      AdvancedInput(
        label: adminText("browserCloud.connection.apiKey"), text: $key, placeholder: placeholder, required: true,
        help: adminText("browserCloud.connection.storedKeyHelp"), error: missing(key), secure: true)
      AdvancedInput(
        label: adminText("browserCloud.platform.projectId"), text: $project, required: true,
        help: adminText("browserCloud.platform.verifyHelp"), error: missing(project), code: true)
      AdvancedButton(
        actions.busy == nil ? title : adminText("browserCloud.connection.verify"), variant: .primary,
        loading: actions.busy != nil, action: save)
    }
    .onAppear { if project.isEmpty { project = account["projectId"].text } }
    .onDisappear { key = "" }
  }

  private var placeholder: String {
    if connected { return adminText("browserCloud.connection.replaceKeyPlaceholder") }
    return account.advancedIsNull ? adminText("browserCloud.connection.keyPrefix")
      : adminText("browserCloud.connection.reconnectPlaceholder")
  }

  private func missing(_ text: String) -> String? {
    tried && text.advancedTrimmed.isEmpty ? adminText("common.required") : nil
  }

  private func save() {
    tried = true
    guard !key.advancedTrimmed.isEmpty, !project.advancedTrimmed.isEmpty else { return }
    actions.run("save", saying: adminText("browserCloud.connection.keyFailed"), exactly: true) {
      try await session.post("/api/v1/executors/browser-cloud/connections", [
        "apiKey": key.advancedTrimmed, "projectId": project.advancedTrimmed, "scope": "platform"
      ])
      key = ""
      let notice = connected ? adminText("browserCloud.connection.keyReplaced")
        : account.advancedIsNull ? adminText("browserCloud.connection.connected")
        : adminText("browserCloud.connection.reconnected")
      saved(notice)
    }
  }
}
