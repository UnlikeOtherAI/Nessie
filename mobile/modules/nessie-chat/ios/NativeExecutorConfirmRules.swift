import Foundation

/// What the review of a prepared Computers change may offer, worked out from plain values so it can be checked
/// without a screen. The server decides what is allowed; this only decides when the button may be pressed.
struct NativeExecutorConfirmRules {
  let isPromotion: Bool
  /// The prepared record's status; empty while nothing is loaded.
  let status: String
  let requiresVerification: Bool
  let method: String
  /// Whether this app can describe the change, found the permissions it names, and may hand them over.
  /// A workspace promotion has none of the three to answer for.
  let reviewable: Bool
  let policyFound: Bool
  let grantReady: Bool
  let busy: Bool
  let password: String
  /// The emailed code's challenge; empty until a code has been sent.
  let challenge: String
  let code: String
  let needsAuthenticator: Bool
  let authenticator: String

  var usesCode: Bool { requiresVerification && method == "sso_code" }
  var usesPassword: Bool { requiresVerification && method == "password" }
  /// The change needs proof this app cannot ask for, so only cancelling is left.
  var unsupported: Bool { requiresVerification && !usesPassword && !usesCode }
  /// The next press asks for a code instead of confirming.
  var sendsCode: Bool { usesCode && challenge.isEmpty }

  var canConfirm: Bool {
    guard !busy, status == "pending", !unsupported else { return false }
    if usesPassword && password.isEmpty { return false }
    if !isPromotion && !(reviewable && policyFound && grantReady) { return false }
    if usesCode && !challenge.isEmpty {
      return sixDigits(code) && (!needsAuthenticator || sixDigits(authenticator))
    }
    return true
  }

  private func sixDigits(_ text: String) -> Bool { text.count == 6 && text.allSatisfy { "0123456789".contains($0) } }
}
