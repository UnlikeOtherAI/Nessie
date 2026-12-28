import NessieUI
import SwiftUI

/// The accounts connected for this app, with what each may be repaired, changed or removed by its viewer.
struct AppAccountsTab: View {
  let session: AdminSession
  let app: ChatValue
  let onReconnect: (ChatValue) -> Void
  let onConnect: () -> Void
  let onChanged: () -> Void

  @State private var editing: ChatValue?
  @State private var showingEditor = false
  @State private var disconnecting: ChatValue?
  @State private var confirmingDisconnect = false
  @State private var confirmingRemove = false
  @State private var removeTargets: [String] = []
  @State private var removed: Set<String> = []
  @State private var refreshed: [String: String] = [:]
  @State private var refreshFailed: [String: String] = [:]
  @StateObject private var write = AppsWrite()

  private static let connectorIDs = [
    "b0c7e6d2-7e2a-4f1a-9c3e-000000000005", "b0c7e6d2-7e2a-4f1a-9c3e-000000000006",
    "85f03a95-58ce-48db-848d-c8728e24ec85", "a752c238-2e4e-4ba4-9e12-90a5e288888b",
  ]

  private var connections: [ChatValue] { app["connections"].items.filter { !removed.contains($0.id) } }
  private var available: Bool { app["availableForNewConnections"].appsBool != false }
  private var removable: Bool {
    !connections.isEmpty && connections.allSatisfy { $0["canDisconnect"].yes }
  }

  private func canEdit(_ row: ChatValue) -> Bool {
    row["canDisconnect"].yes && !app["managedByIntegration"].yes
      && !["system", "organization"].contains(row["scopeType"].text)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if connections.isEmpty {
        NessieEmptyState(
          adminText("apps.detail.noAccounts"), message: adminText("apps.detail.connectAccountBody"),
          icon: .connections)
      }
      ForEach(connections, id: \.id) { row in account(row) }
      AppsFailure(message: write.failure)
      if available && !app["managedByIntegration"].yes && app["nessieApp"].text != "builtin" {
        AppMandatorySettings(session: session, appID: app.id)
      }
      if available {
        AppsAction(
          title: connections.isEmpty ? adminText("apps.app.connect") : adminText("apps.detail.connectAnother"),
          action: onConnect)
      }
      if removable {
        AppsAction(title: adminText("apps.detail.removeAllAccounts"), destructive: true, disabled: write.busy) {
          removeTargets = connections.map(\.id)
          confirmingRemove = true
        }
      }
    }
    .onChange(of: removable ? Set(connections.map(\.id)) : []) { _, _ in confirmingRemove = false }
    .nessieSheet(adminText("apps.audience.edit"), isPresented: $showingEditor, size: .large) {
      if let editing, showingEditor {
        AppAudienceEditor(session: session, connection: editing) {
          showingEditor = false
          onChanged()
        } onCancel: {
          showingEditor = false
        }
      }
    }
    .nessieConfirm(
      adminText("apps.detail.disconnectTitle", ["name": disconnecting?["displayName"].text ?? ""]),
      isPresented: $confirmingDisconnect, message: adminText("apps.detail.disconnectBody"),
      confirmTitle: adminText("apps.detail.disconnect"), cancelTitle: adminText("apps.connect.cancel"),
      destructive: true, onConfirm: disconnect
    )
    .nessieConfirm(
      adminText("apps.detail.removeTitle", ["name": app["displayName"].text]),
      isPresented: $confirmingRemove, message: adminText("apps.detail.removeBody"),
      confirmTitle: adminText("apps.detail.removeAllAccounts"), cancelTitle: adminText("apps.connect.cancel"),
      destructive: true, onConfirm: removeAll)
  }

  @ViewBuilder private func account(_ row: ChatValue) -> some View {
    let status = row["status"].text
    let words = AppsText.connection(status)
    let name = row["displayName"].text
    let lines = [
      words.sentence, connected(row["lastConnectedAt"].text),
      status == "disabled" ? adminText("apps.detail.switchedOffHelp") : nil,
    ]
    NessieSection {
      NessieListRow(
        row["accountLabel"].appsText.map { "\(name) · \($0)" } ?? name,
        subtitle: lines.compactMap { $0 }.joined(separator: "\n"),
        accessory: .pill(words.label, tone: words.tone), subtitleLines: 8)
      if !row["fullToolset"].appsMissing && row["canRefreshCapabilities"].yes
        && Self.connectorIDs.contains(app.id) {
        NessieSwitchRow(
          adminText("apps.nativeTools.tools"),
          detail: row["fullToolset"].yes ? adminText("apps.nativeTools.full") : adminText("apps.nativeTools.basic"),
          isOn: Binding(get: { row["fullToolset"].yes }, set: { toolset(row, full: $0) }),
          isBusy: write.busy)
      }
    }
    if let message = row["errorMessage"].appsText { NessieNotice(message, tone: .danger).nessiePageMargin() }
    if row["canReconnect"].yes && ["error", "expired", "connecting"].contains(status) {
      AppsAction(
        title: status == "connecting" ? adminText("apps.app.finishSetup") : adminText("apps.app.reconnect")
      ) {
        onReconnect(row)
      }
    }
    if row["canRefreshCapabilities"].yes {
      AppsAction(
        title: write.busy ? adminText("apps.detail.refreshing") : adminText("apps.detail.refreshCapabilities"),
        disabled: write.busy
      ) {
        refresh(row)
      }
    }
    if let message = refreshed[row.id] { NessieNotice(message, tone: .success).nessiePageMargin() }
    if let message = refreshFailed[row.id] { NessieNotice(message, tone: .danger).nessiePageMargin() }
    if canEdit(row) {
      AppsAction(title: adminText("apps.audience.edit")) {
        editing = row
        showingEditor = true
      }
    }
    if row["canDisconnect"].yes {
      AppsAction(title: adminText("apps.detail.disconnect"), destructive: true, disabled: write.busy) {
        disconnecting = row
        confirmingDisconnect = true
      }
    }
  }

  private func connected(_ iso: String) -> String? {
    guard let date = AppsText.parsed(iso) else { return nil }
    let elapsed = Date().timeIntervalSince(date)
    if elapsed < 60 { return adminText("apps.detail.connectedJustNow") }
    if elapsed >= 30 * 86_400 { return adminText("apps.detail.connectedOn", ["date": AppsText.date(iso)]) }
    return adminText("apps.detail.connectedAgo", ["time": AppsText.relative(iso)])
  }

  private func toolset(_ row: ChatValue, full: Bool) {
    write.run(session, fallback: adminText("apps.nativeTools.failed")) {
      try await session.post("/api/v1/integrations/app-connections/\(adminSegment(row.id))/toolset", ["full": full])
      onChanged()
    }
  }

  private func refresh(_ row: ChatValue) {
    refreshed[row.id] = nil
    refreshFailed[row.id] = nil
    write.run(session, fallback: adminText("apps.detail.refreshFailed")) {
      let answer = try await session.post(
        "/api/v1/integrations/app-connections/\(adminSegment(row.id))/refresh-capabilities")
      switch answer["status"].text {
      case "connected":
        refreshed[row.id] = adminText(
          "apps.detail.capabilitiesUpdated", ["count": String(answer["toolCount"].count)])
      case "disabled": refreshFailed[row.id] = adminText("apps.detail.capabilitiesRefreshDisabled")
      case "connecting": refreshFailed[row.id] = adminText("apps.detail.capabilitiesStillConnecting")
      default: refreshFailed[row.id] = adminText("apps.detail.capabilitiesRefreshReconnect")
      }
      onChanged()
    }
  }

  private func disconnect() {
    guard let row = disconnecting else { return }
    write.run(session, fallback: adminText("apps.detail.disconnectError")) {
      try await session.delete("/api/v1/integrations/app-connections/\(adminSegment(row.id))")
      onChanged()
    }
  }

  private func removeAll() {
    let ids = removeTargets
    guard removable, Set(ids) == Set(connections.map(\.id)) else { return }
    write.run(session, fallback: adminText("apps.detail.removeError")) {
      // A later refusal does not undo earlier removals. Keep an old read
      // from offering those IDs again while we reload the remaining accounts.
      defer { onChanged() }
      for id in ids {
        try await session.delete("/api/v1/integrations/app-connections/\(adminSegment(id))")
        removed.insert(id)
      }
    }
  }
}

/// Changes who an account is for and the name it is told apart by.
struct AppAudienceEditor: View {
  let session: AdminSession
  let connection: ChatValue
  let onSaved: () -> Void
  let onCancel: () -> Void

  @State private var draft = AppAudienceDraft()
  @State private var label = ""
  @State private var started = false
  @StateObject private var write = AppsWrite()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(adminText("apps.nativeTools.account")) {
        NessieTextField(adminText("apps.nativeTools.account"), text: $label)
      }
      .nessiePageMargin()
      AppAudienceForm(session: session, draft: $draft)
      AppsFailure(message: write.failure)
      AppsAction(
        title: adminText("apps.audience.save"), variant: .primary, disabled: !draft.ready, loading: write.busy,
        action: save)
      AppsAction(title: adminText("apps.connect.cancel"), disabled: write.busy, action: onCancel)
    }
    .task {
      guard !started else { return }
      started = true
      label = connection["accountLabel"].text
      let scope = connection["scopeType"].text
      draft.choice = scope == "system" || scope == "organization" ? "user" : scope
      draft.scopeID = connection["scopeId"].text
      let custom = connection["customAudience"]
      draft.userIDs = custom["userIds"].appsStrings
      draft.projectIDs = custom["projectIds"].appsStrings
      draft.allProjects = custom["allProjects"].yes
    }
  }

  private func save() {
    var body: [String: Any] = [
      "scopeType": draft.choice, "accountLabel": label.trimmingCharacters(in: .whitespacesAndNewlines),
    ]
    if draft.choice == "project" || draft.choice == "channel" { body["scopeId"] = draft.scopeID }
    if draft.choice == "custom" { body["customAudience"] = draft.custom }
    write.run(session, fallback: adminText("apps.audience.failed")) {
      try await session.put(
        "/api/v1/integrations/app-connections/\(adminSegment(connection.id))/audience", body)
      onSaved()
    }
  }
}
