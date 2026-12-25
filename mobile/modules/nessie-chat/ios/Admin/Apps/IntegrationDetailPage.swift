import NessieUI
import SwiftUI

/// `/admin/apps/integrations/:slug`: one service, how to sign in to it and every way it can be connected.
struct IntegrationDetailPage: View {
  let session: AdminSession
  let slug: String
  @State private var turn = 0

  var body: some View {
    let integration = AppsIntegration.find(slug)
    AdminScreen(
      title: integration?.name ?? adminText("settingsConnections.integrations.integration"),
      path: session.route.path, onRefresh: refresh
    ) {
      if let integration {
        IntegrationDetail(session: session, integration: integration).id(turn)
      } else {
        NessieEmptyState(
          adminText("settingsConnections.integrations.notFound"),
          message: adminText("settingsConnections.integrations.renamed"), icon: .search)
        AppsAction(title: adminText("settingsConnections.integrations.browseApps"), variant: .primary) {
          session.open("/admin/apps")
        }
      }
    }
  }

  private func refresh() async {
    await MainActor.run { turn += 1 }
  }
}

/// The body of a known integration.
struct IntegrationDetail: View {
  let session: AdminSession
  let integration: AppsIntegration

  @State private var accounts: [ChatValue] = []
  @State private var accountsRead = false
  @State private var accountsFailed = false
  @State private var slackPosting = false
  @State private var addingAnother = false
  @State private var turn = 0

  private var slug: String { integration.slug }
  private var connected: Bool {
    accounts.contains { $0["kind"].text == "comms" && $0["service"].text == "microsoft" }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieListRow(
          adminText("settingsConnections.integrations.purpose.\(integration.purpose)"),
          subtitle: integration.about(slackPosting: slackPosting), subtitleLines: 10)
      }
      signIn
      if integration.hasAccounts { accountList }
      ways
      if let note = integration.communityNote { NessieNotice(note).nessiePageMargin() }
      extra
    }
    .task(id: turn) { await load() }
  }

  private func load() async {
    if slug == "slack" {
      let providers = try? await session.get("/api/v1/comms/providers")
      slackPosting = providers?["slackPosting"].yes ?? false
    }
    guard integration.hasAccounts else { return }
    accountsFailed = false
    do {
      var list = try await session.get("/api/v1/identity/accounts?scope=me")["accounts"].items
      // The company's own cloud browser account is an owner's or admin's to see.
      if slug == "cloud-browser" && session.viewer.isOwnerOrAdmin {
        list += try await session.get("/api/v1/identity/accounts?scope=organisation")["accounts"].items
      }
      if Task.isCancelled { return }
      accounts = list.filter { $0["integration"].text == slug }
      accountsRead = true
    } catch is CancellationError {
      return
    } catch {
      accountsFailed = true
    }
  }

  @ViewBuilder private var signIn: some View {
    if slug == "google-workspace" {
      AppsAction(title: adminText("settingsConnections.googlePage.manage"), variant: .primary) {
        session.open("/admin/personal/google")
      }
    } else if slug == "microsoft-365" {
      NessieSection {
        NessieListRow(
          adminText("settingsConnections.integrations.signInMicrosoft"),
          subtitle: connected && !addingAnother
            ? adminText("settingsConnections.microsoftPage.manageBelow")
            : adminText("settingsConnections.microsoftPage.description"),
          subtitleLines: 8)
      }
      if connected && !addingAnother {
        AppsAction(title: adminText("settingsConnections.microsoftPage.connectAnother")) { addingAnother = true }
      }
    } else if slug == "slack" {
      IntegrationSlackSignIn(session: session)
    } else if integration.tickets {
      IntegrationTicketSignIn(session: session, provider: slug, service: integration.name)
    }
  }

  @ViewBuilder private var accountList: some View {
    if accountsFailed {
      NessieErrorState(adminText("settingsConnections.page.accountListError"), layout: .inline) { turn += 1 }
    } else if !accountsRead {
      NessieSpinner()
    } else if accounts.isEmpty {
      NessieEmptyState(
        adminText("settingsConnections.integrations.noAccounts", ["service": integration.name]),
        icon: .connections)
    } else {
      NessieSectionHeader(adminText("settingsConnections.integrations.accounts"))
      AccountRows(session: session, accounts: accounts)
    }
  }

  private var ways: some View {
    NessieSection(adminText("settingsConnections.integrations.waysTitle")) {
      ForEach(integration.ways, id: \.scope) { way in
        NessieListRow(
          adminText("settingsConnections.integrations.for.\(way.scope)"),
          subtitle: integration.sentence(way.scope), accessory: way.path == nil ? .none : .chevron,
          subtitleLines: 8, action: way.path.map { path in { session.open(path) } })
      }
    }
  }

  @ViewBuilder private var extra: some View {
    switch slug {
    case "microsoft-365":
      if addingAnother || (!connected && accountsRead) {
        AppsConsentPicker(session: session, provider: "microsoft")
      }
    case "local-ai":
      AppsLocalModels(session: session)
    case "deep-water":
      NessieSectionHeader(adminText("settingsConnections.integrations.enableForTeam"))
      AppResearchBlock(session: session)
    case "memory":
      IntegrationMemory(session: session)
    case "cloud-browser":
      if accountsRead && !accounts.contains(where: { $0["scope"].text == "person" }) {
        AppsBrowserHome(
          session: session, levels: [AppsBrowserLevel(scope: "user", teamID: session.viewer.teamID)])
      }
    default:
      EmptyView()
    }
  }
}
