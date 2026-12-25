import AuthenticationServices
import NessieUI
import SwiftUI

private let adminAccountTabs = ["mail", "chat", "tickets", "browsers", "ai", "apps"]

private func adminAccountTabName(_ tab: String) -> String {
  switch tab {
  case "chat": return adminText("settingsConnections.page.chatTab")
  case "tickets": return adminText("settingsConnections.page.toolsTab")
  case "browsers": return adminText("settingsConnections.page.browsersTab")
  case "ai": return adminText("settingsConnections.page.inferenceTab")
  case "apps": return adminText("settingsConnections.page.appsTab")
  default: return adminText("settingsConnections.page.emailTab")
  }
}

private func adminAccountTabHint(_ tab: String) -> String {
  switch tab {
  case "chat": return adminText("settingsConnections.page.chatDescription")
  case "tickets": return adminText("settingsConnections.page.ticketsDescription")
  case "browsers": return adminText("settingsConnections.page.browsersDescription")
  case "ai": return adminText("settingsConnections.page.inferenceDescription")
  case "apps": return adminText("settingsConnections.page.appsDescription")
  default: return adminText("settingsConnections.page.emailDescription")
  }
}

/// `/settings/accounts`: everything the person connected for themselves, one tab per purpose.
struct AdminAccountsScreen: View {
  let session: AdminSession
  @StateObject var runner = AdminPersonalRunner()
  @State var chosenTab: String?
  @State var page = 1

  private var tab: String {
    let wanted = chosenTab ?? session.query["tab"] ?? "mail"
    return adminAccountTabs.contains(wanted) ? wanted : "mail"
  }

  private var redirectsToGoogle: Bool {
    session.query["connected"] == "google" || session.query["provider"] == "google"
  }

  var body: some View {
    AdminScreen(
      title: adminText("settingsConnections.page.title"), path: session.route.path,
      onRefresh: { [runner] in await runner.refresh() }
    ) {
      NessieTabStrip(
        selection: Binding(get: { tab }, set: {
          chosenTab = $0
          page = 1
        }),
        tabs: adminAccountTabs.map { NessieTab($0, adminAccountTabName($0)) })
      AdminPersonalHint(text: adminAccountTabHint(tab))
      content
    }
    .task {
      if redirectsToGoogle { session.open(adminPersonalPath(session, "google?connected=google")) }
    }
  }

  @ViewBuilder private var content: some View {
    switch tab {
    case "tickets": AdminAccountsTickets(session: session, parent: runner)
    case "browsers": AdminAccountsBrowsers(session: session, parent: runner)
    case "ai": AdminAccountsPlans(session: session, parent: runner)
    case "chat": AdminAccountsChat(session: session, parent: runner)
    case "apps":
      AdminAccountsList(session: session, parent: runner, purpose: "apps")
      NessieSection {
        NessieListRow(
          adminText("settingsConnections.page.browseApps"),
          subtitle: adminText("settingsConnections.page.browseAppsText"), accessory: .chevron
        ) { session.open("/admin/apps") }
      }
    default: AdminAccountsMail(session: session, parent: runner)
    }
  }
}

/// The accounts of one purpose, as the shared account rows, a page at a time.
struct AdminAccountsList: View {
  let session: AdminSession
  @ObservedObject var parent: AdminPersonalRunner
  let purpose: String
  @State var page = 1

  var body: some View {
    AdminPersonalLoad(
      key: "accounts-\(purpose)-\(parent.version)",
      failure: adminText("settingsConnections.page.accountListError"),
      load: { try await session.get(adminAccountsPath + "?scope=me") }
    ) { data in
      list(data["accounts"].items.filter {
        $0["purpose"].text == purpose && !($0["kind"].text == "comms" && $0["service"].text == "google")
      })
    }
  }

  @ViewBuilder private func list(_ rows: [ChatValue]) -> some View {
    if rows.isEmpty {
      NessieEmptyState(emptyTitle, message: emptyMessage)
    } else {
      NessieSection {
        ForEach(adminPersonalSlice(rows, page), id: \.id) { AdminAccountRow(session: session, account: $0) }
      }
      AdminPager(page: page, pageCount: adminPersonalPages(rows.count), onPage: { page = $0 })
    }
  }

  private var emptyMessage: String? {
    switch purpose {
    case "tickets": return adminText("settingsConnections.projectTools.emptyBody")
    case "ai": return adminText("settingsConnections.subscription.noneBody")
    default: return nil
    }
  }

  private var emptyTitle: String {
    switch purpose {
    case "chat": return adminText("settingsConnections.page.slackEmpty")
    case "apps": return adminText("settingsConnections.page.appsEmpty")
    case "tickets": return adminText("settingsConnections.projectTools.emptyTitle")
    case "ai": return adminText("settingsConnections.subscription.noneTitle")
    default: return adminText("settingsConnections.page.emailEmpty")
    }
  }
}

/// The chat tab: Slack accounts, and the sign-in that adds one.
struct AdminAccountsChat: View {
  let session: AdminSession
  @ObservedObject var parent: AdminPersonalRunner
  @Environment(\.webAuthenticationSession) var browser
  @StateObject var runner = AdminPersonalRunner()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieButtonRow {
        NessieButton(
          adminText("settingsConnections.page.connectSlackAction"), variant: .primary, isLoading: runner.isBusy
        ) { connect() }
      }
      .nessiePageMargin()
      AdminPersonalProblem(message: runner.error)
      AdminAccountsList(session: session, parent: parent, purpose: "chat")
    }
  }

  private func connect() {
    runner.run(failure: adminText("settingsConnections.page.slackConnectFailed"), reload: false) {
      if try await adminAuthorizeConsent(session, browser: browser, provider: "slack", capabilities: []) {
        parent.refresh()
      }
    }
  }
}

/// The mail tab: mailboxes, connecting one, and what the team sees of the person's calendar.
struct AdminAccountsMail: View {
  let session: AdminSession
  @ObservedObject var parent: AdminPersonalRunner
  @State var connecting = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminGmailTransfers(session: session) { parent.refresh() }
      NessieButtonRow {
        NessieButton(
          adminText("settingsConnections.page.connectMailboxAction"), icon: .plus, variant: .primary
        ) { connecting = true }
        NessieButton(adminText("settingsConnections.googlePage.manage")) {
          session.open(adminPersonalPath(session, "google"))
        }
      }
      .nessiePageMargin()
      AdminAccountsList(session: session, parent: parent, purpose: "mail")
      AdminAccountsCalendarAccess(session: session)
      AdminAccountsCalendar(session: session)
    }
    .nessieSheet(
      adminText("settingsConnections.page.connectMailboxAction"), isPresented: $connecting, size: .large
    ) {
      MailboxConnectForm(api: session.api, connected: { record in
        connecting = false
        parent.refresh()
        session.open(adminPersonalPath(session, "accounts/" + adminSegment("mailbox:" + record.id)))
      })
    }
  }
}
