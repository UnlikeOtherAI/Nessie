import NessieUI
import SwiftUI

/// A team's own identity and how it calls. UnlikeOtherAI stores the name, address and picture of a team it made.
struct OrgTeamGeneral: View {
  let session: AdminSession
  let team: ChatValue
  let reload: () -> Void
  @StateObject private var action = OrgAction()
  @State private var name = ""
  @State private var slug = ""
  @State private var domain = ""

  private var current: Bool { session.viewer.teamID == team.id }
  private var managed: Bool { team["externallyManaged"].yes }
  /// UnlikeOtherAI takes a rename only from inside the team.
  private var renamable: Bool { current || !managed }

  /// The labels of this team's web address. A family's are generated and never shown.
  private var address: ChatValue? {
    let entry = session.viewer.raw["uoaTeams"].items.first { $0["active"].yes } ?? .null
    let named = !entry["teamSlug"].text.isEmpty && !entry["orgSlug"].text.isEmpty
    return current && named && entry["interface"].text != "family" ? entry : nil
  }

  var body: some View {
    NessieSection(footer: help) {
      NessieInlineField(adminText("settings.team.teamName"), text: $name) { focused in
        if !focused { rename() }
      }
      .onSubmit(rename)
      .disabled(!renamable || action.busy)
    }
    .onAppear {
      name = team["name"].text
      slug = address?["teamSlug"].text ?? ""
    }
    .task { await readDomain() }
    if let address, !domain.isEmpty { place(address) }
    OrgSaved(action: action)
    OrgTeamCalls(session: session, team: team, reload: reload)
    if managed { OrgTeamPicture(session: session, team: team) }
    if team["organizationWide"].yes && !managed {
      NessieSection {
        NessieListRow(
          adminText("settings.members.local.people"), subtitle: adminText("settings.team.organizationWidePeople"),
          leading: .icon(.users), subtitleLines: 5)
      }
    } else if current {
      NessieSection {
        NessieListRow(
          adminText("settings.team.openPeople"), subtitle: adminText("settings.team.peopleDescription"),
          leading: .icon(.users), accessory: .chevron
        ) { session.open("/admin/people") }
      }
    }
    if current && session.viewer.isUOA { OrgArchiveTeam(session: session) }
  }

  private var help: String? {
    guard managed else { return nil }
    return renamable ? adminText("settings.team.renameHelp") : adminText("settings.team.renameInactiveHelp")
  }

  @ViewBuilder private func place(_ address: ChatValue) -> some View {
    let host = address["orgSlug"].text + "." + domain
    let held = address["teamSlug"].text
    let next = slug.trimmingCharacters(in: .whitespacesAndNewlines)
    OrgField(
      label: adminText("settings.team.address"), text: $slug,
      help: adminText("settings.team.addressHelp", ["slug": next.isEmpty ? "…" : next, "domain": host]),
      placeholder: adminText("settings.team.addressPlaceholder")
    )
    .disabled(!renamable || action.busy)
    if !next.isEmpty && next != held && renamable {
      OrgNote(
        adminText("settings.team.addressChange", ["current": held + "." + host, "next": next + "." + host]),
        tone: .warning)
      OrgButton(title: adminText("settings.team.changeAddress"), primary: true, disabled: action.busy) {
        write(["name": team["name"].text, "slug": next])
      }
    }
  }

  @MainActor private func readDomain() async {
    guard address != nil, let host = session.api.endpoint.host else { return }
    let answer = try? await session.get("/api/hosts/resolve?host=" + orgQuery(host))
    if let answer { domain = answer["teamHostBaseDomain"].text }
  }

  private func rename() {
    let next = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !next.isEmpty else {
      name = team["name"].text
      return
    }
    name = next
    if next != team["name"].text { write(["name": next]) }
  }

  private func write(_ change: [String: Any]) {
    action.run(message: { session.errorMessage($0, fallback: adminText("settings.team.saveFailed")) }) {
      let stored = try await session.patch("/api/v1/identity/teams/" + adminSegment(team.id), change)
      if !stored["name"].text.isEmpty { name = stored["name"].text }
      if change["slug"] != nil, !stored["slug"].text.isEmpty { slug = stored["slug"].text }
      // The team switcher labels its rows from the session.
      session.refreshSession()
      reload()
    }
  }
}

/// The service a call started in this team makes its link with.
private struct OrgTeamCalls: View {
  let session: AdminSession
  let team: ChatValue
  let reload: () -> Void
  @StateObject private var action = OrgAction()

  private static let providers = [
    ("google_meet", "Google Meet"), ("jitsi", "Jitsi"), ("microsoft_teams", "Microsoft Teams"),
  ]

  var body: some View {
    let available = Self.providers.filter { team["callProviderAvailability"][$0.0].yes }
    let missing = Self.providers.filter { !team["callProviderAvailability"][$0.0].yes }
    let chosen = Self.providers.first { $0.0 == team["callProvider"].text }?.1 ?? team["callProvider"].text
    let reasons = missing.map { adminText("settings.organization.providerUnavailable", ["provider": $0.1]) }
    NessieSection(
      adminText("settings.organization.calls"), footer: available.isEmpty ? nil : reasons.joined(separator: "\n")
    ) {
      if available.isEmpty {
        NessieListRow(adminText("settings.organization.noCallProviders"), leading: .icon(.phoneOff))
      } else {
        ForEach(available, id: \.0) { id, name in
          NessieChoiceRow(name, isSelected: id == team["callProvider"].text) {
            guard id != team["callProvider"].text else { return }
            let failure = adminText("settings.organization.providerSaveFailed")
            action.run(message: { session.errorMessage($0, fallback: failure) }) {
              try await session.patch(
                "/api/v1/identity/teams/\(adminSegment(team.id))/settings", ["callProvider": id])
              reload()
            }
          }
          .disabled(action.busy)
        }
      }
    }
    if !available.isEmpty {
      Text(adminText("settings.organization.callsCreateLink", ["provider": chosen]))
        .nessieText(.footnote, .inkMuted).nessiePageMargin()
    }
    OrgProblem(action: action)
  }
}

/// The picture UnlikeOtherAI holds for a team. It takes a change only from inside the team.
private struct OrgTeamPicture: View {
  let session: AdminSession
  let team: ChatValue
  @StateObject private var action = OrgAction()
  @State private var revision = 0
  @State private var picking = false
  @State private var removing = false
  @State private var notice: String?

  private static let path = "/api/v1/identity/team/avatar"
  private var current: Bool { session.viewer.teamID == team.id }
  private var editable: Bool { current && session.viewer.isOwnerOrAdmin }

  var body: some View {
    let read = current ? Self.path : "/api/v1/identity/teams/\(adminSegment(team.id))/avatar"
    NessieSection(footer: hint) {
      OrgFaceRow(
        session: session, title: adminText("settings.team.avatar"),
        subtitle: adminText("settings.team.avatarDescription", ["team": team["name"].text]),
        paths: [revision == 0 ? read : read + "?v=\(revision)"], shape: .tile)
      if editable {
        NessieListRow(adminText("settings.team.uploadImage"), leading: .icon(.upload, tone: .accent)) {
          if !action.busy { picking = true }
        }
        NessieListRow(
          adminText("settings.common.remove"), leading: .icon(.trash, tone: .danger), destructive: true
        ) { if !action.busy { removing = true } }
      }
    }
    .orgPhoto(
      picking: $picking, name: team["name"].text, title: adminText("settings.team.avatar"),
      use: adminText("settings.team.uploadImage"), failure: adminText("settings.team.avatarSaveFailed"),
      save: { png in
        _ = try await session.api.upload(png, name: "team.png", mime: "image/png", path: Self.path, method: "PUT")
      },
      saved: { changed(adminText("settings.team.avatarUpdated")) }
    )
    .nessieConfirm(
      adminText("settings.team.avatar"), isPresented: $removing, message: adminText("settings.team.avatarFileHint"),
      confirmTitle: adminText("settings.common.remove"), cancelTitle: adminText("common.cancel")
    ) {
      notice = nil
      let failure = adminText("settings.team.avatarRemoveFailed")
      action.run(message: { session.errorMessage($0, fallback: failure) }) {
        try await session.delete(Self.path)
        changed(adminText("settings.team.avatarRemoved"))
      }
    }
    if let notice { OrgNote(notice, tone: .success) }
    OrgProblem(action: action)
  }

  private var hint: String {
    if editable { return adminText("settings.team.avatarFileHint") }
    return current ? adminText("settings.team.avatarOwnerOnly") : adminText("settings.team.avatarActiveTeamOnly")
  }

  private func changed(_ message: String) {
    revision += 1
    notice = message
    session.teamPictureReplaced()
  }
}
