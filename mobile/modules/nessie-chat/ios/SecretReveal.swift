import Foundation

/// The exchange behind every Show and Copy (docs/secret-management-spec.md → "Showing a secret").
/// The admin key field and the family Safe draw their own controls over it. It keeps no value.
@MainActor
enum SecretReveal {
  private static let root = "/api/v1/workflows/secrets/"

  /// What a refused or failed call means to the person asking.
  enum Refusal {
    /// The person has to prove who they are first: `password`, `sso_code` or `unavailable`.
    case verificationRequired(method: String)
    case wrongProof, verificationUnavailable, rateLimited, denied, failed
  }

  /// The value and how long it may be shown; nil when the answer carries no usable one.
  static func read(_ api: ChatAPI, reference: String) async throws -> (value: String, seconds: Int)? {
    let data = try await api.get(root + ClientsLink.segment(reference) + "/reveal", "POST", [:])
    let seconds = data["hideAfterSeconds"].count
    guard case .string(let value) = data["value"], seconds > 0 else { return nil }
    return (value, seconds)
  }

  /// Sends a code to the person's email. An empty `id` means none was sent.
  static func sendCode(_ api: ChatAPI) async throws -> (id: String, secondFactor: Bool) {
    let data = try await api.get(root + "reveal-verification/challenge", "POST", [:])
    return (data["challengeId"].text, data["twoFactorRequired"].yes)
  }

  /// `factor` is the authenticator code, for an account that asks for one.
  static func verify(
    _ api: ChatAPI, method: String?, proof: String, challenge: String, factor: String?
  ) async throws {
    var verification = ["challengeId": challenge, "code": proof]
    if let factor { verification["twoFactorCode"] = factor }
    let body: [String: Any] = method == "password" ? ["currentPassword": proof] : ["verification": verification]
    try await api.get(root + "reveal-verification", "POST", body)
  }

  static func refusal(_ error: Error) -> Refusal {
    let failure = error as? ChatFailure
    switch failure?.code {
    case "SECRET_REVEAL_VERIFICATION_REQUIRED":
      let named = failure?.details["method"].text
      return .verificationRequired(method: named == "password" || named == "sso_code" ? named ?? "" : "unavailable")
    case "SECRET_REVEAL_VERIFICATION_FAILED": return .wrongProof
    case "SECRET_REVEAL_VERIFICATION_UNAVAILABLE": return .verificationUnavailable
    case "SECRET_REVEAL_RATE_LIMITED": return .rateLimited
    case "SECRET_REVEAL_DENIED", "SECRET_REVEAL_PERSON_ONLY", "SUPERVISED_MEMBER",
      "SECRET_NOT_FOUND", "SECRET_NOT_ACTIVE": return .denied
    default: return .failed
    }
  }

  nonisolated static func isCode(_ text: String) -> Bool {
    text.utf8.count == 6 && text.utf8.allSatisfy { (48...57).contains($0) }
  }
}
