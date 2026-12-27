import AuthenticationServices
import CryptoKit
import Foundation
import NessieSession
import Security
import UIKit

public struct SignInProvider: Identifiable, Equatable, Sendable {
  public var id: String { providerID }
  public let providerID: String
  public let type: String
  public let label: String
}

public struct SignInOptions: Equatable, Sendable {
  public let providers: [SignInProvider]
  public let passwordProvider: String?
  public let firstRun: Bool
}

public struct SignInProblem: Error, Equatable, Sendable {
  public let reason: String
  public let minutes: Int?

  public init(reason: String, minutes: Int? = nil) {
    self.reason = reason
    self.minutes = minutes
  }
}

public enum SignInIntent: Codable, Equatable, Sendable {
  case signIn(organizationID: String?, teamID: String?, chooseAccount: Bool)
  case addAccount
  case team(organizationID: String, teamID: String, userID: String, address: String?)
}

private struct PendingSignInRecord: Codable {
  let providerID: String
  let verifier: String
  let redirectURI: String
  let theme: String
  let intent: SignInIntent
}

/// Manages PKCE S256 OAuth sign-in via `ASWebAuthenticationSession` + Keychain verifier storage
/// (`NessieSessionHost`), password sign-in, and provider discovery.
@MainActor
public final class SignInFlow: NSObject, ObservableObject, ASWebAuthenticationPresentationContextProviding {
  @Published public private(set) var busyProvider: String?
  @Published public private(set) var problem: SignInProblem?

  public var signInThemeProvider: (() -> String)?
  public var chosenLanguageProvider: (() -> String?)?
  public var onArrived: ((SignInIntent, SignedInSession) -> Void)?
  public var onFailed: ((SignInProblem) -> Void)?

  private let config: AppConfig
  private let store: SessionStore
  private var activeAuthSession: ASWebAuthenticationSession?
  private var openState: String?
  private var finishingState: String?

  public init(config: AppConfig, store: SessionStore) {
    self.config = config
    self.store = store
    super.init()
  }

  public func clearProblem() {
    if problem != nil { problem = nil }
  }

  public func loadProviders() async -> Result<SignInOptions, SignInProblem> {
    do {
      let (json, response) = try await store.http.readPublic("/api/auth/providers")
      guard (200...299).contains(response.statusCode) else {
        return .failure(Self.problemFromHTTP(
          status: response.statusCode, code: json["error"]["code"].stringValue,
          retryAfter: response.value(forHTTPHeaderField: "Retry-After")
        ))
      }
      let enabled: [SignInProvider] = json["data"].arrayValue.compactMap { row in
        guard row["enabled"].yes else { return nil }
        let id = row["providerId"].text
        guard !id.isEmpty else { return nil }
        return SignInProvider(providerID: id, type: row["type"].text, label: row["label"].text)
      }
      let providers = enabled.filter { $0.type != "local-bootstrap" }
      let passwordProvider = enabled.first(where: { $0.type == "local-bootstrap" })?.providerID
      if !providers.isEmpty {
        return .success(SignInOptions(providers: providers, passwordProvider: passwordProvider, firstRun: false))
      }
      let (meJSON, meResp) = try await store.http.readPublic("/api/auth/me")
      let firstRun = (200...299).contains(meResp.statusCode) && meJSON["data"]["bootstrapMode"].yes
      return .success(SignInOptions(
        providers: [], passwordProvider: firstRun ? nil : passwordProvider, firstRun: firstRun
      ))
    } catch {
      return .failure(SignInProblem(reason: "offline"))
    }
  }

  public func signInWithPassword(providerID: String, email: String, password: String, intent: SignInIntent) async {
    guard busyProvider == nil else { return }
    busyProvider = providerID
    problem = nil
    let addAccount: Bool = if case .addAccount = intent { true } else { false }
    let outcome = await store.signInWithPassword(email: email, password: password, addAccount: addAccount)
    guard case .signedIn(let signed) = outcome else {
      stop(with: Self.problemFromOutcome(outcome))
      return
    }
    stop(with: nil)
    onArrived?(intent, signed)
  }

  public func start(providerID: String, intent: SignInIntent) async {
    guard busyProvider == nil else { return }
    busyProvider = providerID
    problem = nil

    let state = Self.randomHex(bytes: 32)
    let verifier = Self.randomHex(bytes: 32)
    let theme = signInThemeProvider?() ?? "light"
    openState = state

    let pending = PendingSignInRecord(
      providerID: providerID, verifier: verifier, redirectURI: config.authCallbackURL, theme: theme, intent: intent
    )
    do {
      let encoded = JSONStringify.encode(pending)
      try await NessieSessionHost.startSignIn(state: state, record: encoded)
    } catch {
      stop(with: SignInProblem(reason: "failed"))
      return
    }

    let path = authorizePath(providerID: providerID, intent: intent, state: state, verifier: verifier, theme: theme)
    let authorizeURL: URL
    do {
      let (json, response) = try await store.http.readPublic(path)
      guard (200...299).contains(response.statusCode),
            let urlStr = json["data"]["authorizeUrl"].stringValue,
            let parsed = URL(string: urlStr),
            parsed.scheme == "https" || parsed.scheme == "http" else {
        try? await NessieSessionHost.dropSignIn(state: state)
        stop(with: (200...299).contains(response.statusCode)
          ? SignInProblem(reason: "failed")
          : Self.problemFromHTTP(
            status: response.statusCode, code: json["error"]["code"].stringValue,
            retryAfter: response.value(forHTTPHeaderField: "Retry-After")
          ))
        return
      }
      authorizeURL = parsed
    } catch {
      try? await NessieSessionHost.dropSignIn(state: state)
      stop(with: SignInProblem(reason: "offline"))
      return
    }

    let callback = await runWebAuthSession(url: authorizeURL, callbackScheme: config.scheme)
    switch callback {
    case .callback(let url):
      await finish(callbackURL: url.absoluteString)
    case .cancelled:
      if finishingState != state { stop(with: SignInProblem(reason: "cancelled")) }
    case .failed:
      try? await NessieSessionHost.dropSignIn(state: state)
      if finishingState != state { stop(with: SignInProblem(reason: "failed")) }
    }
  }

  public func finish(callbackURL: String) async {
    guard let url = URL(string: callbackURL),
          let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else {
      stop(with: SignInProblem(reason: "failed"))
      return
    }
    func only(_ name: String) -> String? {
      let matches = items.filter { $0.name == name }.compactMap(\.value)
      guard matches.count == 1, let first = matches.first, !first.isEmpty, first.count <= 4096 else { return nil }
      return first
    }
    let state = only("state")
    let code = only("code")
    let refused = only("error")
    if let state, finishingState == state { return }
    finishingState = state
    defer { if finishingState == state { finishingState = nil } }

    guard let state, let rawRecord = try? await NessieSessionHost.claimSignIn(state: state),
          let pending = try? JSONDecoder().decode(PendingSignInRecord.self, from: Data(rawRecord.utf8)) else {
      if busyProvider == nil || openState == state { stop(with: SignInProblem(reason: "expired")) }
      return
    }
    busyProvider = pending.providerID
    problem = nil
    guard let code else {
      stop(with: SignInProblem(reason: refused == "access_denied" ? "cancelled" : "failed"))
      return
    }

    if case .team(_, _, let expectedUserID, _) = pending.intent, store.session?.me.userID != expectedUserID {
      stop(with: SignInProblem(reason: "otherTeam"))
      return
    }
    let outcome = await exchangePending(pending, code: code)
    guard case .signedIn(let signed) = outcome else {
      stop(with: Self.problemFromOutcome(outcome))
      return
    }
    stop(with: nil)
    onArrived?(pending.intent, signed)
  }

  private func exchangePending(_ pending: PendingSignInRecord, code: String) async -> SessionOutcome {
    var locale: String?
    var orgID: String?
    var expectedOrg: String?
    var expectedTeam: String?
    var addAccount = false
    switch pending.intent {
    case .signIn(let org, _, _):
      orgID = org
      if pending.providerID == "uoa" { locale = chosenLanguageProvider?() }
    case .addAccount:
      addAccount = true
    case .team(let org, let team, _, _):
      expectedOrg = org
      expectedTeam = team
    }
    return await store.exchange(
      providerID: pending.providerID, code: code, codeVerifier: pending.verifier, redirectURI: pending.redirectURI,
      locale: locale, theme: pending.theme, organizationID: orgID,
      expectedTeamOrgID: expectedOrg, expectedTeamID: expectedTeam, addAccount: addAccount
    )
  }
}

extension SignInFlow {

  private enum AuthSessionOutcome { case callback(URL), cancelled, failed }

  private func runWebAuthSession(url: URL, callbackScheme: String) async -> AuthSessionOutcome {
    await withCheckedContinuation { continuation in
      let session = ASWebAuthenticationSession(url: url, callbackURLScheme: callbackScheme) { [weak self] url, error in
        self?.activeAuthSession = nil
        if let url {
          continuation.resume(returning: .callback(url))
        } else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
          continuation.resume(returning: .cancelled)
        } else {
          continuation.resume(returning: .failed)
        }
      }
      session.presentationContextProvider = self
      session.prefersEphemeralWebBrowserSession = false
      activeAuthSession = session
      if !session.start() {
        activeAuthSession = nil
        continuation.resume(returning: .failed)
      }
    }
  }

  public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap(\.windows)
      .first(where: \.isKeyWindow) ?? ASPresentationAnchor()
  }

  private func authorizePath(
    providerID: String, intent: SignInIntent, state: String, verifier: String, theme: String
  ) -> String {
    var items = [
      URLQueryItem(name: "state", value: state),
      URLQueryItem(name: "codeChallenge", value: Self.pkceChallenge(for: verifier)),
      URLQueryItem(name: "redirectUri", value: config.authCallbackURL),
      URLQueryItem(name: "theme", value: theme),
    ]
    switch intent {
    case .signIn(let orgID, let teamID, let chooseAccount):
      if let teamID { items.append(URLQueryItem(name: "teamHint", value: teamID)) }
      if let orgID { items.append(URLQueryItem(name: "organizationId", value: orgID)) }
      if chooseAccount { items.append(URLQueryItem(name: "prompt", value: "select_account")) }
    case .addAccount:
      items.append(URLQueryItem(name: "prompt", value: "select_account"))
    case .team(_, let teamID, _, _):
      items.append(URLQueryItem(name: "teamHint", value: teamID))
    }
    let encoded = ScreenBarRoutes.encodePathSegment(providerID)
    return ScreenBarRoutes.withQuery("/api/auth/providers/\(encoded)/authorize", items)
  }

  private func stop(with issue: SignInProblem?) {
    busyProvider = nil
    problem = issue
    if let issue { onFailed?(issue) }
  }

  public static func pkceChallenge(for verifier: String) -> String {
    let digest = SHA256.hash(data: Data(verifier.utf8))
    return Data(digest).base64EncodedString()
      .replacingOccurrences(of: "+", with: "-")
      .replacingOccurrences(of: "/", with: "_")
      .replacingOccurrences(of: "=", with: "")
  }

  public static func randomHex(bytes count: Int) -> String {
    var buffer = [UInt8](repeating: 0, count: count)
    _ = SecRandomCopyBytes(kSecRandomDefault, count, &buffer)
    return buffer.map { String(format: "%02x", $0) }.joined()
  }

  public static func problemFromOutcome(_ outcome: SessionOutcome) -> SignInProblem {
    switch outcome {
    case .unavailable(let status, let retry):
      if let retry, retry > 0 {
        return SignInProblem(reason: "limited", minutes: max(1, Int(ceil(Double(retry) / 60))))
      }
      return SignInProblem(reason: status == nil ? "offline" : "unavailable")
    case .reauthorise(let code, _, _):
      return SignInProblem(reason: reason(forCode: code))
    case .refused(let code):
      return SignInProblem(reason: reason(forCode: code))
    case .signedOut(let code):
      return SignInProblem(reason: code.map(reason(forCode:)) ?? "failed")
    case .signedIn:
      return SignInProblem(reason: "failed")
    }
  }

  public static func problemFromHTTP(status: Int, code: String?, retryAfter: String?) -> SignInProblem {
    if status == 429 {
      let secs = Int(retryAfter ?? "") ?? 60
      return SignInProblem(reason: "limited", minutes: max(1, Int(ceil(Double(secs) / 60))))
    }
    if let code, !code.isEmpty { return SignInProblem(reason: reason(forCode: code)) }
    return SignInProblem(reason: status >= 500 ? "unavailable" : "failed")
  }

  public static func reason(forCode code: String) -> String {
    switch code {
    case "INVALID_CREDENTIALS": return "credentials"
    case "ACCOUNT_LIMIT_REACHED": return "accountLimit"
    case "IDENTITY_CONFLICT", "EMAIL_CONFLICT": return "accountConflict"
    case "MEMBERSHIP_DEACTIVATED", "ORGANIZATION_DEACTIVATED": return "deactivated"
    case "MEMBERSHIP_ENDED", "NO_MEMBERSHIP": return "membershipEnded"
    case "TEAM_ACCESS_DENIED": return "accessDenied"
    case "ACCESS_UNAVAILABLE", "UOA_UNAVAILABLE": return "accessUnavailable"
    case "ACCESS_UNVERIFIED": return "accessUnverified"
    case "UNKNOWN_ROLE": return "roleUnknown"
    case "PROVIDER_UNAVAILABLE": return "providerGone"
    case "RATE_LIMITED": return "limited"
    default: return "failed"
    }
  }

  @MainActor
  public static func problemText(_ problem: SignInProblem, copy: CopyStore) -> String {
    let vars = problem.minutes.map { ["minutes": String($0)] } ?? [:]
    let text = copy.signIn("reasons.\(problem.reason)", vars)
    return text.isEmpty ? copy.signIn("reasons.failed") : text
  }
}
