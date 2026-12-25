import NessieUI
import SwiftUI

private let adminProgramsPath = "/settings/security?tab=programs"

/// The rows that open one part of an account's page each.
struct AdminAccountParts: View {
  let session: AdminSession
  let facts: AdminAccountFacts
  let canCheck: Bool
  let open: (AdminAccountPart) -> Void

  var body: some View {
    NessieSection {
      if facts.mail {
        row(.automation, adminText("settingsConnections.mailAutomation.description"))
        row(.sync, adminText("settingsConnections.mailSync.description"))
        row(.signature)
      }
      if facts.transfer { row(.transfer) }
      if facts.reader && (facts.google || facts.kind == "mailbox") { programs }
      row(.agents, adminAccountAgents(facts.account))
      if canCheck { row(.check, adminText("settingsConnections.accountPage.checkAccessDescription")) }
    }
  }

  private func row(_ part: AdminAccountPart, _ detail: String? = nil) -> some View {
    NessieListRow(part.title, subtitle: detail, accessory: .chevron, subtitleLines: 4) { open(part) }
  }

  @ViewBuilder private var programs: some View {
    NessieListRow(
      adminText("settings.pairedAgents.mailDoorway.title"),
      subtitle: adminText("settings.pairedAgents.mailDoorway.mailbox"), accessory: .chevron,
      titleLines: 2, subtitleLines: 6
    ) { session.open(adminProgramsPath) }
    NessieListRow(adminText("common.helpRail.guide"), leading: .icon(.externalLink)) {
      session.openExternal("https://nessie.works/docs/connect")
    }
  }
}

/// One part of an account's page, in the sheet its row opened.
struct AdminAccountPartSheet: View {
  let session: AdminSession
  let opened: AdminAccountOpened
  let onDone: () -> Void

  private var facts: AdminAccountFacts { AdminAccountFacts(account: opened.account) }

  var body: some View {
    switch opened.part {
    case .automation: AdminAccountAutomation(session: session, accountID: facts.id)
    case .sync: AdminAccountSync(session: session, accountID: facts.id)
    case .signature:
      AdminAccountSignature(session: session, accountID: facts.id, address: facts.address)
    case .transfer: AdminAccountGoogleTransfer(session: session, facts: facts, onDone: onDone)
    case .agents: AdminAccountAgents(session: session, accountID: facts.id)
    case .check: AdminAccountCheck(session: session, accountID: facts.id)
    }
  }
}

/// Everything that stops working if this account goes.
struct AdminAccountUsedIn: View {
  let session: AdminSession
  let usedIn: ChatValue

  private var empty: Bool {
    usedIn["agents"].items.isEmpty && usedIn["projects"].items.isEmpty
      && usedIn["automations"].items.isEmpty && usedIn["hiddenCount"].count == 0
  }

  var body: some View {
    NessieSectionHeader(adminText("settingsConnections.accountPage.usedIn"))
    AdminPersonalHint(text: adminText("settingsConnections.accountPage.usedInDescription"))
    if empty {
      NessieEmptyState(adminText("settingsConnections.accountsPresentation.usedNone"))
    } else {
      NessieSection {
        agents
        projects
        automations
      }
      hidden
    }
  }

  private var agents: some View {
    ForEach(usedIn["agents"].items, id: \.self) { agent in
      NessieListRow(
        agent["name"].text, subtitle: detail(agent), accessory: .chevron, subtitleLines: 3
      ) { session.open("/admin/agents/" + adminSegment(agent.id)) }
    }
  }

  private var projects: some View {
    ForEach(usedIn["projects"].items, id: \.id) { project in
      NessieListRow(
        project["name"].text,
        subtitle: adminText("settingsConnections.accountsPresentation.projectBoards"), accessory: .chevron
      ) { session.open("/projects/" + adminSegment(project.id) + "/settings?section=boards") }
    }
  }

  private var automations: some View {
    ForEach(usedIn["automations"].items, id: \.id) { trigger in
      NessieListRow(
        trigger["name"].text,
        subtitle: adminText("settingsConnections.accountsPresentation.automationMail"), accessory: .chevron
      ) { session.open("/admin/automations/triggers/" + adminSegment(trigger.id)) }
    }
  }

  @ViewBuilder private var hidden: some View {
    let count = usedIn["hiddenCount"].count
    if count == 1 {
      AdminPersonalHint(text: adminText("settingsConnections.accountsPresentation.hiddenOne"))
    } else if count > 1 {
      AdminPersonalHint(
        text: adminText(
          "settingsConnections.accountsPresentation.hiddenMany", ["count": String(count)]))
    }
  }

  private func reason(_ value: String) -> String {
    switch value {
    case "acts_without_asking":
      return adminText("settingsConnections.accountsPresentation.usedAgentReasonSend")
    case "browser": return adminText("settingsConnections.accountsPresentation.usedAgentReasonBrowser")
    case "may_use": return adminText("settingsConnections.accountsPresentation.usedAgentReasonAllowed")
    default: return adminText("settingsConnections.accountsPresentation.usedAgentReasonModel")
    }
  }

  private func detail(_ agent: ChatValue) -> String {
    let sites = usedIn["browsers"].items.first { $0["agentId"].text == agent.id }?["signedInSites"].count ?? 0
    let extra = sites > 0
      ? adminText("settingsConnections.accountsPresentation.usedSites", ["count": String(sites)]) : ""
    return reason(agent["reason"].text) + extra
  }
}
