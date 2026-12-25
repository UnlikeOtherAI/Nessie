import NessieUI
import SwiftUI

/// The list a connected account was opened from.
enum AccountSurface {
  case company, email

  var listPath: String { self == .company ? "/admin/connections" : "/admin/email-addresses" }
}

/// The parts of an account that open in their own sheet.
enum AccountPart: String {
  case agents, check, automation, sync, signature, transfer

  var title: String {
    switch self {
    case .agents: return adminText("settingsConnections.accountPage.agents")
    case .check: return adminText("settingsConnections.accountPage.checkAccess")
    case .automation: return adminText("settingsConnections.mailAutomation.title")
    case .sync: return adminText("settingsConnections.mailSync.title")
    case .signature: return adminText("emailSignatures.mailbox.title")
    case .transfer: return adminText("settingsConnections.mailboxTransfer.open")
    }
  }
}

/// One connected account: its state, who may use it, what depends on it and its own controls.
struct ConnectedAccountPage: View {
  let session: AdminSession
  let accountID: String
  let surface: AccountSurface

  @State private var detail: ChatValue?
  @State private var missing = false
  @State private var failure: String?
  @State private var canCheck = false
  @State private var part: AccountPart?
  @State private var showingPart = false
  @State private var permissions = false
  @State private var turn = 0

  private var id: String { accountID.removingPercentEncoding ?? accountID }
  private var account: ChatValue { detail?["account"] ?? .null }

  var body: some View {
    AdminScreen(
      title: account["label"].appsText ?? adminText("settingsConnections.accountPage.title"),
      onRefresh: { await refresh() }
    ) {
      LoadStandIn()
      if let failure {
        NessieErrorState(failure, layout: .inline) { turn += 1 }
      } else if missing {
        NessieEmptyState(adminText("settingsConnections.accountPage.notFound"), icon: .connections)
      } else if detail != nil {
        content
      } else {
        NessieSpinner()
      }
    }
    .task(id: turn) { await load() }
    .nessieSheet(part?.title ?? "", isPresented: $showingPart, size: .large) {
      if showingPart, let part {
        partContent(part)
      }
    }
  }

  @Sendable private func refresh() async { await MainActor.run { turn += 1 } }

  private func load() async {
    failure = nil
    if !id.contains(":") {
      missing = true
      return
    }
    do {
      let answer = try await session.get("/api/v1/identity/accounts/\(adminSegment(id))")
      if Task.isCancelled { return }
      let owner = answer["account"]["owner"]
      let otherTeam = owner["kind"].text == "team" && owner["teamId"].text != session.viewer.teamID
      missing = answer["account"].id != id || otherTeam
      detail = missing ? nil : answer
    } catch is CancellationError {
      return
    } catch {
      if (error as? ChatFailure)?.status == 404 {
        missing = true
      } else {
        failure = adminText("settingsConnections.accountPage.loadError")
      }
      return
    }
    let capability = try? await session.get("/api/v1/identity/accounts/access-check-capability")
    canCheck = capability?["allowed"].yes ?? false
  }

  private var kind: String { account["kind"].text }
  private var connectionID: String {
    String(account.id.drop { $0 != ":" }.dropFirst())
  }
  private var google: Bool { kind == "comms" && account["service"].text == "google" }
  private var isMail: Bool {
    account["purpose"].text == "mail" && (kind == "comms" || kind == "mailbox")
  }
  private var reader: Bool { account["actions"].appsStrings.contains("open_mail") }
  private var canShare: Bool {
    account["scope"].text == "person" && (google || (kind == "mailbox" && reader))
  }

  private var content: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      header
      parts
      AccountUsedInList(session: session, used: detail?["usedIn"] ?? .null)
      if canShare {
        AccountShareBlock(
          session: session, sourceID: connectionID, kind: google ? "gmail" : "mailbox",
          onPermissions: { permissions = true })
      }
      controls
    }
  }

  private var header: some View {
    let word = account["status"]["word"].text
    let detailLine = AppsText.join([account["detail"].appsText, AccountCopy.ownerLine(account)])
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieListRow(
          account["serviceName"].text, subtitle: detailLine.isEmpty ? nil : detailLine,
          accessory: .pill(AccountCopy.statusLabel(word), tone: AccountCopy.tone(word)), subtitleLines: 4)
      }
      if word != "connected" {
        NessieNotice(account["status"]["sentence"].text, tone: .warning).nessiePageMargin()
      }
    }
  }

  private var parts: some View {
    NessieSection {
      if isMail {
        partRow(.automation, detail: adminText("settingsConnections.mailAutomation.description"))
        partRow(.sync, detail: adminText("settingsConnections.mailSync.description"))
        partRow(.signature, detail: nil)
      }
      if google && reader { partRow(.transfer, detail: nil) }
      if reader && (google || kind == "mailbox") {
        NessieListRow(
          adminText("settings.pairedAgents.mailDoorway.title"),
          subtitle: adminText("settings.pairedAgents.mailDoorway.mailbox"), accessory: .chevron,
          subtitleLines: 4
        ) {
          session.open("/settings/security?tab=programs")
        }
        NessieListRow(adminText("common.helpRail.guide"), accessory: .chevron) {
          session.openExternal("https://nessie.works/docs/connect")
        }
      }
      partRow(.agents, detail: AccountCopy.agentsSummary(account))
      if canCheck && account["agents"]["rule"].text != "not_used" {
        partRow(.check, detail: adminText("settingsConnections.accountPage.checkAccessDescription"))
      }
    }
  }

  private func partRow(_ target: AccountPart, detail: String?) -> some View {
    NessieListRow(target.title, subtitle: detail, accessory: .chevron, subtitleLines: 4) {
      part = target
      showingPart = true
    }
  }

  @ViewBuilder private func partContent(_ part: AccountPart) -> some View {
    switch part {
    case .agents: AccountAgentsBlock(session: session, accountID: id)
    case .check: AccountCheckBlock(session: session, accountID: id)
    case .automation: AccountMailAutomation(session: session, accountID: id)
    case .sync: AccountMailSync(session: session, accountID: id)
    case .signature:
      AccountSignatureBlock(session: session, accountID: id, address: account["label"].text) {
        showingPart = false
        session.open("/admin/email-addresses?tab=signature")
      }
    case .transfer:
      AccountGoogleTransfers(session: session, sourceID: connectionID, address: account["label"].text)
    }
  }

  private func gone() {
    session.open(surface.listPath)
  }

  @ViewBuilder private var controls: some View {
    switch kind {
    case "comms":
      CommsAccountBlock(session: session, connectionID: connectionID, opensPermissions: $permissions)
    case "tickets":
      TicketsAccountBlock(session: session, connectionID: connectionID, onGone: gone)
    case "ai-plan":
      AiPlanAccountBlock(session: session, subscriptionID: connectionID, onGone: gone)
    case "mailbox":
      MailboxSettingsBlock(
        session: session, connectionID: connectionID, canManage: account["agents"]["canManage"].yes,
        onGone: gone)
    case "browser":
      AppsBrowserHome(session: session, levels: [browserLevel])
    case "app":
      NessieSection {
        NessieListRow(
          adminText("settingsConnections.accountPage.open", ["name": account["serviceName"].text]),
          subtitle: adminText("settingsConnections.accountPage.connectedPersonal"), accessory: .chevron,
          subtitleLines: 4
        ) {
          session.open("/admin/apps/\(adminSegment(account["service"].text))?tab=accounts")
        }
      }
    default:
      EmptyView()
    }
  }

  private var browserLevel: AppsBrowserLevel {
    let scope = account["scope"].text
    let owner = account["owner"]
    return AppsBrowserLevel(
      scope: scope == "person" ? "user" : scope == "team" ? "team" : "organization",
      teamID: owner["kind"].text == "team" ? owner["teamId"].text : nil)
  }
}
