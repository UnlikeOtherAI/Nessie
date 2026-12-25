import NessieUI
import SwiftUI

/// One team: its name, address, picture and calls; what it sets over the organisation; its phone numbers.
struct OrgTeam: View {
  let session: AdminSession
  let teamID: String
  @State private var tab: String

  init(session: AdminSession, teamID: String) {
    self.session = session
    self.teamID = teamID
    let asked = session.query["tab"] ?? ""
    let manages = session.viewer.isOwnerOrAdmin
    _tab = State(
      initialValue: !manages ? "phoneNumbers" : ["overrides", "phoneNumbers"].contains(asked) ? asked : "general")
  }

  private var manages: Bool { session.viewer.isOwnerOrAdmin }
  private var current: Bool { session.viewer.teamID == teamID }

  var body: some View {
    OrgScreen(session: session, title: adminText("operations.adminPages.team")) {
      if !manages && !current {
        NessieEmptyState(adminText("operations.adminPages.teamsRefusal"), icon: .lock)
      } else {
        OrgLoaded(
          session: session, path: "/api/v1/identity/teams",
          failure: adminText("operations.adminPages.teamsLoadFailed")
        ) { answer, reload in
          if let team = answer["data"].items.first(where: { $0.id == teamID }) {
            NessiePageHeader(team["name"].text)
            content(team, reload: reload)
          } else {
            NessieEmptyState(adminText("operations.adminPages.teamUnavailable"), icon: .team)
          }
        }
      }
    }
  }

  @ViewBuilder private func content(_ team: ChatValue, reload: @escaping () -> Void) -> some View {
    if manages {
      NessieTabStrip(
        selection: $tab,
        tabs: [
          NessieTab("general", adminText("operations.adminPages.general")),
          NessieTab("overrides", adminText("operations.adminPages.overrides")),
          NessieTab("phoneNumbers", adminText("sms.phoneNumbers")),
        ])
    }
    switch tab {
    case "general":
      OrgTeamGeneral(session: session, team: team, reload: reload)
    case "overrides":
      if current {
        OrgTeamOverrides(session: session, team: team)
      } else {
        elsewhere(adminText("settings.team.overrides.switchTeam", ["team": team["name"].text]))
      }
    default:
      if current {
        OrgTeamNumbers(session: session, teamID: teamID)
      } else {
        elsewhere(adminText("sms.selectTeamFirst"))
      }
    }
  }

  private func elsewhere(_ message: String) -> some View {
    NessieNotice(message) {
      NessieButton(adminText("shell.teams.switch"), size: .compact) { session.switchTeam(teamID) }
    }
    .nessiePageMargin()
  }
}

/// The numbers the organisation gave this team, and who answers each.
private struct OrgTeamNumbers: View {
  let session: AdminSession
  let teamID: String

  var body: some View {
    OrgPhonesConfigured(session: session, team: true) {
      OrgLoaded(
        session: session, path: OrgPhones.base + "teams/" + adminSegment(teamID), failure: adminText("sms.loadFailed")
      ) { answer, _ in
        let numbers = answer["data"]["numbers"].items.filter { $0["teamId"].text == teamID }
        if numbers.isEmpty {
          NessieEmptyState(adminText("sms.noTeamNumbers"), icon: .phone)
        } else {
          NessieSection(footer: adminText("sms.teamAssignmentExplanation")) {
            ForEach(numbers, id: \.id) { number in
              OrgNumberRow(number: number, destination: OrgPhones.destination(number)) {
                session.open("/admin/teams/\(adminSegment(teamID))/phone-numbers/\(adminSegment(number.id))")
              }
            }
          }
        }
      }
    }
  }
}

/// What this team sets over the organisation, read and not edited: each row opens the page that owns the setting.
struct OrgTeamOverrides: View {
  let session: AdminSession
  let team: ChatValue

  var body: some View {
    Text(adminText("settings.team.overrides.description")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    OrgLoaded(session: session, path: "/api/v1/identity/organizations/current") { answer, _ in
      let administration = answer["data"]["administration"]["status"].text
      models(administration)
      agents
      connections
      documents(administration)
      keys
    }
  }

  private var manages: Bool { session.viewer.isOwnerOrAdmin }

  private func settings(_ keys: [String]) -> String {
    OrgSettings.path(keys, scope: "team", team: team.id)
  }

  private func models(_ administration: String) -> some View {
    NessieSection(adminText("settings.team.overrides.modelsGroup")) {
      if manages {
        OrgSettingRow(
          session: session, title: adminText("settings.team.overrides.residencyTitle"), href: "/admin/models",
          path: "/api/v1/inference/residency?scope=team&teamId=" + orgQuery(team.id), value: { residency($0) })
      } else {
        OrgSettingRow.refused(
          adminText("settings.team.overrides.residencyTitle"), adminText("settings.team.overrides.ownerModels"))
      }
      if manages && administration == "allowed" {
        OrgSettingRow(
          session: session, title: adminText("settings.team.overrides.localComputersTitle"), href: "/admin/models",
          path: settings(["inference.localAgents.enabled"]), key: "inference.localAgents.enabled"
        ) {
          $0["value"].yes
            ? adminText("settings.team.overrides.localComputersAllowed")
            : adminText("settings.team.overrides.localComputersDisabled")
        }
      } else {
        OrgSettingRow.refused(
          adminText("settings.team.overrides.localComputersTitle"),
          !manages
            ? adminText("settings.team.overrides.ownerModels")
            : administration == "unavailable"
              ? adminText("settings.team.overrides.accessCheckFailed")
              : adminText("settings.team.overrides.onlyOrgAdminPolicy"))
      }
    }
  }

  private func residency(_ answer: ChatValue) -> String {
    let own = answer["team"]
    guard own != .null else {
      let held = answer["organisation"]["value"].text
      let residency = held.isEmpty ? "global" : held
      return adminText("modelTiers.residency.\(residency).name")
    }
    let effective = own["effective"].text
    let name = ["residency": adminText("modelTiers.residency.\(effective).name")]
    switch own["source"].text {
    case "organisation_required": return adminText("settings.team.overrides.residency.required", name)
    case "team": return adminText("settings.team.overrides.residency.chosen", name)
    default: return adminText("settings.team.overrides.residency.follows", name)
    }
  }

  private var agents: some View {
    NessieSection(adminText("settings.team.overrides.agentsGroup")) {
      OrgSettingRow(
        session: session, title: adminText("settings.team.overrides.portraitTitle"),
        href: "/admin/personal/appearance?tab=portraits", path: settings(["agentAvatar.style"]),
        key: "agentAvatar.style"
      ) {
        let chosen = $0["value"]["preset"].text
        let preset = chosen.isEmpty ? "friendly-professionals" : chosen
        if preset == "custom" {
          return adminText(
            "settings.team.overrides.portraitCustom", ["description": $0["value"]["custom"].text])
        }
        return adminText("settings.portraits.styles.\(preset).name")
      }
      if manages {
        OrgSettingRow(
          session: session, title: adminText("settings.team.overrides.timeZoneTitle"), href: "/admin/organisation",
          path: settings(["clock.timeZone"]), key: "clock.timeZone"
        ) {
          let zone = $0["value"]["timeZone"].text
          return OrgFormat.timeZone(zone.isEmpty ? "UTC" : zone)
        }
      } else {
        OrgSettingRow.refused(
          adminText("settings.team.overrides.timeZoneTitle"), adminText("settings.team.overrides.ownerTimeZone"))
      }
    }
  }

  private var connections: some View {
    let href = manages ? "/admin/connections" : nil
    let browser = settings(["browser.connection", "browser.homepage"])
    return NessieSection(
      adminText("settings.team.overrides.connectionsGroup"),
      footer: manages ? nil : adminText("settings.team.overrides.adminsConnections")
    ) {
      OrgSettingRow(
        session: session, title: adminText("settings.team.overrides.mailboxesTitle"), href: href,
        path: "/api/v1/comms/mailbox-connections"
      ) { answer in
        let own = answer["connections"].items.filter {
          $0["scope"].text == "team" && $0["teamId"].text == team.id
        }
        return OrgWords.adminPlural("settings.team.overrides.mailboxesConnected", own.count)
      }
      OrgSettingRow(
        session: session, title: adminText("settings.team.overrides.browserTitle"), href: href, path: browser,
        key: "browser.connection"
      ) {
        switch $0["lockedAtScope"].text {
        case "organization": return adminText("settings.team.overrides.browserOrganization")
        case "team": return adminText("settings.team.overrides.browserTeam")
        default: return adminText("settings.team.overrides.browserFallback")
        }
      }
      OrgSettingRow(
        session: session, title: adminText("settings.team.overrides.homepageTitle"), href: href, path: browser,
        key: "browser.homepage"
      ) {
        let page = $0["value"].text
        if $0["setAtScope"].text.isEmpty {
          return adminText(
            "settings.team.overrides.homepageDefault",
            ["homepage": page.isEmpty ? "https://www.google.com" : page])
        }
        return page
      }
    }
  }

  private func documents(_ administration: String) -> some View {
    NessieSection(adminText("knowledgeContent.publicLinks.documents")) {
      if administration == "allowed" {
        OrgSettingRow(
          session: session, title: adminText("knowledgeContent.publicLinks.documentSharing"),
          href: "/admin/security?tab=document-sharing", path: settings(["documents.publicLinks"]),
          key: "documents.publicLinks"
        ) {
          $0["value"].text == "allowed"
            ? adminText("knowledgeContent.publicLinks.policyAllowed")
            : adminText("knowledgeContent.publicLinks.policyOff")
        }
      } else {
        OrgSettingRow.refused(
          adminText("knowledgeContent.publicLinks.documentSharing"),
          adminText("knowledgeContent.publicLinks.adminOnly"))
      }
    }
  }

  private var keys: some View {
    NessieSection(adminText("settings.team.overrides.keysGroup")) {
      if manages {
        OrgSettingRow(
          session: session, title: adminText("settings.team.overrides.keysTitle"), href: "/admin/keys",
          path: "/api/v1/workflows/secrets"
        ) { answer in
          let active = answer.items.filter { $0["status"].text == "active" }
          let own = active.filter { $0["scopeType"].text == "team" && $0["scopeId"].text == team.id }.count
          let locked = active.filter { $0["scopeType"].text == "organization" && $0["locked"].yes }.count
          let held = OrgWords.adminPlural("settings.team.overrides.ownKeys", own)
          return locked == 0
            ? held : held + " · " + OrgWords.adminPlural("settings.team.overrides.lockedKeys", locked)
        }
      } else {
        OrgSettingRow.refused(
          adminText("settings.team.overrides.keysTitle"), adminText("settings.team.overrides.ownerKeys"))
      }
    }
  }
}

/// One setting as it stands for this team, with where it comes from and who locked it.
struct OrgSettingRow: View {
  let session: AdminSession
  let title: String
  var href: String?
  let path: String
  /// Names one of the scoped settings in the answer; nil reads the answer itself.
  var key: String?
  let value: (ChatValue) -> String
  @State private var shown: String?

  var body: some View {
    NessieListRow(
      title, subtitle: shown ?? adminText("common.loading"), accessory: href == nil ? .none : .chevron,
      subtitleLines: 4, action: href.map { href in { session.open(href) } }
    )
    .task(id: path) {
      do {
        let answer = try await session.get(path)
        guard let key else {
          shown = value(answer)
          return
        }
        let setting = answer["settings"].items.first { $0["key"].text == key } ?? .null
        shown = ([value(setting)] + Self.origin(setting)).joined(separator: " · ")
      } catch is CancellationError {
        return
      } catch {
        shown = adminText("settings.team.overrides.loadFailed")
      }
    }
  }

  static func refused(_ title: String, _ reason: String) -> some View {
    NessieListRow(title, subtitle: reason, leading: .icon(.lock), subtitleLines: 4)
  }

  private static func origin(_ setting: ChatValue) -> [String] {
    var words: [String] = []
    if setting["setAtScope"].text == "organization" { words.append(adminText("orgNative.setByOrganisation")) }
    if setting["setAtScope"].text == "team" { words.append(adminText("orgNative.setByTeam")) }
    if setting["lockedAtScope"].text == "organization" { words.append(adminText("orgNative.lockedByOrganisation")) }
    if setting["lockedAtScope"].text == "team" { words.append(adminText("orgNative.lockedByTeam")) }
    return words
  }
}
