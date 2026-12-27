import Foundation

/// Decoded `/api/auth/me` payload used across session, navigation, menus, and services.
public struct MeResponse: Equatable, Sendable {
  public let raw: JSONValue

  public init(raw: JSONValue) { self.raw = raw }

  public var userID: String { raw["user"]["id"].text }
  public var displayName: String? {
    let text = raw["user"]["displayName"].text
    return text.isEmpty ? nil : text
  }
  public var email: String { raw["user"]["email"].text }
  public var avatarURL: String? {
    let text = raw["user"]["avatarUrl"].text
    return text.isEmpty ? nil : text
  }
  public var roleIds: [String] { raw["user"]["roleIds"].arrayValue.compactMap(\.stringValue) }
  public var superAdmin: Bool { raw["user"]["superAdmin"].yes }
  public var safeguardingReviewer: Bool { raw["user"]["safeguardingReviewer"].yes }
  public var label: String { displayName ?? email }

  public var preferences: JSONValue { raw["user"]["preferences"] }
  public var themeChoice: String? { preferences["theme"].stringValue }
  public var focusModeEnabled: Bool { preferences["focusModeEnabled"].yes }
  public var fontScale: String { preferences["fontScale"].stringValue ?? "medium" }
  public var preferredLanguage: String? { preferences["language"].stringValue }

  public func navigationSectionOrder(teamID: String) -> [String] {
    preferences["navigationSections"][teamID].arrayValue.compactMap(\.stringValue)
  }

  public var organizationID: String { raw["context"]["organizationId"].text }
  public var teamID: String { raw["context"]["teamId"].text }
  public var projectID: String { raw["context"]["projectId"].text }
  public var standing: String { raw["context"]["standing"].text }
  public var teamInterface: String { raw["context"]["teamInterface"].text == "family" ? "family" : "work" }
  public var supervised: Bool { raw["context"]["supervised"].yes }
  public var ageBand: String? { raw["context"]["ageBand"].stringValue }
  public var allowedSections: [String]? {
    let value = raw["context"]["allowedSections"]
    guard case .array(let items) = value else { return nil }
    return items.compactMap(\.stringValue)
  }

  public var providerType: String { raw["auth"]["providerType"].text }
  public var providerID: String { raw["auth"]["providerId"].text }
  public var uoaSubject: String? {
    let text = raw["auth"]["uoaSubject"].text
    return text.isEmpty ? nil : text
  }
  public var isAdminOrOwner: Bool { roleIds.contains("admin") || roleIds.contains("owner") }

  public var memberships: [JSONValue] { raw["memberships"].arrayValue }
  public var uoaTeams: [JSONValue] { raw["uoaTeams"].arrayValue }
  public var pendingInvitations: [JSONValue] { raw["pendingInvitations"].arrayValue }

  public func withUpdatedPreferences(_ patch: [String: JSONValue]) -> MeResponse {
    var root = raw.objectValue
    var user = root["user"]?.objectValue ?? [:]
    var prefs = user["preferences"]?.objectValue ?? [:]
    for (key, value) in patch { prefs[key] = value }
    user["preferences"] = .object(prefs)
    root["user"] = .object(user)
    return MeResponse(raw: .object(root))
  }
}

public struct SignedInSession: Equatable, Sendable {
  public let slot: String
  public let token: String
  public let generation: String
  public var me: MeResponse
  public let firstSignIn: Bool?

  public var scope: NavigationScope {
    NavigationScope(userId: me.userID, organizationId: me.organizationID, teamId: me.teamID)
  }
}

public struct SignedInAccount: Equatable, Sendable {
  public let slot: String
  public let raw: JSONValue

  public var userID: String { raw["user"]["id"].text }
  public var displayName: String? {
    let text = raw["user"]["displayName"].text
    return text.isEmpty ? nil : text
  }
  public var email: String { raw["user"]["email"].text }
  public var avatarURL: String? {
    let text = raw["user"]["avatarUrl"].text
    return text.isEmpty ? nil : text
  }
  public var me: MeResponse { MeResponse(raw: raw) }
}

public enum TeamChoice: Equatable, Sendable {
  case local(organizationID: String, projectID: String, teamID: String)
  case uoa(organizationID: String, teamID: String)

  public var organizationID: String {
    switch self {
    case .local(let org, _, _), .uoa(let org, _): return org
    }
  }
  public var teamID: String {
    switch self {
    case .local(_, _, let team), .uoa(_, let team): return team
    }
  }
}

public struct ReachableTeam: Equatable, Sendable {
  public let id: String
  public let label: String?
  public let image: String?
  public let organization: String?
  public let organizationWide: Bool
  public let active: Bool
  public let choice: TeamChoice
}

public enum SessionOutcome: Equatable, Sendable {
  case signedIn(SignedInSession)
  case signedOut(code: String?)
  case reauthorise(code: String, organizationID: String?, teamID: String?)
  case refused(code: String)
  case unavailable(status: Int?, retryAfterSeconds: Int?)

  public static func parse(_ json: String) -> SessionOutcome {
    let value = JSONValue.decode(json)
    switch value["kind"].text {
    case "signed-in":
      let session = value["session"]
      let slot = session["slot"].stringValue ?? "original"
      let token = session["token"].text
      let generation = session["generation"].text
      let me = MeResponse(raw: session["me"])
      let first = session["firstSignIn"].boolValue
      guard !token.isEmpty, !generation.isEmpty, !me.userID.isEmpty else {
        return .unavailable(status: nil, retryAfterSeconds: nil)
      }
      return .signedIn(SignedInSession(slot: slot, token: token, generation: generation, me: me, firstSignIn: first))
    case "signed-out":
      return .signedOut(code: value["code"].stringValue)
    case "reauthorise":
      return .reauthorise(
        code: value["code"].text,
        organizationID: value["organizationId"].stringValue,
        teamID: value["teamId"].stringValue
      )
    case "refused":
      return .refused(code: value["code"].text)
    default:
      let status = value["status"].isNull ? nil : value["status"].intValue
      let retry = value["retryAfterSeconds"].isNull ? nil : value["retryAfterSeconds"].intValue
      return .unavailable(status: status, retryAfterSeconds: retry)
    }
  }
}

public enum SessionState: Equatable, Sendable {
  case restoring
  case signedOut(code: String?)
  case reauthorise(code: String, organizationID: String?, teamID: String?)
  case refused(code: String)
  case unavailable(status: Int?, retryAt: Date)
  case signedIn(SignedInSession)

  public var session: SignedInSession? {
    if case .signedIn(let value) = self { return value }
    return nil
  }

  public var generation: String? { session?.generation }
}

public enum TeamDirectory {
  public static func reachableTeams(from me: MeResponse, scope: String) -> [ReachableTeam] {
    if me.providerType == "uoa" {
      var orgNames: [String: String] = [:]
      for row in me.memberships {
        let orgID = row["organizationId"].text
        let name = row["organizationName"].text
        if !orgID.isEmpty && !name.isEmpty { orgNames[orgID] = name }
      }
      return me.uoaTeams.compactMap { team -> ReachableTeam? in
        let iface = team["interface"].text == "family" ? "family" : "work"
        guard iface == scope else { return nil }
        let orgID = team["organizationId"].text
        let teamID = team["teamId"].text
        let id = team["avatarTeamId"].stringValue ?? teamID
        return ReachableTeam(
          id: id,
          label: team["label"].stringValue,
          image: team["avatarImageUrl"].stringValue,
          organization: team["orgName"].stringValue ?? orgNames[orgID],
          organizationWide: false,
          active: team["active"].yes,
          choice: .uoa(organizationID: orgID, teamID: teamID)
        )
      }
    }
    var seen: Set<String> = []
    var result: [ReachableTeam] = []
    for org in me.memberships {
      let orgID = org["organizationId"].text
      let orgName = org["organizationName"].stringValue
      for project in org["projects"].arrayValue {
        let projectID = project["projectId"].text
        let projectName = project["projectName"].stringValue
        for team in project["teams"].arrayValue {
          let teamID = team["teamId"].text
          let iface = team["interface"].text == "family" ? "family" : "work"
          guard !teamID.isEmpty, !seen.contains(teamID), iface == scope else { continue }
          seen.insert(teamID)
          result.append(ReachableTeam(
            id: teamID,
            label: team["teamName"].stringValue ?? projectName,
            image: nil,
            organization: orgName,
            organizationWide: team["organizationWide"].yes,
            active: teamID == me.teamID,
            choice: .local(organizationID: orgID, projectID: projectID, teamID: teamID)
          ))
        }
      }
    }
    return result
  }

  public static func activeTeam(from me: MeResponse, scope: String) -> ReachableTeam? {
    reachableTeams(from: me, scope: scope).first(where: \.active)
  }

  public static func heldTeams(from me: MeResponse) -> [[String: String]] {
    let currentUoa: Set<String>? = me.providerType == "uoa" && !me.uoaTeams.isEmpty
      ? Set(me.uoaTeams.compactMap { $0["avatarTeamId"].stringValue })
      : nil
    var held: [String: String] = [:]
    if !me.teamID.isEmpty { held[me.teamID] = me.organizationID }
    for org in me.memberships {
      let orgID = org["organizationId"].text
      for project in org["projects"].arrayValue {
        for team in project["teams"].arrayValue {
          let teamID = team["teamId"].text
          guard !teamID.isEmpty else { continue }
          if currentUoa == nil || currentUoa?.contains(teamID) == true {
            held[teamID] = orgID
          }
        }
      }
    }
    return held.map { ["organizationId": $0.value, "teamId": $0.key] }
  }

  public static func grantTeamsJSON(from me: MeResponse, scope: String, unnamed: String) -> String {
    let list: [[String: String]] = reachableTeams(from: me, scope: scope).map { team in
      var item: [String: String] = ["id": team.id, "label": team.label ?? unnamed]
      if let image = team.image, !image.isEmpty { item["image"] = image }
      return item
    }
    guard let data = try? JSONSerialization.data(withJSONObject: list),
          let text = String(data: data, encoding: .utf8)
    else { return "[]" }
    return text
  }
}
