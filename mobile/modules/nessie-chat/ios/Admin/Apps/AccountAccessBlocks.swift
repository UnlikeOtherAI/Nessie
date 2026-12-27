import NessieUI
import SwiftUI

/// Pick an agent and where it is asked from, and see each step the runtime would take.
struct AccountCheckBlock: View {
  let session: AdminSession
  let accountID: String

  @State private var agentID = ""
  @State private var context = "direct"
  @State private var agents: [ChatValue] = []
  @State private var rooms: [ChatValue] = []
  @State private var result: ChatValue?
  @State private var failed = false
  @State private var turn = 0

  private var checkKey: String { "\(agentID):\(context):\(turn)" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(adminText("settingsConnections.accountsPresentation.agent")) {
        NessieSelect(
          adminText("settingsConnections.accountsPresentation.chooseAgent"), selection: $agentID,
          options: agentOptions)
      }
      .nessiePageMargin()
      NessieFormField(adminText("settingsConnections.accountsPresentation.askedFrom")) {
        NessieSelect(
          adminText("settingsConnections.accountsPresentation.askedFrom"), selection: $context,
          options: contextOptions)
      }
      .nessiePageMargin()
      if !agentID.isEmpty {
        if failed {
          NessieErrorState(
            adminText("settingsConnections.accountsPresentation.checkFailed"), layout: .inline
          ) { turn += 1 }
        } else if let result {
          steps(result)
        } else {
          NessieSpinner(adminText("settingsConnections.accountsPresentation.checking"))
        }
      }
    }
    .task { await loadChoices() }
    .task(id: checkKey) { await check() }
  }

  private var agentOptions: [NessieOption<String>] {
    var options = [
      NessieOption("", adminText("settingsConnections.accountsPresentation.chooseAgent"))
    ]
    options += agents.map {
      NessieOption($0.id, appsAgentName($0["name"].text, visibility: $0["visibility"].text))
    }
    return options
  }

  private var contextOptions: [NessieOption<String>] {
    var options = [NessieOption("direct", adminText("settingsConnections.accountsPresentation.direct"))]
    options += rooms.map { room in
      NessieOption(
        "channel:\(room.id)",
        adminText("settingsConnections.accountsPresentation.inChannel", ["name": room.label]))
    }
    options.append(
      NessieOption("unattended", adminText("settingsConnections.accountsPresentation.unattended")))
    return options
  }

  private func loadChoices() async {
    agents = (try? await session.get("/api/v1/agents").items) ?? []
    let channels = (try? await session.get("/api/v1/messaging/channels").items) ?? []
    rooms = channels.filter { $0["type"].text == "standard" && $0["systemChannelType"].appsMissing }
  }

  private func check() async {
    result = nil
    failed = false
    guard !agentID.isEmpty else { return }
    let path = "/api/v1/identity/accounts/\(adminSegment(accountID))/access-check"
      + "?agentId=\(adminQuery(agentID))&context=\(adminQuery(context))"
    do {
      let answer = try await session.get(path)
      if !Task.isCancelled { result = answer }
    } catch is CancellationError {
      return
    } catch {
      if !Task.isCancelled { failed = true }
    }
  }

  private func outcome(_ step: ChatValue, laterFailure: Bool) -> (String, NessieTone) {
    let outcome = step["outcome"].text
    if outcome == "skip" && step["reason"]["code"].text == "after_earlier_steps" {
      return (adminText("settingsConnections.accountsPresentation.notChecked"), .neutral)
    }
    if outcome == "fail" && laterFailure {
      return (adminText("settingsConnections.accountsPresentation.alsoStops"), .danger)
    }
    switch outcome {
    case "fail": return (adminText("settingsConnections.accountsPresentation.outcomeFail"), .danger)
    case "pass": return (adminText("settingsConnections.accountsPresentation.outcomePass"), .success)
    case "skip": return (adminText("settingsConnections.accountsPresentation.outcomeSkip"), .neutral)
    default: return (adminText("settingsConnections.accountsPresentation.outcomeWarn"), .warning)
    }
  }

  @ViewBuilder private func steps(_ result: ChatValue) -> some View {
    let steps = result["steps"].items
    let first = steps.firstIndex { $0["outcome"].text == "fail" }
    NessieNotice(result["summary"].text).nessiePageMargin()
    NessieSection(adminText("settingsConnections.accountsPresentation.accessSteps")) {
      ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
        let later = first.map { index > $0 } ?? false
        let word = outcome(step, laterFailure: later)
        NessieListRow(
          step["label"].text, subtitle: step["reason"]["sentence"].appsText,
          accessory: .pill(word.0, tone: word.1), titleLines: 3, subtitleLines: 8)
        remedy(step["remedy"])
      }
    }
  }

  @ViewBuilder private func remedy(_ remedy: ChatValue) -> some View {
    if let label = remedy["label"].appsText {
      let href = remedy["href"].appsText
      NessieListRow(
        label, accessory: href == nil ? .none : .chevron, titleLines: 3,
        action: href.map { target in { session.open(target) } })
    }
  }
}

/// What stops working when the account goes.
struct AccountUsedInList: View {
  let session: AdminSession
  let used: ChatValue

  var body: some View {
    let agents = used["agents"].items
    let projects = used["projects"].items
    let automations = used["automations"].items
    let hidden = used["hiddenCount"].count
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSectionHeader(adminText("settingsConnections.accountPage.usedIn"))
      AppsProse(text: adminText("settingsConnections.accountPage.usedInDescription"))
      if agents.isEmpty && projects.isEmpty && automations.isEmpty && hidden == 0 {
        AppsProse(text: adminText("settingsConnections.accountsPresentation.usedNone"))
      } else {
        NessieSection {
          ForEach(agents, id: \.self) { agent in agentRow(agent) }
          ForEach(projects, id: \.id) { project in
            link(
              project["name"].text,
              detail: adminText("settingsConnections.accountsPresentation.projectBoards"),
              path: "/projects/\(adminSegment(project.id))/settings?section=boards")
          }
          ForEach(automations, id: \.id) { trigger in
            link(
              trigger["name"].text,
              detail: adminText("settingsConnections.accountsPresentation.automationMail"),
              path: "/admin/automations/triggers/\(adminSegment(trigger.id))")
          }
        }
      }
      if hidden == 1 {
        AppsProse(text: adminText("settingsConnections.accountsPresentation.hiddenOne"))
      } else if hidden > 1 {
        AppsProse(
          text: adminText(
            "settingsConnections.accountsPresentation.hiddenMany", ["count": String(hidden)]))
      }
    }
  }

  private func reason(_ word: String) -> String {
    switch word {
    case "send": return adminText("settingsConnections.accountsPresentation.usedAgentReasonSend")
    case "browser": return adminText("settingsConnections.accountsPresentation.usedAgentReasonBrowser")
    case "model": return adminText("settingsConnections.accountsPresentation.usedAgentReasonModel")
    default: return adminText("settingsConnections.accountsPresentation.usedAgentReasonAllowed")
    }
  }

  private func agentRow(_ agent: ChatValue) -> some View {
    let sites = used["browsers"].items.first { $0["agentId"].text == agent.id }?["signedInSites"].count ?? 0
    var detail = reason(agent["reason"].text)
    if sites > 0 {
      detail += adminText(
        "settingsConnections.accountsPresentation.usedSites", ["count": String(sites)])
    }
    return link(agent["name"].text, detail: detail, path: "/admin/agents/\(adminSegment(agent.id))")
  }

  private func link(_ title: String, detail: String, path: String) -> some View {
    NessieListRow(title, subtitle: detail, accessory: .chevron, subtitleLines: 4) {
      session.open(path)
    }
  }
}
