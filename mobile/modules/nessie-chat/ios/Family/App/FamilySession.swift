import AuthenticationServices
import Combine
import UIKit

/// The person's sign-in to Nessie Family, kept by the app itself. Signing in happens once on the
/// system's own sign-in sheet; from then on the app renews its access by itself, before it runs
/// out and whenever it comes back to the front, and every native screen reads through `api`.
@MainActor
final class FamilySession: NSObject, ObservableObject {
  enum Phase: Equatable {
    /// Reading the stored sign-in.
    case starting
    case signedOut
    case signingIn
    /// Signed in, with no family yet: the person names one.
    case naming
    case signedIn
  }

  /// What the person is told when something stood in the way (a key of `app.signIn.problem.*`).
  enum Problem: String { case offline, refused, noAccess, busy, ended }

  @Published private(set) var phase: Phase = .starting
  @Published private(set) var problem: Problem?
  @Published private(set) var account: ChatValue = .null
  /// The family's reader, replaced when the person or the family changes.
  @Published private(set) var api: ChatAPI?

  static let owner = "family"
  private let client: FamilyAuthClient
  private let store: FamilyCredentialStore
  /// A sign-in sheet that shares nothing with Safari, for a walkthrough that signs in unattended.
  private let privateSheet: Bool
  private var token = ""
  private var renewal: Task<Bool, Never>?
  private var timer: Task<Void, Never>?
  private var lastRefusal = Date.distantPast
  private var sheet: ASWebAuthenticationSession?
  private var familyKey = UUID().uuidString
  private var newFamily = false

  init(endpoint: URL, store: FamilyCredentialStore? = nil, privateSheet: Bool = false) {
    client = FamilyAuthClient(endpoint: endpoint)
    let account = (endpoint.host ?? "") + (endpoint.port.map { ":\($0)" } ?? "")
    self.store = store ?? .keychain(account: account)
    self.privateSheet = privateSheet
    super.init()
  }

  var viewer: FamilyViewer? {
    guard let api, phase == .signedIn else { return nil }
    let name = api.teams.first { $0.id == api.teamID }?.label ?? ""
    return FamilyViewer(account: account, teamID: api.teamID, teamName: name)
  }

  /// Whether this sign-in has just made its family; answers yes once.
  func takeNewFamily() -> Bool {
    defer { newFamily = false }
    return newFamily
  }

  /// The person's other families, for the switcher on Me.
  var families: [ChatValue] { account["uoaTeams"].items.filter { $0["interface"].text == "family" } }

  // MARK: Starting and renewing

  /// Picks up the stored sign-in. With no answer from the server it keeps trying by itself.
  func start() async {
    guard phase == .starting else { return }
    guard store.read() != nil else {
      phase = .signedOut
      return
    }
    var waits = [2, 5, 15, 30].makeIterator()
    var wait = 2
    while phase == .starting, !Task.isCancelled {
      if await renew() { return }
      guard phase == .starting else { return }
      problem = .offline
      wait = waits.next() ?? wait
      try? await Task.sleep(for: .seconds(wait))
    }
  }

  /// One renewal at a time: the credential works once, so a second caller waits for the first.
  @discardableResult
  func renew() async -> Bool {
    if let renewal { return await renewal.value }
    guard let credential = store.read() else {
      end(.ended)
      return false
    }
    let task = Task { [client] () -> Bool in
      do {
        let grant = try await client.renew(credential: credential)
        try await self.land(grant)
        return true
      } catch FamilyAuthFailure.signedOut {
        self.end(.ended)
      } catch FamilyAuthFailure.busy(let seconds) {
        self.schedule(after: TimeInterval(max(seconds, 5)))
      } catch {
        if self.phase == .signedIn { self.schedule(after: 15) }
      }
      return false
    }
    renewal = task
    defer { renewal = nil }
    return await task.value
  }

  /// A screen was refused with the access it holds. One renewal answers a burst of refusals.
  func refused() {
    guard phase == .signedIn, Date().timeIntervalSince(lastRefusal) > 12 else { return }
    lastRefusal = Date()
    Task { await renew() }
  }

  /// The app came back to the front: access that is about to run out is renewed now.
  func returned() {
    guard phase == .signedIn else { return }
    let expiry = FamilyGrant(token: token, account: .null, credential: nil).expiry ?? .distantPast
    if expiry.timeIntervalSinceNow < 300 { Task { await renew() } }
  }

  private func schedule(after seconds: TimeInterval) {
    timer?.cancel()
    timer = Task { [weak self] in
      try? await Task.sleep(for: .seconds(max(seconds, 1)))
      guard !Task.isCancelled else { return }
      await self?.renew()
    }
  }

  // MARK: Signing in and out

  func signIn(team: String? = nil) async {
    guard phase == .signedOut || phase == .naming else { return }
    phase = .signingIn
    problem = nil
    var attempt = FamilySignInAttempt()
    do {
      let page = try await client.signInPage(&attempt, team: team)
      let callback = try await present(page)
      let code = try FamilyAuthClient.code(from: callback, attempt: attempt)
      try await land(try await client.exchange(code: code, attempt: attempt))
    } catch FamilyAuthFailure.wantsFamily(let wanted) where team == nil {
      // The sheet again, asking for the family by name; the provider knows the person by now.
      phase = .signedOut
      await signIn(team: wanted)
    } catch {
      fail(error)
    }
  }

  private func fail(_ error: Error) {
    switch error {
    case FamilyAuthFailure.cancelled: problem = nil
    case FamilyAuthFailure.busy: problem = .busy
    case FamilyAuthFailure.refused(let code):
      problem = ["SERVICE_ACCESS_DENIED", "UOA_ROLE_UNRECOGNIZED"].contains(code) ? .noAccess : .refused
    case FamilyAuthFailure.wantsFamily: problem = .refused
    default: problem = .offline
    }
    if phase != .naming { phase = .signedOut }
  }

  private func present(_ page: URL) async throws -> URL {
    try await withCheckedThrowingContinuation { continuation in
      let sheet = ASWebAuthenticationSession(url: page, callbackURLScheme: FamilyAuthClient.scheme) { url, error in
        if let url {
          continuation.resume(returning: url)
        } else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
          continuation.resume(throwing: FamilyAuthFailure.cancelled)
        } else {
          continuation.resume(throwing: FamilyAuthFailure.unreachable)
        }
      }
      sheet.presentationContextProvider = self
      sheet.prefersEphemeralWebBrowserSession = privateSheet
      self.sheet = sheet
      if !sheet.start() { continuation.resume(throwing: FamilyAuthFailure.unreachable) }
    }
  }

  /// Takes a grant in: its credential is stored before its access is used, and a sign-in that
  /// arrived in another kind of team moves to the person's family.
  private func land(_ grant: FamilyGrant) async throws {
    if let credential = grant.credential { store.write(credential) }
    guard let credential = store.read() else { throw FamilyAuthFailure.unreachable }
    if grant.account["context"]["teamInterface"].text == "family" { return admit(grant) }
    token = grant.token
    account = grant.account
    guard let family = families.first else {
      phase = .naming
      return
    }
    do {
      let moved = try await client.choose(
        organization: family["organizationId"].text, team: family["teamId"].text, token: grant.token,
        credential: credential)
      if let next = moved.credential { store.write(next) }
      admit(moved)
    } catch FamilyAuthFailure.refused {
      throw FamilyAuthFailure.wantsFamily(family["teamId"].text)
    }
  }

  /// The person names their family; the server makes it and the sign-in moves into it.
  func createFamily(named name: String) async {
    guard phase == .naming, let credential = store.read() else { return }
    problem = nil
    do {
      let made = try await client.createFamily(name: name, key: familyKey, token: token)
      familyKey = UUID().uuidString
      newFamily = true
      do {
        let moved = try await client.choose(
          organization: made.organization, team: made.team, token: token, credential: credential)
        if let next = moved.credential { store.write(next) }
        admit(moved)
      } catch FamilyAuthFailure.refused {
        // The provider wants the person there before it lets them into the new family.
        await signIn(team: made.team)
      }
    } catch {
      fail(error)
    }
  }

  /// Moves to another of the person's families.
  func choose(_ family: ChatValue) async {
    guard phase == .signedIn, let credential = store.read() else { return }
    do {
      let moved = try await client.choose(
        organization: family["organizationId"].text, team: family["teamId"].text, token: token,
        credential: credential)
      if let next = moved.credential { store.write(next) }
      admit(moved)
    } catch FamilyAuthFailure.refused {
      // The provider wants the person there for this one: the sign-in sheet, asking for that family.
      retire()
      phase = .signedOut
      await signIn(team: family["teamId"].text)
    } catch {
      problem = .offline
    }
  }

  func signOut() async {
    let credential = store.read()
    let access = token
    store.clear()
    end(nil)
    if !access.isEmpty { await client.signOut(token: access, credential: credential) }
  }

  private func admit(_ grant: FamilyGrant) {
    token = grant.token
    account = grant.account
    let context = grant.account["context"]
    let user = grant.account["user"].id
    let generation = [Self.owner, user, context["teamId"].text].joined(separator: ".")
    if api?.generation != generation { retire() }
    let teams = families.map {
      ["id": $0["avatarTeamId"].text.isEmpty ? $0["teamId"].text : $0["avatarTeamId"].text, "label": $0["label"].text,
        "image": ""]
    }
    let directory = (try? JSONSerialization.data(withJSONObject: teams)).flatMap { String(data: $0, encoding: .utf8) }
    ChatSessions.shared.admit(
      ["owner": Self.owner, "path": "/family", "userId": user, "teamId": context["teamId"].text,
        "organizationId": context["organizationId"].text, "generation": generation, "token": grant.token,
        "teams": directory ?? "[]"],
      origin: client.endpoint.absoluteString)
    let reader = ChatSessions.shared.sessions[Self.owner]
    reader?.authorizationFailed = { [weak self] in self?.refused() }
    if api !== reader { api = reader }
    problem = nil
    phase = reader == nil ? .signedOut : .signedIn
    // Two minutes before the access runs out, as the web session renews.
    schedule(after: (grant.expiry?.timeIntervalSinceNow ?? 1500) - 120)
  }

  private func retire() {
    timer?.cancel()
    ChatSessions.shared.retire("")
    api = nil
  }

  private func end(_ reason: Problem?) {
    retire()
    // A phone or tablet is often shared: nothing this person read stays on it.
    ChatSessions.clearCachedHome()
    if reason != nil { store.clear() }
    token = ""
    account = .null
    problem = reason
    phase = .signedOut
  }
}

extension FamilySession: ASWebAuthenticationPresentationContextProviding {
  nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
    MainActor.assumeIsolated {
      UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        .flatMap(\.windows).first(where: \.isKeyWindow) ?? ASPresentationAnchor()
    }
  }
}
