import NessieUI
import SwiftUI

private let adminGrantsPath = "/api/v1/comms/gmail/send-grants"

private func adminBoundaryPresets() -> [(label: String, text: String)] {
  [
    (adminText("settingsConnections.boundary.routine"), adminText("settingsConnections.boundary.routineText")),
    (
      adminText("settingsConnections.boundary.exceptCommitments"),
      adminText("settingsConnections.boundary.exceptCommitmentsText")
    ),
    (
      adminText("settingsConnections.boundary.scheduling"),
      adminText("settingsConnections.boundary.schedulingText")
    )
  ]
}

/// Which agents may handle calendar actions from this account, and within what note.
struct AdminCalendarGrants: View {
  let session: AdminSession
  let connection: ChatValue
  let grants: [ChatValue]
  let canAdd: Bool
  @ObservedObject var parent: AdminPersonalRunner
  @State var editing: ChatValue?
  @State var adding = false

  private var rows: [ChatValue] { grants.filter { $0["connectionId"].text == connection.id } }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if adding {
        AdminAddCalendarGrant(
          session: session, connection: connection, granted: rows.map { $0["agentId"].text },
          parent: parent
        ) { adding = false }
      } else if let editing {
        AdminEditBoundary(session: session, grant: editing, parent: parent) { self.editing = nil }
      } else {
        list
      }
    }
  }

  @ViewBuilder private var list: some View {
    AdminPersonalHint(text: adminText("settingsConnections.sendAuthorization.description"))
    AdminPersonalProblem(message: parent.error)
    if rows.isEmpty {
      NessieEmptyState(adminText("settingsConnections.sendAuthorization.empty"))
    }
    ForEach(rows, id: \.id) { grant in
      NessieSection {
        NessieListRow(
          grant["agentName"].text, subtitle: detail(grant), meta: grant["accountEmail"].text,
          accessory: grant["mode"].text == "judged" ? .chevron : .none, subtitleLines: 10
        ) { if grant["mode"].text == "judged" { editing = grant } }
        NessieListRow(
          adminText("settingsConnections.sendAuthorization.revoke"), leading: .icon(.close), destructive: true
        ) { revoke(grant.id) }
      }
    }
    if canAdd {
      NessieButtonRow {
        NessieButton(adminText("settingsConnections.send.add"), icon: .plus) { adding = true }
      }
      .nessiePageMargin()
    }
  }

  private func detail(_ grant: ChatValue) -> String {
    let judged = grant["mode"].text == "judged"
    let expires = grant["expiresAt"].text
    var lines = [
      judged
        ? adminText("settingsConnections.sendAuthorization.judged")
        : adminText("settingsConnections.sendAuthorization.onRequest"),
      expires.isEmpty
        ? adminText("settingsConnections.sendAuthorization.untilRevoked")
        : adminText(
          "settingsConnections.sendAuthorization.untilDate", ["date": adminPersonalWhen(expires)])
    ]
    if judged {
      lines.append(counts(grant))
      lines.append(grant["boundary"].text)
    }
    return lines.filter { !$0.isEmpty }.joined(separator: "\n")
  }

  private func counts(_ grant: ChatValue) -> String {
    let sent = grant["decidedCount"].count
    let asked = grant["askedCount"].count
    if sent == 0 && asked == 0 { return adminText("settingsConnections.sendAuthorization.noDecisions") }
    return adminText("settingsConnections.sendAuthorization.sentCount", ["count": String(sent)]) + " · "
      + adminText("settingsConnections.sendAuthorization.askedCount", ["count": String(asked)])
  }

  private func revoke(_ id: String) {
    parent.run(failure: adminText("settingsConnections.sendAuthorization.revokeError")) {
      _ = try await session.delete(adminGrantsPath + "/" + adminSegment(id))
    }
  }
}

/// The note an agent decides within: presets to start from, then the person's own words.
struct AdminBoundaryField: View {
  @Binding var boundary: String

  private var empty: Bool {
    !boundary.isEmpty && boundary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieButtonRow {
        ForEach(adminBoundaryPresets(), id: \.label) { preset in
          NessieButton(preset.label, variant: .tinted) { boundary = preset.text }
        }
      }
      NessieFormField(
        adminText("settingsConnections.boundary.ariaLabel"),
        help: adminText("settingsConnections.boundary.help"),
        error: empty ? adminText("settingsConnections.boundary.emptyError") : nil
      ) {
        NessieTextArea(
          adminText("settingsConnections.boundary.placeholder"), text: $boundary, minLines: 3, maxLines: 10,
          hasError: empty)
      }
    }
    .nessiePageMargin()
  }
}

struct AdminEditBoundary: View {
  let session: AdminSession
  let grant: ChatValue
  @ObservedObject var parent: AdminPersonalRunner
  let onDone: () -> Void
  @State var boundary = ""

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(grant["agentName"].text)
      AdminBoundaryField(boundary: $boundary)
      AdminPersonalProblem(message: parent.error)
      NessieButtonRow {
        NessieButton(adminText("common.save"), variant: .primary, isLoading: parent.isBusy) { save() }
          .disabled(boundary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        NessieButton(adminText("common.cancel")) { onDone() }
      }
      .nessiePageMargin()
    }
    .onAppear { boundary = grant["boundary"].text }
  }

  private func save() {
    parent.run(failure: adminText("settingsConnections.sendAuthorization.saveError")) {
      _ = try await session.post(
        adminGrantsPath,
        [
          "connectionId": grant["connectionId"].text, "agentId": grant["agentId"].text, "duration": "30d",
          "mode": "judged", "boundary": boundary
        ])
      onDone()
    }
  }
}

struct AdminAddCalendarGrant: View {
  let session: AdminSession
  let connection: ChatValue
  let granted: [String]
  @ObservedObject var parent: AdminPersonalRunner
  let onDone: () -> Void
  @State var agentID: String?
  @State var mode = "judged"
  @State var boundary = ""
  @State var choosing = false

  private var ready: Bool {
    agentID != nil && (mode != "judged" || !boundary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalLoad(
        key: "grant-agents", failure: adminText("settingsConnections.accountsPresentation.couldNotLoadAgents"),
        load: {
          let assistant = try? await session.get("/api/v1/messaging/personal-assistant")
          let agents = try await session.get("/api/v1/agents")
          return .object(["assistant": assistant?["agent"] ?? .null, "agents": agents])
        }
      ) { data in
        agentChoice(
          ([data["assistant"]] + data["agents"].items).filter { $0 != .null && !granted.contains($0.id) })
      }
      modeChoice
      if mode == "judged" { AdminBoundaryField(boundary: $boundary) }
      AdminPersonalHint(text: adminText("settingsConnections.send.scopeNotice"))
      AdminPersonalProblem(message: parent.error)
      NessieButtonRow {
        NessieButton(
          adminText("settingsConnections.send.save"), variant: .primary, isLoading: parent.isBusy
        ) { save() }
        .disabled(!ready)
        NessieButton(adminText("settingsConnections.send.cancel")) { onDone() }
      }
      .nessiePageMargin()
    }
  }

  private func agentChoice(_ agents: [ChatValue]) -> some View {
    let title = adminText("settingsConnections.send.agent")
    let chosen = agents.first { $0.id == agentID }?["name"].text
    return NessieSection {
      NessieListRow(
        title, subtitle: chosen ?? adminText("settingsConnections.send.chooseAgent"), accessory: .chevron
      ) { choosing = true }
    }
    .nessieSelectSheet(
      title, isPresented: $choosing, options: agents.map { NessieOption($0.id, adminAgentChoice($0)) },
      selection: $agentID, emptyTitle: adminText("settingsConnections.send.chooseAgent"))
  }

  private var modeChoice: some View {
    NessieSection(
      adminText(
        "settingsConnections.send.allowedWith", ["account": connection["externalUserId"].text])
    ) {
      NessieChoiceRow(
        adminText("settingsConnections.send.judged"),
        detail: adminText("settingsConnections.send.judgedDescription"), isSelected: mode == "judged"
      ) { mode = "judged" }
      NessieChoiceRow(
        adminText("settingsConnections.send.always"),
        detail: adminText("settingsConnections.send.alwaysDescription"), isSelected: mode == "always"
      ) { mode = "always" }
    }
  }

  private func save() {
    guard let agentID else { return }
    var body: [String: Any] = [
      "connectionId": connection.id, "agentId": agentID, "duration": "forever", "mode": mode
    ]
    if mode == "judged" { body["boundary"] = boundary }
    parent.run(failure: adminText("settingsConnections.send.saveError")) {
      _ = try await session.post(adminGrantsPath, body)
      onDone()
    }
  }
}

/// An agent as a choice: its name and who can see it.
func adminAgentChoice(_ agent: ChatValue) -> String {
  let visibility = agent["visibility"].text == "private"
    ? adminText("agents.visibility.private") : adminText("agents.visibility.shared")
  return agent["name"].text + " — " + visibility
}
