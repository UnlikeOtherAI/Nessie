import NessieUI
import SwiftUI

/// Who the organisation is, the zone it works in, and its colours.
struct OrgOrganisation: View {
  let session: AdminSession
  @State private var tab: String

  init(session: AdminSession) {
    self.session = session
    _tab = State(initialValue: session.query["tab"] == "appearance" ? "appearance" : "profile")
  }

  var body: some View {
    OrgScreen(session: session, title: adminText("settings.organization.organisation")) {
      OrgGate(session: session) { organization, reload in
        NessieTabStrip(
          selection: $tab,
          tabs: [
            NessieTab("profile", adminText("settings.profile.title")),
            NessieTab("appearance", adminText("settings.appearance.title")),
          ])
        if tab == "profile" {
          OrgProfile(session: session, organization: organization, reload: reload)
        } else {
          OrgColours(session: session, organization: organization)
        }
      }
    }
  }
}

private struct OrgProfile: View {
  let session: AdminSession
  let organization: ChatValue
  let reload: () -> Void

  var body: some View {
    let managed = organization["nameManagedExternally"].yes
    OrgName(session: session, organization: organization, reload: reload)
    OrgLogo(session: session, organization: organization, reload: reload)
    NessieSection(
      adminText("settings.organization.timeZone.title"),
      footer: adminText("settings.organization.timeZone.description")
    ) {
      OrgZoneRow(session: session, scope: "organization")
      if !session.viewer.teamID.isEmpty { OrgZoneRow(session: session, scope: "team") }
    }
    if managed || session.viewer.isOwnerOrAdmin {
      NessieSection {
        if managed {
          NessieListRow(
            adminText("settings.enterprise.domain"), leading: .icon(.globe), accessory: .chevron
          ) { session.open("/admin/enterprise") }
        }
        if session.viewer.isOwnerOrAdmin {
          NessieListRow(
            adminText("settings.sso.title"), subtitle: adminText("settings.sso.doorway"), leading: .icon(.key),
            accessory: .chevron, subtitleLines: 3
          ) { session.open("/admin/security?tab=sso") }
        }
      }
    }
  }
}

/// The name saves when it is left or on Return, once per change: a managed name is written to UnlikeOtherAI.
private struct OrgName: View {
  let session: AdminSession
  let organization: ChatValue
  let reload: () -> Void
  @StateObject private var action = OrgAction()
  @State private var name = ""

  var body: some View {
    NessieSection(
      footer: organization["nameManagedExternally"].yes
        ? adminText("settings.organization.managedNameHelp") : nil
    ) {
      NessieInlineField(adminText("settings.organization.organisationName"), text: $name) { focused in
        if !focused { commit() }
      }
      .onSubmit(commit)
      .disabled(action.busy)
    }
    .onAppear { name = organization["name"].text }
    OrgSaved(action: action)
  }

  private func commit() {
    let next = name.trimmingCharacters(in: .whitespacesAndNewlines)
    let current = organization["name"].text
    // An organisation always has a name: an emptied field goes back to the one it has.
    guard !next.isEmpty, next != current else {
      if next.isEmpty { name = current }
      return
    }
    name = next
    action.run(message: { session.errorMessage($0, fallback: adminText("settings.organization.nameSaveFailed")) }) {
      try await session.patch("/api/v1/identity/organizations/current", ["name": next])
      reload()
    }
  }
}

private struct OrgLogo: View {
  let session: AdminSession
  let organization: ChatValue
  let reload: () -> Void
  @StateObject private var action = OrgAction()
  @State private var picking = false
  @State private var removing = false
  @State private var notice: String?

  private var attachment: String { organization["logoAttachmentId"].text }
  private var editable: Bool { ["owner", "admin"].contains(organization["role"].text) }

  var body: some View {
    NessieSection(
      footer: editable
        ? adminText("settings.organization.logoFileHint") : adminText("settings.organization.logoPermission")
    ) {
      OrgFaceRow(
        session: session, title: adminText("settings.organization.companyLogo"),
        subtitle: adminText(
          "settings.organization.logoDescription", ["organization": organization["name"].text]),
        paths: attachment.isEmpty ? [] : ["/api/attachments/" + adminSegment(attachment)], shape: .tile)
      if editable {
        NessieListRow(
          attachment.isEmpty
            ? adminText("settings.organization.uploadLogo") : adminText("settings.organization.replaceLogo"),
          leading: .icon(.upload, tone: .accent)
        ) { if !action.busy { picking = true } }
        if !attachment.isEmpty {
          NessieListRow(
            adminText("settings.organization.removeLogo"), leading: .icon(.trash, tone: .danger), destructive: true
          ) { if !action.busy { removing = true } }
        }
      }
    }
    .orgPhoto(
      picking: $picking, name: organization["name"].text, title: adminText("settings.organization.editLogo"),
      use: adminText("settings.organization.saveLogo"), failure: adminText("settings.organization.logoSaveFailed"),
      save: { png in
        let file = try await session.api.upload(png, name: "logo.png", mime: "image/png")
        try await write(file.id)
      },
      saved: {
        notice = adminText("settings.organization.logoSaved")
        reload()
      }
    )
    .nessieConfirm(
      adminText("settings.organization.removeLogo"), isPresented: $removing,
      message: adminText("settings.organization.removeLogoConfirmation"),
      confirmTitle: adminText("settings.organization.removeLogo"), cancelTitle: adminText("common.cancel")
    ) {
      let failure = adminText("settings.organization.logoRemoveFailed")
      notice = nil
      action.run(message: { session.errorMessage($0, fallback: failure) }) {
        try await write(nil)
        notice = adminText("settings.organization.logoRemoved")
        reload()
      }
    }
    if let notice { OrgNote(notice, tone: .success) }
    OrgProblem(action: action)
  }

  private func write(_ id: String?) async throws {
    try await session.patch(
      "/api/v1/identity/organizations/current", ["logoAttachmentId": id.map { $0 as Any } ?? NSNull()])
  }
}

/// The default zone of the organisation or of this team, saved as it is picked.
struct OrgZoneRow: View {
  let session: AdminSession
  let scope: String
  @StateObject private var action = OrgAction()

  var body: some View {
    let team = scope == "team"
    let label = team
      ? adminText("settings.organization.timeZone.team", ["team": session.viewer.teamName])
      : adminText("settings.organization.timeZone.organisation")
    let empty = team
      ? adminText("settings.organization.timeZone.sameAsOrganisation")
      : adminText("settings.organization.timeZone.none")
    OrgLoaded(
      session: session, path: OrgSettings.path(["clock.timeZone"], scope: scope, team: session.viewer.teamID),
      failure: adminText("settings.organization.timeZone.saveFailed")
    ) { answer, reload in
      let setting = answer["data"]["settings"].items.first ?? .null
      let own = setting["setAtScope"].text == scope ? setting["value"]["timeZone"].text : ""
      let zones = OrgFormat.timeZones(own).map { NessieOption($0, OrgFormat.timeZone($0)) }
      OrgPickRow(
        label: label, value: own, options: [NessieOption("", empty)] + zones, busy: action.busy
      ) { zone in
        action.run(message: { _ in adminText("settings.organization.timeZone.saveFailed") }) {
          try await OrgSettings.write(
            session, "clock.timeZone", scope: scope, value: zone.isEmpty ? NSNull() : ["timeZone": zone])
          reload()
        }
      }
      OrgProblem(action: action)
    }
  }
}

/// Settings an organisation or a team keeps, and which level each answer came from.
enum OrgSettings {
  static func path(_ keys: [String], scope: String, team: String) -> String {
    let read = "/api/v1/workflows/settings/scoped?keys=" + orgQuery(keys.joined(separator: ",")) + "&scope=" + scope
    return scope == "team" ? read + "&teamId=" + orgQuery(team) : read
  }

  static func write(_ session: AdminSession, _ key: String, scope: String, value: Any) async throws {
    var body: [String: Any] = ["scope": scope, "locked": false, "value": value]
    if scope == "team" { body["teamId"] = session.viewer.teamID }
    try await session.put("/api/v1/workflows/settings/scoped/" + adminSegment(key), body)
  }
}
