import Foundation

/// The family's first run (`admin/src/family/setup/steps.ts`). Which steps a person gets depends
/// only on who they are in the family; which they have passed is their own setting.
struct FamilySetupState: Equatable {
  let userID: String
  let teamName: String
  let supervised: Bool
  /// The person who made the family: the organisation's owner.
  let madeTheFamily: Bool
  /// The steps passed, each `done` or `later`.
  var passed: [String: String]

  var steps: [String] { FamilyHomeRules.setupSteps(supervised: supervised, madeTheFamily: madeTheFamily) }

  /// The first step neither finished nor put off; setup reopened on purpose starts again.
  var next: String { steps.first { passed[$0] == nil } ?? "welcome" }

  /// "Step 2 of 4": Done is not a step to count, and one counted step shows no count.
  func count(_ step: String) -> String? {
    let counted = steps.filter { $0 != "done" }
    guard counted.count > 1, let index = counted.firstIndex(of: step) else { return nil }
    return familyHouseText("setup.count", ["number": String(index + 1), "total": String(counted.count)])
  }

  func step(after step: String) -> String? {
    guard let index = steps.firstIndex(of: step), index + 1 < steps.count else { return nil }
    return steps[index + 1]
  }

  func step(before step: String) -> String? {
    guard let index = steps.firstIndex(of: step), index > 0 else { return nil }
    return steps[index - 1]
  }
}

enum FamilySetupAPI {
  private static let key = "person.firstRun"
  private static let settings = "/api/v1/workflows/settings/scoped"

  static func path(_ step: String) -> String { FamilyRoute.setup + "/" + step }

  static func load(_ api: ChatAPI) async throws -> FamilySetupState {
    let account = try await api.get("/api/auth/me")
    let rows = try await api.get(settings + "?keys=" + key + "&scope=user", forceNetwork: true)["settings"]
    let stored = rows.items.first { $0["key"].text == key }?["value"]["steps"] ?? .null
    var passed: [String: String] = [:]
    for step in FamilyHomeRules.allSetupSteps where !stored[step].text.isEmpty { passed[step] = stored[step].text }
    return FamilySetupState(
      userID: account["user"].id,
      teamName: api.teams.first { $0.id == api.teamID }?.label ?? "",
      supervised: account["context"]["supervised"].yes,
      madeTheFamily: FamilyHomeRules.madeTheFamily(account),
      passed: passed)
  }

  static func record(_ api: ChatAPI, passed: [String: String]) async throws {
    let body: [String: Any] = ["value": ["steps": passed], "scope": "user", "locked": false]
    try await api.get(settings + "/" + key, "PUT", body)
  }
}
