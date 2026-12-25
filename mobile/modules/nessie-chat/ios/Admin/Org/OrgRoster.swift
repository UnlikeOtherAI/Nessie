import NessieUI
import SwiftUI

/// The roster UnlikeOtherAI keeps: the team's members, invitations, guests and automatic access, and everybody
/// in the organisation for whoever administers it.
struct OrgRoster: View {
  enum Tab: String { case active, pending, automatic, guests, organisation }

  let session: AdminSession
  let organisation: Bool
  let team: OrgTeamRef?
  @State private var tab: Tab
  @State private var inactive: Bool
  @State private var permissions = ChatValue.null
  @State private var inviting = false
  @State private var defaults = false
  @State private var member: ChatValue?
  @State private var invitation: ChatValue?
  @State private var notice: String?
  @State private var revision = 0

  init(session: AdminSession, organisation: Bool, team: OrgTeamRef?) {
    self.session = session
    self.organisation = organisation
    self.team = team
    let first: Tab = team == nil ? .organisation : .active
    var allowed: [Tab] = [.pending, .automatic]
    if team != nil { allowed += [.active, .guests] }
    if organisation { allowed.append(.organisation) }
    let asked = Tab(rawValue: session.query["tab"] ?? "") ?? first
    _tab = State(initialValue: allowed.contains(asked) ? asked : first)
    _inactive = State(initialValue: session.query["status"] == "deactivated")
  }

  /// The organisation's rows on Everyone, and its invitations for whoever administers it; otherwise the team's.
  private var whole: Bool { tab == .organisation || (organisation && tab == .pending) }
  private var family: Bool { session.viewer.teamInterface == "family" }
  private var mayAdd: Bool { permissions["addMember"].yes }
  private var scopeTeam: String { whole ? "" : team.map { "&team=" + orgQuery($0.id) } ?? "" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieTabStrip(
        selection: Binding(get: { tab }, set: { move(to: $0) }), tabs: tabs)
      if let notice { OrgNote(notice, tone: .success) }
      if mayAdd, tab != .automatic {
        OrgButton(
          title: tab == .guests
            ? adminText("settings.members.guests.invite") : adminText("settings.members.invitePeople"),
          primary: true
        ) { inviting = true }
      }
      page.id(revision)
    }
    .task(id: whole) { await readPermissions() }
    .nessieSheet(adminText("settings.members.invite.title"), isPresented: $inviting, size: .large) {
      OrgInvite(
        session: session, whole: whole, team: team, guest: tab == .guests,
        automatic: {
          inviting = false
          move(to: .automatic)
        },
        done: {
          inviting = false
          changed($0)
        })
    }
    .nessieSheet(adminText("settings.sectionAccess.defaults"), isPresented: $defaults, size: .large) {
      if let team { OrgSectionAccess(session: session, teamID: team.id) }
    }
    .nessieSheet(member.map { OrgPerson.name($0) } ?? "", isPresented: .orgPresent($member), size: .large) {
      if let member {
        OrgMember(
          session: session, member: member, whole: whole, team: team, permissions: permissions,
          changed: { revision += 1 }, close: { self.member = nil })
      }
    }
    .nessieSheet(
      adminText("settings.members.invitationDetails.title"), isPresented: .orgPresent($invitation)
    ) {
      if let invitation {
        OrgPendingInvitation(
          session: session, whole: whole, team: team, invitation: invitation, manages: mayAdd,
          done: {
            self.invitation = nil
            changed($0)
          })
      }
    }
  }

  private var tabs: [NessieTab<Tab>] {
    var tabs: [NessieTab<Tab>] = [
      team == nil
        ? NessieTab(.organisation, adminText("settings.members.everyoneCompact"))
        : NessieTab(.active, adminText("settings.members.title")),
      NessieTab(.pending, adminText("settings.members.pending")),
    ]
    if session.viewer.raw["features"]["automaticMembership"].yes, organisation || mayAdd || tab == .automatic {
      tabs.append(NessieTab(.automatic, adminText("settings.members.access")))
    }
    if team != nil, !family, mayAdd || tab == .guests {
      tabs.append(NessieTab(.guests, adminText("settings.members.guests.title")))
    }
    if team != nil, organisation {
      tabs.append(NessieTab(.organisation, adminText("settings.members.everyoneCompact")))
    }
    return tabs
  }

  @ViewBuilder private var page: some View {
    switch tab {
    case .active, .organisation: people
    case .pending: pending
    case .guests:
      if let team { OrgGuests(session: session, team: team, manages: mayAdd) }
    case .automatic:
      OrgAutomaticMembership(
        session: session, team: organisation ? nil : team, highlighted: session.query["automaticMembershipRule"])
    }
  }

  private var people: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieSwitchRow(adminText("settings.members.showInactive"), isOn: $inactive)
        if tab == .active, let team, team.id == session.viewer.teamID, !family, mayAdd {
          NessieListRow(
            adminText("settings.sectionAccess.defaults"), leading: .icon(.shieldCheck), accessory: .chevron
          ) { defaults = true }
        }
      }
      OrgCursorPages(
        session: session, path: "/api/v1/identity/people?status=" + (inactive ? "DEACTIVATED" : "ACTIVE") + scopeTeam,
        failure: adminText("settings.members.loadFailed"), refusal: unlinked
      ) { answer, _ in
        let rows = answer["data"]["items"].items
        if rows.isEmpty {
          NessieEmptyState(
            inactive
              ? adminText("settings.members.noDeactivatedMembers") : adminText("settings.members.noActiveMembers"),
            message: inactive
              ? adminText("settings.members.deactivatedHelp") : adminText("settings.members.inviteFirst"),
            icon: .users)
        } else {
          NessieSection(
            inactive ? adminText("settings.members.deactivatedMembers") : adminText("settings.members.activeMembers"),
            footer: footer(inactive ? "deactivated" : "active", answer)
          ) {
            ForEach(rows, id: \.self) { person in
              OrgFaceRow(
                session: session, title: OrgPerson.name(person), subtitle: detail(person),
                meta: !whole && !person["telephoneNumber"].text.isEmpty
                  ? adminText("settings.telephone.verified") : nil,
                paths: OrgPerson.pictures(person, team: !whole)
              ) { member = person }
            }
          }
        }
      }
    }
  }

  private var pending: some View {
    OrgCursorPages(
      session: session,
      path: whole
        ? "/api/v1/identity/organization/member-invitations"
        : "/api/v1/identity/team/invitations" + (team.map { "?team=" + orgQuery($0.id) } ?? ""),
      failure: adminText("settings.members.invitationsLoadFailed")
    ) { answer, _ in
      let rows = answer["data"]["items"].items
      if rows.isEmpty {
        NessieEmptyState(
          adminText("settings.members.noPendingInvitations"), message: adminText("settings.members.pendingHelp"),
          icon: .mail)
      } else {
        NessieSection(
          adminText("settings.members.pendingInvitations"), footer: footer("pending", answer)
        ) {
          ForEach(rows, id: \.self) { invite in
            NessieListRow(
              OrgPerson.name(invite["name"].text, invite["email"].text) ?? adminText("settings.members.invitation"),
              subtitle: expiry(invite), leading: .icon(.mail), accessory: .chevron, subtitleLines: 3
            ) { invitation = invite }
          }
        }
      }
    }
  }

  private func footer(_ list: String, _ answer: ChatValue) -> String {
    let scope = whole ? "organization" : "team"
    let about = adminText("settings.members.descriptions.\(list).\(scope)")
    guard let total = answer["meta"]["total"].orgNumber else { return about }
    return about + " " + adminText("settings.members.total", ["count": OrgFormat.number(total)])
  }

  private func detail(_ person: ChatValue) -> String {
    let role = person[whole ? "orgRole" : "teamRole"].text
    return [
      person["email"].text, whole ? "" : person["telephoneNumber"].text,
      role.isEmpty ? "" : OrgPerson.role(role),
      whole && person["teams"] != .null
        ? OrgPerson.teams(person, none: adminText("settings.members.teamSection.noTeam")) : "",
    ].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func expiry(_ invite: ChatValue) -> String {
    var parts = [invite["email"].text, whole ? invite["team"]["name"].text : ""]
    let raw = invite["expiresAt"].text
    if !raw.isEmpty {
      let past = OrgFormat.date(raw).map { $0 <= Date() } ?? false
      let day = ["date": OrgFormat.day(raw)]
      parts.append(
        past
          ? adminText("settings.members.teamSection.expired", day)
          : adminText("settings.members.teamSection.expires", day))
    }
    return parts.filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func unlinked(_ failure: ChatFailure) -> String? {
    guard failure.code == "TEAM_NOT_LINKED" else { return nil }
    return adminText("settings.members.teamNotLinked", ["team": team?.name ?? adminText("settings.team.team")])
  }

  private func move(to next: Tab) {
    guard next != tab else { return }
    tab = next
    inactive = false
    notice = nil
  }

  private func changed(_ message: String) {
    notice = message
    revision += 1
  }

  /// UnlikeOtherAI's verdict on what this person may do, which decides the tabs as well as the actions.
  @MainActor private func readPermissions() async {
    let path = "/api/v1/identity/people?status=ACTIVE&direction=forward&limit=10" + scopeTeam
    guard let answer = try? await session.get(path), !Task.isCancelled else { return }
    permissions = answer["permissions"]
    let opening = tab == .active || (team == nil && tab == .organisation)
    if mayAdd, opening, revision == 0, notice == nil, session.query["invite"] == "1" { inviting = true }
  }
}
