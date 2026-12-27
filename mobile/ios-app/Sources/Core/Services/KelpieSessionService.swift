import Foundation
import NessieKelpieHost
import Security

/// Hosts the local Kelpie browser directly via `NessieKelpieIOSHost.shared` (zero Expo bridge),
/// follows `page.open` agent directives (`PageFollow`), and alerts on Dev coding session state
/// changes (`SessionWatch`).
@MainActor
public final class KelpieSessionService {
  private struct OpenedBrowser {
    let subject: String
    let session: String
    var installationID: String?
  }

  private struct SentMessage {
    let thread: String
    let path: String?
  }

  private struct SessionHeard: Equatable {
    let status: String
    let waitingReason: String
  }

  public var onClientIDChanged: (() -> Void)?
  public var onShowAccounts: (() -> Void)?
  public var onSignOutRequested: (() async -> Void)?
  public var onOpenAddress: ((String) -> Void)?
  public var onNotice: ((ShellNotice) -> Void)?

  private let copy: CopyStore
  private let store: SessionStore
  private let nav: NavController
  private let feed: ActivityFeed

  private let browserClientUUID = UUID().uuidString.lowercased()
  private var active = false
  private var foreground = true
  private var personKey: String?
  private var nonce: String?
  private var opened: OpenedBrowser?
  private var threadsByScreen: [String: String] = [:]
  private var watchingKey: String?
  private var stopPresentations: (() -> Void)?
  private var ackedPresentations: Set<String> = []

  private var sentMessages: [(id: String, info: SentMessage)] = []
  private var stopPageFollow: (() -> Void)?

  private var heardSessions: [String: SessionHeard] = [:]
  private var stopSessionWatch: (() -> Void)?

  private static let programs: [String: String] = [
    "claude": "Claude Code", "codex": "Codex", "terminal": "Terminal",
  ]

  public init(copy: CopyStore, store: SessionStore, nav: NavController, feed: ActivityFeed) {
    self.copy = copy
    self.store = store
    self.nav = nav
    self.feed = feed
  }

  public var browserClientID: String? {
    active && nonce != nil ? browserClientUUID : nil
  }

  public func start(foreground isFront: Bool) {
    foreground = isFront
    guard let me = store.session?.me else { return }
    let nextPerson = "\(me.userID)|\(me.uoaSubject ?? "")"
    if let existing = personKey, existing != nextPerson {
      resetBrowser()
    } else if opened != nil {
      Task { [weak self] in try? await self?.sendBrowser(["action": "deauthorize"]) }
    }
    personKey = nextPerson
    active = true
    prepareBrowser()
    updateSessionWatch()
    updatePresentationWatch()
    updatePageFollow()
  }

  public func stop(personLeft: Bool) {
    active = false
    threadsByScreen.removeAll()
    sentMessages.removeAll()
    heardSessions.removeAll()
    stopPresentations?()
    stopPresentations = nil
    watchingKey = nil
    stopPageFollow?()
    stopPageFollow = nil
    stopSessionWatch?()
    stopSessionWatch = nil
    if personLeft {
      personKey = nil
      resetBrowser()
    }
  }

  public func setForeground(_ isFront: Bool) {
    foreground = isFront
    if isFront, active { prepareBrowser() }
    updatePresentationWatch()
    updatePageFollow()
    updateSessionWatch()
  }

  public func onNavigationChanged() {
    updatePageFollow()
  }

  public func showBrowser(screen: String, thread: String) {
    threadsByScreen.removeValue(forKey: screen)
    if !thread.isEmpty { threadsByScreen[screen] = thread }
    updatePresentationWatch()
  }

  public func rememberSentMessage(_ value: String) {
    let parts = value.split(separator: "/", maxSplits: 1).map(String.init)
    guard parts.count == 2, !parts[0].isEmpty, !parts[1].isEmpty else { return }
    guard let visit = nav.state.activeVisit else { return }
    let path = ScreenBarRoutes.normalizePathname(visit.address)
    sentMessages.removeAll { $0.id == parts[1] }
    sentMessages.append((parts[1], SentMessage(thread: parts[0], path: path == "/channels/new" ? nil : path)))
    if sentMessages.count > 50 { sentMessages.removeFirst() }
    updatePageFollow()
  }

  public func openBrowser() async throws {
    let browser = try await presentBrowser()
    Task { [weak self] in try? await self?.authorizeBrowser(browser) }
  }

  // MARK: - Kelpie Native Host

  private func prepareBrowser() {
    guard nonce == nil else { return }
    let before = browserClientID
    if let issued = NessieKelpieIOSHost.shared.prepare(emit: { [weak self] text in
      Task { @MainActor [weak self] in self?.handleBrowserRequest(text) }
    }) {
      nonce = issued
    }
    if before != browserClientID {
      onClientIDChanged?()
      updatePresentationWatch()
    }
  }

  private func resetBrowser() {
    if let current = nonce { NessieKelpieIOSHost.shared.retire(binding: current) }
    nonce = nil
    opened = nil
  }

  private func presentBrowser() async throws -> OpenedBrowser {
    prepareBrowser()
    guard nonce != nil else { throw APIFailure(status: 503, code: "NO_BROWSER", retryAfter: nil) }
    guard let subject = store.session?.me.uoaSubject, !subject.isEmpty else {
      throw APIFailure(status: 401, code: "NO_UOA_SUBJECT", retryAfter: nil)
    }
    let current = (opened?.subject == subject)
      ? (opened ?? OpenedBrowser(subject: subject, session: randomHex(32)))
      : OpenedBrowser(subject: subject, session: randomHex(32))
    opened = current
    do {
      try await sendBrowser(["action": "openLocal", "profile": ["subject": subject, "session": current.session]])
    } catch {
      if opened?.session == current.session { resetBrowser() }
      throw error
    }
    return current
  }

  private func authorizeBrowser(_ target: OpenedBrowser) async throws {
    do {
      let grant = try await fetchKelpieGrant()
      guard opened?.session == target.session, grant["subject"].text == target.subject else {
        throw SessionEndedError()
      }
      try await sendBrowser(["action": "authorize", "grant": grant.toAny()])
    } catch {
      if opened?.session == target.session { try? await sendBrowser(["action": "deauthorize"]) }
      throw error
    }
  }

  private func fetchKelpieGrant() async throws -> JSONValue {
    try await store.http.readData("/api/v1/integrations/kelpie/session", method: "POST", body: [:])
  }

  private func sendBrowser(_ payload: [String: Any], requestID: String = UUID().uuidString.lowercased()) async throws {
    guard let nonce else { throw APIFailure(status: 503, code: "NO_BROWSER", retryAfter: nil) }
    var envelope = payload
    envelope["type"] = "nessie:kelpie"
    envelope["protocolVersion"] = 1
    envelope["nonce"] = nonce
    envelope["requestId"] = requestID
    try await NessieKelpieIOSHost.shared.receive(JSONStringify.object(envelope))
  }

  private func handleBrowserRequest(_ text: String) {
    let json = JSONValue.decode(text)
    guard let opened, json["nonce"].text == nonce, json["session"].text == opened.session else { return }
    let action = json["action"].text
    if action == "connection" {
      let inst = json["installationId"].text
      if !inst.isEmpty { self.opened?.installationID = inst }
    } else if action == "signIn" {
      onShowAccounts?()
    } else if action == "signOut" {
      resetBrowser()
      onShowAccounts?()
      Task { await onSignOutRequested?() }
    } else {
      let reqID = json["requestId"].text
      Task { [weak self] in await self?.renewBrowserSession(target: opened, requestID: reqID) }
    }
  }

  private func renewBrowserSession(target: OpenedBrowser, requestID: String) async {
    do {
      let grant = try await fetchKelpieGrant()
      if opened?.session == target.session {
        try? await sendBrowser(["action": "session", "grant": grant.toAny()], requestID: requestID)
      }
    } catch {
      guard opened?.session == target.session else { return }
      let status = (error as? APIFailure)?.status ?? 503
      try? await sendBrowser(["action": "reject", "status": status], requestID: requestID)
    }
  }

}

extension KelpieSessionService {
  // MARK: - Assistant Kelpie Presentations

  private func updatePresentationWatch() {
    let thread = foreground ? threadsByScreen.values.first : nil
    let cid = browserClientID
    let gen = store.session?.generation
    let key = (active && thread != nil && cid != nil && gen != nil) ? "\(gen ?? ""):\(thread ?? "")" : nil
    guard key != watchingKey else { return }
    watchingKey = key
    stopPresentations?()
    stopPresentations = nil
    guard let thread, let cid, active else { return }
    let follower = ActivityFeed.Follower(
      onJoined: { [weak self] in Task { await self?.reconcilePresentations(threadID: thread, clientID: cid) } },
      onLost: { [weak self] in Task { await self?.reconcilePresentations(threadID: thread, clientID: cid) } },
      onEvent: { [weak self] name, data in
        guard name == "kelpie.presentation",
              data["clientId"].text == cid, data["threadId"].text == thread else { return }
        Task { await self?.reconcilePresentations(threadID: thread, clientID: cid) }
      }
    )
    stopPresentations = feed.follow(follower)
    Task { [weak self] in await self?.reconcilePresentations(threadID: thread, clientID: cid) }
  }

  private func reconcilePresentations(threadID: String, clientID: String) async {
    let query = "threadId=\(threadID)&clientId=\(clientID)"
    let path = "/api/v1/integrations/kelpie/presentations?\(query)"
    guard let data = try? await store.http.readData(path) else { return }
    for row in data["requests"].arrayValue {
      let id = row["id"].text
      guard !id.isEmpty, !ackedPresentations.contains(id),
            row["clientId"].text == clientID, row["threadId"].text == threadID else { continue }
      let installationID: String?
      do {
        let browser = try await presentBrowser()
        try await authorizeBrowser(browser)
        installationID = opened?.installationID
      } catch {
        installationID = nil
      }
      let body: [String: Any] = installationID.map { ["clientId": clientID, "status": "ready", "installationId": $0] }
        ?? ["clientId": clientID, "status": "failed"]
      if let res = try? await store.http.readData(
        "/api/v1/integrations/kelpie/presentations/\(id)?\(query)", method: "POST", body: body
      ), res["acknowledged"].boolValue == true {
        ackedPresentations.insert(id)
      }
    }
  }

  // MARK: - Page Follow (`page.open`)

  private func updatePageFollow() {
    let wanted = active && foreground && sentMessages.contains(where: { isAtSent($0.info) })
    guard wanted != (stopPageFollow != nil) else { return }
    stopPageFollow?()
    stopPageFollow = nil
    guard wanted else { return }
    stopPageFollow = feed.follow(ActivityFeed.Follower(onEvent: { [weak self] name, data in
      guard let self, name == "page.open" else { return }
      let msgID = data["messageId"].text
      let page = data["path"].text
      guard let sent = self.sentMessages.first(where: { $0.id == msgID })?.info,
            self.isAtSent(sent),
            page.hasPrefix("/"),
            SurfaceRegistry.shared.match(ScreenBarRoutes.normalizePathname(page)) != nil else { return }
      self.onOpenAddress?(page)
    }))
  }

  private func isAtSent(_ sent: SentMessage) -> Bool {
    guard let visit = nav.state.activeVisit else { return false }
    let here = ScreenBarRoutes.normalizePathname(visit.address)
    return here == sent.path || here.split(separator: "/").map(String.init).contains(sent.thread)
  }

  // MARK: - Dev Session Notifier

  private func updateSessionWatch() {
    let wanted = active && foreground
    guard wanted != (stopSessionWatch != nil) else { return }
    stopSessionWatch?()
    stopSessionWatch = nil
    guard wanted else { return }
    stopSessionWatch = feed.follow(ActivityFeed.Follower(onEvent: { [weak self] name, data in
      guard name == "executor.session.changed" else { return }
      Task { await self?.handleSessionEvent(data) }
    }))
  }

  private func handleSessionEvent(_ data: JSONValue) async {
    let executorID = data["executorId"].text
    let sessionID = data["sessionId"].text
    guard !executorID.isEmpty, !sessionID.isEmpty else { return }
    let status = data["status"].text
    let reason = data["waitingReason"].text
    let key = "\(executorID):\(sessionID)"
    let previous = heardSessions[key]
    let current = SessionHeard(status: status, waitingReason: reason)
    heardSessions[key] = current
    guard let noticeKind = Self.sessionNoticeKind(previous: previous, current: current),
          store.session?.me.focusModeEnabled != true else { return }
    if let visit = nav.state.activeVisit {
      let path = ScreenBarRoutes.normalizePathname(visit.address)
      if path == "/dev/\(executorID)/\(sessionID)" || path == "/dev/t3/\(executorID)/\(sessionID)" { return }
    }
    guard let rows = try? await store.http.readData("/api/v1/executors/executor-sessions?limit=100").arrayValue,
          let row = rows.first(where: { $0["executorId"].text == executorID && $0["sessionId"].text == sessionID }),
          row["shared"].boolValue != true else { return }
    let agent = row["agent"].text
    let program = Self.programs[agent] ?? (agent.isEmpty ? "T3" : agent)
    let title = copy.nav("sessionNotice.\(noticeKind)", ["program": program])
    let body = copy.nav("sessionNotice.body", [
      "title": row["title"].text, "computer": row["executorLabel"].text,
    ])
    onNotice?(ShellNotice(
      title: title, body: body, actionLabel: copy.nav("sessionNotice.open"),
      onAction: { [weak self] in self?.onOpenAddress?("/dev/\(executorID)/\(sessionID)") }
    ))
  }

  private static func sessionNoticeKind(previous: SessionHeard?, current: SessionHeard) -> String? {
    guard previous != current else { return nil }
    if current.status == "waiting_input" { return "waiting" }
    if previous?.status == "running" && current.status == "idle" { return "finished" }
    return nil
  }

  private func randomHex(_ count: Int) -> String {
    var bytes = [UInt8](repeating: 0, count: count)
    _ = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
    return bytes.map { String(format: "%02x", $0) }.joined()
  }
}
