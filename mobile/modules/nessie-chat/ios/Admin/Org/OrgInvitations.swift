import NessieUI
import SwiftUI

/// Adds people: somebody already in the organisation, somebody new by email, or a guest of chosen projects.
struct OrgInvite: View {
  private enum Method: Hashable { case existing, email, guest }

  let session: AdminSession
  let whole: Bool
  let team: OrgTeamRef?
  let automatic: () -> Void
  let done: (String) -> Void
  @State private var method: Method

  init(
    session: AdminSession, whole: Bool, team: OrgTeamRef?, guest: Bool, automatic: @escaping () -> Void,
    done: @escaping (String) -> Void
  ) {
    self.session = session
    self.whole = whole
    self.team = team
    self.automatic = automatic
    self.done = done
    _method = State(initialValue: whole ? .email : guest ? .guest : .existing)
  }

  /// An invitation of the organisation still names a team: the one on screen, or the one worked in.
  private var target: OrgTeamRef? {
    if let team { return team }
    let id = session.viewer.teamID
    return id.isEmpty ? nil : OrgTeamRef(id: id, name: session.viewer.teamName)
  }

  var body: some View {
    OrgNote(
      whole
        ? adminText("settings.members.invite.organizationDescription", ["team": target?.name ?? ""])
        : adminText("settings.members.invite.teamDescription"))
    if session.viewer.raw["features"]["automaticMembership"].yes {
      OrgButton(title: adminText("settings.members.invite.setupAutomatic"), run: automatic)
    }
    if !whole { NessieTabStrip(selection: $method, tabs: methods) }
    switch method {
    case .existing: OrgAddMember(session: session, team: target, done: done)
    case .email: OrgInviteByEmail(session: session, whole: whole, team: target, done: done)
    case .guest: OrgInviteGuest(session: session, team: team, done: done)
    }
  }

  private var methods: [NessieTab<Method>] {
    let methods: [NessieTab<Method>] = [
      NessieTab(.existing, adminText("settings.members.invite.organization")),
      NessieTab(.email, adminText("settings.members.invite.byEmail")),
    ]
    guard session.viewer.teamInterface != "family" else { return methods }
    return methods + [NessieTab(.guest, adminText("settings.members.guests.tab"))]
  }
}

/// Finds somebody already in the organisation and adds them to the team.
private struct OrgAddMember: View {
  let session: AdminSession
  let team: OrgTeamRef?
  let done: (String) -> Void
  @StateObject private var action = OrgAction()
  @State private var search = ""
  /// What the results on screen answer.
  @State private var asked = ""

  private var teamQuery: String { team.map { "&team=" + orgQuery($0.id) } ?? "" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      OrgField(
        label: adminText("settings.members.invite.searchOrganization"), text: $search,
        placeholder: adminText("settings.members.invite.namePlaceholder"))
      OrgSeatProblem(session: session, action: action)
      if !asked.isEmpty { results }
    }
    .task(id: search) {
      let wanted = search.trimmingCharacters(in: .whitespacesAndNewlines)
      guard (try? await Task.sleep(nanoseconds: 250_000_000)) != nil else { return }
      asked = wanted
    }
  }

  private var results: some View {
    OrgLoaded(
      session: session,
      path: "/api/v1/identity/team/members/candidates?limit=20&q=" + orgQuery(asked) + teamQuery,
      failure: adminText("settings.members.invite.searchFailed")
    ) { answer, _ in
      let people = answer["data"]["items"].items
      let allowed = answer["data"]["permissions"]["addMember"].yes
      if people.isEmpty {
        NessieEmptyState(adminText("settings.members.invite.searchEmpty"), icon: .search)
      } else {
        NessieSection {
          ForEach(people, id: \.self) { person in
            OrgFaceRow(
              session: session, title: OrgPerson.name(person), subtitle: person["email"].text,
              paths: OrgPerson.pictures(person, team: true), action: allowed ? { add(person) } : nil)
          }
        }
        .disabled(action.busy)
      }
    }
  }

  private func add(_ person: ChatValue) {
    let name =
      OrgPerson.name(person["displayName"].text, person["email"].text)
      ?? adminText("settings.members.invite.newMember")
    action.run(message: { session.errorMessage($0) }) {
      try await session.post(
        "/api/v1/identity/team/members" + (team.map { "?team=" + orgQuery($0.id) } ?? ""),
        ["uoaSub": person["uoaSub"].text])
      done(
        adminText(
          "settings.members.feedback.memberAddedBody",
          ["name": name, "team": team?.name ?? adminText("settings.members.feedback.yourTeam")]))
    }
  }
}

/// Invites a new person by email, supervised from the moment they join when a team's admin says so.
private struct OrgInviteByEmail: View {
  let session: AdminSession
  let whole: Bool
  let team: OrgTeamRef?
  let done: (String) -> Void
  @StateObject private var action = OrgAction()
  @State private var email = ""
  @State private var name = ""
  @State private var supervised = false
  @State private var ageBand = ""
  @State private var invalid: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      OrgField(
        label: adminText("settings.members.invite.email"), text: $email, required: true, error: invalid
      )
      .keyboardType(.emailAddress)
      .textContentType(.emailAddress)
      OrgField(label: adminText("settings.members.invite.nameOptional"), text: $name, limit: 120)
      if !whole, session.viewer.isOwnerOrAdmin {
        NessieSection {
          NessieSwitchRow(
            adminText("settings.members.invite.supervised"),
            detail: adminText("settings.members.invite.supervisedHint"),
            isOn: $supervised)
        }
        if supervised {
          OrgSelect(
            label: adminText("settings.supervision.ageBand"), value: ageBand, options: OrgAges.options
          ) { ageBand = $0 }
        }
      }
      OrgSeatProblem(session: session, action: action)
      OrgButton(
        title: adminText("settings.members.invite.send"), primary: true, loading: action.busy,
        disabled: whole && team == nil, run: send)
    }
    .onChange(of: email) { _, _ in invalid = nil }
  }

  private func send() {
    let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
    invalid = OrgInviteForm.problem(address)
    guard invalid == nil else { return }
    var body: [String: Any] = ["email": address]
    let given = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if !given.isEmpty { body["name"] = given }
    if whole, let team { body["teamIds"] = [team.id] }
    if !whole, supervised, session.viewer.isOwnerOrAdmin {
      let band: Any = ageBand.isEmpty ? NSNull() : ageBand
      body["supervision"] = ["ageBand": band]
    }
    let path = whole
      ? "/api/v1/identity/organization/member-invitations"
      : "/api/v1/identity/team/invitations" + (team.map { "?team=" + orgQuery($0.id) } ?? "")
    let sent = body
    action.run(message: { session.errorMessage($0) }) {
      let answer = try await session.post(path, sent)
      // One team cannot partly succeed: a refusal of it keeps the form as it is.
      if !answer["failedTeamIds"].items.isEmpty {
        throw ChatFailure(message: adminText("settings.members.invite.teamFailure"))
      }
      done(
        adminText(
          "settings.members.feedback.invitationSentBody",
          ["email": address, "teams": team?.name ?? adminText("settings.members.feedback.yourTeam")]))
    }
  }
}

enum OrgInviteForm {
  static func problem(_ email: String) -> String? {
    if email.isEmpty { return adminText("settings.members.invite.emailRequired") }
    return OrgPerson.reachable(email) ? nil : adminText("settings.members.invite.emailInvalid")
  }
}

/// The ages a supervised member may be marked with.
enum OrgAges {
  static let bands = ["under-6", "6-7", "8-9", "10-12", "13-15", "16-17"]

  static var options: [NessieOption<String>] {
    [NessieOption("", adminText("settings.supervision.ageBandNone"))]
      + bands.map { NessieOption($0, adminText("settings.supervision.ageBands.\($0)")) }
  }
}

/// An invitation nobody has accepted yet: send it again, or take it back.
struct OrgPendingInvitation: View {
  let session: AdminSession
  let whole: Bool
  let team: OrgTeamRef?
  let invitation: ChatValue
  let manages: Bool
  let done: (String) -> Void
  @StateObject private var action = OrgAction()
  @State private var cancelling = false

  private var name: String {
    OrgPerson.name(invitation["name"].text, invitation["email"].text)
      ?? adminText("settings.members.invitationDetails.thisPerson")
  }
  private var recipient: String {
    let email = invitation["email"].text
    return email.isEmpty ? name : email
  }

  var body: some View {
    let teamName = invitation["team"]["name"].text
    let waiting = invitation["approvalStatus"].text == "pending"
    NessieSection {
      NessieListRow(
        name, subtitle: invitation["email"].text, meta: teamName.isEmpty ? nil : teamName, leading: .icon(.mail))
    }
    if waiting { OrgNote(adminText("settings.members.invitationDetails.awaitingApproval")) }
    OrgSeatProblem(session: session, action: action)
    if manages, !waiting {
      OrgButton(
        title: action.running == "resend"
          ? adminText("settings.members.invitationDetails.sending")
          : adminText("settings.members.invitationDetails.resend"),
        loading: action.running == "resend", disabled: action.busy
      ) { act("resend") }
      OrgButton(
        title: action.running == "revoke"
          ? adminText("settings.members.invitationDetails.cancelling")
          : adminText("settings.members.invitationDetails.cancel"),
        destructive: true, loading: action.running == "revoke", disabled: action.busy
      ) { cancelling = true }
      .nessieConfirm(
        adminText("settings.members.invitationDetails.cancelTitle"), isPresented: $cancelling,
        message: adminText(
          "settings.members.invitationDetails.cancelBody",
          ["name": name, "team": teamName.isEmpty ? adminText("settings.team.team") : teamName])
          + " " + adminText("settings.members.invitationDetails.inviteAgain"),
        confirmTitle: adminText("settings.members.invitationDetails.cancel"),
        cancelTitle: adminText("settings.members.invitationDetails.keep")
      ) { act("revoke") }
    }
  }

  private func act(_ verb: String) {
    let id = orgQuery(invitation["inviteId"].text)
    let failure = adminText("settings.members.invitationDetails.updateFailed")
    let teamID = invitation["team"]["id"].text
    action.run(verb, message: { session.errorMessage($0, fallback: failure) }) {
      if whole {
        guard !teamID.isEmpty else {
          throw ChatFailure(message: adminText("settings.members.invitationDetails.teamUnknown"))
        }
        try await session.post(
          "/api/v1/identity/organization/member-invitations/\(id)/\(verb)", ["teamId": teamID])
      } else {
        try await session.post(
          "/api/v1/identity/team/invitations/\(id)/\(verb)" + (team.map { "?team=" + orgQuery($0.id) } ?? ""))
      }
      done(
        verb == "resend"
          ? adminText("settings.members.feedback.invitationResentBody", ["who": recipient])
          : adminText("settings.members.feedback.invitationCancelledBody", ["who": recipient]))
    }
  }
}
