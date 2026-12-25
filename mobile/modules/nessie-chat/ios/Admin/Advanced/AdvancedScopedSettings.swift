import SwiftUI

/// One setting as an organisation or a team sees it: its value, where it was set and who may change it.
struct AdvancedSetting {
  let raw: ChatValue
  var value: ChatValue { raw["value"] }
  var canEdit: Bool { raw["canEdit"].yes }
  var lockedHere: Bool { raw["lockedHere"].yes }
  var lockedAtScope: String { raw["lockedAtScope"].text }
  var setAtScope: String { raw["setAtScope"].text }
}

extension AdminSession {
  func advancedSetting(_ key: String, scope: String, team: String? = nil) async throws -> AdvancedSetting? {
    let path = advancedPath(
      "/api/v1/workflows/settings/scoped", [("keys", key), ("scope", scope), ("teamId", team)])
    let found = try await get(path)["settings"].items.first { $0["key"].text == key }
    return found.map(AdvancedSetting.init)
  }

  func writeAdvancedSetting(
    _ key: String, scope: String, team: String? = nil, value: Any?, locked: Bool
  ) async throws {
    var body: [String: Any] = ["scope": scope, "locked": locked, "teamId": advancedOrNull(team)]
    if let value { body["value"] = value }
    try await put("/api/v1/workflows/settings/scoped/" + advancedSegment(key), body)
  }

  /// The one answer on who administers the organisation: allowed, forbidden or unavailable.
  func advancedAdministration() async throws -> String {
    try await get("/api/v1/identity/organizations/current")["administration"]["status"].text
  }

  /// Up to three owners or admins to ask, by the names people know them by.
  func advancedAdministrators() async -> [String] {
    guard let people = try? await get("/api/v1/identity/users") else { return [] }
    let names = people.items.compactMap { person -> String? in
      guard person.id != viewer.userID, person["deactivatedAt"].text.isEmpty,
            ["owner", "admin"].contains(person["role"].text) else { return nil }
      return person["displayName"].text.advancedTrimmed.advancedFilled ?? person["email"].text.advancedFilled
    }
    return Array(names.prefix(3))
  }
}

func advancedAsk(_ names: [String]) -> String {
  names.isEmpty
    ? adminText("settings.adminContact.askAnyone")
    : adminText("settings.adminContact.askNamed", ["names": AdvancedCopy.list(names, or: true)])
}
