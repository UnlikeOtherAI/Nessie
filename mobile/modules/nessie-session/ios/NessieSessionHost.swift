import Foundation

/// Pure-Swift entry point into `NessieSession` (`SessionAuthority.shared` and `SecretKeep.shared`)
/// used by the native iOS app without `ExpoModulesCore`.
public enum NessieSessionHost {
  public static func configure(apiOrigin: String, adminOrigin: String) throws {
    SessionAuthority.shared.bearers.origins = try SessionOrigins(api: apiOrigin, admin: adminOrigin)
  }

  public static func listen(_ handler: @escaping @Sendable (String) -> Void) {
    SessionAuthority.shared.bearers.listen { outcome in
      if let text = try? outcome.json() { handler(text) }
    }
  }

  public static func restore(slot: String = "last") async throws -> String {
    try requireOrigin()
    return try await SessionAuthority.shared.restore(slot == "last" ? nil : try parseSlot(slot)).json()
  }

  public static func exchange(
    providerID: String,
    code: String,
    codeVerifier: String,
    redirectURI: String,
    locale: String? = nil,
    theme: String? = nil,
    organizationID: String? = nil,
    expectedTeamOrgID: String? = nil,
    expectedTeamID: String? = nil,
    addAccount: Bool = false
  ) async throws -> String {
    try requireOrigin()
    let target: TeamTarget?
    if let org = expectedTeamOrgID, let team = expectedTeamID, !org.isEmpty, !team.isEmpty {
      target = TeamTarget(organizationId: org, teamId: team)
    } else {
      target = nil
    }
    let input = CodeExchange(
      providerId: providerID,
      code: code,
      codeVerifier: codeVerifier,
      redirectUri: redirectURI,
      locale: locale,
      theme: theme,
      organizationId: organizationID,
      expectedTeam: target
    )
    return try await SessionAuthority.shared.exchange(input, addAccount: addAccount).json()
  }

  public static func bootstrap(
    token: String, displayName: String, email: String, password: String
  ) async throws -> String {
    try requireOrigin()
    return try await SessionAuthority.shared.bootstrap(BootstrapInput(
      bootstrapToken: token, displayName: displayName, email: email, password: password
    )).json()
  }

  public static func signInWithPassword(
    email: String, password: String, addAccount: Bool = false
  ) async throws -> String {
    try requireOrigin()
    return try await SessionAuthority.shared.signInWithPassword(
      PasswordInput(email: email, password: password), addAccount: addAccount
    ).json()
  }

  public static func redeemCode(_ code: String) async throws -> String {
    try requireOrigin()
    return try await SessionAuthority.shared.redeemCode(code).json()
  }

  public static func switchTeamLocal(
    organizationID: String, projectID: String, teamID: String
  ) async throws -> String {
    try requireOrigin()
    return try await SessionAuthority.shared.switchTeam(
      .local(organizationId: organizationID, projectId: projectID, teamId: teamID)
    ).json()
  }

  public static func switchTeamUOA(organizationID: String, teamID: String) async throws -> String {
    try requireOrigin()
    return try await SessionAuthority.shared.switchTeam(
      .uoa(TeamTarget(organizationId: organizationID, teamId: teamID))
    ).json()
  }

  public static func saveLocale(_ locale: String) async throws -> String {
    try requireOrigin()
    return try await SessionAuthority.shared.saveLocale(locale).json()
  }

  public static func accounts() async throws -> String {
    try requireOrigin()
    return try await SessionAuthority.shared.accounts()
  }

  public static func signOut(slot: String) async throws {
    try requireOrigin()
    try await SessionAuthority.shared.signOut(try parseSlot(slot))
  }

  public static func renewBearer(_ rejected: String) async -> String? {
    await SessionAuthority.shared.renew(rejected)
  }

  public static func startSignIn(state: String, record: String) async throws {
    try await SecretKeep.shared.startSignIn(state: state, record: record)
  }

  public static func claimSignIn(state: String) async throws -> String? {
    try await SecretKeep.shared.claimSignIn(state: state)
  }

  public static func dropSignIn(state: String) async throws {
    try await SecretKeep.shared.dropSignIn(state: state)
  }

  public static func pushKey(_ name: String) async throws -> String? {
    try await SecretKeep.shared.pushKey(name)
  }

  public static func keepPushKey(_ name: String, value: String) async throws {
    try await SecretKeep.shared.keepPushKey(name, value: value)
  }

  private static func requireOrigin() throws {
    if SessionAuthority.shared.bearers.origins == nil {
      throw NSError(domain: "NessieSession", code: 1, userInfo: [NSLocalizedDescriptionKey: "NOT_CONFIGURED"])
    }
  }

  private static func parseSlot(_ key: String) throws -> AccountSlot {
    guard let slot = AccountSlot(key: key) else {
      throw NSError(domain: "NessieSession", code: 2, userInfo: [NSLocalizedDescriptionKey: "INVALID_SLOT"])
    }
    return slot
  }
}
