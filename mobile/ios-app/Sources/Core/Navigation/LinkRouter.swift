import Foundation

/// Routes Universal Links, custom URL schemes (`nessie://`, `nessie-family://`, `nessie-dictation://`),
/// OAuth callbacks, and tapped push notifications while holding navigation while a user is actively editing.
@MainActor
public final class LinkRouter {
  public enum LinkKind {
    case open(address: String)
    case team(host: String, slug: String, address: String)
    case signIn(callbackURL: String)
    case consent(callbackURL: String)
    case dictation
    case outside(url: URL)
    case refused
  }

  public var isSignedIn: (() -> Bool)?
  public var activeTeam: (() -> (organizationID: String, teamID: String)?)?
  public var onOpenAddress: ((String) -> Void)?
  public var onSignInCallback: ((String) -> Void)?
  public var onOpenDictation: (() -> Void)?
  public var onOpenOutside: ((URL) -> Void)?
  public var onRefused: (() -> Void)?
  public var onSwitchTeam: ((TeamChoice, String) async -> Bool)?
  public var onFetchHostTeam: ((String, String) async -> (organizationID: String, teamID: String)?)?

  private let config: AppConfig
  private var editingHeld = false
  private var heldPushAddress: String?
  private var waitingAction: (() -> Void)?
  private var latestTurn = 0

  private static let workSections: Set<String> = [
    "admin", "alerts", "browser-window", "calendar", "channels", "comms", "dev", "documents",
    "feedback", "finance", "knowledge-base", "mail", "news", "projects", "search", "settings",
    "threads", "unread-messages",
  ]
  private static let reservedSubdomains: Set<String> = [
    "api", "app", "assets", "docs", "downloads", "family", "mailout", "www",
  ]

  public init(config: AppConfig) {
    self.config = config
  }

  public func receivePush(address: String) {
    if editingHeld {
      heldPushAddress = address
      return
    }
    arrive(address)
  }

  public func hold(editing: Bool) {
    editingHeld = editing
    if !editing, let pending = heldPushAddress {
      heldPushAddress = nil
      arrive(pending)
    }
  }

  public func receive(url: URL) {
    receive(urlString: url.absoluteString)
  }

  public func receive(urlString: String) {
    switch classify(urlString) {
    case .open(let address): arrive(address)
    case .signIn(let callbackURL): onSignInCallback?(callbackURL)
    case .consent: break
    case .dictation: onOpenDictation?()
    case .outside(let url): onOpenOutside?(url)
    case .team(let host, let slug, let address):
      whenSignedIn { [weak self] in await self?.openTeam(host: host, slug: slug, address: address) }
    case .refused: onRefused?()
    }
  }

  public func follow(urlString: String) {
    switch classify(urlString) {
    case .open(let address): arrive(address)
    case .team(let host, let slug, let address):
      whenSignedIn { [weak self] in await self?.openTeam(host: host, slug: slug, address: address) }
    case .outside(let url): onOpenOutside?(url)
    default:
      if let url = URL(string: urlString), url.scheme == "http" || url.scheme == "https" {
        onOpenOutside?(url)
      }
    }
  }

  public func resume() {
    let action = waitingAction
    waitingAction = nil
    action?()
  }

  public func forget() {
    latestTurn += 1
    waitingAction = nil
    heldPushAddress = nil
  }

  public func classify(_ value: String) -> LinkKind {
    guard value.count <= 4096,
          !value.contains("\\"),
          !value.unicodeScalars.contains(where: { $0.value < 0x20 || $0.value == 0x7f })
    else { return .refused }
    if matchesCallback(value, expected: config.authCallbackURL) { return .signIn(callbackURL: value) }
    if matchesCallback(value, expected: config.consentCallbackURL) { return .consent(callbackURL: value) }
    if value.lowercased().hasPrefix("nessie-dictation://") { return .dictation }
    if let hosted = parseHostedLink(value) { return hosted }
    guard let url = URL(string: value), let scheme = url.scheme?.lowercased() else { return .refused }
    if scheme == config.scheme.lowercased() {
      let path = "/" + [url.host, url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))]
        .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "/")
      let query = url.query.map { "?\($0)" } ?? ""
      return .open(address: path + query)
    }
    guard (scheme == "https" || scheme == "http"), url.user == nil, url.password == nil else { return .refused }
    if isAdminDocument(url) { return .open(address: addressInAdmin(url)) }
    return .outside(url: url)
  }

  private func matchesCallback(_ value: String, expected: String) -> Bool {
    guard let actual = URL(string: value), let target = URL(string: expected) else { return false }
    return actual.scheme?.lowercased() == target.scheme?.lowercased()
      && actual.host?.lowercased() == target.host?.lowercased()
      && actual.path == target.path
  }

  private func parseHostedLink(_ value: String) -> LinkKind? {
    guard let url = URL(string: value),
          url.scheme?.lowercased() == "https",
          url.port == nil, url.user == nil, url.password == nil,
          let host = url.host?.lowercased()
    else { return nil }
    let suffix = (url.query.map { "?\($0)" } ?? "") + (url.fragment.map { "#\($0)" } ?? "")
    if config.isFamily {
      guard host == "family.nessie.works" else { return nil }
      if url.path == "/app" || url.path == "/app/" { return .open(address: "/family\(suffix)") }
      guard url.path.hasPrefix("/app/") else { return nil }
      let inner = String(url.path.dropFirst("/app".count))
      return (inner == "/family" || inner.hasPrefix("/family/")) ? .open(address: inner + suffix) : nil
    }
    if host == "app.nessie.works" {
      return isWorkPath(url.path) ? .open(address: url.path + suffix) : nil
    }
    guard host.hasSuffix(".nessie.works") else { return nil }
    let sub = String(host.dropLast(".nessie.works".count))
    guard !sub.contains("."), !Self.reservedSubdomains.contains(sub) else { return nil }
    let parts = url.path.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
    guard parts.count >= 2 else { return nil }
    let slug = parts[0]
    let inner = "/" + parts.dropFirst().joined(separator: "/")
    return isWorkPath(inner) ? .team(host: host, slug: slug, address: inner + suffix) : nil
  }

  private func isWorkPath(_ path: String) -> Bool {
    let first = path.split(separator: "/").first.map(String.init) ?? ""
    return Self.workSections.contains(first)
  }

  private func isAdminDocument(_ url: URL) -> Bool {
    guard let admin = URL(string: config.adminURL) else { return false }
    return url.scheme?.lowercased() == admin.scheme?.lowercased()
      && url.host?.lowercased() == admin.host?.lowercased()
      && url.port == admin.port
  }

  private func addressInAdmin(_ url: URL) -> String {
    let adminFolder = (URL(string: config.adminURL)?.path ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    let path: String
    if !adminFolder.isEmpty, url.path == "/\(adminFolder)" || url.path.hasPrefix("/\(adminFolder)/") {
      let stripped = String(url.path.dropFirst(adminFolder.count + 1))
      path = stripped.isEmpty ? "/" : stripped
    } else {
      path = url.path.isEmpty ? "/" : url.path
    }
    let query = url.query.map { "?\($0)" } ?? ""
    let frag = url.fragment.map { "#\($0)" } ?? ""
    return path + query + frag
  }

  private func whenSignedIn(_ work: @escaping () async -> Void) {
    if isSignedIn?() == true {
      Task { await work() }
    } else {
      waitingAction = { [weak self] in self?.whenSignedIn(work) }
    }
  }

  private func arrive(_ address: String) {
    if let approval = approvalTeam(address) {
      switch approval {
      case .invalid: onRefused?()
      case .team(let orgID, let teamID):
        whenSignedIn { [weak self] in await self?.openInTeam(orgID: orgID, teamID: teamID, address: address) }
      }
      return
    }
    latestTurn += 1
    waitingAction = nil
    onOpenAddress?(address)
  }

  private enum ApprovalTarget {
    case invalid
    case team(organizationID: String, teamID: String)
  }

  private func approvalTeam(_ address: String) -> ApprovalTarget? {
    let path = ScreenBarRoutes.normalizePathname(address)
    guard ["/settings/security", "/admin/security", "/admin/personal/security"].contains(path) else { return nil }
    let items = ScreenBarRoutes.queryItems(ScreenBarRoutes.queryOf(address))
    let hasOrg = items.contains(where: { $0.name == "approvalOrg" })
    let hasTeam = items.contains(where: { $0.name == "approvalTeam" })
    guard hasOrg || hasTeam else { return nil }
    let auth = items.first(where: { $0.name == "authorize" })?.value ?? ""
    let org = items.first(where: { $0.name == "approvalOrg" })?.value ?? ""
    let team = items.first(where: { $0.name == "approvalTeam" })?.value ?? ""
    guard !auth.isEmpty, !org.isEmpty, !team.isEmpty else { return .invalid }
    return .team(organizationID: org, teamID: team)
  }

  private func openTeam(host: String, slug: String, address: String) async {
    latestTurn += 1
    let turn = latestTurn
    guard let target = await onFetchHostTeam?(host, slug), turn == latestTurn else {
      if turn == latestTurn { onRefused?() }
      return
    }
    if await enterTeam(orgID: target.organizationID, teamID: target.teamID, turn: turn, address: address) {
      arrive(address)
    }
  }

  private func openInTeam(orgID: String, teamID: String, address: String) async {
    latestTurn += 1
    let turn = latestTurn
    if await enterTeam(orgID: orgID, teamID: teamID, turn: turn, address: address) {
      latestTurn += 1
      waitingAction = nil
      onOpenAddress?(address)
    }
  }

  private func enterTeam(orgID: String, teamID: String, turn: Int, address: String) async -> Bool {
    if let current = activeTeam?(), current.organizationID == orgID, current.teamID == teamID {
      return turn == latestTurn
    }
    let switched = await onSwitchTeam?(.uoa(organizationID: orgID, teamID: teamID), address) ?? false
    return switched && turn == latestTurn
  }
}
