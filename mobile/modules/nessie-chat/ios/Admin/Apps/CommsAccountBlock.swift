import NessieUI
import SwiftUI

/// A Google, Microsoft or Slack account's status, permissions, included channels and removal.
struct CommsAccountBlock: View {
  let session: AdminSession
  let connectionID: String
  /// Set when another part of the page needs the person to see the permissions.
  @Binding var opensPermissions: Bool

  var body: some View {
    AppsRead(
      session, key: "comms-\(connectionID)",
      fallback: adminText("settingsConnections.accountPage.loadError")
    ) {
      try await session.get("/api/v1/comms/connections")
    } content: { data, reload in
      if let row = data["connections"].items.first(where: { $0.id == connectionID }) {
        CommsConnectionControls(
          session: session, connection: row, onChanged: reload, showPermissions: $opensPermissions)
      }
    }
  }
}

private struct CommsConnectionControls: View {
  let session: AdminSession
  let connection: ChatValue
  let onChanged: () -> Void
  @Binding var showPermissions: Bool

  @State private var detail: ChatValue?
  @State private var detailFailed = false
  @State private var grants: [ChatValue] = []
  @State private var showingGrants = false
  @State private var disconnecting = false
  @State private var deleting = false
  @State private var turn = 0
  @StateObject private var write = AppsWrite()

  private var provider: String { connection["provider"].text }
  private var providerName: String {
    switch provider {
    case "google": return "Google"
    case "microsoft": return "Microsoft"
    default: return "Slack"
    }
  }
  private var path: String { "/api/v1/comms/connections/\(adminSegment(connection.id))" }
  private var hasCatalog: Bool { provider == "google" || provider == "microsoft" }
  private var active: Bool { connection["status"].text == "active" }
  private var disconnected: Bool { connection["status"].text == "disconnected" }
  private var capabilities: [ChatValue] { detail?["capabilities"].items ?? [] }

  private func usable(_ capabilityID: String) -> Bool {
    capabilities.contains {
      $0.id == capabilityID && $0["granted"].yes && !$0["blocked"].yes
    }
  }

  private var canAddGrant: Bool { active && usable("calendar.write") }
  private var canGrant: Bool {
    provider == "google" && detail != nil
      && (canAddGrant || grants.contains { $0["connectionId"].text == connection.id })
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      status
      AppsFailure(message: write.failure)
      actions
      resources
      AppsAction(
        title: adminText("settingsConnections.card.disconnect"), destructive: true,
        disabled: disconnected || write.busy
      ) { disconnecting = true }
      AppsAction(
        title: adminText("settingsConnections.card.deleteImported"), destructive: true,
        disabled: write.busy
      ) { deleting = true }
    }
    .task(id: turn) { await load() }
    .nessieConfirm(
      adminText("settingsConnections.card.disconnectTitle", ["provider": providerName]),
      isPresented: $disconnecting,
      message: adminText("settingsConnections.card.disconnectBody", ["provider": providerName]) + " "
        + adminText("settingsConnections.card.disconnectPreservesImported"),
      confirmTitle: adminText("settingsConnections.card.disconnect"), cancelTitle: adminText("common.cancel")
    ) { remove(path) }
    .nessieConfirm(
      adminText("settingsConnections.card.deleteTitle"), isPresented: $deleting,
      message: adminText("settingsConnections.card.deleteBody"),
      confirmTitle: adminText("settingsConnections.card.deleteImported"),
      cancelTitle: adminText("common.cancel")
    ) { remove("\(path)/data") }
    .nessieSheet(
      adminText("settingsConnections.permissions.title"), isPresented: $showPermissions, size: .large
    ) {
      if showPermissions {
        CommsPermissionsBlock(
          session: session, provider: provider, connectionID: connection.id, capabilities: capabilities
        ) { turn += 1 }
      }
    }
    .nessieSheet(
      adminText("settingsConnections.send.acting"), isPresented: $showingGrants, size: .large
    ) {
      if showingGrants {
        SendGrantsBlock(
          session: session, connection: connection, grants: grants, canAdd: canAddGrant
        ) { turn += 1 }
      }
    }
  }

  private func load() async {
    detailFailed = false
    do {
      let next = try await session.get(path)
      if Task.isCancelled { return }
      detail = next
    } catch is CancellationError {
      return
    } catch {
      detailFailed = true
    }
    if provider == "google" {
      let answer = try? await session.get("/api/v1/comms/gmail/send-grants")
      grants = answer?["grants"].items ?? []
    }
  }

  private var status: some View {
    let imported = connection["initialSyncCompletedAt"].text
    let synced = connection["lastSuccessfulSyncAt"].text
    return NessieSection {
      NessieListRow(
        adminText("settingsConnections.card.statusData"),
        subtitle: hasCatalog
          ? adminText("settingsConnections.card.providerManaged", ["provider": providerName])
          : connection["grantedScopes"].appsStrings.joined(separator: ", "),
        subtitleLines: 8)
      NessieValueRow(
        adminText("settingsConnections.card.importedHistory"),
        value: imported.isEmpty
          ? adminText("settingsConnections.card.importPending")
          : adminText("settingsConnections.card.importedAt", ["date": AppsText.dateTime(imported)]))
      NessieValueRow(
        adminText("settingsConnections.card.lastSync"),
        value: synced.isEmpty
          ? adminText("settingsConnections.card.never") : AppsText.dateTime(synced))
      if connection["resourceCount"].count > 0 {
        NessieValueRow(adminText("settingsConnections.card.includedResources"), value: resourceSummary)
      }
    }
  }

  private var resourceSummary: String {
    let total = connection["resourceCount"].count
    let included = connection["syncedResourceCount"].count
    if total == 1 {
      return included == 1
        ? adminText("settingsConnections.card.resourcesOneIncluded")
        : adminText("settingsConnections.card.resourcesOneExcluded")
    }
    let count = ["count": String(total)]
    if included == total { return adminText("settingsConnections.card.resourcesAllIncluded", count) }
    if included == 0 { return adminText("settingsConnections.card.resourcesNoneIncluded", count) }
    return adminText(
      "settingsConnections.card.resourcesSomeIncluded",
      ["included": String(included), "total": String(total)])
  }

  @ViewBuilder private var actions: some View {
    if !active {
      AppsAction(
        title: adminText("settingsConnections.card.signInAgain", ["provider": providerName]),
        variant: .primary, disabled: write.busy, action: signInAgain)
    } else if provider == "google" && usable("gmail.read") {
      AppsAction(title: adminText("settingsConnections.card.openMail")) {
        session.open("/mail/gmail/\(adminSegment(connection.id))")
      }
    }
    AppsAction(
      title: write.busy
        ? adminText("settingsConnections.card.resyncing") : adminText("settingsConnections.card.resync"),
      disabled: disconnected || write.busy, action: resync)
    if (hasCatalog && !capabilities.isEmpty) || canGrant {
      NessieSection {
        if hasCatalog && !capabilities.isEmpty {
          NessieListRow(
            adminText("settingsConnections.permissions.title"),
            subtitle: adminText("settingsConnections.permissions.description"), accessory: .chevron,
            subtitleLines: 4
          ) { showPermissions = true }
        }
        if canGrant {
          NessieListRow(adminText("settingsConnections.send.acting"), accessory: .chevron) {
            showingGrants = true
          }
        }
      }
    }
  }

  @ViewBuilder private var resources: some View {
    let rows = detail?["resources"].items ?? []
    NessieSectionHeader(adminText("settingsConnections.card.includedResources"))
    if detailFailed {
      NessieErrorState(adminText("settingsConnections.card.resourcesError"), layout: .inline) { turn += 1 }
    } else if detail == nil {
      NessieSpinner(adminText("settingsConnections.card.resourcesLoading"))
    } else if rows.isEmpty {
      AppsProse(text: adminText("settingsConnections.card.resourcesEmpty"))
    } else {
      NessieSection {
        ForEach(rows, id: \.id) { resource in
          NessieSwitchRow(
            resource["name"].appsText ?? resource["externalId"].text,
            detail: AppsText.join([resource["resourceType"].appsText, resource["visibility"].appsText]),
            isOn: Binding(
              get: { resource["syncEnabled"].yes }, set: { include(resource.id, $0) })
          )
          .disabled(write.busy || !resource["userHasAccess"].yes)
        }
      }
    }
  }

  private func include(_ resourceID: String, _ enabled: Bool) {
    write.run(session, fallback: adminText("common.forms.actionFailed")) {
      try await session.patch(
        "\(path)/resources", ["resources": [["resourceId": resourceID, "syncEnabled": enabled]]])
      turn += 1
    }
  }

  private func signInAgain() {
    write.run(session, fallback: adminText("settingsConnections.permissions.requestError")) {
      let answer = try await session.post(
        "/api/v1/comms/connections/\(provider)/start", ["connectionId": connection.id])
      session.openExternal(answer["authorizeUrl"].text)
    }
  }

  private func resync() {
    write.run(session, fallback: adminText("common.forms.actionFailed")) {
      try await session.post("\(path)/resync")
      onChanged()
    }
  }

  private func remove(_ target: String) {
    write.run(session, fallback: adminText("common.forms.actionFailed")) {
      try await session.delete(target)
      onChanged()
      turn += 1
    }
  }
}
