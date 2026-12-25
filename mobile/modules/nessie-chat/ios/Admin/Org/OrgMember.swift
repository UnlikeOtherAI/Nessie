import NessieUI
import SwiftUI

/// One member: their role, their teams, what they may open, supervision, and taking their access away.
/// Each change saves as it is made; leaving a team, losing access and handing over ownership ask first.
struct OrgMember: View {
  private enum Ending: String { case remove, deactivate, reactivate }

  let session: AdminSession
  let member: ChatValue
  let whole: Bool
  let team: OrgTeamRef?
  let permissions: ChatValue
  let changed: () -> Void
  let close: () -> Void
  @StateObject private var action = OrgAction()
  @StateObject private var ending = OrgAction()
  @State private var role: String
  @State private var asked: Ending?
  @State private var sections = false
  @State private var supervising = false
  @State private var handingOver = false

  init(
    session: AdminSession, member: ChatValue, whole: Bool, team: OrgTeamRef?, permissions: ChatValue,
    changed: @escaping () -> Void, close: @escaping () -> Void
  ) {
    self.session = session
    self.member = member
    self.whole = whole
    self.team = team
    self.permissions = permissions
    self.changed = changed
    self.close = close
    _role = State(initialValue: member[whole ? "orgRole" : "teamRole"].text)
  }

  private var name: String { OrgPerson.name(member) }
  private var subject: String { member["uoaSub"].text }
  private var active: Bool { member["status"].text == "ACTIVE" }
  private var own: Bool { member["userId"].text == session.viewer.userID }
  private var owner: Bool { member["teamRole"].text == "owner" || member["orgRole"].text == "owner" }
  private var working: Bool { team?.id == session.viewer.teamID }
  private var teamQuery: String { team.map { "?team=" + orgQuery($0.id) } ?? "" }
  private var path: String { "/api/v1/identity/team/members/" + orgQuery(subject) }

  /// A full member is never turned into a guest.
  private var roles: [String] {
    let offered = permissions[whole ? "orgRoleOptions" : "teamRoleOptions"].items.map(\.text)
      .filter { $0.lowercased() != "guest" }
    let current = member[whole ? "orgRole" : "teamRole"].text
    return whole || current.isEmpty || offered.contains(current) ? offered : [current] + offered
  }

  var body: some View {
    // Read while the question stands: closing it clears the state before its answer runs.
    let chosen = asked
    NessieSection(
      footer: whole
        ? adminText("settings.members.details.organizationDescription")
        : adminText("settings.members.details.teamDescription")
    ) {
      OrgFaceRow(
        session: session, title: name, subtitle: member["email"].text,
        paths: OrgPerson.pictures(member, team: !whole))
    }
    rolePicker
    if whole { OrgMemberTeams(session: session, subject: subject, changed: changed) }
    access
    OrgSaved(action: action)
    endings
      .nessieSheet(adminText("settings.sectionAccess.personal"), isPresented: $sections, size: .large) {
        if let team { OrgSectionAccess(session: session, teamID: team.id, subject: subject) }
      }
      .nessieSheet(adminText("settings.supervision.title"), isPresented: $supervising, size: .large) {
        OrgSupervision(session: session, userID: member["userId"].text, name: name, leave: close)
      }
      .nessieConfirm(
        endingTitle, isPresented: .orgPresent($asked), message: endingBody, confirmTitle: endingAction,
        cancelTitle: adminText("common.cancel"), destructive: asked != .reactivate
      ) { if let chosen { end(chosen) } }
  }

  @ViewBuilder private var rolePicker: some View {
    let label = whole
      ? adminText("settings.members.details.organizationRole") : adminText("settings.members.details.role")
    if owner {
      OrgNote(adminText("settings.members.details.ownsOrganization"))
    } else if permissions["changeMemberRole"].yes, !roles.isEmpty {
      let options = roles.contains(role) || role.isEmpty ? roles : [role] + roles
      OrgSelect(
        label: label, value: role, options: options.map { NessieOption($0, OrgPerson.role($0)) }, choose: change)
    } else {
      NessieSection(
        footer: permissions["changeMemberRole"].yes
          ? adminText("settings.members.details.noOtherRoles")
          : adminText("settings.members.details.rolePermissionDenied")
      ) {
        NessieValueRow(label, value: OrgPerson.role(role))
      }
    }
  }

  @ViewBuilder private var access: some View {
    let mayLimit = !whole && active && working && session.viewer.teamInterface != "family"
      && permissions["addMember"].yes
    let maySupervise = !whole && working && session.viewer.isOwnerOrAdmin && !own
      && !OrgPerson.isAdministrator(member["teamRole"].text) && !OrgPerson.isAdministrator(member["orgRole"].text)
    if mayLimit || maySupervise {
      NessieSection {
        if mayLimit {
          NessieListRow(
            adminText("settings.sectionAccess.personal"), leading: .icon(.shieldCheck), accessory: .chevron
          ) { sections = true }
        }
        if maySupervise {
          NessieListRow(
            adminText("settings.supervision.title"), leading: .icon(.shieldAlert), accessory: .chevron
          ) { supervising = true }
        }
      }
    }
    if whole {
      if member["userId"].text.isEmpty {
        OrgNote(adminText("settings.members.details.localOllamaHint"))
      } else {
        OrgMemberInference(session: session, userID: member["userId"].text)
      }
    }
  }

  private var endings: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if whole, permissions["transferOwnership"].yes, active, !own {
        OrgTransferOwnership(session: session, memberID: subject, name: name, done: close)
      }
      if !whole, !owner {
        if permissions["removeMember"].yes {
          OrgButton(
            title: adminText("settings.members.details.removeFromTeam"), destructive: true, disabled: ending.busy
          ) { asked = .remove }
        }
        if active ? permissions["deactivateMember"].yes : permissions["reactivateMember"].yes {
          OrgButton(
            title: active
              ? adminText("settings.members.details.deactivateInOrganization")
              : adminText("settings.members.details.reactivateInOrganization"),
            destructive: active, disabled: ending.busy
          ) { asked = active ? .deactivate : .reactivate }
        }
      }
      OrgProblem(action: ending)
    }
  }

  private var endingTitle: String {
    switch asked {
    case .remove, nil: return adminText("settings.members.details.removeTitle", ["name": name])
    case .deactivate: return adminText("settings.members.details.deactivateTitle", ["name": name])
    case .reactivate: return adminText("settings.members.details.reactivateTitle", ["name": name])
    }
  }

  private var endingBody: String {
    switch asked {
    case .remove, nil: return adminText("settings.members.details.removeBody")
    case .deactivate: return adminText("settings.members.details.deactivateBody")
    case .reactivate: return adminText("settings.members.details.reactivateBody")
    }
  }

  private var endingAction: String {
    switch asked {
    case .remove, nil: return adminText("settings.members.details.removeFromTeam")
    case .deactivate: return adminText("settings.members.details.deactivate")
    case .reactivate: return adminText("settings.members.details.reactivate")
    }
  }

  private func change(_ next: String) {
    let held = role
    guard !action.busy else { return }
    role = next
    let address = whole ? "/api/v1/identity/organization/members/\(orgQuery(subject))/role" : path + "/role" + teamQuery
    action.run(
      message: {
        role = held
        return session.errorMessage($0, fallback: adminText("settings.members.details.saveFailed"))
      }
    ) {
      role = next
      try await session.put(address, ["role": next])
      changed()
    }
  }

  private func end(_ chosen: Ending) {
    ending.run(
      message: { session.errorMessage($0, fallback: adminText("settings.members.details.actionFailed")) }
    ) {
      if chosen == .remove {
        try await session.delete(path + teamQuery)
      } else {
        try await session.post(path + "/" + chosen.rawValue + teamQuery)
      }
      changed()
      close()
    }
  }
}

/// The teams somebody is in: one switch each, for whoever manages those teams.
private struct OrgMemberTeams: View {
  let session: AdminSession
  let subject: String
  let changed: () -> Void

  var body: some View {
    OrgLoaded(
      session: session, path: path, failure: adminText("settings.members.details.teamAccessLoadFailed")
    ) { answer, _ in
      let teams = answer["data"]["items"].items
      if teams.isEmpty {
        NessieEmptyState(adminText("settings.members.details.noManagedTeams"), icon: .team)
      } else {
        OrgTeamSwitches(
          session: session, path: path, teams: teams,
          editable: answer["data"]["permissions"]["changeTeamAccess"].yes, changed: changed)
      }
    }
  }

  private var path: String { "/api/v1/identity/organization/members/\(orgQuery(subject))/teams" }
}

private struct OrgTeamSwitches: View {
  let session: AdminSession
  let path: String
  let teams: [ChatValue]
  let editable: Bool
  let changed: () -> Void
  @StateObject private var action = OrgAction()
  @State private var chosen: [String]

  init(session: AdminSession, path: String, teams: [ChatValue], editable: Bool, changed: @escaping () -> Void) {
    self.session = session
    self.path = path
    self.teams = teams
    self.editable = editable
    self.changed = changed
    _chosen = State(initialValue: teams.filter { $0["hasAccess"].yes }.map(\.id))
  }

  var body: some View {
    NessieSection(
      adminText("settings.members.details.teamAccess"),
      footer: editable ? nil : adminText("settings.members.details.teamPermissionDenied")
    ) {
      ForEach(teams, id: \.self) { team in
        NessieSwitchRow(
          team["name"].text,
          isOn: Binding(get: { chosen.contains(team.id) }, set: { set(team.id, $0) })
        )
        .disabled(!editable || action.busy)
      }
    }
    OrgSaved(action: action)
  }

  private func set(_ team: String, _ joins: Bool) {
    let held = chosen
    let next = joins ? held + [team] : held.filter { $0 != team }
    chosen = next
    action.run(
      message: {
        chosen = held
        return session.errorMessage($0, fallback: adminText("settings.members.details.saveFailed"))
      }
    ) {
      chosen = next
      try await session.put(path, ["teamIds": next])
      changed()
    }
  }
}

/// Whether this person may run AI on their own computers.
private struct OrgMemberInference: View {
  let session: AdminSession
  let userID: String
  @StateObject private var action = OrgAction()

  var body: some View {
    OrgLoaded(
      session: session,
      path: "/api/v1/workflows/settings/scoped?keys=inference.localAgents.enabled&scope=user&userId="
        + orgQuery(userID),
      failure: adminText("settingsConnections.models.policyLoadFailed")
    ) { answer, reload in
      let settings = answer["data"]["settings"].items
      let setting = settings.first { $0["key"].text == "inference.localAgents.enabled" } ?? .null
      let enabled = setting["value"].yes
      NessieSection {
        NessieSwitchRow(
          adminText("settingsConnections.models.allowOwnComputers"), detail: summary(setting, enabled),
          isOn: Binding(get: { enabled }, set: { write($0, setting["lockedHere"].yes, reload) }), isBusy: action.busy
        )
        .disabled(!setting["canEdit"].yes || action.busy)
      }
      OrgSaved(action: action)
    }
  }

  private func summary(_ setting: ChatValue, _ enabled: Bool) -> String {
    switch setting["setAtScope"].text {
    case "": return adminText("settingsConnections.localInference.policy.disabledUntilAdmin")
    case "organization":
      return enabled
        ? adminText("settingsConnections.localInference.policy.enabledAtOrganisation")
        : adminText("settingsConnections.localInference.policy.disabledAtOrganisation")
    case "team":
      return enabled
        ? adminText("settingsConnections.localInference.policy.enabledAtTeam")
        : adminText("settingsConnections.localInference.policy.disabledAtTeam")
    default:
      return enabled
        ? adminText("settingsConnections.localInference.policy.enabledAtPerson")
        : adminText("settingsConnections.localInference.policy.disabledAtPerson")
    }
  }

  private func write(_ enabled: Bool, _ locked: Bool, _ reload: @escaping () -> Void) {
    let failure = adminText("settingsConnections.models.policySaveFailed")
    action.run(message: { session.errorMessage($0, fallback: failure) }) {
      try await session.put(
        "/api/v1/workflows/settings/scoped/inference.localAgents.enabled",
        ["scope": "user", "userId": userID, "locked": locked, "value": enabled])
      reload()
    }
  }
}

/// Hands the organisation to somebody else. The person giving it away becomes an admin.
struct OrgTransferOwnership: View {
  let session: AdminSession
  let memberID: String
  let name: String
  let done: () -> Void
  @StateObject private var action = OrgAction()
  @State private var asking = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      OrgButton(title: adminText("settings.ownership.action"), loading: action.busy) { asking = true }
      OrgProblem(action: action)
    }
    .nessieConfirm(
      adminText("settings.ownership.title", ["name": name]), isPresented: $asking,
      message: adminText("settings.ownership.body", ["name": name]),
      confirmTitle: adminText("settings.ownership.confirm"), cancelTitle: adminText("common.cancel")
    ) {
      let failure = adminText("settings.ownership.failed")
      action.run(message: { session.errorMessage($0, fallback: failure) }) {
        try await session.post("/api/v1/identity/organization/ownership-transfer", ["memberId": memberID])
        session.refreshSession()
        done()
      }
    }
  }
}

/// Which sections a team opens: for everybody in it, or for one `subject`.
struct OrgSectionAccess: View {
  let session: AdminSession
  let teamID: String
  var subject: String?
  @StateObject private var action = OrgAction()

  /// The rail's order. The ones a team cannot close say so.
  private static let sections = ["channels", "comms", "finance", "projects", "dev", "knowledge", "admin", "search"]
  private static let configurable: Set<String> = ["comms", "finance", "projects", "dev", "admin", "search"]

  private var path: String {
    "/api/v1/identity/team/section-access?teamId=" + orgQuery(teamID)
      + (subject.map { "&subject=" + orgQuery($0) } ?? "")
  }

  var body: some View {
    OrgLoaded(
      session: session, path: path, failure: adminText("settings.members.details.saveFailed")
    ) { answer, reload in
      let policy = answer["data"]
      OrgProblem(action: action)
      ForEach(Self.sections.filter(Self.configurable.contains), id: \.self) { section in
        let standard = policy["defaults"].items.contains { $0.text == section }
        OrgSelect(
          label: label(section), value: value(policy, section, standard),
          options: options(standard), choose: { write(section, $0, reload) }
        )
        .disabled(action.busy)
      }
      NessieSection {
        ForEach(Self.sections.filter { !Self.configurable.contains($0) }, id: \.self) { section in
          NessieValueRow(label(section), value: adminText("settings.sectionAccess.always"))
        }
      }
    }
  }

  private func label(_ section: String) -> String {
    section == "knowledge" ? adminText("shell.navigation.knowledgeRail") : adminText("shell.navigation.\(section)")
  }

  private func value(_ policy: ChatValue, _ section: String, _ standard: Bool) -> String {
    guard subject != nil else { return standard ? "true" : "false" }
    let own = policy["overrides"][section]
    return own == .null ? "inherit" : own.yes ? "true" : "false"
  }

  private func options(_ standard: Bool) -> [NessieOption<String>] {
    let inherit = standard
      ? adminText("settings.sectionAccess.inheritAllow") : adminText("settings.sectionAccess.inheritDeny")
    return (subject == nil ? [] : [NessieOption("inherit", inherit)]) + [
      NessieOption("true", adminText("settings.sectionAccess.allow")),
      NessieOption("false", adminText("settings.sectionAccess.deny")),
    ]
  }

  private func write(_ section: String, _ choice: String, _ reload: @escaping () -> Void) {
    let allowed: Any = choice == "inherit" ? NSNull() : choice == "true"
    let failure = adminText("settings.members.details.saveFailed")
    action.run(message: { session.errorMessage($0, fallback: failure) }) {
      try await session.patch(path, ["section": section, "allowed": allowed])
      reload()
      session.refreshSession()
    }
  }
}
