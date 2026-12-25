import NessieUI
import SwiftUI

/// Discovery, the hand-off to Google or Microsoft, and the escalating connect attempts.
/// Credentials only go where the server's discovery decided they may.
@MainActor
final class ConnectMailboxModel: ObservableObject {
  private let session: AdminSession
  let scope: String
  let teamID: String
  let clientsOnly: Bool
  var onConnected: (ChatValue) -> Void = { _ in }
  var onClose: () -> Void = {}

  @Published var step = ConnectMailboxStep.start
  @Published var form = ConnectMailboxForm()
  @Published var notice: String?
  @Published var invalid = ""
  @Published private(set) var discovery: ChatValue?
  @Published private(set) var diagnosis: ChatValue?
  @Published private(set) var error: String?
  @Published private(set) var discovering = false
  @Published private(set) var submitting = false
  @Published private(set) var connecting = false
  @Published private(set) var adopting = false
  @Published private(set) var providers: [String: Bool] = [:]

  private var errorCode: String?
  private var discovered: (address: String, result: ChatValue)?
  private var inFlight: (address: String, task: Task<ChatValue?, Never>)?
  private var activeAddress = ""

  init(session: AdminSession, scope: String, teamID: String, clientsOnly: Bool, initialProvider: String?) {
    self.session = session
    self.scope = scope
    self.teamID = teamID
    self.clientsOnly = clientsOnly
    if initialProvider == "icloud" { notice = adminText("mailConnections.setup.icloudNotice") }
  }

  var busy: Bool { submitting || connecting || adopting }
  var legToFix: String? { diagnosis.flatMap { ConnectMailboxRules.failingLeg($0) } }
  var technicalDetails: [String] {
    guard error != nil || discovery != nil else { return [] }
    return ConnectMailboxRules.technicalDetails(
      address: form.trimmedAddress, code: errorCode, result: discovery)
  }

  func loadProviders() async {
    guard let data = try? await session.get("/api/v1/comms/providers") else { return }
    for entry in data["providers"].items {
      providers[entry["provider"].text] = entry["available"].yes
    }
  }

  private func clearFeedback() {
    error = nil
    errorCode = nil
    notice = nil
  }

  private func fail(_ cause: Error, fallback: String) {
    notice = nil
    errorCode = ConnectMailboxRules.errorCode(cause)
    error = ConnectMailboxRules.errorMessage(cause, fallback: fallback)
  }

  func guide(_ text: String) {
    error = nil
    errorCode = nil
    notice = text
  }

  /// Run after the address has rested on the first screen.
  func addressRested() async {
    guard step == .start else { return }
    let address = form.trimmedAddress
    if address != activeAddress {
      error = nil
      errorCode = nil
    }
    activeAddress = address
    guard ConnectMailboxRules.usableAddress(address) else {
      discovery = nil
      return
    }
    if let discovered, discovered.address == address {
      discovery = discovered.result
      return
    }
    discovery = nil
    do {
      try await Task.sleep(nanoseconds: 350_000_000)
    } catch {
      return
    }
    _ = await discover(address)
  }

  private func discover(_ address: String) async -> ChatValue? {
    activeAddress = address
    if let discovered, discovered.address == address {
      discovery = discovered.result
      return discovered.result
    }
    if let inFlight, inFlight.address == address { return await inFlight.task.value }
    discovering = true
    var body: [String: Any] = ["email": address, "scope": scope]
    if scope == "team" && !teamID.isEmpty { body["teamId"] = teamID }
    let task = Task { () -> ChatValue? in
      do {
        let result = try await session.post("/api/v1/comms/mailbox-connections/discover", body)
        discovered = (address, result)
        if activeAddress == address { discovery = result }
        return result
      } catch {
        if activeAddress == address {
          discovery = nil
          fail(error, fallback: adminText("mailConnections.setup.discoveryFailed"))
        }
        return nil
      }
    }
    inFlight = (address, task)
    let result = await task.value
    if activeAddress == address { discovering = false }
    if inFlight?.address == address { inFlight = nil }
    return result
  }

  func beginOAuth(_ provider: String, loginHint: String) async {
    clearFeedback()
    submitting = true
    defer { submitting = false }
    var body: [String: Any] = [:]
    if provider == "google" {
      body["capabilities"] = ["gmail.read", "gmail.compose", "gmail.send", "gmail.modify"]
      if ConnectMailboxRules.usableAddress(loginHint) { body["loginHint"] = loginHint }
    } else if !loginHint.isEmpty {
      body["loginHint"] = loginHint
    }
    do {
      let answer = try await session.post("/api/v1/comms/connections/\(provider)/start", body)
      session.openExternal(answer["authorizeUrl"].text)
    } catch {
      step = .start
      fail(error, fallback: adminText("mailConnections.setup.connectionRetry"))
    }
  }

  func continueWith(_ result: ChatValue, confirmed: Bool) async {
    let existing = result["existingConnection"]
    if !existing.appsMissing && (!clientsOnly || existing["scope"].text == "team") {
      step = .existing
      return
    }
    if clientsOnly && result["provider"].text == "google"
      && ConnectMailboxRules.isGmail(result["email"].text) {
      step = .password
      return
    }
    let oauth = clientsOnly ? nil : ConnectMailboxRules.oauthProvider(result, scope: scope)
    if let oauth, !result["ui"]["requiresProviderConfirmation"].yes || confirmed {
      await beginOAuth(oauth, loginHint: result["email"].text)
      return
    }
    var next = ConnectMailboxRules.nextStep(result, scope: scope, clientsOnly: clientsOnly)
    if next == .confirmation {
      if !confirmed {
        step = .confirmation
        return
      }
      next = confirmedStep(result)
    }
    step = next
  }

  private func confirmedStep(_ result: ChatValue) -> ConnectMailboxStep {
    let oauth = result["authentication"]["strategy"].text == "oauth2"
    if scope == "team" && oauth { return .sharedCredential }
    if result["ui"]["requiresAdvancedSettings"].yes { return .sharedCredential }
    if ConnectMailboxRules.hasTrustedSettings(result) { return .password }
    return oauth ? .sharedCredential : .manual
  }

  func continueFromAddress() async {
    let address = form.trimmedAddress
    guard ConnectMailboxRules.usableAddress(address) else {
      notice = nil
      errorCode = "INVALID_EMAIL_ADDRESS"
      error = adminText("mailConnections.setup.validEmail")
      return
    }
    clearFeedback()
    submitting = true
    defer { submitting = false }
    guard let result = await discover(address) else {
      step = .manual
      return
    }
    await continueWith(result, confirmed: false)
  }

  func showManual() {
    clearFeedback()
    step = .manual
  }

  /// Back returns to the address and discards the verdict that put the person past it.
  func returnToAddress() {
    diagnosis = nil
    invalid = ""
    form.password = ""
    clearFeedback()
    step = .start
  }

  func adopt() {
    guard let existing = discovery?["existingConnection"], existing["adoptable"].yes, !busy else { return }
    clearFeedback()
    adopting = true
    Task {
      defer { adopting = false }
      do {
        let connection = try await session.post(
          "/api/v1/comms/mailbox-connections/\(adminSegment(existing.id))/adopt")
        onConnected(connection)
        onClose()
      } catch {
        fail(error, fallback: adminText("mailConnections.setup.adoptFailed"))
      }
    }
  }

  func openExisting() {
    guard let existing = discovery?["existingConnection"], !existing.appsMissing else { return }
    let mailbox = existing["kind"].text == "mailbox_connection"
    let shared = mailbox && existing["scope"].text == "team"
    let root = shared ? "/admin/connections" : "/settings/accounts"
    onClose()
    session.open("\(root)/\(mailbox ? "mailbox" : "comms"):\(existing.id)")
  }

  func connect() {
    let address = form.trimmedAddress
    if step == .manual && !ConnectMailboxRules.usableAddress(address) {
      invalid = "address"
      return
    }
    if step == .server && form.server.trimmingCharacters(in: .whitespaces).isEmpty {
      invalid = "server"
      return
    }
    if step == .leg, let leg = legToFix,
      (leg == "imap" ? form.imapHost : form.smtpHost).trimmingCharacters(in: .whitespaces).isEmpty {
      invalid = "host"
      return
    }
    if form.password.isEmpty {
      invalid = "password"
      return
    }
    invalid = ""
    if (scope == "team" && teamID.isEmpty) || busy { return }
    let from = step
    let body = payload()
    clearFeedback()
    connecting = true
    Task {
      defer { connecting = false }
      do {
        let connection = try await session.post("/api/v1/comms/mailbox-connections", body)
        form.password = ""
        onConnected(connection)
        onClose()
      } catch {
        refused(error, from: from)
      }
    }
  }

  private func refused(_ cause: Error, from: ConnectMailboxStep) {
    let detail = ConnectMailboxRules.diagnosis(cause)
    diagnosis = detail
    form.password = ""
    let fallback = adminText("mailConnections.setup.genericConnectError")
    if let detail {
      notice = nil
      errorCode = ConnectMailboxRules.errorCode(cause)
      error = ConnectMailboxRules.connectFailureMessage(cause, diagnosis: detail, fallback: fallback)
    } else {
      fail(cause, fallback: fallback)
    }
    step = ConnectMailboxRules.stepAfterFailure(from, diagnosis: detail)
  }

  /// Only what the person stated: the server treats a present field as an instruction.
  private func payload() -> [String: Any] {
    let address = form.trimmedAddress
    let label = form.label.trimmingCharacters(in: .whitespacesAndNewlines)
    var body: [String: Any] = [
      "address": address, "label": label.isEmpty ? address : label, "password": form.password,
      "scope": scope,
    ]
    if clientsOnly { body["clientsOnly"] = true }
    if scope == "team" && !teamID.isEmpty { body["teamId"] = teamID } else { body["teamId"] = NSNull() }
    let trusted = step == .password ? discovery?["trustedImapSmtp"] : nil
    if clientsOnly && discovery?["provider"].text == "google" && ConnectMailboxRules.isGmail(address)
      && step == .password {
      return body
    }
    if let trusted, !trusted.appsMissing {
      for leg in ["imap", "smtp"] {
        body["\(leg)Host"] = trusted[leg]["host"].text
        body["\(leg)Port"] = trusted[leg]["port"].count
        body["\(leg)Security"] = trusted[leg]["security"].text
      }
      let local = trusted["username"].text == "local_part"
      body["username"] = local ? String(address.prefix { $0 != "@" }) : address
      return body
    }
    let username = form.username.trimmingCharacters(in: .whitespacesAndNewlines)
    if !username.isEmpty { body["username"] = username }
    if step == .manual {
      addLeg("imap", host: form.imapHost, port: form.imapPort, into: &body)
      addLeg("smtp", host: form.smtpHost, port: form.smtpPort, into: &body)
      if !form.imapSecurity.isEmpty { body["imapSecurity"] = form.imapSecurity }
      if !form.smtpSecurity.isEmpty { body["smtpSecurity"] = form.smtpSecurity }
    } else if step == .leg, let leg = legToFix {
      pin(leg, into: &body)
    } else {
      let server = form.server.trimmingCharacters(in: .whitespacesAndNewlines)
      if !server.isEmpty { body["server"] = server }
    }
    return body
  }

  private func addLeg(_ leg: String, host: String, port: String, into body: inout [String: Any]) {
    body["\(leg)Host"] = host.trimmingCharacters(in: .whitespacesAndNewlines)
    if let number = Int(port.trimmingCharacters(in: .whitespaces)), number > 0, number <= 65_535 {
      body["\(leg)Port"] = number
    }
  }

  /// The leg that already resolved is pinned, so fixing the other cannot move it.
  private func pin(_ leg: String, into body: inout [String: Any]) {
    let imap = leg == "imap"
    addLeg(leg, host: imap ? form.imapHost : form.smtpHost, port: imap ? form.imapPort : form.smtpPort,
      into: &body)
    let other = imap ? "smtp" : "imap"
    guard let working = diagnosis?[other] else { return }
    if let host = working["host"].appsText { body["\(other)Host"] = host }
    if working["port"].count > 0 { body["\(other)Port"] = working["port"].count }
  }
}
