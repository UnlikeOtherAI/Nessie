import NessieUI
import SwiftUI

/// One connection being made: the request, the sign-in that leaves the app, and the check that it took.
@MainActor
final class AppConnectModel: ObservableObject {
  enum Step: Equatable {
    case form, probing, authorizing, verifying, needsSecret, needsClient, connected, failed
  }

  @Published private(set) var step = Step.form
  @Published private(set) var connectionID = ""
  @Published private(set) var redirectURI = ""
  @Published private(set) var serviceAccount = false
  @Published private(set) var requiresAuthorization = false
  @Published private(set) var errorCode = ""
  @Published private(set) var errorDetail = ""
  @Published private(set) var slow = false
  @Published var fieldIssues: [(key: String, code: String)] = []

  private var authorizationURL = ""
  private var work: Task<Void, Never>?
  private var last: (() -> Void)?

  func stop() {
    work?.cancel()
    work = nil
  }

  func reset() {
    stop()
    step = .form
    connectionID = ""
    errorCode = ""
    errorDetail = ""
    slow = false
    requiresAuthorization = false
  }

  func connect(_ session: AdminSession, slug: String, body: [String: Any]) {
    start(session, slug: slug) {
      try await session.post("/api/v1/integrations/apps/\(adminSegment(slug))/connect", body)
    }
  }

  func reconnect(_ session: AdminSession, slug: String, connectionID id: String) {
    connectionID = id
    start(session, slug: slug) {
      try await session.post("/api/v1/integrations/app-connections/\(adminSegment(id))/reconnect")
    }
  }

  func saveClient(_ session: AdminSession, slug: String, body: [String: Any]) {
    let id = connectionID
    start(session, slug: slug) {
      try await session.post("/api/v1/integrations/app-connections/\(adminSegment(id))/client", body)
    }
  }

  func retry() { last?() }

  func reopen(_ session: AdminSession) { session.openExternal(authorizationURL) }

  private func start(_ session: AdminSession, slug: String, request: @escaping () async throws -> ChatValue) {
    stop()
    last = { [weak self] in self?.start(session, slug: slug, request: request) }
    step = .probing
    errorCode = ""
    slow = false
    fieldIssues = []
    work = Task { [weak self] in
      do {
        let answer = try await request()
        if Task.isCancelled { return }
        await self?.handle(session, slug: slug, answer: answer)
      } catch is CancellationError {
        return
      } catch {
        self?.fail(error)
      }
    }
  }

  private func handle(_ session: AdminSession, slug: String, answer: ChatValue) async {
    if let id = answer["connectionId"].appsText { connectionID = id }
    switch answer["status"].text {
    case "connected":
      step = .connected
    case "authorize":
      let url = answer["authorizationUrl"].text
      guard url.hasPrefix("https://") || url.hasPrefix("http://") else {
        failWith("CONNECTION_FAILED", "")
        return
      }
      authorizationURL = url
      requiresAuthorization = true
      step = .authorizing
      session.openExternal(url)
      await wait(session, slug: slug)
    case "needs_secret":
      step = .needsSecret
    case "needs_client":
      redirectURI = answer["redirectUri"].text
      serviceAccount = answer["serviceAccount"].yes
      step = .needsClient
    default:
      failWith("CONNECTION_FAILED", "")
    }
  }

  /// Watches the account while the person signs in elsewhere.
  private func wait(_ session: AdminSession, slug: String) async {
    let began = Date()
    while !Task.isCancelled {
      try? await Task.sleep(nanoseconds: 2_500_000_000)
      if Task.isCancelled { return }
      let waited = Date().timeIntervalSince(began)
      if waited >= 120 {
        failWith("AUTH_EXPIRED", "")
        return
      }
      if waited >= 20 { slow = true }
      let app = try? await session.get("/api/v1/integrations/apps/\(adminSegment(slug))")
      let row = app?["connections"].items.first { $0.id == connectionID }
      if row?["status"].text == "connected" {
        await verify(session, slug: slug)
        return
      }
    }
  }

  /// Asks the server to check the account answers; a sign-in that has just landed can take a moment.
  func verify(_ session: AdminSession, slug: String) async {
    step = .verifying
    let id = connectionID
    var last: Error?
    for _ in 0..<5 {
      if Task.isCancelled { return }
      do {
        let answer = try await session.post(
          "/api/v1/integrations/app-connections/\(adminSegment(id))/reconnect", ["verify": true])
        if answer["status"].text == "connected" {
          step = .connected
          return
        }
        if answer["status"].text != "authorize" {
          await handle(session, slug: slug, answer: answer)
          return
        }
      } catch is CancellationError {
        return
      } catch {
        last = error
      }
      try? await Task.sleep(nanoseconds: 900_000_000)
    }
    if let last { fail(last) } else { failWith("AUTH_FAILED", "") }
  }

  /// A key has been stored for this account; check it.
  func keySaved(_ session: AdminSession, slug: String) {
    stop()
    work = Task { [weak self] in await self?.verify(session, slug: slug) }
  }

  private static let codes: Set<String> = [
    "AUTH_CANCELLED", "AUTH_EXPIRED", "AUTH_FAILED", "SERVER_UNREACHABLE", "SERVER_ACCESS_DENIED",
    "SERVER_INVALID", "MCP_INITIALIZATION_FAILED", "CAPABILITY_DISCOVERY_FAILED", "OAUTH_DISCOVERY_FAILED",
    "CLIENT_APPROVAL_REQUIRED", "CLIENT_REGISTRATION_FAILED", "CONNECTION_FIELDS_INVALID",
    "CONNECTION_ADDRESS_DIFFERENT", "CONNECTION_FAILED",
  ]

  private func fail(_ error: Error) {
    let failure = error as? ChatFailure
    let issues = failure?.details["connectionFields"].items.map { ($0["key"].text, $0["code"].text) } ?? []
    fieldIssues = issues.map { (key: $0.0, code: $0.1) }
    var code = failure?.code ?? ""
    if !Self.codes.contains(code) { code = "CONNECTION_FAILED" }
    if code == "CONNECTION_FIELDS_INVALID" && issues.contains(where: { $0.1 == "different" }) {
      code = "CONNECTION_ADDRESS_DIFFERENT"
    }
    failWith(code, failure?.message ?? "")
  }

  private func failWith(_ code: String, _ detail: String) {
    errorCode = code
    errorDetail = detail
    step = .failed
  }

  func errorText(app: String) -> String {
    let keys = [
      "AUTH_CANCELLED": "authCancelled", "AUTH_EXPIRED": "authExpired", "AUTH_FAILED": "authFailed",
      "SERVER_UNREACHABLE": "serverUnreachable", "SERVER_ACCESS_DENIED": "serverAccessDenied",
      "SERVER_INVALID": "serverInvalid", "MCP_INITIALIZATION_FAILED": "initializationFailed",
      "CAPABILITY_DISCOVERY_FAILED": "capabilityDiscoveryFailed",
      "OAUTH_DISCOVERY_FAILED": "oauthDiscoveryFailed", "CLIENT_APPROVAL_REQUIRED": "clientApprovalRequired",
      "CLIENT_REGISTRATION_FAILED": "clientRegistrationFailed",
      "CONNECTION_FIELDS_INVALID": "connectionFieldsInvalid",
      "CONNECTION_ADDRESS_DIFFERENT": "connectionAddressDifferent",
    ]
    let key = keys[errorCode] ?? "connectionFailed"
    return adminText("apps.connectFlow.\(key)", ["app": app, "provider": app])
  }

  var canRetry: Bool {
    ![
      "CAPABILITY_DISCOVERY_FAILED", "CLIENT_APPROVAL_REQUIRED", "CONNECTION_FIELDS_INVALID",
      "CONNECTION_ADDRESS_DIFFERENT",
    ].contains(errorCode)
  }
}
