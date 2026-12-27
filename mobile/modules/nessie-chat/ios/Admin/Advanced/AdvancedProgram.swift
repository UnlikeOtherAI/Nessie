import NessieUI
import SwiftUI

/// One paired program: what it may do, where, and the way to end it.
struct AdvancedProgram: View {
  let session: AdminSession
  let id: String
  let personal: Bool
  @StateObject private var actions = AdvancedActions()
  @State private var name: String?
  @State private var confirmingRevoke = false

  var body: some View {
    AdminScreen(
      title: name ?? adminText("settings.pairedAgents.program"), path: session.route.path,
      onRefresh: { await actions.refresh() }
    ) {
      NessieSection {
        NessieListRow(
          personal ? adminText("settings.pairedAgents.userListTitle")
            : adminText("settings.pairedAgents.orgListTitle"),
          accessory: .chevron
        ) { session.open((session.route.isSettings ? "/settings" : "/admin") + "/security?tab=programs") }
      }
      if personal {
        program("credentials")
      } else {
        AdvancedOrganisationGate(session: session, version: actions.version) { program("org-credentials") }
      }
    }
  }

  private func program(_ list: String) -> some View {
    AdvancedRead(
      key: list + id, version: actions.version, failure: adminText("settings.pairedAgents.loadFailed"),
      load: { () async throws -> ChatValue in
        let programs = try await session.get(AdvancedProgramRules.base + list)["credentials"].items
        let found = programs.first { $0.id == id } ?? .null
        name = found["label"].text.advancedFilled
        return found
      },
      content: { found in
        if found.advancedIsNull {
          NessieEmptyState(adminText("settings.pairedAgents.notFound"))
        } else {
          details(found)
        }
      })
  }

  @ViewBuilder private func details(_ program: ChatValue) -> some View {
    let state = AdvancedProgramRules.lifecycle(program)
    let owner = program["user"]["displayName"].text
    let held = AdvancedProgramRules.held(program)
    NessieSection {
      NessieListRow(
        adminText("settings.pairedAgents.lifecycle." + state),
        subtitle: owner.isEmpty
          ? adminText("settings.pairedAgents.worksAsYou")
          : adminText("settings.pairedAgents.worksAs", ["name": owner]))
    }
    NessieSection(adminText("settings.pairedAgents.permissions")) {
      ForEach(AdvancedProgramRules.scopes, id: \.self) { scope in
        NessieListRow(
          AdvancedProgramRules.label(scope), subtitle: AdvancedProgramRules.detail(scope),
          accessory: held.contains(scope) ? .check : .value(adminText("settings.pairedAgents.notGranted")),
          titleLines: 3, subtitleLines: 8)
      }
    }
    if personal { AdvancedProgramAccess(session: session, actions: actions, program: program) }
    credential(program, state: state, owner: owner)
    AdvancedOutcome(actions: actions)
    if state == "active" { revoke }
  }

  private func credential(_ program: ChatValue, state: String, owner: String) -> some View {
    let teams = program["allTeams"].yes
      ? adminText("settings.pairedAgents.allTeams")
      : program["teams"].items.map { $0["name"].text }.joined(separator: ", ")
    return NessieSection(adminText("settings.pairedAgents.credential")) {
      NessieValueRow(
        adminText("settings.pairedAgents.worksAsLabel"),
        value: owner.advancedFilled ?? adminText("settings.pairedAgents.you"))
      if !teams.isEmpty { NessieValueRow(adminText("settings.pairedAgents.teamsTitle"), value: teams) }
      NessieValueRow(
        adminText("settings.pairedAgents.pairedOn"), value: AdvancedCopy.day(program["createdAt"].text))
      NessieValueRow(
        state == "revoked"
          ? adminText("settings.pairedAgents.revoked") : adminText("settings.pairedAgents.expires"),
        value: AdvancedCopy.day(program["revokedAt"].text.advancedFilled ?? program["expiresAt"].text))
      NessieValueRow(
        adminText("settings.pairedAgents.lastUsed"), value: AdvancedProgramRules.lastUsed(program))
    }
  }

  private var revoke: some View {
    AdvancedButton(
      actions.busy == "revoke"
        ? adminText("settings.pairedAgents.revoking") : adminText("settings.pairedAgents.revoke"),
      destructive: true, loading: actions.busy == "revoke"
    ) { confirmingRevoke = true }
    .nessieConfirm(
      adminText("settings.pairedAgents.revokeTitle", ["name": name ?? ""]), isPresented: $confirmingRevoke,
      message: adminText("settings.pairedAgents.revokeBody"),
      confirmTitle: adminText("settings.pairedAgents.revoke"), cancelTitle: adminText("settings.common.cancel")
    ) {
      actions.run("revoke", saying: adminText("settings.pairedAgents.revokeFailed"), exactly: true) {
        try await session.post(
          AdvancedProgramRules.base + "credentials/" + advancedSegment(id) + "/revoke", [:])
        actions.refresh()
      }
    }
  }
}

/// What only somebody who administers the organisation may see.
struct AdvancedOrganisationGate<Content: View>: View {
  let session: AdminSession
  var version = 0
  @ViewBuilder let content: () -> Content

  var body: some View {
    AdvancedRead(
      key: "administration", version: version,
      failure: adminText("settings.organization.accessLoadFailed"),
      load: { try await session.advancedAdministration() },
      content: { status in
        switch status {
        case "allowed": content()
        case "unavailable":
          AdvancedNotice(adminText("settings.organization.accessCheckFailed"), tone: .warning)
        default: NessieEmptyState(adminText("settings.organization.adminOnlyPage"))
        }
      })
  }
}

/// The teams a person's own program reaches, the mailboxes it reads there and the coding work it may start.
struct AdvancedProgramAccess: View {
  let session: AdminSession
  @ObservedObject var actions: AdvancedActions
  let program: ChatValue
  @State private var everywhere = false
  @State private var mailboxes = Set<String>()

  private var teamID: String { session.viewer.teamID }
  private var active: Bool { !teamID.isEmpty && AdvancedProgramRules.lifecycle(program) == "active" }
  private var held: [String] { AdvancedProgramRules.held(program) }
  private var connected: Bool { program["teams"].items.contains { $0.id == teamID } }
  private var home: Bool { !teamID.isEmpty && program["homeTeamId"].text == teamID }
  private var teams: Bool { active && program["resourceTeamId"].text.isEmpty }
  private var canAdd: Bool { teams && !connected }
  private var canExpand: Bool { teams && home && !program["allTeams"].yes }
  private var mail: Bool { held.contains { AdvancedProgramRules.mail.contains($0) } }
  private var team: String { AdvancedTeam.currentName(session.viewer) }
  private var path: String { AdvancedProgramRules.base + "credentials/" + advancedSegment(program.id) }
  private var enableAll: Bool { canExpand && everywhere }

  var body: some View {
    if teams { reach }
    if canAdd && mail {
      AdvancedMailChoices(
        session: session, request: program.id, chosen: $mailboxes, busy: actions.busy != nil,
        version: actions.version)
    }
    if enableAll || canAdd {
      AdvancedButton(addition, variant: .primary, loading: actions.busy == "teams") { expand() }
    }
    if mail { readable }
    if active && (home || connected) && held.contains("coding_sessions_execute") {
      AdvancedLaunchGrants(session: session, path: path + "/t3-launch-grants")
    }
  }

  private var addition: String {
    if program["allTeams"].yes {
      return adminText("settings.pairedAgents.approveTeamSeparately", ["team": team])
    }
    return enableAll
      ? adminText("settings.pairedAgents.enableAllTeams")
      : adminText("settings.pairedAgents.addTeam", ["team": team])
  }

  private var explanation: String {
    let homeName = program["teams"].items.first { $0.id == program["homeTeamId"].text }?["name"].text ?? ""
    if home || homeName.isEmpty { return adminText("settings.pairedAgents.manageTeams") }
    return canAdd
      ? adminText("settings.pairedAgents.manageTeamsOtherHome", ["home": homeName, "team": team])
      : adminText("settings.pairedAgents.manageTeamsConnectedHome", ["home": homeName])
  }

  @ViewBuilder private var reach: some View {
    NessieSectionHeader(adminText("settings.pairedAgents.teamsTitle"))
    if !program["allTeams"].yes { AdvancedText(explanation) }
    if canExpand {
      let names = program["teams"].items.map { $0["name"].text }.joined(separator: ", ")
      let others = AdvancedTeam.others(session.viewer, connected: program["teams"].items.map(\.id))
      NessieSection {
        NessieChoiceRow(
          names.advancedFilled ?? adminText("settings.pairedAgents.singleTeam", ["team": team]),
          kind: .single, isSelected: !everywhere
        ) { everywhere = false }
        NessieChoiceRow(adminText("settings.pairedAgents.allTeams"), kind: .single, isSelected: everywhere) {
          everywhere = true
        }
      }
      if !enableAll && others > 0 {
        AdvancedText(AdvancedCopy.adminCount("settings.pairedAgents.otherTeamsExcluded", others))
      }
    }
    if program["allTeams"].yes || enableAll {
      AdvancedNotice(adminText("settings.pairedAgents.allTeamsWarning"), tone: .warning)
    }
  }

  private func expand() {
    var body: [String: Any] = ["mode": enableAll ? "all" : "current", "teamId": teamID]
    if canAdd && mail && !mailboxes.isEmpty { body["mailboxSelections"] = Array(mailboxes) }
    actions.run(
      "teams", saying: adminText("settings.pairedAgents.decisionFailed"),
      recover: { error in
        guard (error as? ChatFailure)?.code == "MAILBOX_SELECTION_INVALID" else { return nil }
        mailboxes = []
        actions.refresh()
        return adminText("settings.pairedAgents.mail.chooseAgain")
      },
      work: { [body] in
        try await session.post(path + "/teams", body)
        mailboxes = []
        everywhere = false
        actions.refresh()
      })
  }

  @ViewBuilder private var readable: some View {
    NessieSectionHeader(adminText("settings.pairedAgents.mail.credentialTitle", ["team": team]))
    if active {
      AdvancedRead(
        key: "readable-" + program.id, version: actions.version,
        failure: adminText("settings.pairedAgents.mail.loadFailed"),
        load: { try await session.get(path + "/mailboxes").items },
        content: { boxes in
          if boxes.isEmpty {
            AdvancedText(adminText("settings.pairedAgents.mail.credentialNone", ["team": team]))
          } else {
            NessieSection {
              ForEach(boxes.map { AdvancedKeyed(id: $0["accountId"].text, item: $0) }) { box in
                NessieListRow(box.item["label"].text, subtitle: AdvancedProgramRules.mailbox(box.item))
              }
            }
          }
        })
    } else {
      AdvancedText(adminText("settings.pairedAgents.mail.credentialEnded"))
    }
    let retention = adminText("settings.pairedAgents.mail.retention")
    AdvancedText(active ? adminText("settings.pairedAgents.mail.credentialChange") + " " + retention : retention)
  }
}

/// The T3 environments a program may start coding work in, each with the agent whose permissions it uses.
private struct AdvancedLaunchGrants: View {
  let session: AdminSession
  let path: String
  @StateObject private var actions = AdvancedActions()
  @State private var environment = ""
  @State private var sponsor = ""

  var body: some View {
    NessieSectionHeader(adminText("settings.pairedAgents.t3Launch.title"))
    AdvancedText(adminText("settings.pairedAgents.t3Launch.description"))
    AdvancedRead(
      key: path, version: actions.version, failure: adminText("settings.pairedAgents.t3Launch.failed"),
      load: { try await session.get(path) }, content: { choices in grants(choices) })
    AdvancedOutcome(actions: actions)
  }

  @ViewBuilder private func grants(_ choices: ChatValue) -> some View {
    let environments = choices["environments"].items
    let sponsors = choices["sponsors"].items
    let held = choices["grants"].items.map { AdvancedKeyed(id: $0.id, item: $0) }
    ForEach(held) { grant in
      NessieSection {
        NessieListRow(
          named(environments, "environmentId", grant.item["environmentId"].text, "label"),
          subtitle: named(sponsors, "id", grant.item["agentId"].text, "name"))
        NessieListRow(adminText("settings.pairedAgents.t3Launch.revoke"), destructive: true) {
          write("revoke") { try await session.delete(path + "/" + advancedSegment(grant.id), [:]) }
        }
      }
      .disabled(actions.busy != nil)
    }
    if environments.isEmpty || sponsors.isEmpty {
      AdvancedText(adminText("settings.pairedAgents.t3Launch.empty"))
    } else {
      approval(environments, sponsors)
    }
  }

  private func named(_ rows: [ChatValue], _ key: String, _ wanted: String, _ name: String) -> String {
    rows.first { $0[key].text == wanted }?[name].text ?? adminText("settings.pairedAgents.t3Launch.unavailable")
  }

  @ViewBuilder private func approval(_ environments: [ChatValue], _ sponsors: [ChatValue]) -> some View {
    AdvancedChoice(
      label: adminText("settings.pairedAgents.t3Launch.environment"), selection: $environment,
      options: [NessieOption("", adminText("settings.pairedAgents.t3Launch.chooseEnvironment"))]
        + environments.map { NessieOption($0["routeKey"].text, $0["label"].text) })
    AdvancedChoice(
      label: adminText("settings.pairedAgents.t3Launch.sponsor"), selection: $sponsor,
      options: [NessieOption("", adminText("settings.pairedAgents.t3Launch.chooseSponsor"))]
        + sponsors.map { NessieOption($0.id, $0["name"].text) })
    let chosen = environments.first { $0["routeKey"].text == environment }
    AdvancedButton(
      adminText("settings.pairedAgents.t3Launch.approve"), loading: actions.busy == "approve",
      disabled: chosen == nil || !sponsors.contains { $0.id == sponsor }
    ) {
      guard let chosen else { return }
      write("approve") {
        try await session.post(path, [
          "routeKey": environment, "environmentId": chosen["environmentId"].text, "agentId": sponsor,
          "teamId": session.viewer.teamID
        ])
      }
    }
  }

  private func write(_ id: String, _ work: @escaping @MainActor () async throws -> Void) {
    actions.run(id, saying: adminText("settings.pairedAgents.t3Launch.failed")) {
      try await work()
      actions.refresh()
    }
  }
}
