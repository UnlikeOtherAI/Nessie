import NessieUI
import SwiftUI

/// Whether an agent may open a cloud browser, and the browser it keeps.
struct AdminAgentBrowser: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let reload: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var resetting = false

  private var enabled: Bool { agent.value["browserEnabled"].yes }
  private var admin: Bool { session.viewer.isOwnerOrAdmin }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieSwitchRow(
          adminText("browserCloud.grant.label"), detail: admin ? adminText("browserCloud.grant.description") : nil,
          icon: .globe, isOn: Binding(get: { enabled }, set: { grant($0) }), isBusy: actions.busy == "grant",
          lockedReason: admin ? nil : adminText("browserCloud.grant.descriptionReader"))
      }
      AdminAgentProblem(actions: actions)
      if enabled, !agent.builtIn {
        AdminAgentLoad(
          session: session, path: "/api/v1/executors/agents/" + AdminAgentPath.part(agent.id) + "/browser",
          version: actions.version, failure: adminText("browserCloud.agent.loadFailed")
        ) { answer in browser(answer["data"]["browser"]) }
      }
    }
  }

  private func grant(_ next: Bool) {
    actions.run("grant", session, fallback: adminText("browserCloud.grant.error")) {
      let tools = try await session.get("/api/v1/integrations/mcp/tools").items
      guard let entry = tools.first(where: { $0["builtin"].yes && $0["toolId"].text == "browser_open" }) else {
        throw ChatFailure(message: adminText("browserCloud.grant.error"))
      }
      let target = "/policy-targets/" + AdminAgentPath.part(agent.id)
      try await session.patch(
        "/api/v1/integrations/mcp/tools/" + AdminAgentPath.part(entry.id) + target, ["enabled": next])
      reload()
    }
  }

  @ViewBuilder private func browser(_ row: ChatValue) -> some View {
    let team = row == .null ? !agent.isPrivate : row["kind"].text == "team"
    if row == .null {
      AdminAgentNote(
        team ? adminText("browserCloud.agent.emptyTeam") : adminText("browserCloud.agent.emptyPersonal"))
      if !agent.home.isEmpty {
        NessieSection {
          NessieListRow(
            adminText("agents.privateHome.open"), subtitle: adminText("browserCloud.agent.importLink"),
            leading: .icon(.home), accessory: .chevron
          ) { session.open("/channels/" + AdminAgentPath.part(agent.home)) }
        }
      }
    } else {
      facts(row, team: team)
      logins(row, team: team)
      AdminAgentButton(
        adminText("browserCloud.agent.signOutReset"), destructive: true, busy: actions.busy == "reset",
        enabled: !row["inUse"].yes
      ) { resetting = true }
        .nessieConfirm(
          team ? adminText("browserCloud.agent.resetTitleTeam") : adminText("browserCloud.agent.resetTitle"),
          isPresented: $resetting,
          message: team
            ? adminText("browserCloud.agent.resetWarningTeam") : adminText("browserCloud.agent.resetWarning"),
          confirmTitle: adminText("browserCloud.agent.signOutReset"), cancelTitle: adminText("common.cancel")
        ) { reset() }
      AdminAgentLine(
        row["inUse"].yes
          ? adminText("browserCloud.agent.closeBeforeReset") : adminText("browserCloud.agent.resetDescription"),
        role: .footnote)
    }
  }

  private func facts(_ row: ChatValue, team: Bool) -> some View {
    let account: String
    switch row["connectionScope"].text {
    case "platform": account = adminText("browserCloud.agent.platformAccount")
    case "organization": account = adminText("browserCloud.agent.companyAccount")
    default: account = adminText("browserCloud.agent.personalAccount")
    }
    let used = AdminAgentWords.date(row["lastUsedAt"].text)
    let last = used.isEmpty
      ? adminText("browserCloud.agent.neverUsed") : adminText("browserCloud.agent.lastUsed", ["date": used])
    return NessieSection {
      NessieListRow(
        team ? adminText("browserCloud.agent.teamBrowser") : adminText("browserCloud.agent.personalBrowser"),
        subtitle: account + "\n" + last,
        accessory: row["inUse"].yes ? .pill(adminText("browserCloud.agent.openNow"), tone: .success) : .none,
        titleLines: 6, subtitleLines: 4)
    }
  }

  @ViewBuilder private func logins(_ row: ChatValue, team: Bool) -> some View {
    let rows = row["logins"].items
    if row["loginStatus"].text == "legacy_team_human" {
      AdminAgentNote(
        adminText("browserCloud.agent.privateLegacyBody"), title: adminText("browserCloud.agent.privateLegacyTitle"),
        tone: .danger)
    } else if rows.isEmpty {
      AdminAgentNote(
        team ? adminText("browserCloud.agent.signedOutTeam") : adminText("browserCloud.agent.signedOut"))
    } else {
      NessieSection(adminText("browserCloud.agent.signedInTo")) {
        ForEach(rows, id: \.id) { login in
          let who = login["signedInByName"].text
          NessieListRow(
            login["serviceHint"].text,
            subtitle: AdminAgentWords.joined([
              who.isEmpty ? adminText("browserCloud.agent.someone") : who,
              AdminAgentWords.date(login["createdAt"].text),
            ]))
        }
      }
    }
  }

  private func reset() {
    actions.run("reset", session, fallback: adminText("browserCloud.agent.resetError")) {
      try await session.post("/api/v1/executors/agents/" + AdminAgentPath.part(agent.id) + "/browser/reset", [:])
      actions.refresh()
    }
  }
}

/// Every step an agent takes to one of the reader's accounts, and what stops it.
struct AdminAgentCheck: View {
  let session: AdminSession
  let agentID: String
  @State private var account = ""
  @State private var context = "direct"

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminAgentLine(adminText("settingsConnections.accountsPresentation.checkDescription"))
      AdminAgentLoad(session: session, path: "/api/v1/identity/accounts?scope=me") { answer in
        let usable = answer["data"]["accounts"].items.filter { $0["agents"]["rule"].text != "not_used" }
        AdminAgentField(adminText("settingsConnections.accountsPresentation.account")) {
          NessieSelect(
            adminText("settingsConnections.accountsPresentation.chooseAccount"), selection: chosen(usable),
            options: usable.map { NessieOption($0.id, $0["label"].text, detail: $0["serviceName"].text) })
        }
      }
      AdminAgentLoad(session: session, path: "/api/v1/messaging/channels") { answer in
        AdminAgentField(adminText("settingsConnections.accountsPresentation.askedFrom")) {
          NessieSelect(
            adminText("settingsConnections.accountsPresentation.askedFrom"), selection: $context.adminAgentChoice(),
            options: places(answer["data"].items))
        }
      }
      if !account.isEmpty { result }
    }
  }

  private func chosen(_ usable: [ChatValue]) -> Binding<String?> {
    Binding(get: { usable.contains { $0.id == account } ? account : nil }, set: { account = $0 ?? "" })
  }

  private func places(_ channels: [ChatValue]) -> [NessieOption<String>] {
    let rooms = channels.filter { $0["type"].text == "standard" && $0["systemChannelType"].text.isEmpty }
    return [NessieOption("direct", adminText("settingsConnections.accountsPresentation.direct"))]
      + rooms.map { room in
        let name = ["name": room["label"].text]
        return NessieOption(
          "channel:" + room.id, adminText("settingsConnections.accountsPresentation.inChannel", name))
      }
      + [NessieOption("unattended", adminText("settingsConnections.accountsPresentation.unattended"))]
  }

  private var result: some View {
    let path = "/api/v1/identity/accounts/" + AdminAgentPath.part(account) + "/access-check"
    return AdminAgentLoad(
      session: session, path: AdminAgentPath.query(path, [("agentId", agentID), ("context", context)]),
      failure: adminText("settingsConnections.accountsPresentation.checkFailed")
    ) { answer in
      let steps = answer["data"]["steps"].items
      let first = steps.firstIndex { $0["outcome"].text == "fail" }
      AdminAgentNote(answer["data"]["summary"].text)
      NessieSection(adminText("settingsConnections.accountsPresentation.accessSteps")) {
        ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
          row(step, later: first.map { index > $0 } ?? false)
        }
      }
    }
  }

  private func row(_ step: ChatValue, later: Bool) -> some View {
    let remedy = step["remedy"]
    let address = remedy["href"].text
    let reason = AdminAgentWords.joined([step["reason"]["sentence"].text, remedy["label"].text], "\n")
    let (words, tone) = outcome(step, later: later)
    return NessieListRow(
      step["label"].text, subtitle: reason, accessory: .pill(words, tone: tone), subtitleLines: 8,
      action: address.isEmpty ? nil : { session.open(address) })
  }

  private func outcome(_ step: ChatValue, later: Bool) -> (String, NessieTone) {
    switch step["outcome"].text {
    case "pass": return (adminText("settingsConnections.accountsPresentation.outcomePass"), .success)
    case "warn": return (adminText("settingsConnections.accountsPresentation.outcomeWarn"), .warning)
    case "fail":
      return (later
        ? adminText("settingsConnections.accountsPresentation.alsoStops")
        : adminText("settingsConnections.accountsPresentation.outcomeFail"), .danger)
    default:
      return (step["reason"]["code"].text == "after_earlier_steps"
        ? adminText("settingsConnections.accountsPresentation.notChecked")
        : adminText("settingsConnections.accountsPresentation.outcomeSkip"), .neutral)
    }
  }
}
