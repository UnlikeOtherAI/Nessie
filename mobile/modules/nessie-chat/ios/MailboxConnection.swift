import Foundation

/// One leg of a mailbox connection: `imap` reads the mail, `smtp` sends it.
enum MailboxLeg: String {
  case imap, smtp

  /// The leg this one is not.
  var other: MailboxLeg { self == .imap ? .smtp : .imap }

  /// How a provider's own documentation names the ports of this leg.
  var scheme: String { rawValue.uppercased() }
}

/// One setting of one leg of a mailbox: its server, its port or its transport.
enum MailboxPart { case host, port, security }

/// What the person stated by hand for a mailbox (`FormValues` in the web's
/// `mailbox-connection-form-values.ts`). A port and a transport start empty: empty is "work it out",
/// because the route uses a field it is sent exactly as given.
struct MailboxManualValues: Equatable {
  var label = ""
  var imapHost = "", imapPort = "", imapSecurity = ""
  var smtpHost = "", smtpPort = "", smtpSecurity = ""
  var username = ""
  /// One hostname for both legs: the second rung of the ladder.
  var server = ""

  func text(_ leg: MailboxLeg, _ part: MailboxPart) -> String {
    switch (leg, part) {
    case (.imap, .host): return imapHost
    case (.imap, .port): return imapPort
    case (.imap, .security): return imapSecurity
    case (.smtp, .host): return smtpHost
    case (.smtp, .port): return smtpPort
    case (.smtp, .security): return smtpSecurity
    }
  }

  mutating func set(_ leg: MailboxLeg, _ part: MailboxPart, _ text: String) {
    switch (leg, part) {
    case (.imap, .host): imapHost = text
    case (.imap, .port): imapPort = text
    case (.imap, .security): imapSecurity = text
    case (.smtp, .host): smtpHost = text
    case (.smtp, .port): smtpPort = text
    case (.smtp, .security): smtpSecurity = text
    }
  }
}

/// The steps after an address, each asking strictly more than the last (`MailboxOnboardingStep` on the web).
enum MailboxStep: Equatable {
  /// The password: the server finds the endpoints with it.
  case password
  /// One mail server, when the address and the password were not enough.
  case server
  /// The one leg still missing, when the other resolved.
  case leg(MailboxLeg)
  /// Every setting, typed by hand.
  case manual
  /// The provider's own sign-in cannot be used here, so only settings typed by hand can go on.
  case unavailable
}

/// The server's verdict on each leg, the `details` of a refused connect
/// (`MailboxConnectionDiagnosisSchema` in `packages/schemas`).
struct MailboxDiagnosis: Equatable {
  struct Leg: Equatable {
    var resolved = false
    var failure = ""
    var host = ""
    var port: Int?
  }

  let imap: Leg
  let smtp: Leg

  /// Nil unless both legs say whether they resolved: any other shape is no verdict.
  init?(_ value: ChatValue) {
    guard case .flag = value["imap"]["ok"], case .flag = value["smtp"]["ok"] else { return nil }
    // `ok` is the schema's own name for whether the leg resolved.
    imap = Self.read(value["imap"])
    smtp = Self.read(value["smtp"])
  }

  private static func read(_ leg: ChatValue) -> Leg {
    var port: Int?
    if case .number = leg["port"] { port = leg["port"].count }
    return Leg(resolved: leg["ok"].yes, failure: leg["failure"].text, host: leg["host"].text, port: port)
  }

  func leg(_ leg: MailboxLeg) -> Leg { leg == .imap ? imap : smtp }

  /// The one leg still missing, or nil when both or neither resolved.
  var failing: MailboxLeg? {
    guard imap.resolved != smtp.resolved else { return nil }
    return imap.resolved ? .smtp : .imap
  }

  /// The credential is the problem, not the endpoints: no other screen would help.
  var credentialRejected: Bool { imap.failure == "credential_rejected" || smtp.failure == "credential_rejected" }

  /// Neither leg found a server to talk to: nothing answered, so nothing was found.
  var foundNoServer: Bool {
    [imap, smtp].allSatisfy {
      !$0.resolved && ($0.failure == "unreachable" || $0.failure == "no_candidate")
    }
  }
}

/// Syntactic only: an address that may be looked up, not a claim that it exists.
func mailboxUsableAddress(_ value: String) -> Bool {
  value.range(of: #"^[^\s@]+@[^\s@]+\.[^\s@]+$"#, options: .regularExpression) != nil
}

/// A port the server should honour, or nothing at all: never a placeholder.
func mailboxStatedPort(_ text: String) -> Int? {
  guard let port = Int(text.trimmingCharacters(in: .whitespacesAndNewlines)), (1...65_535).contains(port) else {
    return nil
  }
  return port
}

/// Where a refused connect goes next (`nextStepAfterConnectFailure`): a step never repeats itself, and each
/// rung asks for no more than it needs.
func mailboxStepAfterFailure(_ current: MailboxStep, _ diagnosis: MailboxDiagnosis?) -> MailboxStep {
  // Without a verdict there is nothing to reason from: the screen that can say anything is the better guess.
  guard let diagnosis else { return current == .manual ? .manual : .server }
  if diagnosis.credentialRejected { return current }
  if let failing = diagnosis.failing, current != .leg(failing) { return .leg(failing) }
  return current == .password ? .server : .manual
}

/// The code a person may quote to support: upper-cased, punctuation folded to `_`, and length-capped.
func mailboxErrorCode(_ raw: String) -> String {
  let folded = raw.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
    .replacingOccurrences(of: #"[^A-Z0-9_]+"#, with: "_", options: .regularExpression)
    .replacingOccurrences(of: #"^_+|_+$"#, with: "", options: .regularExpression)
  return String(folded.prefix(64))
}

/// The form's own word for each refusal code (`mailboxErrorMessage` on the web). Anything else says the
/// fallback. Never the server's own English.
private let mailboxSentences: [String: String] = [
  "ADDRESS_TAKEN": "existing", "ADMIN_BLOCKED": "adminBlocked", "ADMIN_CONSENT_REQUIRED": "adminBlocked",
  "APP_BLOCKED": "adminBlocked", "APP_PASSWORD_REQUIRED": "appPasswordRequired",
  "APPLICATION_PASSWORD_REQUIRED": "appPasswordRequired", "AUTH_FAILED": "credentialsRejected",
  "AUTHORIZATION_CANCELLED": "connectionCancelled", "CONNECTION_FAILED": "serverConnectionFailed",
  "CONSENT_DENIED": "consentRequired", "CONSENT_REQUIRED": "consentRequired", "CREDENTIAL_REJECTED":
    "credentialsRejected",
  "DISCOVERY_EXHAUSTED": "discoveryFailed", "DISCOVERY_FAILED": "discoveryFailed", "INVALID_CERTIFICATE":
    "secureConnectionFailed",
  "INVALID_EMAIL_ADDRESS": "validEmail", "NOT_IMPLEMENTED": "providerNotReady",
  "OAUTH_CANCELLED": "connectionCancelled", "OAUTH_CANCELED": "connectionCancelled",
  "PROVIDER_NOT_CONFIGURED": "providerNotConfigured", "PROVIDER_OUTAGE": "providerUnavailable",
  "PROVIDER_UNAVAILABLE": "providerUnavailable", "PUBLIC_ORIGIN_NOT_CONFIGURED": "publicOriginNotConfigured",
  "RATE_LIMITED": "providerUnavailable", "SCOPES_DENIED": "consentRequired", "SERVER_UNAVAILABLE":
    "serverConnectionFailed",
  "TENANT_POLICY_BLOCKED": "adminBlocked", "TEST_FAILED": "testFailed", "TLS_FAILED": "secureConnectionFailed",
  "TOO_MANY_REQUESTS": "providerUnavailable", "USER_CANCELLED": "connectionCancelled",
  "INSECURE_CONNECTION": "secureConnectionFailed", "ALREADY_CONNECTED": "existing"
]

/// The sentence for a refused mailbox request, by its code.
func mailboxFailureText(_ error: Error, _ fallback: String) -> String {
  guard let failure = error as? ChatFailure else { return fallback }
  guard let key = mailboxSentences[mailboxErrorCode(failure.code)] else { return fallback }
  return accountsText("mailSetup.setup." + key)
}

/// The sentence for a refused connect: the per-leg verdict is more exact than the code.
func mailboxConnectFailureText(_ error: Error, _ diagnosis: MailboxDiagnosis?, _ fallback: String) -> String {
  diagnosis?.foundNoServer == true ? accountsText("mailSetup.setup.noServerFound") : mailboxFailureText(
    error, fallback)
}
