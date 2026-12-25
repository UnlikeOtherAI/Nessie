import NessieUI
import SwiftUI

/// An agent's name followed by whether it is private or shared, as agents are told apart when chosen.
func appsAgentName(_ name: String, visibility: String) -> String {
  let word = visibility == "private"
    ? adminText("agents.visibility.private") : adminText("agents.visibility.shared")
  return "\(name) — \(word)"
}

/// Which agents may use one connected account, with the switch where the account has one.
struct AccountAgentsBlock: View {
  let session: AdminSession
  /// The account as `kind:id`.
  let accountID: String
  @StateObject private var write = AppsWrite()

  private var path: String { "/api/v1/identity/accounts/\(adminSegment(accountID))/agents" }

  var body: some View {
    AppsRead(
      session, key: "agents-\(accountID)",
      fallback: adminText("settingsConnections.accountsPresentation.couldNotLoadAgents")
    ) {
      try await session.get(path)
    } content: { data, reload in
      content(data, reload)
    }
  }

  @ViewBuilder private func content(_ data: ChatValue, _ reload: @escaping () -> Void) -> some View {
    let listed = data["rule"].text == "listed"
    let agents = data["agents"].items
    let tools = data["toolsLabel"].text
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if listed {
        AppsProse(
          text: tools == "Gmail tools"
            ? adminText("settingsConnections.accountsPresentation.gmailSwitchRule")
            : adminText("settingsConnections.accountsPresentation.switchRule"))
      }
      if (!listed || !data["canManage"].yes), let reason = data["manageReason"].appsText {
        AppsProse(text: reason)
      }
      AppsFailure(message: write.failure)
      if agents.isEmpty && data["rule"].text != "not_used" {
        NessieEmptyState(
          adminText("settingsConnections.accountsPresentation.noAgents"),
          message: adminText("settingsConnections.accountsPresentation.noAgentsBody"), icon: .bot)
      } else if !agents.isEmpty {
        NessieSection {
          ForEach(agents, id: \.self) { agent in row(data, agent, reload) }
        }
      }
      if listed && !tools.isEmpty {
        AppsProse(
          text: adminText(
            "settingsConnections.accountsPresentation.needTool", ["tools": tools.lowercased()]))
      }
    }
  }

  @ViewBuilder private func row(
    _ data: ChatValue, _ agent: ChatValue, _ reload: @escaping () -> Void
  ) -> some View {
    let id = agent["agentId"].text
    let name = appsAgentName(agent["name"].text, visibility: agent["visibility"].text)
    let detail = AppsText.join([agent["role"].appsText, toolLine(data, agent), rule(data, agent)])
    if data["rule"].text == "listed" {
      NessieSwitchRow(
        name, detail: detail,
        isOn: Binding(get: { agent["allowed"].yes }, set: { set(id, allowed: $0, reload) }), isBusy: write.busy
      )
      .disabled(!data["canManage"].yes || write.busy)
    } else {
      NessieListRow(name, subtitle: detail, accessory: .chevron, subtitleLines: 4) {
        session.open("/admin/agents/\(adminSegment(id))")
      }
    }
  }

  private func toolLine(_ data: ChatValue, _ agent: ChatValue) -> String? {
    guard let label = data["toolsLabel"].appsText, let state = agent["tools"].appsText else { return nil }
    let word = state == "on" ? adminText("settings.common.enabled") : adminText("settings.common.disabled")
    return "\(label): \(word)"
  }

  private func rule(_ data: ChatValue, _ agent: ChatValue) -> String? {
    switch data["rule"].text {
    case "assigned_agents":
      return agent["allowed"].yes
        ? adminText("settingsConnections.accountsPresentation.ruleRunsThis")
        : adminText("settingsConnections.accountsPresentation.ruleOtherModel")
    case "browser_grant":
      return agent["allowed"].yes
        ? adminText("settingsConnections.accountsPresentation.ruleHasBrowser")
        : adminText("settingsConnections.accountsPresentation.ruleNoBrowser")
    case "requester":
      return agent["allowed"].appsBool == false
        ? adminText("settingsConnections.accountsPresentation.ruleOff") : nil
    default:
      return nil
    }
  }

  private func set(_ agentID: String, allowed: Bool, _ reload: @escaping () -> Void) {
    write.run(session, fallback: adminText("common.forms.actionFailed")) {
      try await session.put("\(path)/\(adminSegment(agentID))", ["allowed": allowed])
      reload()
    }
  }
}
