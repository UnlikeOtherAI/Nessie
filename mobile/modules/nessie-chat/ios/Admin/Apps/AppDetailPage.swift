import NessieUI
import SwiftUI

/// `/admin/apps/:slug`: what one app is, how to connect it, its accounts, who may use it and how it is managed.
struct AppDetailPage: View {
  let session: AdminSession
  let slug: String

  @State private var app: ChatValue?
  @State private var failure: String?
  @State private var notFound = false
  @State private var turn = 0
  @State private var chosen = ""
  @State private var connecting = false
  @State private var connectScope = "user"
  @State private var reconnect: ChatValue?
  @State private var curating = false
  @State private var opened = false

  private var deepCRM: Bool {
    app?["slug"].text == "deep-crm" && app?["managedByIntegration"].yes == true
  }

  var body: some View {
    AdminScreen(
      title: app?["displayName"].appsText ?? adminText("apps.detail.app"), path: session.route.path,
      onRefresh: refresh
    ) {
      if let app {
        content(app)
      } else if notFound {
        NessieEmptyState(adminText("apps.detail.notFound"), icon: .search)
      } else if let failure {
        NessieErrorState(failure, layout: .inline) { turn += 1 }
      } else {
        NessieSpinner()
      }
    }
    .task(id: "\(slug):\(turn)") { await load() }
    .nessieSheet(adminText("apps.app.connect"), isPresented: $connecting, size: .large) {
      if let app, connecting {
        AppConnectFlow(
          session: session, app: app, initialScope: connectScope, reconnect: reconnect
        ) {
          connecting = false
          reconnect = nil
          turn += 1
        }
      }
    }
    .nessieSheet(adminText("apps.curation.edit"), isPresented: $curating, size: .large) {
      if let app, curating {
        AppCurationSheet(session: session, appID: app.id, name: app["displayName"].text) {
          curating = false
          turn += 1
        }
      }
    }
  }

  private func refresh() async {
    await MainActor.run { turn += 1 }
  }

  private func load() async {
    failure = nil
    do {
      let next = try await session.get("/api/v1/integrations/apps/\(adminSegment(slug))")
      if Task.isCancelled { return }
      app = next
      notFound = false
      if !opened && session.query["connect"] == "true" { connect(scope: "user") }
      opened = true
    } catch is CancellationError {
      return
    } catch {
      if Task.isCancelled { return }
      if (error as? ChatFailure)?.status == 404 {
        notFound = true
        app = nil
      } else {
        failure = session.errorMessage(error, fallback: nil)
      }
    }
  }

  private func connect(scope: String, account: ChatValue? = nil) {
    connectScope = scope
    reconnect = account
    connecting = true
  }

  private func tabs(_ app: ChatValue) -> [NessieTab<String>] {
    var list = [NessieTab("about", adminText("apps.detail.overview"))]
    if app["integrationPath"].appsText != nil { return list }
    if !deepCRM && app["availableForNewConnections"].appsBool != false {
      list.append(NessieTab("connect", adminText("apps.app.connect")))
    }
    let accounts = app["connections"].items.count
    if accounts > 0 {
      list.append(NessieTab("accounts", adminText("apps.detail.accountCount"), count: accounts))
    }
    list.append(NessieTab("agents", adminText("apps.detail.agents"), count: app["agentsWithAccess"].items.count))
    if session.viewer.isOwnerOrAdmin || app["canEditTransport"].yes {
      list.append(NessieTab("manage", adminText("apps.app.manage")))
    }
    return list
  }

  private func current(_ available: [NessieTab<String>]) -> String {
    let wanted = chosen.isEmpty ? (session.query["tab"] ?? "about") : chosen
    return available.contains { $0.value == wanted } ? wanted : "about"
  }

  @ViewBuilder private func content(_ app: ChatValue) -> some View {
    let available = tabs(app)
    let tab = current(available)
    AppDetailHeader(session: session, app: app)
    if app["slug"].text != "deep-water" && !deepCRM { primary(app) }
    if app["canCurate"].yes {
      AppsAction(title: adminText("apps.curation.edit")) { curating = true }
    }
    if available.count > 1 {
      NessieTabStrip(selection: Binding(get: { tab }, set: { chosen = $0 }), tabs: available)
    }
    if deepCRM {
      AppCrmReadiness(session: session) { chosen = "agents" }
    }
    switch tab {
    case "connect":
      AppSetupTab(session: session, app: app) { connect(scope: $0) }
    case "accounts":
      AppAccountsTab(
        session: session, app: app, onReconnect: { connect(scope: "user", account: $0) },
        onConnect: { connect(scope: "user") }, onChanged: { turn += 1 })
    case "agents":
      AppAgentsTab(session: session, app: app, deepCRM: deepCRM)
    case "manage":
      AppManageTab(session: session, app: app, deepCRM: deepCRM) { turn += 1 }
    default:
      AppAboutTab(session: session, app: app, deepCRM: deepCRM)
    }
  }

  @ViewBuilder private func primary(_ app: ChatValue) -> some View {
    if let action = AppsCard.action(app) {
      switch action.kind {
      case .connect:
        AppsAction(title: action.label, variant: .primary) { connect(scope: "user") }
      case .open(let target):
        if target != AppsCard.path(app) {
          AppsAction(title: action.label, variant: .primary) {
            if target == AppsCard.path(app, tab: "accounts") {
              chosen = "accounts"
            } else {
              session.open(target)
            }
          }
        }
      case .disabled(let reason):
        NessieNotice(blocked(app, reason: reason), tone: .warning).nessiePageMargin()
      }
    } else if let reason = AppsCard.unavailableReason(app) {
      NessieNotice(blocked(app, reason: reason), tone: .warning).nessiePageMargin()
    }
  }

  private func blocked(_ app: ChatValue, reason: String) -> String {
    if app["availableForNewConnections"].appsBool == false && app["appSource"].text == "nessie_catalog" {
      return adminText("apps.catalog.unavailableForNewConnections")
    }
    return reason
  }
}

/// The app's provider and description, its state, and how far it has been reviewed.
struct AppDetailHeader: View {
  let session: AdminSession
  let app: ChatValue

  private var summary: String {
    let slug = app["slug"].text
    if slug == "odoo" { return adminText("apps.integrations.items.odoo.description") }
    if slug == "google-analytics" { return adminText("apps.integrations.items.google-analytics.description") }
    return app["longDescription"].appsText ?? app["shortDescription"].text
  }

  var body: some View {
    let trust = AppsCard.trustLabel(app)
    let tools = app["capabilities"]["tools"].items.count
    let count = tools > 0 ? tools : app["toolCount"].count
    NessieSection {
      NessieListRow(
        adminText(
          "apps.detail.providerLine",
          [
            "vendor": app["vendor"].appsText ?? app["displayName"].text,
            "category": AppsCard.category(app["primaryCategory"].text),
          ]),
        subtitle: summary,
        meta: AppsText.join([AppsCard.status(app)?.label, AppsText.adminPlural("apps.app.capability", count)]),
        leading: AppsCard.icon(app), subtitleLines: 12)
      NessieListRow(trust.label, subtitle: trust.help, subtitleLines: 6)
      review
    }
  }

  @ViewBuilder private var review: some View {
    let approval = app["nessieApproval"]
    if AppsCard.trustState(app) == "reviewed" && !approval.appsMissing {
      let limits = approval["limitations"].appsStrings.joined(separator: "\n")
      NessieListRow(
        adminText("apps.catalog.reviewEvidence"),
        subtitle: [
          adminText(
            "apps.catalog.reviewDates",
            [
              "tested": AppsText.date(approval["testedAt"].text),
              "expires": AppsText.date(approval["expiresAt"].text),
            ]), limits,
        ].filter { !$0.isEmpty }.joined(separator: "\n"),
        accessory: .chevron, subtitleLines: 12
      ) {
        session.openExternal(approval["evidenceUrl"].text)
      }
    }
  }
}
