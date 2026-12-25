import SwiftUI

/// A team this person can work in, as `/api/auth/me` lists them.
struct AdvancedTeam {
  let id: String
  let organizationID: String
  let label: String
  let organizationName: String
  let nessieID: String
  let active: Bool

  static func all(_ viewer: AdminViewer) -> [AdvancedTeam] {
    var organizations = [String: String]()
    for membership in viewer.raw["memberships"].items {
      organizations[membership["organizationId"].text] = membership["organizationName"].text
    }
    if viewer.isUOA {
      return viewer.raw["uoaTeams"].items.map {
        let organization = $0["organizationId"].text
        return AdvancedTeam(
          id: $0["teamId"].text, organizationID: organization, label: $0["label"].text,
          organizationName: $0["orgName"].text.advancedFilled ?? organizations[organization] ?? "",
          nessieID: $0["avatarTeamId"].text, active: $0["active"].yes)
      }
    }
    var teams = [AdvancedTeam]()
    for membership in viewer.raw["memberships"].items {
      for project in membership["projects"].items {
        for team in project["teams"].items where !teams.contains(where: { $0.id == team["teamId"].text }) {
          teams.append(AdvancedTeam(
            id: team["teamId"].text, organizationID: membership["organizationId"].text,
            label: team["teamName"].text.advancedFilled ?? project["projectName"].text,
            organizationName: membership["organizationName"].text, nessieID: "",
            active: team["teamId"].text == viewer.teamID))
        }
      }
    }
    return teams
  }

  static func current(_ viewer: AdminViewer) -> AdvancedTeam? {
    all(viewer).first { $0.active || $0.id == viewer.teamID }
  }

  /// The team in use, by the name people know it by.
  static func currentName(_ viewer: AdminViewer) -> String {
    current(viewer)?.label ?? viewer.teamName.advancedFilled ?? viewer.teamID
  }

  /// How many of the person's teams a program does not reach.
  static func others(_ viewer: AdminViewer, connected: [String] = []) -> Int {
    let outside = all(viewer).filter { team in
      connected.isEmpty
        ? !team.active && team.id != viewer.teamID && team.nessieID != viewer.teamID
        : !connected.contains(team.id) && (team.nessieID.isEmpty || !connected.contains(team.nessieID))
    }
    return outside.count
  }
}

/// What a program may do, for how long, and in which words Nessie says so.
enum AdvancedProgramRules {
  static let base = "/api/v1/integrations/mcp/agent-access/"
  static let approvals = ["approvals_read", "approvals_write"]
  static let mail = ["mail_read", "mail_write", "mail_send"]
  static let scopes = [
    "boards_read", "boards_write", "documents_read", "documents_write", "clients_read", "clients_write",
    "clients_send", "mail_read", "mail_write", "mail_send", "channels_read", "channels_write", "website_tools",
    "coding_sessions_read", "coding_sessions_execute", "agents_read", "agents_write", "approvals_read",
    "approvals_write", "calendar_read", "calendar_write", "finance_read", "finance_write"
  ]

  static func label(_ scope: String) -> String {
    adminText("settings.pairedAgents.scopes." + scope + ".label")
  }

  static func detail(_ scope: String) -> String {
    adminText("settings.pairedAgents.scopes." + scope + ".detail")
  }

  static func held(_ program: ChatValue) -> [String] { program["scopes"].items.map(\.text) }

  /// The permissions of a program in one line. Changing something says reading it too.
  static func summary(_ held: [String]) -> String {
    let words = scopes.compactMap { scope -> String? in
      guard held.contains(scope) else { return nil }
      if approvals.contains(scope) { return label(scope) }
      let paired = ["boards", "documents", "clients", "channels", "agents", "calendar"]
      if scope.hasSuffix("_read") {
        let topic = String(scope.dropLast("_read".count))
        if paired.contains(topic), held.contains(topic + "_write") { return nil }
      }
      let parts = scope.split(separator: "_").map(String.init)
      let name = parts.enumerated().map { $0.offset == 0 ? $0.element : $0.element.capitalized }.joined()
      return adminText("settings.pairedAgents.scopeSummary." + name)
    }
    return words.isEmpty
      ? adminText("settings.pairedAgents.scopeSummary.none")
      : words.joined(separator: adminText("settings.pairedAgents.scopeSummary.separator"))
  }

  static func lifecycle(_ program: ChatValue) -> String {
    if !program["revokedAt"].text.isEmpty { return "revoked" }
    guard let end = chatDate(program["expiresAt"].text) else { return "active" }
    return end <= Date() ? "expired" : "active"
  }

  static func ends(_ program: ChatValue) -> String {
    let revoked = program["revokedAt"].text
    return revoked.isEmpty
      ? adminText("settings.pairedAgents.expires") + " " + AdvancedCopy.day(program["expiresAt"].text)
      : adminText("settings.pairedAgents.revoked") + " " + AdvancedCopy.day(revoked)
  }

  static func lastUsed(_ program: ChatValue) -> String {
    let raw = program["lastUsedAt"].text
    guard let date = chatDate(raw) else { return adminText("settings.pairedAgents.neverUsed") }
    let elapsed = Date().timeIntervalSince(date)
    if elapsed < 60 { return adminText("settings.pairedAgents.usedJustNow") }
    if elapsed < 30 * 86_400 {
      return adminText("settings.pairedAgents.usedRelative", ["time": AdvancedCopy.relative(date)])
    }
    return adminText("settings.pairedAgents.usedOn", ["date": AdvancedCopy.day(raw)])
  }

  static func mailbox(_ box: ChatValue) -> String {
    let source: String
    switch box["source"].text {
    case "gmail": source = adminText("settings.pairedAgents.mail.providers.gmail")
    case "microsoft": source = adminText("settings.pairedAgents.mail.providers.microsoft")
    default: source = adminText("settings.pairedAgents.mail.providers.mailbox")
    }
    let address = box["address"].text == box["label"].text ? "" : box["address"].text
    let owner = box["scope"].text == "personal"
      ? adminText("settings.pairedAgents.mail.personal") : adminText("settings.pairedAgents.mail.shared")
    return [source, address, owner].filter { !$0.isEmpty }.joined(separator: " · ")
  }
}
