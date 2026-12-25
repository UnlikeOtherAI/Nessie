import NessieUI
import SwiftUI

/// What the company has connected for its agents: accounts, shared mailboxes and locked apps.
struct CompanyConnectionsPage: View {
  let session: AdminSession

  @State private var turn = 0
  @State private var connecting = false
  @State private var connected = false
  @State private var contact: String?

  private var title: String { adminText("operations.adminPages.companyConnections") }

  var body: some View {
    AdminScreen(title: title, onRefresh: { await refresh() }) {
      if session.viewer.isOwnerOrAdmin {
        content
      } else {
        NessieNotice(
          [adminText("settingsConnections.accountPage.companyConnectionsOnlyAdmins"), contact]
            .compactMap { $0 }.joined(separator: " ")
        )
        .nessiePageMargin()
        .task { await loadContact() }
      }
    }
  }

  @Sendable private func refresh() async { await MainActor.run { turn += 1 } }

  /// Who to ask, named only from the people of the selected team.
  private func loadContact() async {
    let people = (try? await session.get("/api/v1/identity/users").items) ?? []
    let names = people.filter { person in
      person.id != session.viewer.userID && person["deactivatedAt"].appsMissing
        && ["owner", "admin"].contains(person["role"].text)
    }
    .map { $0["displayName"].appsText ?? $0["email"].text }
    .filter { !$0.isEmpty }
    .prefix(3)
    contact = names.isEmpty
      ? adminText("settings.adminContact.askAnyone")
      : adminText("settings.adminContact.askNamed", ["names": Array(names).formatted(.list(type: .or))])
  }

  private var teamID: String { session.viewer.teamID }

  private func accounts() async throws -> ChatValue {
    let organisation = try await session.get("/api/v1/identity/accounts?scope=organisation")
    var team = ChatValue.array([])
    if !teamID.isEmpty {
      team = try await session.get("/api/v1/identity/accounts?scope=team:\(adminQuery(teamID))")["accounts"]
    }
    return .object(["organisation": organisation["accounts"], "team": team])
  }

  @ViewBuilder private var content: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if connected {
        NessieNotice(
          adminText("settingsConnections.accountPage.mailboxConnectedNotice"), tone: .success
        )
        .nessiePageMargin()
      }
      NessieSectionHeader(adminText("settingsConnections.accountPage.accountsTitle"))
      if !teamID.isEmpty {
        AppsProse(
          text: adminText(
            "settingsConnections.accountPage.companySubtitle", ["team": session.viewer.teamName]))
      }
      AppsRead(
        session, key: "company-\(turn)",
        fallback: adminText("settingsConnections.accountPage.accountsLoadError"),
        read: accounts
      ) { data, _ in
        loaded(data)
      }
      CompanyLockedApps(session: session, turn: turn) { turn += 1 }
    }
    .nessieSheet(
      adminText("mailConnections.setup.connectEmail"), isPresented: $connecting, size: .large
    ) {
      if connecting {
        ConnectMailboxFlow(
          session: session, scope: "team", teamID: teamID, onCancel: { connecting = false },
          onConnected: { _ in
            connected = true
            turn += 1
          })
      }
    }
  }

  @ViewBuilder private func loaded(_ data: ChatValue) -> some View {
    let team = data["team"].items
    let organisation = data["organisation"].items
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if team.isEmpty && organisation.isEmpty {
        NessieEmptyState(adminText("settingsConnections.accountPage.companyEmpty"), icon: .connections)
      } else {
        AccountRows(session: session, accounts: team + organisation)
      }
      if !teamID.isEmpty {
        NessieSection {
          NessieListRow(
            adminText(
              "settingsConnections.accountPage.sharedMailboxesFor", ["team": session.viewer.teamName]),
            subtitle: adminText("settingsConnections.accountPage.sharedMailboxDescription"),
            titleLines: 2, subtitleLines: 8)
        }
        AppsAction(title: adminText("mailConnections.setup.connectEmail")) {
          connected = false
          connecting = true
        }
      }
      homepage(team: team, organisation: organisation)
    }
  }

  @ViewBuilder private func homepage(team: [ChatValue], organisation: [ChatValue]) -> some View {
    let levels = homepageLevels(team: team, organisation: organisation)
    if !levels.isEmpty {
      AppsBrowserHome(session: session, levels: levels)
    }
  }

  /// A level without its own browser account still sets its home page here.
  private func homepageLevels(team: [ChatValue], organisation: [ChatValue]) -> [AppsBrowserLevel] {
    var levels: [AppsBrowserLevel] = []
    if !organisation.contains(where: { $0["kind"].text == "browser" }) {
      levels.append(
        AppsBrowserLevel(
          scope: "organization",
          label: adminText("settingsConnections.accountPage.homepageOrganisation")))
    }
    if !teamID.isEmpty && !team.contains(where: { $0["kind"].text == "browser" }) {
      levels.append(
        AppsBrowserLevel(
          scope: "team", teamID: teamID,
          label: adminText(
            "settingsConnections.accountPage.homepageTeam", ["team": session.viewer.teamName])))
    }
    return levels
  }
}

/// Every app held by a lock, with the locks the viewer may lift.
struct CompanyLockedApps: View {
  let session: AdminSession
  let turn: Int
  let onChanged: () -> Void

  @State private var names: [String: String] = [:]
  @StateObject private var write = AppsWrite()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("apps.locks.list.title"))
      AppsProse(text: adminText("apps.locks.list.description"))
      AppsFailure(message: write.failure)
      AppsRead(
        session, key: "locked-\(turn)", fallback: adminText("apps.locks.list.loadError")
      ) {
        try await session.get("/api/v1/integrations/apps?locked=true")
      } content: { data, _ in
        rows(data["apps"].items)
      }
    }
    .task { names = await AppLockCopy.names(session) }
  }

  @ViewBuilder private func rows(_ apps: [ChatValue]) -> some View {
    if apps.isEmpty {
      NessieSection {
        NessieListRow(
          adminText("apps.catalogue.browseAll"), subtitle: adminText("apps.locks.list.empty"),
          accessory: .chevron, subtitleLines: 4
        ) {
          session.open("/admin/apps?tier=all")
        }
      }
    } else {
      ForEach(apps, id: \.id) { app in row(app) }
    }
  }

  @ViewBuilder private func row(_ app: ChatValue) -> some View {
    let count = app["connectionCount"].count
    var lines = app["locks"].items.map { AppLockCopy.sentence($0, names: names) }
    if count > 0 { lines.append(AppsText.adminPlural("apps.locks.accountsConnected", count)) }
    NessieSection {
      NessieListRow(
        app["displayName"].text, subtitle: lines.joined(separator: "\n"), accessory: .chevron,
        subtitleLines: 10
      ) {
        session.open(AppsCard.path(app))
      }
    }
    ForEach(AppLockCopy.heldScopes(app), id: \.self) { scope in
      NessieNotice(AppLockCopy.held(app, scope), title: AppLockCopy.action(scope, locked: true))
        .nessiePageMargin()
    }
    ForEach(AppLockCopy.scopes(app).filter { AppLockCopy.locked(app, $0) }, id: \.self) { scope in
      AppsAction(title: AppLockCopy.action(scope, locked: true), disabled: write.busy) {
        unlock(app, scope)
      }
    }
  }

  private func unlock(_ app: ChatValue, _ scope: String) {
    let fallback = adminText("apps.locks.unlockError", ["name": app["displayName"].text])
    write.run(session, fallback: fallback) {
      try await session.post(
        "/api/v1/integrations/mcp/catalog/\(adminSegment(app.id))/unlock", ["scope": scope])
      onChanged()
    }
  }
}
