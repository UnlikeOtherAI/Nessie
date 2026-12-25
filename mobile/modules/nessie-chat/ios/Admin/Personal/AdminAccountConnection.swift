import AuthenticationServices
import NessieUI
import SwiftUI

private let adminConnectionsPath = "/api/v1/comms/connections"
private let adminSendGrantsPath = "/api/v1/comms/gmail/send-grants"

private func adminProviderName(_ provider: String) -> String {
  ["google": "Google", "microsoft": "Microsoft", "slack": "Slack"][provider] ?? provider
}

/// A Google, Microsoft or Slack connection: sync state, permissions, calendar assistance and removal.
struct AdminAccountConnection: View {
  let session: AdminSession
  let connectionID: String
  @Binding var reviewPermissions: Bool
  @StateObject var runner = AdminPersonalRunner()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalLoad(
        key: "connection-\(connectionID)-\(runner.version)",
        failure: adminText("settingsConnections.accountPage.loadError"),
        load: { try await read() }
      ) { data in
        if let row = data["connections"].items.first(where: { $0.id == connectionID }) {
          AdminConnectionPage(
            session: session, row: row, detail: data["detail"], providers: data["providers"],
            grants: data["grants"], reviewPermissions: $reviewPermissions, runner: runner)
        }
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  private func read() async throws -> ChatValue {
    let connections = try await session.get(adminConnectionsPath)
    let detail = try? await session.get(adminConnectionsPath + "/" + adminSegment(connectionID))
    let providers = try? await session.get("/api/v1/comms/providers")
    let grants = try? await session.get(adminSendGrantsPath)
    return .object([
      "connections": connections["connections"], "detail": detail ?? .null,
      "providers": providers ?? .null, "grants": grants?["grants"] ?? .null
    ])
  }
}

struct AdminConnectionPage: View {
  let session: AdminSession
  let row: ChatValue
  let detail: ChatValue
  let providers: ChatValue
  let grants: ChatValue
  @Binding var reviewPermissions: Bool
  @ObservedObject var runner: AdminPersonalRunner
  @Environment(\.webAuthenticationSession) var browser
  @State var assisting = false

  private var provider: String { row["provider"].text }
  private var name: String { adminProviderName(provider) }
  private var hasCatalog: Bool { provider == "google" || provider == "microsoft" }
  private var capabilities: [ChatValue] { detail["capabilities"].items }
  private var disconnected: Bool { row["status"].text == "disconnected" }

  private func usable(_ capability: String) -> Bool {
    capabilities.contains { $0.id == capability && $0["granted"].yes && !$0["blocked"].yes }
  }

  private var calendarWrite: Bool { row["status"].text == "active" && usable("calendar.write") }

  private var canGrant: Bool {
    guard provider == "google", detail != .null else { return false }
    return calendarWrite || grants.items.contains { $0["connectionId"].text == row.id }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      status
      actions
      doorways
      AdminConnectionResources(session: session, row: row, detail: detail, runner: runner)
      AdminConnectionRemoval(session: session, connectionID: row.id, provider: name, runner: runner,
        disconnected: disconnected)
    }
    .nessieSheet(
      adminText("settingsConnections.permissions.title"), isPresented: $reviewPermissions, size: .large
    ) {
      AdminConnectionPermissions(
        session: session, row: row, capabilities: capabilities, providers: providers, runner: runner)
    }
    .nessieSheet(adminText("settingsConnections.send.acting"), isPresented: $assisting, size: .large) {
      AdminCalendarGrants(
        session: session, connection: row, grants: grants.items, canAdd: calendarWrite, parent: runner)
    }
  }

  private var status: some View {
    NessieSection(adminText("settingsConnections.card.statusData")) {
      NessieListRow(
        hasCatalog
          ? adminText("settingsConnections.card.providerManaged", ["provider": name])
          : row["grantedScopes"].items.map(\.text).joined(separator: ", "), titleLines: 6)
      NessieValueRow(
        adminText("settingsConnections.card.importedHistory"), value: imported)
      NessieValueRow(adminText("settingsConnections.card.lastSync"), value: lastSync)
      if row["resourceCount"].count > 0 {
        NessieValueRow(adminText("settingsConnections.card.includedResources"), value: included)
      }
    }
  }

  private var imported: String {
    let completed = row["initialSyncCompletedAt"].text
    return completed.isEmpty
      ? adminText("settingsConnections.card.importPending")
      : adminText("settingsConnections.card.importedAt", ["date": adminPersonalWhen(completed)])
  }

  private var lastSync: String {
    let synced = row["lastSuccessfulSyncAt"].text
    return synced.isEmpty ? adminText("settingsConnections.card.never") : adminPersonalWhen(synced)
  }

  private var included: String {
    let total = row["resourceCount"].count
    let synced = row["syncedResourceCount"].count
    if total == 1 {
      return synced == 1
        ? adminText("settingsConnections.card.resourcesOneIncluded")
        : adminText("settingsConnections.card.resourcesOneExcluded")
    }
    if synced == total {
      return adminText("settingsConnections.card.resourcesAllIncluded", ["count": String(total)])
    }
    if synced == 0 {
      return adminText("settingsConnections.card.resourcesNoneIncluded", ["count": String(total)])
    }
    return adminText(
      "settingsConnections.card.resourcesSomeIncluded",
      ["included": String(synced), "total": String(total)])
  }

  private var actions: some View {
    NessieButtonRow {
      if row["status"].text != "active" {
        NessieButton(
          adminText("settingsConnections.card.signInAgain", ["provider": name]), variant: .primary,
          isLoading: runner.busy == "sign-in"
        ) { signIn() }
      }
      NessieButton(
        adminText("settingsConnections.card.resync"), icon: .refresh, isLoading: runner.busy == "resync"
      ) { resync() }
      .disabled(disconnected)
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var doorways: some View {
    let mail = row["status"].text == "active" && provider == "google" && usable("gmail.read")
    let permissions = hasCatalog && !capabilities.isEmpty
    if mail || permissions || canGrant {
      NessieSection {
        if mail {
          NessieListRow(
            adminText("settingsConnections.card.openMail"), leading: .icon(.mail), accessory: .chevron
          ) { session.open("/mail/gmail/" + adminSegment(row.id)) }
        }
        if permissions {
          NessieListRow(
            adminText("settingsConnections.permissions.title"),
            subtitle: adminText("settingsConnections.permissions.description"), accessory: .chevron,
            subtitleLines: 4
          ) { reviewPermissions = true }
        }
        if canGrant {
          NessieListRow(adminText("settingsConnections.send.acting"), accessory: .chevron) {
            assisting = true
          }
        }
      }
    }
  }

  private func signIn() {
    runner.run("sign-in", failure: adminText("settingsConnections.permissions.requestError")) {
      _ = try await adminAuthorizeConsent(
        session, browser: browser, provider: provider, capabilities: [], connectionID: row.id)
    }
  }

  private func resync() {
    runner.run("resync") {
      _ = try await session.post(adminConnectionsPath + "/" + adminSegment(row.id) + "/resync")
    }
  }
}

/// The channels, labels and folders a connection brings in.
struct AdminConnectionResources: View {
  let session: AdminSession
  let row: ChatValue
  let detail: ChatValue
  @ObservedObject var runner: AdminPersonalRunner

  var body: some View {
    NessieSectionHeader(adminText("settingsConnections.card.includedResources"))
    if detail == .null {
      NessieNotice(adminText("settingsConnections.card.resourcesError"), tone: .danger)
        .nessiePageMargin()
    } else if detail["resources"].items.isEmpty {
      NessieEmptyState(adminText("settingsConnections.card.resourcesEmpty"))
    } else {
      NessieSection {
        ForEach(detail["resources"].items, id: \.id) { resource in
          NessieSwitchRow(
            title(resource), detail: subtitle(resource),
            isOn: Binding(get: { resource["syncEnabled"].yes }, set: { include(resource.id, $0) }),
            isBusy: runner.busy == resource.id
          )
          .disabled(runner.isBusy || !resource["userHasAccess"].yes)
        }
      }
    }
  }

  private func title(_ resource: ChatValue) -> String {
    let name = resource["name"].text
    return name.isEmpty ? resource["externalId"].text : name
  }

  private func subtitle(_ resource: ChatValue) -> String {
    [resource["resourceType"].text, resource["visibility"].text].filter { !$0.isEmpty }
      .joined(separator: " · ")
  }

  private func include(_ resourceID: String, _ enabled: Bool) {
    runner.run(resourceID) {
      _ = try await session.patch(
        adminConnectionsPath + "/" + adminSegment(row.id) + "/resources",
        ["resources": [["resourceId": resourceID, "syncEnabled": enabled]]])
    }
  }
}

/// Disconnect keeps what was imported; deleting the imported data is its own act.
struct AdminConnectionRemoval: View {
  let session: AdminSession
  let connectionID: String
  let provider: String
  @ObservedObject var runner: AdminPersonalRunner
  let disconnected: Bool
  @State var disconnecting = false
  @State var deleting = false

  var body: some View {
    NessieButtonRow {
      NessieButton(adminText("settingsConnections.card.disconnect"), destructive: true) {
        disconnecting = true
      }
      .disabled(disconnected)
      NessieButton(adminText("settingsConnections.card.deleteImported"), destructive: true) {
        deleting = true
      }
    }
    .nessiePageMargin()
    .nessieConfirm(
      adminText("settingsConnections.card.disconnectTitle", ["provider": provider]),
      isPresented: $disconnecting,
      message: adminText("settingsConnections.card.disconnectBody", ["provider": provider]) + " "
        + adminText("settingsConnections.card.disconnectPreservesImported"),
      confirmTitle: adminText("settingsConnections.card.disconnect"),
      cancelTitle: adminText("common.cancel"), destructive: true
    ) { remove("") }
    .nessieConfirm(
      adminText("settingsConnections.card.deleteTitle"), isPresented: $deleting,
      message: adminText("settingsConnections.card.deleteBody"),
      confirmTitle: adminText("settingsConnections.card.deleteImported"),
      cancelTitle: adminText("common.cancel"), destructive: true
    ) { remove("/data") }
  }

  private func remove(_ suffix: String) {
    runner.run {
      _ = try await session.delete(adminConnectionsPath + "/" + adminSegment(connectionID) + suffix)
    }
  }
}
