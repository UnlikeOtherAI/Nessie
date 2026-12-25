import NessieUI
import SwiftUI

/// Project settings › People: the roster, adding and removing, and inviting a guest to this project.
struct ProjectSettingsPeople: View {
  @ObservedObject var writer: ProjectWriter
  let canModify: Bool
  let ssoManaged: Bool

  @State private var phase: NessieLoadPhase<Roster> = .loading
  @State private var search = ""
  @State private var removing: ChatValue?
  @State private var inviting = false

  private struct Roster {
    let members: [ChatValue]
    let users: [ChatValue]
    let mayInvite: Bool
  }

  private var editable: Bool { canModify && !ssoManaged }

  var body: some View {
    NessieLoadState(phase, skeleton: .list, retry: { Task { await read() } }, content: { roster in content(roster) })
      .task(id: writer.revision) { await read() }
  }

  private func matches(_ values: ChatValue...) -> Bool {
    let needle = search.trimmingCharacters(in: .whitespaces)
    return needle.isEmpty || values.contains { $0.text.localizedCaseInsensitiveContains(needle) }
  }

  @ViewBuilder private func content(_ roster: Roster) -> some View {
    let inProject = Set(roster.members.map { $0["userId"].text })
    let members = roster.members.filter { matches($0["displayName"], $0["email"]) }
    let others = roster.users.filter { !inProject.contains($0.id) && matches($0["displayName"], $0["email"]) }
    NessieSearchField(text: $search, placeholder: projectsText("projectSettings.searchPeoplePlaceholder"))
      .nessiePageMargin()
    if ssoManaged {
      NessieNotice(projectsText("projectSettings.changeRefusal.membershipManaged"), tone: .info)
        .nessiePageMargin()
    }
    NessieSection(projectsCount("projectSettings.peopleDescription", roster.members.count)) {
      ForEach(members, id: \.self) { member in
        let name = member["displayName"].text.isEmpty ? member["email"].text : member["displayName"].text
        NessieListRow(
          name, subtitle: member["email"].text, leading: .avatar(NessieAvatar(name: name)),
          accessory: member["guest"].yes ? .pill(projectsText("members.guests.tab"), tone: .warning) : .none,
          action: editable ? { removing = member } : nil)
      }
      if members.isEmpty { NessieEmptyState(projectsText("projectSettings.peopleNoMatches"), icon: .contacts) }
    }
    .nessieConfirm(
      projectsText("membersDialog.remove"),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      message: removing.map { $0["displayName"].text }, confirmTitle: projectsText("membersDialog.remove"),
      cancelTitle: projectsText("common.cancel")
    ) {
      if let member = removing { Task { await remove(member["userId"].text) } }
    }
    if editable && !others.isEmpty {
      NessieSection(projectsText("projectSettings.addToThisProject")) {
        ForEach(others, id: \.id) { user in
          NessieListRow(
            user.label, subtitle: user["email"].text, meta: projectsText("common.add"),
            leading: .avatar(NessieAvatar(name: user.label))
          ) { Task { await add(user.id) } }
        }
      }
    }
    if roster.mayInvite && canModify {
      NessieSection(footer: projectsText("projectSettings.inviteGuestHelp")) {
        NessieListRow(projectsText("projectSettings.inviteGuest"), leading: .icon(.plus, tone: .accent)) {
          inviting = true
        }
      }
      .nessieSheet(projectsText("members.guests.invite"), isPresented: $inviting, size: .large) {
        ProjectGuestInvite(writer: writer) { inviting = false }
      }
    }
  }

  private func add(_ userID: String) async {
    await writer.change(projectsText("projectSettings.changeRefusal.generic"), refusal: projectChangeRefusal) {
      _ = try await writer.api.get(writer.path + "/members", "POST", ["userId": userID])
    }
  }

  private func remove(_ userID: String) async {
    await writer.change(projectsText("projectSettings.changeRefusal.generic"), refusal: projectChangeRefusal) {
      _ = try await writer.api.get(writer.path + "/members/" + ClientsLink.segment(userID), "DELETE")
    }
  }

  private func read() async {
    guard let members = await writer.read(writer.path + "/members"),
      let users = await writer.read("/api/v1/identity/users")
    else {
      if case .loading = phase { phase = .failed(projectsText("projectSettings.loadError")) }
      return
    }
    // Who may invite is the sign-in provider's answer; a team it cannot say for offers no invitation.
    let team = await writer.read("/api/v1/identity/team/members")
    phase = .loaded(Roster(
      members: members.items, users: users.items, mayInvite: team?["permissions"]["addMember"].yes ?? false))
  }
}

/// A guest sees only the projects chosen here; this one is chosen already.
private struct ProjectGuestInvite: View {
  @ObservedObject var writer: ProjectWriter
  let close: () -> Void

  @State private var email = ""
  @State private var name = ""
  @State private var shareable: [ChatValue] = []
  @State private var chosen: Set<String> = []
  @State private var emailError: String?
  @State private var projectsError: String?
  @State private var failure: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(projectsText("members.guests.inviteHelp")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      if let failure { NessieNotice(failure, tone: .danger).nessiePageMargin() }
      NessieFormField(projectsText("members.invite.email"), isRequired: true, error: emailError) {
        NessieTextField(projectsText("members.invite.email"), text: $email, hasError: emailError != nil)
          .keyboardType(.emailAddress)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
      }
      .nessiePageMargin()
      NessieFormField(projectsText("members.invite.nameOptional")) {
        NessieTextField(projectsText("members.invite.nameOptional"), text: $name)
      }
      .nessiePageMargin()
      NessieSection(projectsText("members.guests.projects"), footer: projectsError) {
        ForEach(shareable, id: \.id) { project in
          NessieSwitchRow(
            project["name"].text,
            isOn: Binding(
              get: { chosen.contains(project.id) },
              set: { on in
                if on { chosen.insert(project.id) } else { chosen.remove(project.id) }
                projectsError = nil
              }))
        }
      }
      Text(projectsText("members.guests.seat")).nessieText(.footnote, .inkMuted).nessiePageMargin()
      NessieButton(
        projectsText("members.invite.send"), variant: .primary, fullWidth: true, isLoading: writer.busy
      ) { Task { await send() } }
        .nessiePageMargin()
    }
    .task {
      chosen = [writer.projectID]
      if let guests = await writer.read("/api/v1/identity/team/guests") {
        shareable = guests["shareableProjects"].items
      } else {
        failure = projectsText("members.guests.loadFailed")
      }
    }
  }

  private func send() async {
    let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
    emailError = address.isEmpty ? projectsText("members.invite.emailRequired")
      : address.contains("@") ? nil : projectsText("members.invite.emailInvalid")
    projectsError = chosen.isEmpty ? projectsText("members.guests.projectsRequired") : nil
    guard emailError == nil, projectsError == nil else { return }
    var body: [String: Any] = ["email": address, "projectIds": chosen.sorted()]
    let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if !typed.isEmpty { body["name"] = typed }
    // The server's sentence says why: a taken address, a full seat count, a payment that is due.
    let sent = await writer.change(
      projectsText("members.invite.teamFailure"), refusal: { $0.localizedDescription }
    ) {
      _ = try await writer.api.get("/api/v1/identity/team/guest-invitations", "POST", body)
    }
    if sent { close() }
  }
}
