import NessieUI
import SwiftUI

/// Which screen of the one address-first mailbox connection a person is on.
enum ConnectMailboxStep: String {
  case start, existing, confirmation, password, server, leg, manual, sharedCredential
}

/// What a person has typed. Ports and transports start empty: an empty field is never sent.
struct ConnectMailboxForm: Equatable {
  var address = ""
  var label = ""
  var password = ""
  var server = ""
  var username = ""
  var imapHost = ""
  var imapPort = ""
  var imapSecurity = ""
  var smtpHost = ""
  var smtpPort = ""
  var smtpSecurity = ""

  var trimmedAddress: String { address.trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// The server's discovery and refusal answers turned into the next screen and the sentence shown.
enum ConnectMailboxRules {
  static func usableAddress(_ value: String) -> Bool {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.range(of: #"^[^\s@]+@[^\s@]+\.[^\s@]+$"#, options: .regularExpression) != nil
  }

  static func isGmail(_ address: String) -> Bool {
    let lowered = address.lowercased()
    return lowered.hasSuffix("@gmail.com") || lowered.hasSuffix("@googlemail.com")
  }

  static func hasTrustedSettings(_ result: ChatValue) -> Bool { !result["trustedImapSmtp"].appsMissing }

  static func oauthProvider(_ result: ChatValue, scope: String) -> String? {
    let provider = result["provider"].text
    let authentication = result["authentication"]
    if (scope != "user" && provider != "google") || authentication["strategy"].text != "oauth2"
      || !authentication["available"].yes {
      return nil
    }
    return provider == "google" || provider == "microsoft" ? provider : nil
  }

  static func nextStep(_ result: ChatValue, scope: String, clientsOnly: Bool) -> ConnectMailboxStep {
    if !clientsOnly && !result["existingConnection"].appsMissing { return .existing }
    if result["ui"]["requiresProviderConfirmation"].yes { return .confirmation }
    if !clientsOnly && oauthProvider(result, scope: scope) != nil { return .start }
    let oauth = result["authentication"]["strategy"].text == "oauth2"
    if oauth || result["ui"]["requiresAdvancedSettings"].yes { return .sharedCredential }
    return .password
  }

  static func rejectedCredential(_ diagnosis: ChatValue) -> Bool {
    diagnosis["imap"]["failure"].text == "credential_rejected"
      || diagnosis["smtp"]["failure"].text == "credential_rejected"
  }

  /// The one leg still missing, or nil when both or neither resolved.
  static func failingLeg(_ diagnosis: ChatValue) -> String? {
    let imap = diagnosis["imap"]["ok"].yes
    if imap == diagnosis["smtp"]["ok"].yes { return nil }
    return imap ? "smtp" : "imap"
  }

  static func stepAfterFailure(_ current: ConnectMailboxStep, diagnosis: ChatValue?) -> ConnectMailboxStep {
    guard let diagnosis else { return current == .manual ? .manual : .server }
    if rejectedCredential(diagnosis) { return current }
    if failingLeg(diagnosis) != nil && current != .leg { return .leg }
    if current == .password { return .server }
    return .manual
  }

  static func diagnosis(_ error: Error) -> ChatValue? {
    guard let details = (error as? ChatFailure)?.details else { return nil }
    guard details["imap"]["ok"].appsBool != nil, details["smtp"]["ok"].appsBool != nil else { return nil }
    return details
  }

  static func errorCode(_ error: Error) -> String? {
    guard let raw = (error as? ChatFailure)?.code else { return nil }
    let folded = raw.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
      .replacingOccurrences(of: "[^A-Z0-9_]+", with: "_", options: .regularExpression)
    let code = folded.trimmingCharacters(in: CharacterSet(charactersIn: "_"))
    return code.isEmpty ? nil : String(code.prefix(64))
  }

  static func connectFailureMessage(_ error: Error, diagnosis: ChatValue?, fallback: String) -> String {
    let nothing = ["unreachable", "no_candidate"]
    if let diagnosis, ["imap", "smtp"].allSatisfy({
      !diagnosis[$0]["ok"].yes && nothing.contains(diagnosis[$0]["failure"].text)
    }) {
      return adminText("mailConnections.setup.noServerFound")
    }
    return errorMessage(error, fallback: fallback)
  }

  static func errorMessage(_ error: Error, fallback: String) -> String {
    switch errorCode(error) ?? "" {
    case "INVALID_EMAIL_ADDRESS": return adminText("mailConnections.setup.validEmail")
    case "ADDRESS_TAKEN", "ALREADY_CONNECTED": return adminText("mailConnections.setup.existing")
    case "CREDENTIAL_REJECTED", "AUTH_FAILED": return adminText("mailConnections.setup.credentialsRejected")
    case "APP_PASSWORD_REQUIRED", "APPLICATION_PASSWORD_REQUIRED":
      return adminText("mailConnections.setup.appPasswordRequired")
    case "TEST_FAILED": return adminText("mailConnections.setup.testFailed")
    case "OAUTH_CANCELLED", "OAUTH_CANCELED", "AUTHORIZATION_CANCELLED", "USER_CANCELLED":
      return adminText("mailConnections.setup.connectionCancelled")
    case "ACCESS_DENIED", "CONSENT_DENIED", "CONSENT_REQUIRED", "SCOPES_DENIED":
      return adminText("mailConnections.setup.consentRequired")
    case "ADMIN_BLOCKED", "ADMIN_CONSENT_REQUIRED", "APP_BLOCKED", "TENANT_POLICY_BLOCKED":
      return adminText("mailConnections.setup.adminBlocked")
    default: return serviceMessage(errorCode(error) ?? "", fallback: fallback)
    }
  }

  private static func serviceMessage(_ code: String, fallback: String) -> String {
    switch code {
    case "PROVIDER_UNAVAILABLE", "PROVIDER_OUTAGE", "RATE_LIMITED", "TOO_MANY_REQUESTS":
      return adminText("mailConnections.setup.providerUnavailable")
    case "SERVER_UNAVAILABLE", "CONNECTION_FAILED":
      return adminText("mailConnections.setup.serverConnectionFailed")
    case "INVALID_CERTIFICATE", "TLS_FAILED", "INSECURE_CONNECTION":
      return adminText("mailConnections.setup.secureConnectionFailed")
    case "DISCOVERY_EXHAUSTED", "DISCOVERY_FAILED":
      return adminText("mailConnections.setup.discoveryFailed")
    case "PROVIDER_NOT_CONFIGURED": return adminText("mailConnections.setup.providerNotConfigured")
    case "NOT_IMPLEMENTED": return adminText("mailConnections.setup.providerNotReady")
    case "PUBLIC_ORIGIN_NOT_CONFIGURED": return adminText("mailConnections.setup.publicOriginNotConfigured")
    default: return fallback
    }
  }

  static func unavailableMessage(_ result: ChatValue) -> String {
    switch result["authentication"]["unavailableReason"].text {
    case "not_configured": return adminText("mailConnections.setup.providerNotConfigured")
    case "not_supported": return adminText("mailConnections.setup.providerNotSupported")
    default:
      return adminText(
        "mailConnections.setup.secureCredentialNeeded", ["provider": result["ui"]["providerName"].text])
    }
  }

  static func methodLabel(_ type: String) -> String {
    switch type {
    case "gmail_api": return "Gmail"
    case "microsoft_graph": return "Microsoft 365"
    case "jmap": return "JMAP"
    case "imap_smtp": return adminText("mailConnections.setup.mailServer")
    default: return adminText("mailConnections.setup.email")
    }
  }

  static func appPasswordAccount(_ result: ChatValue) -> String {
    result["provider"].text == "apple" ? "Apple Account" : "\(result["ui"]["providerName"].text) account"
  }

  /// Only pages verified against the provider's own documentation.
  static func appPasswordPage(_ result: ChatValue) -> String? {
    let pages = [
      "apple": "https://account.apple.com",
      "fastmail": "https://app.fastmail.com/settings/security",
      "google": "https://myaccount.google.com/apppasswords",
      "yahoo": "https://login.yahoo.com/account/security",
      "zoho": "https://accounts.zoho.com",
    ]
    return pages[result["provider"].text]
  }

  /// What support needs: the code, the domain and the server's own confidence. Never a full address.
  static func technicalDetails(address: String, code: String?, result: ChatValue?) -> [String] {
    var lines: [String] = []
    if let code { lines.append(adminText("mailConnections.setup.errorCodeLine", ["code": code])) }
    var domain = result?["domain"].appsText
    if domain == nil, let at = address.lastIndex(of: "@"), at != address.startIndex {
      domain = String(address[address.index(after: at)...]).lowercased()
    }
    if let domain, !domain.isEmpty {
      lines.append(adminText("mailConnections.setup.domainLine", ["domain": domain]))
    }
    guard let result else { return lines }
    lines.append(
      adminText(
        "mailConnections.setup.configurationConfidenceLine",
        ["percent": percent(result["configurationConfidence"].appsNumber)]))
    lines.append(
      adminText(
        "mailConnections.setup.credentialTrustLine",
        ["percent": percent(result["credentialDestinationTrust"].appsNumber)]))
    lines.append(adminText("mailConnections.setup.evidenceLine", ["evidence": evidence(result)]))
    return lines
  }

  private static func percent(_ value: Double) -> String {
    min(max(value, 0), 1).formatted(.percent.precision(.fractionLength(0)))
  }

  private static func evidence(_ result: ChatValue) -> String {
    let entries = result["evidence"].items
    if entries.isEmpty { return adminText("mailConnections.setup.noEvidence") }
    return entries.map { entry in
      let trusted = entry["trustedForCredentials"].yes
        ? " · " + adminText("mailConnections.setup.trusted") : ""
      return adminText(
        "mailConnections.setup.evidenceEntry",
        [
          "source": entry["source"].text,
          "score": entry["score"].appsNumber.formatted(), "trusted": trusted,
        ])
    }.joined(separator: ", ")
  }
}
