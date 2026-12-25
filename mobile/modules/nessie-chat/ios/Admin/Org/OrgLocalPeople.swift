import NessieUI
import SwiftUI

/// The roster of an install without a sign-in provider: its own rows.
struct OrgLocalPeople: View {
  let session: AdminSession
  let organisation: Bool
  let team: OrgTeamRef?
  @State private var everyone: Bool
  @State private var inactive: Bool
  @State private var adding = false
  @State private var defaults = false
  @State private var person: ChatValue?
  @State private var agents: [ChatValue] = []
  @State private var paused = 0
  @State private var notice: String?
  @State private var revision = 0

  init(session: AdminSession, organisation: Bool, team: OrgTeamRef?) {
    self.session = session
    self.organisation = organisation
    self.team = team
    _everyone = State(initialValue: team == nil || (organisation && session.query["tab"] == "organisation"))
    _inactive = State(initialValue: session.query["status"] == "deactivated")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if team != nil, organisation {
        NessieTabStrip(
          selection: Binding(
            get: { everyone },
            set: {
              everyone = $0
              inactive = false
              notice = nil
            }),
          tabs: [
            NessieTab(false, adminText("settings.members.title")),
            NessieTab(true, adminText("settings.members.everyoneCompact")),
          ])
      }
      if let notice { OrgNote(notice, tone: .success) }
      roster.id(revision)
    }
    .task(id: everyone) { await readAgents() }
  }

  private var roster: some View {
    OrgCursorPages(
      session: session,
      path: "/api/v1/identity/people?status=" + (inactive ? "DEACTIVATED" : "ACTIVE")
        + (everyone ? "" : team.map { "&team=" + orgQuery($0.id) } ?? ""),
      failure: adminText("operations.adminPages.peopleLoadFailed")
    ) { answer, reload in
      let permissions = answer["data"]["permissions"]
      let people = answer["data"]["items"].items
      controls(permissions)
        .nessieSheet(
          everyone ? adminText("settings.people.addMember") : adminText("settings.people.addToTeam"),
          isPresented: $adding, size: .large
        ) { addition }
        .nessieSheet(person?["displayName"].text ?? "", isPresented: .orgPresent($person), size: .large) {
          if let person {
            OrgLocalPerson(
              session: session, person: person, everyone: everyone, team: team, permissions: permissions,
              agents: owned(person), changed: reload, close: { self.person = nil })
          }
        }
      if people.isEmpty {
        NessieEmptyState(emptyLabel, icon: .users)
      } else {
        NessieSection {
          ForEach(people, id: \.self) { row($0) }
        }
      }
      if everyone { unowned }
    }
  }

  private func controls(_ permissions: ChatValue) -> some View {
    let allowed = everyone ? permissions["addMember"].yes : permissions["addToTeam"].yes
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection(footer: allowed ? nil : refusal) {
        NessieSwitchRow(adminText("settings.members.showInactive"), isOn: $inactive)
        if managesSections(permissions) {
          NessieListRow(
            adminText("settings.sectionAccess.defaults"), leading: .icon(.shieldCheck), accessory: .chevron
          ) { defaults = true }
        }
      }
      .nessieSheet(adminText("settings.sectionAccess.defaults"), isPresented: $defaults, size: .large) {
        if let team { OrgSectionAccess(session: session, teamID: team.id) }
      }
      if allowed {
        OrgButton(
          title: everyone ? adminText("operations.adminPages.addMember") : adminText("operations.adminPages.addToTeam"),
          primary: true
        ) { adding = true }
      }
    }
  }

  private var refusal: String {
    everyone
      ? adminText("operations.adminPages.addMemberRefusal") : adminText("operations.adminPages.addToTeamRefusal")
  }

  private func managesSections(_ permissions: ChatValue) -> Bool {
    !everyone && team?.id == session.viewer.teamID && session.viewer.teamInterface != "family"
      && permissions["manageSections"].yes
  }

  @ViewBuilder private var addition: some View {
    if everyone {
      OrgNewPerson(session: session) { added($0) }
    } else if let team {
      OrgAddLocalPerson(session: session, team: team) { added($0) }
    }
  }

  private func added(_ message: String) {
    adding = false
    notice = message
    revision += 1
  }

  private var emptyLabel: String {
    if inactive { return adminText("operations.adminPages.deactivatedEmpty") }
    if everyone { return adminText("operations.adminPages.peopleEmpty") }
    return adminText(
      "operations.adminPages.teamPeopleEmpty",
      ["team": team?.name ?? adminText("operations.adminPages.teamPlaceholder")])
  }

  private func row(_ row: ChatValue) -> some View {
    let inTeam = row["teamRole"].text
    let role = !everyone && !inTeam.isEmpty
      ? adminText("settings.people.roleInTeam", ["role": OrgLocalRole.name(inTeam)])
      : OrgLocalRole.name(row["orgRole"].text)
    let teams = everyone ? OrgPerson.teams(row, none: adminText("settings.people.noTeam")) : ""
    return OrgFaceRow(
      session: session, title: row["displayName"].text,
      subtitle: [row["email"].text, role, teams].filter { !$0.isEmpty }.joined(separator: " · "),
      meta: row["userId"].text == session.viewer.userID ? adminText("settings.people.you") : nil,
      paths: OrgPerson.pictures(row, team: false)
    ) { person = row }
  }

  private func owned(_ person: ChatValue) -> [ChatValue] {
    agents.filter { $0["ownerUserId"].text == person["userId"].text }
  }

  @ViewBuilder private var unowned: some View {
    if paused > 0 {
      NessieSection {
        NessieListRow(
          OrgWords.adminPlural("agents.members.pausedPrivateAgents", paused),
          subtitle: adminText("agents.members.pausedPrivateAgentsExplanation"), leading: .icon(.pause),
          subtitleLines: 4)
      }
    }
    let shared = agents.filter { $0["ownerUserId"].text.isEmpty }
    if !shared.isEmpty {
      NessieSection(adminText("operations.adminPages.teamManagedAgents")) {
        ForEach(shared, id: \.id) { agent in OrgAgentRow(session: session, agent: agent) {} }
      }
    }
  }

  /// The people and the agents they keep are the organisation's picture; a team's roster shows only its people.
  @MainActor private func readAgents() async {
    guard everyone else { return }
    let all = (try? await session.get("/api/v1/agents?scope=all"))?.items ?? []
    let count = (try? await session.get("/api/v1/agents/paused-private-count"))?["count"].count ?? 0
    guard !Task.isCancelled else { return }
    agents = all.filter {
      $0["parentAgentId"].text.isEmpty && !$0["systemManaged"].yes && $0["agentKind"].text != "personal_assistant"
    }
    paused = session.viewer.isOwnerOrAdmin ? count : 0
  }
}

enum OrgLocalRole {
  static let options = ["admin", "member", "viewer"]

  static func name(_ role: String) -> String {
    role == "owner" || options.contains(role) ? adminText("settings.people.\(role)") : role
  }
}

private struct OrgAgentRow: View {
  let session: AdminSession
  let agent: ChatValue
  let leave: () -> Void

  var body: some View {
    let picture = agent["avatarAttachmentId"].text
    OrgFaceRow(
      session: session, title: agent["name"].text, subtitle: agent["role"].text,
      paths: picture.isEmpty ? [] : ["/api/attachments/" + orgQuery(picture)], shape: .tile
    ) {
      leave()
      session.open("/admin/agents/" + orgQuery(agent.id))
    }
  }
}

private struct OrgLocalPerson: View {
  let session: AdminSession
  let person: ChatValue
  let everyone: Bool
  let team: OrgTeamRef?
  let permissions: ChatValue
  let agents: [ChatValue]
  let changed: () -> Void
  let close: () -> Void
  @StateObject private var action = OrgAction()
  @State private var role = ""
  @State private var sections = false
  @State private var supervising = false
  @State private var asking = false

  private var userID: String { person["userId"].text }
  private var name: String { person["displayName"].text }
  private var other: Bool { userID != session.viewer.userID }
  private var active: Bool { person["status"].text != "DEACTIVATED" }
  private var heldRole: String { person["orgRole"].text }
  private var manageable: Bool { everyone && other && heldRole != "owner" && permissions["changeRole"].yes }

  var body: some View {
    NessieSection(footer: active ? nil : adminText("settings.people.deactivated")) {
      OrgFaceRow(
        session: session, title: name, subtitle: person["email"].text, paths: OrgPerson.pictures(person, team: false))
      NessieValueRow(
        everyone ? adminText("shell.teams.team") : adminText("settings.people.role"),
        value: everyone
          ? OrgPerson.teams(person, none: adminText("settings.people.noTeam"))
          : OrgLocalRole.name(person["teamRole"].text))
      if everyone, !(manageable && active) {
        NessieValueRow(adminText("settings.people.role"), value: OrgLocalRole.name(heldRole))
      }
    }
    if manageable, active {
      OrgSelect(
        label: adminText("settings.people.role"), value: role.isEmpty ? heldRole : role,
        options: OrgLocalRole.options.map { NessieOption($0, OrgLocalRole.name($0)) }, choose: change)
    }
    if everyone {
      if agents.isEmpty {
        OrgNote(adminText("agents.members.noAgents"))
      } else {
        NessieSection {
          ForEach(agents, id: \.id) { OrgAgentRow(session: session, agent: $0, leave: close) }
        }
      }
    }
    access
    OrgSaved(action: action)
    if everyone, other, active, permissions["transferOwnership"].yes {
      OrgTransferOwnership(session: session, memberID: userID, name: name, done: close)
    }
    if manageable {
      OrgButton(
        title: active ? adminText("settings.people.deactivate") : adminText("settings.people.reactivate"),
        destructive: active, disabled: action.busy
      ) { asking = true }
      .nessieConfirm(
        name, isPresented: $asking,
        message: active
          ? adminText("settings.members.details.deactivateBody") : adminText("settings.members.details.reactivateBody"),
        confirmTitle: active ? adminText("settings.people.deactivate") : adminText("settings.people.reactivate"),
        cancelTitle: adminText("common.cancel"), destructive: active, onConfirm: toggleAccess)
    }
  }

  @ViewBuilder private var access: some View {
    let limits = !everyone && active && team?.id == session.viewer.teamID
      && session.viewer.teamInterface != "family" && permissions["manageSections"].yes
    let supervises = !everyone && session.viewer.isOwnerOrAdmin && other && active
      && !OrgPerson.isAdministrator(heldRole) && !OrgPerson.isAdministrator(person["teamRole"].text)
    if limits || supervises {
      NessieSection {
        if limits {
          NessieListRow(
            adminText("settings.sectionAccess.personal"), leading: .icon(.shieldCheck), accessory: .chevron
          ) { sections = true }
        }
        if supervises {
          NessieListRow(
            adminText("settings.supervision.title"), leading: .icon(.shieldAlert), accessory: .chevron
          ) { supervising = true }
        }
      }
      .nessieSheet(adminText("settings.sectionAccess.personal"), isPresented: $sections, size: .large) {
        if let team { OrgSectionAccess(session: session, teamID: team.id, subject: userID) }
      }
      .nessieSheet(adminText("settings.supervision.title"), isPresented: $supervising, size: .large) {
        OrgSupervision(session: session, userID: userID, name: name, leave: close)
      }
    }
  }

  private func change(_ next: String) {
    let failure = adminText("settings.people.changeRoleFailed")
    action.run(
      queues: true,
      message: {
        role = ""
        return session.errorMessage($0, fallback: failure)
      }
    ) {
      role = next
      try await session.patch("/api/v1/identity/users/" + orgQuery(userID), ["role": next])
      changed()
    }
  }

  private func toggleAccess() {
    let failure = adminText("settings.people.memberUpdateFailed")
    let verb = active ? "deactivate" : "reactivate"
    action.run(message: { session.errorMessage($0, fallback: failure) }) {
      try await session.post("/api/v1/identity/users/\(orgQuery(userID))/\(verb)")
      changed()
      close()
    }
  }
}

/// Adds somebody who is already on this install to the team.
private struct OrgAddLocalPerson: View {
  let session: AdminSession
  let team: OrgTeamRef
  let done: (String) -> Void
  @StateObject private var action = OrgAction()
  @State private var chosen = ""

  var body: some View {
    OrgNote(adminText("settings.people.addToTeamDescription", ["value": team.name]))
    OrgLoaded(
      session: session, path: "/api/v1/identity/people?status=ACTIVE&direction=forward&limit=100",
      failure: adminText("settings.people.peopleLoadFailed")
    ) { answer, reload in
      let people = answer["data"]["items"].items.filter { person in
        !person["teams"].items.contains { $0.id == team.id }
      }
      if people.isEmpty {
        NessieEmptyState(adminText("settings.people.everyoneAlreadyInTeam", ["value": team.name]), icon: .users)
      } else {
        NessieSection {
          OrgPickRow(
            label: adminText("settings.people.person"), value: chosen,
            empty: adminText("settings.people.chooseSomebody"),
            options: people.map {
              NessieOption($0["userId"].text, $0["displayName"].text, detail: $0["email"].text)
            }
          ) { chosen = $0 }
        }
        OrgProblem(action: action)
        OrgButton(
          title: action.busy ? adminText("settings.people.adding") : adminText("settings.people.addToTeam"),
          primary: true, loading: action.busy, disabled: !people.contains { $0["userId"].text == chosen }
        ) { add(people.first { $0["userId"].text == chosen }, reload) }
      }
    }
  }

  private func add(_ person: ChatValue?, _ reload: @escaping () -> Void) {
    guard let person else { return }
    let failure = adminText("settings.people.addToTeamFailed")
    action.run(
      message: {
        if ($0 as? ChatFailure)?.code == "USER_ALREADY_IN_TEAM" { reload() }
        return session.errorMessage($0, fallback: failure)
      }
    ) {
      try await session.post(
        "/api/v1/identity/teams/\(orgQuery(team.id))/members", ["role": "member", "userId": person["userId"].text])
      done(
        adminText(
          "settings.members.feedback.memberAddedBody", ["name": person["displayName"].text, "team": team.name]))
    }
  }
}

/// A new person, who signs in with the email and password given here.
private struct OrgNewPerson: View {
  let session: AdminSession
  let done: (String) -> Void
  @StateObject private var action = OrgAction()
  @State private var name = ""
  @State private var email = ""
  @State private var password = ""
  @State private var role = "member"
  @State private var checked = false

  private var address: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var emailProblem: String? {
    if address.isEmpty { return adminText("settings.people.emailRequired") }
    return OrgPerson.reachable(address) ? nil : adminText("settings.people.emailInvalid")
  }

  var body: some View {
    let help = adminText("settings.people.passwordLength")
    OrgNote(adminText("settings.people.localCredentials"))
    OrgField(label: adminText("settings.people.displayName"), text: $name)
    OrgField(
      label: adminText("settings.people.email"), text: $email, required: true, error: checked ? emailProblem : nil
    )
    .keyboardType(.emailAddress)
    OrgField(
      label: adminText("settings.people.password"), text: $password, required: true, help: help,
      error: checked && password.count < 8 ? help : nil, secure: true)
    OrgSelect(
      label: adminText("settings.people.role"), value: role,
      options: OrgLocalRole.options.map { NessieOption($0, OrgLocalRole.name($0)) }
    ) { role = $0 }
    OrgProblem(action: action)
    OrgButton(
      title: action.busy ? adminText("settings.people.adding") : adminText("settings.people.addMember"),
      primary: true, loading: action.busy, run: create)
  }

  private func create() {
    checked = true
    guard emailProblem == nil, password.count >= 8 else { return }
    let failure = adminText("settings.people.addMemberFailed")
    let body = ["displayName": name, "email": email, "password": password, "role": role]
    let shown = name.isEmpty ? address : name
    action.run(message: { session.errorMessage($0, fallback: failure) }) {
      try await session.post("/api/v1/identity/users", body)
      done(adminText("settings.people.memberAddedBody", ["name": shown]))
    }
  }
}
