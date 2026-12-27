import NessieUI
import SwiftUI

/// Who may use and change an agent, and what the agent itself may use.
struct AdminAgentAccess: View {
  private enum Panel: String { case check, browser, email, clients }

  let session: AdminSession
  let agent: AdminAgentRecord
  @Binding var proposed: [String: Bool]
  /// Reads the agent again after a change to its own record.
  let reload: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var panel: Panel?
  @State private var movingOwner = false

  private var takesGrants: Bool {
    !agent.builtIn || ["dashboard-designer", "cfo", "app-release-agent"].contains(agent.slug)
  }
  private var servesClients: Bool { !agent.builtIn && (!agent.isPrivate || agent.isAssistant) }
  private var editable: Bool { !agent.builtIn && !agent.isAssistant && agent.canEdit(session.viewer) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if agent.builtIn {
        if !takesGrants { AdminAgentNote(adminText("agentPage.builtIn.description")) }
      } else {
        people
      }
      AdminAgentProblem(actions: actions)
      NessieSection {
        if takesGrants {
          let refused = agent.value["browserEnabled"].yes ? nil : adminText("agentPage.access.noBrowser")
          doorway(.browser, icon: .globe, subtitle: refused)
        }
        doorway(.email, icon: .mail)
        if servesClients {
          doorway(.clients, icon: .conversations, subtitle: adminText("agentPage.access.clientsChannels.intro"))
        }
      }
      AdminAgentLoad(
        session: session, path: "/api/v1/identity/accounts/access-check-capability", quiet: true
      ) { answer in
        if answer["data"]["allowed"].yes {
          NessieSection { doorway(.check, icon: .shieldCheck) }
        } else {
          LoadStandIn()
        }
      }
      if takesGrants { AdminAgentGrantDoorways(session: session, agent: agent) }
      NessieSectionHeader(adminText("agentPage.access.toolsAndApps"))
      AdminAgentLine(
        editable ? adminText("agentPage.access.editDescription") : adminText("agentPage.access.readDescription"))
      AdminAgentTools(session: session, agent: agent, editable: editable, proposed: $proposed)
        .id(agent.id)
    }
    .nessieSheet(panel.map(title) ?? "", isPresented: $panel.adminAgentShown(), size: .large) { sheet }
    .nessieConfirm(
      ownerTitle, isPresented: $movingOwner, message: ownerBody, confirmTitle: ownerAction,
      cancelTitle: adminText("common.cancel"), destructive: false
    ) { moveOwner() }
  }

  private func title(_ panel: Panel) -> String {
    switch panel {
    case .check: return adminText("agentPage.access.checkAccess")
    case .browser: return adminText("agentPage.access.cloudBrowser")
    case .email: return adminText("agentPage.access.email")
    case .clients: return adminText("agentPage.access.clientsChannels.title")
    }
  }

  private func doorway(_ target: Panel, icon: NessieIconName, subtitle: String? = nil) -> some View {
    NessieListRow(title(target), subtitle: subtitle, leading: .icon(icon), accessory: .chevron) { panel = target }
  }

  @ViewBuilder private var sheet: some View {
    switch panel {
    case .check: AdminAgentCheck(session: session, agentID: agent.id)
    case .browser: AdminAgentBrowser(session: session, agent: agent, reload: reload)
    case .email: AdminAgentEmail(session: session, agentID: agent.id)
    case .clients: AdminAgentClients(session: session, agentID: agent.id)
    case nil: EmptyView()
    }
  }

  private var people: some View {
    NessieSection {
      let use = agent.isPrivate
        ? adminText("agentPage.access.privateAgent") : adminText("agentPage.access.sharedAgent")
      NessieListRow(
        adminText("agentPage.access.whoMayUse"),
        subtitle: use + " " + adminText("agentPage.access.visibilityFixed"), subtitleLines: 4)
      if !agent.isPrivate, agent.kind == "shared" { memberChats }
      if agent.ownership != .system {
        NessieListRow(
          adminText("agentPage.access.whoMayChange"),
          subtitle: agentOwnership(agent.value, viewerID: session.viewer.userID))
        if canMoveOwner { NessieListRow(ownerAction, leading: .icon(.person)) { movingOwner = true } }
      }
    }
  }

  private var memberChats: some View {
    let allowed = agent.value["memberConversations"].yes
    let admin = session.viewer.isOwnerOrAdmin
    let reader = allowed
      ? adminText("agentPage.access.memberChats.readerOn") : adminText("agentPage.access.memberChats.readerOff")
    return NessieSwitchRow(
      adminText("agentPage.access.memberChats.label"),
      detail: admin ? adminText("agentPage.access.memberChats.description") : nil,
      isOn: Binding(get: { allowed }, set: { setMemberChats($0) }),
      isBusy: actions.busy == "chats", lockedReason: admin ? nil : reader)
  }

  private func setMemberChats(_ allowed: Bool) {
    actions.run("chats", session, fallback: adminText("agentPage.access.memberChats.error")) {
      try await session.put(AdminAgentPath.agent(agent.id, "/member-conversations"), ["allowed": allowed])
      reload()
    }
  }

  private var canMoveOwner: Bool {
    switch agent.ownership {
    case .person: return session.viewer.isOwnerOrAdmin || agent.owner == session.viewer.userID
    case .team: return session.viewer.isOwnerOrAdmin
    default: return false
    }
  }
  private var toTeam: Bool { agent.ownership == .person }
  private var ownerAction: String {
    toTeam ? adminText("agents.ownership.transferTeam") : adminText("agents.ownership.takeOwnership")
  }
  private var ownerBody: String {
    toTeam ? adminText("agents.ownership.transferBody") : adminText("agents.ownership.claimBody")
  }
  private var ownerTitle: String {
    let name = ["name": agent.name]
    return toTeam
      ? adminText("agents.ownership.transferTitle", name) : adminText("agents.ownership.claimTitle", name)
  }

  private func moveOwner() {
    let next = toTeam ? NSNull() as Any : session.viewer.userID as Any
    actions.run("owner", session) {
      try await session.put(AdminAgentPath.agent(agent.id), ["ownerUserId": next])
      reload()
    }
  }
}

/// Where the grants an agent's own page does not hold are made: computers, apps, accounts, research and DeepCRM.
private struct AdminAgentGrantDoorways: View {
  let session: AdminSession
  let agent: AdminAgentRecord

  var body: some View {
    NessieSection(adminText("agentPage.access.computersAppsResearch")) {
      row(
        adminText("agentPage.access.openComputers"), adminText("agentPage.access.computerGrant"), .computer,
        "/admin/computers")
      row(adminText("agentPage.access.openApps"), adminText("agentPage.access.appGrant"), .apps, "/admin/apps")
      row(
        adminText("agentPage.access.openAccounts"), adminText("agentPage.access.accountGrant"), .connections,
        "/admin/personal/accounts")
      row(
        adminText("agentPage.access.openResearch"), adminText("agentPage.access.researchGrant"), .search,
        "/admin/apps/deep-water?tab=agents")
    }
    if !agent.builtIn { crm }
  }

  private func row(_ title: String, _ detail: String, _ icon: NessieIconName, _ address: String) -> some View {
    NessieListRow(title, subtitle: detail, leading: .icon(icon), accessory: .chevron, subtitleLines: 3) {
      session.open(address)
    }
  }

  private var crm: some View {
    let path = "/api/v1/integrations/products/deep-crm/agent-tools"
    return AdminAgentLoad(
      session: session, path: AdminAgentPath.query(path, [("agentId", agent.id)]), quiet: true
    ) { tools in
      AdminAgentLoad(session: session, path: "/api/v1/integrations/products", quiet: true) { products in
        let product = products["data"].items.first { $0["slug"].text == "deep-crm" } ?? .null
        if let row = crmRow(tools["data"]["teams"].items, product["crm"]) {
          NessieSection { row }
        } else {
          LoadStandIn()
        }
      }
    }
  }

  private func crmRow(_ teams: [ChatValue], _ readiness: ChatValue) -> NessieListRow? {
    let name = session.viewer.teamName
    let team = ["team": name.isEmpty ? adminText("deepCrm.team.thisTeam") : name]
    let state = readiness["state"].text
    let off = state == "not_selected"
    if let own = teams.first(where: { $0["teamId"].text == session.viewer.teamID }) {
      let counts = own["counts"]
      let values = team.merging(
        ["enabled": String(counts["enabled"].count), "total": String(counts["tools"].count)]) { $1 }
      let acts = readiness["viewer"]["signedIn"] == .flag(false)
        ? adminText("deepCrm.access.notSignedIn") : adminText("deepCrm.access.actsAsYou")
      return NessieListRow(
        counts["enabled"].count == 0
          ? adminText("deepCrm.access.noToolsYet", team) : adminText("deepCrm.access.toolsOn", values),
        subtitle: acts + "\n" + adminText("deepCrm.access.unattended"), leading: .icon(.contacts), subtitleLines: 6)
    }
    if off || ["not_synced", "needs_reauthorization"].contains(state) {
      let admin = readiness["viewer"]["canConfigure"].yes
      return NessieListRow(
        off ? adminText("deepCrm.access.notOn", team) : adminText("deepCrm.access.notSynced", team),
        subtitle: crmHelp(off: off, admin: admin), leading: .icon(.contacts), accessory: admin ? .chevron : .none,
        subtitleLines: 3, action: admin ? { session.open("/admin/apps/deep-crm") } : nil)
    }
    let broken = ["not_configured", "deployment_fault"].contains(readiness["health"]["reason"].text)
    guard state == "unavailable", broken else { return nil }
    return NessieListRow(adminText("deepCrm.access.notConfigured"), leading: .icon(.contacts))
  }

  private func crmHelp(off: Bool, admin: Bool) -> String {
    if admin {
      return off ? adminText("deepCrm.access.chooseInSettings") : adminText("deepCrm.access.openApp")
    }
    return off ? adminText("deepCrm.access.askAdmin") : adminText("deepCrm.access.askAdminToSync")
  }
}

/// The customer channels an agent works on, each opened on its own page.
private struct AdminAgentClients: View {
  let session: AdminSession
  let agentID: String

  var body: some View {
    AdminAgentLoad(
      session: session, path: "/api/v1/comms/agents/" + AdminAgentPath.part(agentID) + "/clients-channels",
      failure: adminText("agentPage.access.clientsChannels.error")
    ) { answer in
      let rows = answer["data"]["channels"].items
      if rows.isEmpty {
        NessieEmptyState(adminText("agentPage.access.clientsChannels.empty"), icon: .conversations)
      } else {
        NessieSection {
          ForEach(rows, id: \.self) { row in
            NessieListRow(
              row["label"].text, subtitle: detail(row), accessory: .chevron, subtitleLines: 7
            ) { session.open("/comms/accounts/" + AdminAgentPath.part(row["endpointId"].text)) }
          }
        }
      }
      if rows.contains(where: { $0["provider"].text == "web" }) {
        AdminAgentNote(adminText("agentPage.access.clientsChannels.visitorRule"))
      }
      AdminAgentButton(adminText("agentPage.access.clientsChannels.openChannels")) { session.open("/comms/accounts") }
    }
  }

  private func detail(_ row: ChatValue) -> String {
    let mode = row["mode"].text
    let provider = row["provider"].text
    let instructions = row["hasInstructions"].yes
      ? adminText("agentPage.access.clientsChannels.instructionsSet")
      : adminText("agentPage.access.clientsChannels.noInstructions")
    let shown = provider == "email" && mode == "auto" ? "draft" : mode
    let role = provider == "email"
      ? adminText("comms.agents.emailModes." + shown) : adminText("comms.agents.modes." + shown)
    var lines: [String?] = [
      adminText("comms.providers." + provider), role, ["draft", "auto"].contains(mode) ? instructions : nil,
      problem(row),
    ]
    let chat = row["websiteChat"]
    if chat != .null {
      let folders = AdminAgentWords.list(chat["answerFolders"].items.map(\.label))
      lines.append(folders.isEmpty
        ? adminText("agentPage.access.clientsChannels.noFolders")
        : adminText("agentPage.access.clientsChannels.folders", ["folders": folders]))
      let counts = [
        "limit": AdminAgentWords.number(chat["autoRepliesPerDay"]),
        "today": AdminAgentWords.number(chat["autoRepliesToday"]),
      ]
      lines.append(chat["autoRepliesPaused"].yes
        ? adminText("agentPage.access.clientsChannels.paused")
        : adminText("agentPage.access.clientsChannels.repliesToday", counts))
    }
    return AdminAgentWords.joined(lines, "\n")
  }

  private func problem(_ row: ChatValue) -> String? {
    switch row["status"].text {
    case "disconnected": return adminText("agentPage.access.clientsChannels.disconnected")
    case "read_only": return adminText("agentPage.access.clientsChannels.readOnly")
    default: return row["authorized"].yes ? nil : adminText("agentPage.access.clientsChannels.needsRenewal")
    }
  }
}
