import NessieUI
import SwiftUI

/// The starting notes offered for "decide within a note I write".
private enum SendBoundaryPreset: String, CaseIterable {
  case routine, exceptCommitments, scheduling

  var label: String {
    switch self {
    case .routine: return adminText("settingsConnections.boundary.routine")
    case .exceptCommitments: return adminText("settingsConnections.boundary.exceptCommitments")
    case .scheduling: return adminText("settingsConnections.boundary.scheduling")
    }
  }

  var text: String {
    switch self {
    case .routine: return adminText("settingsConnections.boundary.routineText")
    case .exceptCommitments: return adminText("settingsConnections.boundary.exceptCommitmentsText")
    case .scheduling: return adminText("settingsConnections.boundary.schedulingText")
    }
  }
}

/// The note the agent decides within, with its starting points.
private struct SendBoundaryField: View {
  @Binding var text: String

  var body: some View {
    let empty = !text.isEmpty && text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      ForEach(SendBoundaryPreset.allCases, id: \.self) { preset in
        AppsAction(title: preset.label) { text = preset.text }
      }
      NessieFormField(
        adminText("settingsConnections.boundary.ariaLabel"),
        help: adminText("settingsConnections.boundary.help"),
        error: empty ? adminText("settingsConnections.boundary.emptyError") : nil
      ) {
        NessieTextArea(
          adminText("settingsConnections.boundary.placeholder"), text: $text, minLines: 3, maxLines: 8,
          hasError: empty)
      }
      .nessiePageMargin()
    }
  }
}

/// Which agents may act on this account's calendar without asking each time.
struct SendGrantsBlock: View {
  let session: AdminSession
  let connection: ChatValue
  let canAdd: Bool
  let onChanged: () -> Void

  @State private var rows: [ChatValue]
  @State private var choices: [ChatValue] = []
  @State private var adding = false
  @State private var editing = ""
  @State private var agentID = ""
  @State private var mode = "judged"
  @State private var boundary = ""
  @State private var problem: String?
  @StateObject private var write = AppsWrite()

  init(
    session: AdminSession, connection: ChatValue, grants: [ChatValue], canAdd: Bool,
    onChanged: @escaping () -> Void
  ) {
    self.session = session
    self.connection = connection
    self.canAdd = canAdd
    self.onChanged = onChanged
    _rows = State(initialValue: grants.filter { $0["connectionId"].text == connection.id })
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      LoadStandIn()
      if let grant = rows.first(where: { $0.id == editing }) {
        edit(grant)
      } else {
        AppsProse(text: adminText("settingsConnections.sendAuthorization.description"))
        AppsFailure(message: write.failure)
        list
        if canAdd {
          if adding {
            addForm
          } else {
            AppsAction(
              title: adminText("settingsConnections.send.add"), disabled: available.isEmpty
            ) { adding = true }
          }
        }
      }
    }
    .task { await loadChoices() }
  }

  private var available: [ChatValue] {
    let granted = Set(rows.map { $0["agentId"].text })
    return choices.filter { !granted.contains($0.id) }
  }

  /// The Personal Assistant is not in the agents list, and is the one most people want here.
  private func loadChoices() async {
    let assistant = try? await session.get("/api/v1/messaging/personal-assistant")
    let agents = (try? await session.get("/api/v1/agents").items) ?? []
    var all: [ChatValue] = []
    if let agent = assistant?["agent"], !agent.appsMissing { all.append(agent) }
    all += agents.filter { agent in !all.contains { $0.id == agent.id } }
    choices = all
  }

  private func reload() async {
    let answer = try? await session.get("/api/v1/comms/gmail/send-grants")
    if let answer {
      rows = answer["grants"].items.filter { $0["connectionId"].text == connection.id }
    }
    onChanged()
  }

  private func detail(_ row: ChatValue) -> String {
    let judged = row["mode"].text == "judged"
    let expires = row["expiresAt"].text
    var lines = [
      judged
        ? adminText("settingsConnections.sendAuthorization.judged")
        : adminText("settingsConnections.sendAuthorization.onRequest"),
      expires.isEmpty
        ? adminText("settingsConnections.sendAuthorization.untilRevoked")
        : adminText(
          "settingsConnections.sendAuthorization.untilDate", ["date": AppsText.dateTime(expires)]),
    ]
    if judged {
      let sent = row["decidedCount"].count
      let asked = row["askedCount"].count
      if sent == 0 && asked == 0 {
        lines.append(adminText("settingsConnections.sendAuthorization.noDecisions"))
      } else {
        lines.append(
          AppsText.join([
            adminText("settingsConnections.sendAuthorization.sentCount", ["count": String(sent)]),
            adminText("settingsConnections.sendAuthorization.askedCount", ["count": String(asked)]),
          ]))
      }
      lines.append(row["boundary"].text)
    }
    return lines.filter { !$0.isEmpty }.joined(separator: "\n")
  }

  @ViewBuilder private var list: some View {
    if rows.isEmpty {
      AppsProse(text: adminText("settingsConnections.sendAuthorization.empty"))
    } else {
      ForEach(rows, id: \.id) { row in
        let judged = row["mode"].text == "judged"
        NessieSection {
          NessieListRow(
            row["agentName"].text, subtitle: detail(row), meta: row["accountEmail"].appsText,
            accessory: judged ? .chevron : .none, subtitleLines: 12,
            action: judged
              ? {
                boundary = row["boundary"].text
                editing = row.id
              } : nil)
        }
        AppsAction(
          title: adminText("settingsConnections.sendAuthorization.revoke"), destructive: true,
          disabled: write.busy
        ) { revoke(row.id) }
      }
    }
  }

  @ViewBuilder private func edit(_ grant: ChatValue) -> some View {
    NessieSection {
      NessieListRow(grant["agentName"].text)
    }
    AppsFailure(message: write.failure)
    SendBoundaryField(text: $boundary)
    let blank = boundary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    AppsAction(title: adminText("common.save"), variant: .primary, disabled: write.busy || blank) {
      save(grant)
    }
    AppsAction(title: adminText("common.close"), disabled: write.busy) { editing = "" }
  }

  @ViewBuilder private var addForm: some View {
    var options = [NessieOption("", adminText("settingsConnections.send.chooseAgent"))]
    options += available.map {
      NessieOption($0.id, appsAgentName($0["name"].text, visibility: $0["visibility"].text))
    }
    NessieFormField(adminText("settingsConnections.send.agent")) {
      NessieSelect(
        adminText("settingsConnections.send.chooseAgent"), selection: $agentID, options: options)
    }
    .nessiePageMargin()
    NessieSection(
      adminText(
        "settingsConnections.send.allowedWith", ["account": connection["externalUserId"].text])
    ) {
      NessieChoiceRow(
        adminText("settingsConnections.send.judged"),
        detail: adminText("settingsConnections.send.judgedDescription"), kind: .single,
        isSelected: mode == "judged"
      ) { mode = "judged" }
      NessieChoiceRow(
        adminText("settingsConnections.send.always"),
        detail: adminText("settingsConnections.send.alwaysDescription"), kind: .single,
        isSelected: mode == "always"
      ) { mode = "always" }
    }
    if mode == "judged" { SendBoundaryField(text: $boundary) }
    AppsFailure(message: problem)
    AppsProse(text: adminText("settingsConnections.send.scopeNotice"))
    let blank = mode == "judged" && boundary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    AppsAction(
      title: adminText("settingsConnections.send.save"), variant: .primary, disabled: write.busy || blank,
      action: grantAgent)
    AppsAction(title: adminText("settingsConnections.send.cancel"), disabled: write.busy) {
      adding = false
    }
  }

  private func grantAgent() {
    problem = nil
    guard !agentID.isEmpty else {
      problem = adminText("settingsConnections.send.chooseAgentError")
      return
    }
    var body: [String: Any] = [
      "connectionId": connection.id, "agentId": agentID, "duration": "forever", "mode": mode,
    ]
    if mode == "judged" { body["boundary"] = boundary }
    write.run(session, fallback: adminText("settingsConnections.send.saveError")) {
      try await session.post("/api/v1/comms/gmail/send-grants", body)
      adding = false
      agentID = ""
      boundary = ""
      await reload()
    }
  }

  private func save(_ grant: ChatValue) {
    write.run(session, fallback: adminText("settingsConnections.sendAuthorization.saveError")) {
      try await session.post(
        "/api/v1/comms/gmail/send-grants",
        [
          "connectionId": grant["connectionId"].text, "agentId": grant["agentId"].text,
          "duration": "30d", "mode": "judged", "boundary": boundary,
        ])
      editing = ""
      await reload()
    }
  }

  private func revoke(_ grantID: String) {
    write.run(session, fallback: adminText("settingsConnections.sendAuthorization.revokeError")) {
      try await session.delete("/api/v1/comms/gmail/send-grants/\(adminSegment(grantID))")
      await reload()
    }
  }
}
