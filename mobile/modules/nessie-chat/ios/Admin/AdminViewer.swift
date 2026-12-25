import Foundation

/// Viewer identity and permissions loaded from `/api/auth/me` for the current team grant.
struct AdminViewer: Equatable {
  let raw: ChatValue
  var userID: String { raw["user"]["id"].text }
  var displayName: String { raw["user"]["displayName"].text }
  var email: String { raw["user"]["email"].text }
  var superAdmin: Bool { raw["user"]["superAdmin"].yes }
  var safeguardingReviewer: Bool { superAdmin && raw["user"]["safeguardingReviewer"].yes }
  var roleIds: [String] { raw["user"]["roleIds"].items.map(\.text) }
  var isOwner: Bool { roleIds.contains("owner") }
  var isAdmin: Bool { roleIds.contains("admin") }
  var isOwnerOrAdmin: Bool { isOwner || isAdmin }
  var standing: String { raw["context"]["standing"].text }
  var isGuest: Bool { standing == "guest" }
  var teamID: String { raw["context"]["teamId"].text }
  var teamName: String { AdminPlace(raw).team }
  var organizationID: String { raw["context"]["organizationId"].text }
  var organizationName: String { AdminPlace(raw).organization }
  var teamInterface: String { raw["context"]["teamInterface"].text }
  var providerType: String { raw["auth"]["providerType"].text }
  var isUOA: Bool { providerType == "uoa" }
  var authProviderID: String { raw["auth"]["providerId"].text }
  var allowedSections: [String] { raw["context"]["allowedSections"].items.map(\.text) }
  var writesToClients: Bool { allowedSections.isEmpty || allowedSections.contains("comms") }
}

/// The names of the team and organisation this session is on: UOA's directory entry, else the membership row
/// (`activeTeam` in `admin/src/lib/teams.ts`). The session's own `context` carries ids only.
private struct AdminPlace {
  var team = ""
  var organization = ""

  init(_ me: ChatValue) {
    let teamID = me["context"]["teamId"].text
    let memberships = me["memberships"].items
    let directory = me["uoaTeams"].items
    let entry = directory.first { $0["active"].yes }
      ?? directory.first { $0["teamId"].text == teamID || $0["avatarTeamId"].text == teamID }
    team = entry?["label"].text ?? ""
    organization = entry?["orgName"].text ?? ""
    if team.isEmpty {
      let rows = memberships.flatMap { $0["projects"].items }.flatMap { $0["teams"].items }
      team = rows.first { $0["teamId"].text == teamID }?["teamName"].text ?? ""
    }
    if organization.isEmpty {
      let id = me["context"]["organizationId"].text
      organization = memberships.first { $0["organizationId"].text == id }?["organizationName"].text ?? ""
    }
  }
}
