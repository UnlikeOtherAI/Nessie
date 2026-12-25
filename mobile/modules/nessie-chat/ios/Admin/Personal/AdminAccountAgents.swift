import NessieUI
import SwiftUI

/// Which agents may use an account.
struct AdminAccountAgents: View {
  let session: AdminSession
  let accountID: String
  @StateObject var runner = AdminPersonalRunner()

  private var path: String { adminAccountsPath + "/" + adminSegment(accountID) + "/agents" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalProblem(message: runner.error)
      AdminPersonalLoad(
        key: "account-agents-\(runner.version)",
        failure: adminText("settingsConnections.accountsPresentation.couldNotLoadAgents"),
        load: { try await session.get(path) }
      ) { data in
        list(data)
      }
    }
  }

  @ViewBuilder private func list(_ data: ChatValue) -> some View {
    let listed = data["rule"].text == "listed"
    let manages = data["canManage"].yes
    if listed {
      AdminPersonalHint(
        text: data["toolsLabel"].text == "Gmail tools"
          ? adminText("settingsConnections.accountsPresentation.gmailSwitchRule")
          : adminText("settingsConnections.accountsPresentation.switchRule"))
    }
    if (!listed || !manages) && !data["manageReason"].text.isEmpty {
      NessieNotice(data["manageReason"].text)
        .nessiePageMargin()
    }
    if data["agents"].items.isEmpty && data["rule"].text != "not_used" {
      NessieEmptyState(
        adminText("settingsConnections.accountsPresentation.noAgents"),
        message: adminText("settingsConnections.accountsPresentation.noAgentsBody"))
    }
    if !data["agents"].items.isEmpty {
      NessieSection {
        ForEach(data["agents"].items, id: \.self) { agent in
          row(agent, data: data, listed: listed, manages: manages)
        }
      }
    }
    if listed && !data["toolsLabel"].text.isEmpty {
      AdminPersonalHint(
        text: adminText(
          "settingsConnections.accountsPresentation.needTool",
          ["tools": data["toolsLabel"].text.lowercased()]))
    }
  }

  @ViewBuilder private func row(_ agent: ChatValue, data: ChatValue, listed: Bool, manages: Bool) -> some View {
    let id = agent["agentId"].text
    let title = adminAgentChoice(agent)
    let detail = [agent["role"].text, tools(agent, data), rule(agent, data)]
      .filter { !$0.isEmpty }.joined(separator: " · ")
    if listed {
      NessieSwitchRow(
        title, detail: detail,
        isOn: Binding(get: { agent["allowed"].yes }, set: { allow(id, $0) }), isBusy: runner.busy == id
      )
      .disabled(!manages || runner.isBusy)
    } else {
      NessieListRow(title, subtitle: detail, accessory: .chevron, subtitleLines: 4) {
        session.open("/admin/agents/" + adminSegment(id))
      }
    }
  }

  private func tools(_ agent: ChatValue, _ data: ChatValue) -> String {
    let label = data["toolsLabel"].text
    let state = agent["tools"].text
    guard !label.isEmpty, !state.isEmpty else { return "" }
    let word = state == "on"
      ? adminText("settings.common.enabled") : adminText("settings.common.disabled")
    return label + ": " + word
  }

  private func rule(_ agent: ChatValue, _ data: ChatValue) -> String {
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
      return agent["allowed"] == .flag(false)
        ? adminText("settingsConnections.accountsPresentation.ruleOff") : ""
    default: return ""
    }
  }

  private func allow(_ agentID: String, _ allowed: Bool) {
    runner.run(agentID) {
      _ = try await session.put(path + "/" + adminSegment(agentID), ["allowed": allowed])
    }
  }
}
