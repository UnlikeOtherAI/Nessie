import NessieUI
import SwiftUI

/// People from outside the team, who work in chosen projects only.
struct OrgGuests: View {
  let session: AdminSession
  let team: OrgTeamRef
  let manages: Bool
  @StateObject private var action = OrgAction()
  @State private var changing: ChatValue?
  @State private var removing: ChatValue?

  var body: some View {
    let leaving = removing
    OrgLoaded(
      session: session, path: "/api/v1/identity/team/guests?team=" + orgQuery(team.id),
      failure: adminText("settings.members.guests.loadFailed")
    ) { answer, reload in
      let guests = answer["data"]["items"].items
      OrgProblem(action: action)
      if guests.isEmpty {
        NessieEmptyState(
          adminText("settings.members.guests.empty"), message: adminText("settings.members.guests.emptyHelp"),
          icon: .users)
      } else {
        NessieSection(footer: adminText("settings.members.guests.description")) {
          ForEach(guests, id: \.self) { guest in row(guest) }
        }
      }
      // The questions stand beside the list, which goes away as soon as the last guest does.
      Color.clear.frame(height: 0)
        .nessieSheet(
          adminText("settings.members.guests.changeProjectsFor", ["name": changing.map { OrgPerson.name($0) } ?? ""]),
          isPresented: .orgPresent($changing), size: .large
        ) {
          if let changing {
            OrgGuestProjects(
              session: session, team: team, guest: changing,
              shareable: answer["data"]["shareableProjects"].items,
              done: {
                self.changing = nil
                reload()
              })
          }
        }
        .nessieConfirm(
          adminText("settings.members.guests.removeTitle", ["name": removing.map { OrgPerson.name($0) } ?? ""]),
          isPresented: .orgPresent($removing), message: adminText("settings.members.guests.removeBody"),
          confirmTitle: adminText("settings.members.guests.remove"), cancelTitle: adminText("common.cancel")
        ) { if let leaving { remove(leaving, reload) } }
    }
  }

  private func row(_ guest: ChatValue) -> some View {
    let signedIn = !guest["userId"].text.isEmpty
    let place = signedIn
      ? guest["projects"].items.map { $0["name"].text }.joined(separator: ", ")
      : adminText("settings.members.guests.notSignedIn")
    let detail = [guest["email"].text, place].filter { !$0.isEmpty }.joined(separator: " · ")
    var items: [NessieMenuItem] = []
    if signedIn {
      items.append(
        NessieMenuItem(adminText("settings.members.guests.changeProjects"), icon: .pencil) { changing = guest })
    }
    items.append(
      NessieMenuItem(adminText("settings.members.guests.remove"), icon: .userMinus, destructive: true) {
        removing = guest
      })
    return HStack(spacing: 0) {
      OrgFaceRow(
        session: session, title: OrgPerson.name(guest), subtitle: detail, paths: OrgPerson.pictures(guest, team: true))
      if manages { NessieMoreButton(items: items).disabled(action.busy) }
    }
  }

  private func remove(_ guest: ChatValue, _ reload: @escaping () -> Void) {
    let path = "/api/v1/identity/team/guests/\(orgQuery(guest["uoaSub"].text))?team=" + orgQuery(team.id)
    let failure = adminText("settings.members.guests.removeFailed")
    action.run("remove", message: { session.errorMessage($0, fallback: failure) }) {
      try await session.delete(path)
      reload()
    }
  }
}

/// The projects a guest works in.
struct OrgProjectChoices: View {
  let projects: [ChatValue]
  @Binding var chosen: [String]
  var error: String?

  var body: some View {
    if projects.isEmpty {
      NessieEmptyState(adminText("settings.members.guests.noShareable"), icon: .folder)
    } else {
      NessieSection(
        adminText("settings.members.guests.projects"), footer: adminText("settings.members.guests.projectsHint")
      ) {
        ForEach(projects, id: \.self) { project in
          let isOn = chosen.contains(project.id)
          NessieChoiceRow(project["name"].text, kind: .multiple, isSelected: isOn) {
            chosen = isOn ? chosen.filter { $0 != project.id } : chosen + [project.id]
          }
        }
      }
    }
    if let error { OrgNote(error, tone: .danger) }
  }
}

private struct OrgGuestProjects: View {
  let session: AdminSession
  let team: OrgTeamRef
  let guest: ChatValue
  /// Every project the guest is in, and every one this person may share.
  let projects: [ChatValue]
  let done: () -> Void
  @StateObject private var action = OrgAction()
  @State private var chosen: [String]

  init(session: AdminSession, team: OrgTeamRef, guest: ChatValue, shareable: [ChatValue], done: @escaping () -> Void) {
    self.session = session
    self.team = team
    self.guest = guest
    let own = guest["projects"].items
    projects = shareable + own.filter { project in !shareable.contains { $0.id == project.id } }
    self.done = done
    _chosen = State(initialValue: own.map(\.id))
  }

  var body: some View {
    OrgProjectChoices(
      projects: projects, chosen: $chosen,
      error: chosen.isEmpty ? adminText("settings.members.guests.projectsRequired") : nil)
    OrgProblem(action: action)
    OrgButton(
      title: adminText("settings.members.guests.saveProjects"), primary: true, loading: action.busy,
      disabled: chosen.isEmpty
    ) {
      let path = "/api/v1/identity/team/guests/\(orgQuery(guest["userId"].text))/projects?team=" + orgQuery(team.id)
      let next = chosen
      action.run(message: { session.errorMessage($0) }) {
        try await session.put(path, ["projectIds": next])
        done()
      }
    }
  }
}

/// Invites somebody from outside the team to chosen projects.
struct OrgInviteGuest: View {
  let session: AdminSession
  let team: OrgTeamRef?
  let done: (String) -> Void
  @StateObject private var action = OrgAction()
  @State private var email = ""
  @State private var name = ""
  @State private var chosen: [String] = []
  @State private var invalid: String?
  @State private var unchosen = false

  private var teamQuery: String { team.map { "?team=" + orgQuery($0.id) } ?? "" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      OrgNote(adminText("settings.members.guests.inviteHelp"))
      OrgField(
        label: adminText("settings.members.invite.email"), text: $email, required: true,
        help: adminText("settings.members.guests.seat"), error: invalid
      )
      .keyboardType(.emailAddress)
      .textContentType(.emailAddress)
      OrgField(label: adminText("settings.members.invite.nameOptional"), text: $name, limit: 120)
      OrgLoaded(
        session: session, path: "/api/v1/identity/team/guests" + teamQuery,
        failure: adminText("settings.members.guests.loadFailed")
      ) { answer, _ in
        OrgProjectChoices(
          projects: answer["data"]["shareableProjects"].items, chosen: $chosen,
          error: unchosen && chosen.isEmpty ? adminText("settings.members.guests.projectsRequired") : nil)
        OrgSeatProblem(session: session, action: action)
        OrgButton(
          title: adminText("settings.members.invite.send"), primary: true, loading: action.busy, run: send)
      }
    }
    .onChange(of: email) { _, _ in invalid = nil }
  }

  private func send() {
    let address = email.trimmingCharacters(in: .whitespacesAndNewlines)
    invalid = OrgInviteForm.problem(address)
    unchosen = chosen.isEmpty
    guard invalid == nil, !unchosen else { return }
    var body: [String: Any] = ["email": address, "projectIds": chosen]
    let given = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if !given.isEmpty { body["name"] = given }
    let sent = body
    action.run(message: { session.errorMessage($0) }) {
      try await session.post("/api/v1/identity/team/guest-invitations" + teamQuery, sent)
      done(adminText("settings.members.guests.sentBody", ["email": address]))
    }
  }
}
