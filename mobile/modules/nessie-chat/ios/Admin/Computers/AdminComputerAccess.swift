import NessieUI
import SwiftUI

/// Which agents may use one computer, as the accounts grants keep them.
enum AdminComputerGrants {
  static func path(_ computerID: String) -> String {
    let account = "computer:" + computerID
    let encoded = account.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(["-"]))
    return "/api/v1/identity/accounts/" + (encoded ?? account) + "/agents"
  }

  static func read(_ session: AdminSession, _ computerID: String) async throws -> ChatValue {
    try await session.get(path(computerID))
  }
}

/// The Agents tab.
struct AdminComputerAgents: View {
  let session: AdminSession
  let data: AdminComputerData
  @ObservedObject var actions: AdminComputerActions

  var body: some View {
    let name = ["name": data.name]
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieListRow(
          adminText("computerPage.agents.title"),
          subtitle: data.canManage
            ? adminText("computerPage.agents.description", name) + "\n"
              + adminText("computerPage.agents.pausesWorkHint", name)
            : adminText("computerPage.agents.adminsOnly", name),
          subtitleLines: 12)
      }
      if data.canManage {
        AdminComputerLoad(
          id: "agents:\(data.id):\(actions.revision)",
          failure: adminText("computerPage.agentsLoadFailed"), retainOnFailure: false,
          load: { try await AdminComputerGrants.read(session, data.id) }
        ) { grants in
          list(grants["agents"].items)
        }
      }
    }
  }

  @ViewBuilder private func list(_ agents: [ChatValue]) -> some View {
    if agents.isEmpty {
      NessieEmptyState(adminText("computerPage.agents.none"))
    } else {
      let paused = Set(
        data.access["privateAssignments"].items
          .filter { $0["principalKind"].text == "agent" && $0["manageDevWork"].yes }
          .map { $0["agentId"].text })
      NessieSection {
        ForEach(agents, id: \.self) { agent in
          let id = agent["agentId"].text
          let name = agent["name"].text
          NessieSwitchRow(
            adminText("computerPage.agents.allow", ["agent": name, "name": data.name]),
            detail: agent["role"].text.isEmpty ? nil : agent["role"].text,
            isOn: Binding(get: { agent["allowed"].yes }, set: { allow(id, $0) }),
            isBusy: actions.busy == id)
          if agent["allowed"].yes {
            NessieSwitchRow(
              adminText("computerPage.agents.allowPausesWork", ["agent": name, "name": data.name]),
              isOn: Binding(get: { paused.contains(id) }, set: { pauses(id, $0) }),
              isBusy: actions.busy == "pause:" + id)
          }
        }
      }
    }
  }

  private func allow(_ agentID: String, _ allowed: Bool) {
    actions.run(agentID, session, failure: adminText("computerPage.errors.agent")) {
      try await session.put(
        AdminComputerGrants.path(data.id) + "/" + adminSegment(agentID), ["allowed": allowed])
    }
  }

  private func pauses(_ agentID: String, _ pausesWork: Bool) {
    actions.run("pause:" + agentID, session, failure: adminText("computerPage.errors.agent")) {
      try await session.put(
        adminComputerPath(data.id, "/agents"),
        ["agentId": agentID, "state": "allowed", "manageDevWork": pausesWork])
    }
  }
}
