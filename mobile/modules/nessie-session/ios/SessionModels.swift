import Foundation

/// Which refresh cookie a sign-in lives in. No name is the original `nessie_refresh` cookie.
struct AccountSlot: Hashable, Sendable {
  static let original = AccountSlot()
  let name: String?

  private init() { name = nil }

  /// The server accepts exactly sixteen lowercase hex digits.
  init?(name: String) {
    guard name.utf8.count == 16, name.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) })
    else { return nil }
    self.name = name
  }

  private init(digits: UInt64) {
    let hex = String(digits, radix: 16)
    name = String(repeating: "0", count: 16 - hex.count) + hex
  }

  static func minted() -> AccountSlot { AccountSlot(digits: .random(in: .min ... .max)) }

  /// The name this slot is stored under, and how JavaScript names it.
  var key: String { name ?? "original" }
  init?(key: String) {
    if key == "original" { self = .original } else { self.init(name: key) }
  }
  var cookie: String { name.map { "nessie_refresh_" + $0 } ?? "nessie_refresh" }
}

struct TeamTarget: Equatable, Sendable {
  let organizationId: String
  let teamId: String
}

/// A new generation starts when any of these changes.
struct SessionScope: Equatable, Sendable {
  let user: String
  let organization: String
  let team: String
}

struct SignedInSession: Equatable, Sendable {
  let slot: AccountSlot
  let token: String
  /// The server's `me` object, as JSON.
  let me: Data
  let scope: SessionScope
  /// The identity provider's team, when the server names exactly one as active.
  let team: TeamTarget?
  let generation: String
  let firstSignIn: Bool?
}

/// `SessionOutcome` in mobile/src/core/contract.ts.
enum SessionOutcome: Equatable, Sendable {
  case signedIn(SignedInSession)
  case signedOut(code: String?)
  case reauthorise(code: String, target: TeamTarget?)
  case refused(code: String)
  case unavailable(status: Int?, retryAfter: Int?)

  static let offline = SessionOutcome.unavailable(status: nil, retryAfter: nil)

  func json() throws -> String {
    var fields: [String: Any]
    switch self {
    case .signedIn(let session):
      var body: [String: Any] = [
        "slot": session.slot.name.map { $0 as Any } ?? NSNull(),
        "token": session.token, "generation": session.generation,
        "me": try JSONSerialization.jsonObject(with: session.me)
      ]
      if let first = session.firstSignIn { body["firstSignIn"] = first }
      fields = ["kind": "signed-in", "session": body]
    case .signedOut(let code):
      fields = ["kind": "signed-out"]
      if let code { fields["code"] = code }
    case .reauthorise(let code, let target):
      fields = ["kind": "reauthorise", "code": code]
      if let target {
        fields["organizationId"] = target.organizationId
        fields["teamId"] = target.teamId
      }
    case .refused(let code):
      fields = ["kind": "refused", "code": code]
    case .unavailable(let status, let retryAfter):
      fields = ["kind": "unavailable", "status": status.map { $0 as Any } ?? NSNull()]
      if let retryAfter { fields["retryAfterSeconds"] = retryAfter }
    }
    guard let text = String(bytes: try JSONSerialization.data(withJSONObject: fields), encoding: .utf8) else {
      throw SessionFailure(code: "OUTCOME_UNREADABLE")
    }
    return text
  }
}

/// What a successful sign-in, renewal or switch answers.
struct SessionPayload {
  let token: String
  let me: Data
  let scope: SessionScope
  let team: TeamTarget?
  let firstSignIn: Bool?

  init?(_ body: Data) {
    guard let root = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
      let data = root["data"] as? [String: Any],
      let token = data["token"] as? String, !token.isEmpty,
      let me = data["me"] as? [String: Any], let encoded = try? JSONSerialization.data(withJSONObject: me),
      let user = (me["user"] as? [String: Any])?["id"] as? String, !user.isEmpty
    else { return nil }
    let context = me["context"] as? [String: Any]
    self.token = token
    self.me = encoded
    scope = SessionScope(user: user, organization: context?["organizationId"] as? String ?? "",
                         team: context?["teamId"] as? String ?? "")
    let active = (me["uoaTeams"] as? [[String: Any]] ?? []).filter { $0["active"] as? Bool == true }
    if active.count == 1, let organizationId = active[0]["organizationId"] as? String,
      let teamId = active[0]["teamId"] as? String {
      team = TeamTarget(organizationId: organizationId, teamId: teamId)
    } else {
      team = nil
    }
    firstSignIn = data["firstSignIn"] as? Bool
  }
}

struct CodeExchange: Sendable {
  let providerId: String
  let code: String
  let codeVerifier: String
  let redirectUri: String
  let locale: String?
  let theme: String?
  /// The organisation whose sign-in the provider showed, said again at the exchange.
  var organizationId: String?
  let expectedTeam: TeamTarget?
}

struct BootstrapInput: Sendable {
  let bootstrapToken: String
  let displayName: String
  let email: String
  let password: String
}

struct PasswordInput: Sendable {
  let email: String
  let password: String
}

enum TeamChoice: Sendable {
  case local(organizationId: String, projectId: String, teamId: String)
  case uoa(TeamTarget)
}

/// The refresh credentials of one API origin. A read that fails is not an absent credential.
protocol CredentialStore: Sendable {
  func read(_ slot: AccountSlot) throws -> String?
  func write(_ credential: String, for slot: AccountSlot) throws
  func remove(_ slot: AccountSlot) throws
  func slots() throws -> [AccountSlot]
  func lastUsed() throws -> AccountSlot?
  func setLastUsed(_ slot: AccountSlot) throws
}

/// An error JavaScript sees. It names what failed and never carries a value.
struct SessionFailure: Error, Equatable {
  let code: String
}
