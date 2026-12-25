import NessieUI
import SwiftUI

/// Pick an agent and where it is asked from, and see each step the runtime would take.
struct AdminAccountCheck: View {
  let session: AdminSession
  let accountID: String
  @State var agentID: String?
  @State var context = "direct"
  @State var choosingAgent = false
  @State var choosingContext = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalLoad(
        key: "check-choices", failure: adminText("settingsConnections.accountsPresentation.checkFailed"),
        load: {
          let agents = try await session.get("/api/v1/agents")
          let channels = try await session.get("/api/v1/messaging/channels")
          return .object(["agents": agents, "channels": channels])
        }
      ) { data in
        choices(
          agents: data["agents"].items,
          rooms: data["channels"].items.filter {
            $0["type"].text == "standard" && $0["systemChannelType"].text.isEmpty
          })
      }
      if let agentID {
        AdminAccountCheckResult(session: session, accountID: accountID, agentID: agentID, context: context)
          .id(agentID + "|" + context)
      }
    }
  }

  private func choices(agents: [ChatValue], rooms: [ChatValue]) -> some View {
    let agentTitle = adminText("settingsConnections.accountsPresentation.agent")
    let fromTitle = adminText("settingsConnections.accountsPresentation.askedFrom")
    let contexts = contextOptions(rooms)
    let chosen = agents.first { $0.id == agentID }.map(adminAgentChoice)
    return NessieSection {
      NessieListRow(
        agentTitle,
        subtitle: chosen ?? adminText("settingsConnections.accountsPresentation.chooseAgent"),
        accessory: .chevron
      ) { choosingAgent = true }
      NessieListRow(
        fromTitle, subtitle: contexts.first { $0.value == context }?.title, accessory: .chevron
      ) { choosingContext = true }
    }
    .nessieSelectSheet(
      agentTitle, isPresented: $choosingAgent,
      options: agents.map { NessieOption($0.id, adminAgentChoice($0)) }, selection: $agentID,
      emptyTitle: adminText("settingsConnections.accountsPresentation.chooseAgent")
    )
    .nessieSelectSheet(
      fromTitle, isPresented: $choosingContext, options: contexts,
      selection: Binding<String?>(get: { context }, set: { if let next = $0 { context = next } }),
      emptyTitle: fromTitle)
  }

  private func contextOptions(_ rooms: [ChatValue]) -> [NessieOption<String>] {
    let direct = NessieOption("direct", adminText("settingsConnections.accountsPresentation.direct"))
    let channels = rooms.map { room in
      NessieOption(
        "channel:" + room.id,
        adminText("settingsConnections.accountsPresentation.inChannel", ["name": room["label"].text]))
    }
    let unattended = NessieOption(
      "unattended", adminText("settingsConnections.accountsPresentation.unattended"))
    return [direct] + channels + [unattended]
  }
}

struct AdminAccountCheckResult: View {
  let session: AdminSession
  let accountID: String
  let agentID: String
  let context: String

  var body: some View {
    AdminPersonalLoad(
      key: "check-\(agentID)-\(context)",
      failure: adminText("settingsConnections.accountsPresentation.checkFailed"),
      load: {
        try await session.get(
          adminAccountsPath + "/" + adminSegment(accountID) + "/access-check?agentId=" + adminQuery(agentID)
            + "&context=" + adminQuery(context))
      }
    ) { data in
      steps(data)
    }
  }

  @ViewBuilder private func steps(_ data: ChatValue) -> some View {
    let all = data["steps"].items
    let first = all.firstIndex { $0["outcome"].text == "fail" }
    NessieNotice(data["summary"].text)
      .nessiePageMargin()
    ForEach(Array(all.enumerated()), id: \.offset) { index, step in
      NessieSection {
        NessieListRow(
          step["label"].text, subtitle: step["reason"]["sentence"].text,
          accessory: .pill(outcome(step, later: first.map { index > $0 } ?? false), tone: tone(step)),
          titleLines: 3, subtitleLines: 8)
        remedy(step["remedy"])
      }
    }
  }

  @ViewBuilder private func remedy(_ remedy: ChatValue) -> some View {
    let href = remedy["href"].text
    if remedy != .null {
      NessieListRow(
        remedy["label"].text, accessory: href.isEmpty ? .none : .chevron, titleLines: 4
      ) { if !href.isEmpty { session.open(href) } }
    }
  }

  private func tone(_ step: ChatValue) -> NessieTone {
    switch step["outcome"].text {
    case "pass": return .success
    case "warn": return .warning
    case "fail": return .danger
    default: return .neutral
    }
  }

  private func outcome(_ step: ChatValue, later: Bool) -> String {
    let value = step["outcome"].text
    if value == "skip" && step["reason"]["code"].text == "after_earlier_steps" {
      return adminText("settingsConnections.accountsPresentation.notChecked")
    }
    if value == "fail" && later { return adminText("settingsConnections.accountsPresentation.alsoStops") }
    switch value {
    case "fail": return adminText("settingsConnections.accountsPresentation.outcomeFail")
    case "pass": return adminText("settingsConnections.accountsPresentation.outcomePass")
    case "warn": return adminText("settingsConnections.accountsPresentation.outcomeWarn")
    default: return adminText("settingsConnections.accountsPresentation.outcomeSkip")
    }
  }
}
