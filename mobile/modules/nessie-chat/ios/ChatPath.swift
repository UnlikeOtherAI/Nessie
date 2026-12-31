import Foundation

/// A conversation, inbox, alerts, info, or tool address handled natively (`/channels/<room>/threads/...`,
/// `/channels/inbox/...`, legacy `/mail/...`, `/threads`, `/unread-messages`). The query is never part of a segment.
enum ChatPath {
  enum InboxTriageScope: Equatable, Hashable {
    case all
    case project(String)
    case direct
    case shared
  }

  enum UnreadSection: String, CaseIterable, Identifiable {
    case all, projects, direct, shared
    var id: String { rawValue }

    init(path: String) {
      self = ChatPath.query(path, "section").flatMap(Self.init(rawValue:)) ?? .all
    }

    func includes(_ group: InboxTriageScope) -> Bool {
      switch group {
      case .project: return self == .all || self == .projects
      case .direct: return self == .all || self == .direct
      case .shared: return self == .all || self == .shared
      case .all: return false
      }
    }
  }

  /// Construct one write per visible group, even when it contains many channels.
  static func unreadRequests(for entries: [InboxTriageScope]) -> [[String: String]] {
    var seen = Set<InboxTriageScope>()
    return entries.compactMap { group in
      guard seen.insert(group).inserted else { return nil }
      switch group {
      case .project(let id): return id.isEmpty ? nil : ["scope": "project", "projectId": id]
      case .direct: return ["scope": "direct"]
      case .shared: return ["scope": "shared"]
      case .all: return nil
      }
    }
  }

  struct MailAccountRouteRef: Equatable, Hashable {
    let source: String
    let accountID: String
  }

  struct MailComposeRouteTarget: Equatable, Hashable {
    var account: MailAccountRouteRef?
    var folder: String?
    var threadID: String?
    var draftID: String?
    /// The agent's mail card this email was prepared on. The server's card says who it goes to.
    var agentCardID: String?
    var replyMessageID: String?
    var mode: String?
    var to: String?
    var subject: String?
    var body: String?
  }

  enum InboxRoute: Equatable, Hashable {
    /// Every mailbox of the person, and the way to connect another.
    case mailAccounts
    case mailInbox(account: MailAccountRouteRef?, folder: String?, filter: String?)
    case mailThread(account: MailAccountRouteRef, threadID: String, folder: String?)
    case mailCompose(MailComposeRouteTarget)
    case threads
    case unread(InboxTriageScope)
  }

  static let validTabs: Set<String> = [
    "conversations", "messages", "files", "to-dos", "triggers", "automations", "agents",
  ]
  /// A conversation also offers its tickets, which its info pages do not.
  static let validRoomTabs = validTabs.union(["tickets"])
  static let validInfoSections: Set<String> = [
    "general", "agents", "notifications", "responses", "automations", "webhooks",
  ]
  static let validAlertsQueryKeys: Set<String> = ["unread", "cursor", "page", "direction", "limit"]
  private static let mailSources: Set<String> = ["gmail", "microsoft", "mailbox"]
  private static let connectedMailQueryKeys: Set<String> = [
    "filter", "folder", "mode", "reply", "replyAll", "forward", "threadId", "draftId", "new", "compose", "agentCard",
  ]

  static func pathname(_ path: String) -> String {
    String(path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first ?? "")
  }
  /// Message, research and section links reuse a conversation. Inbox filters and every
  /// other route keep their own full identities.
  static func retainedKey(_ path: String) -> String {
    let items = parts(path)
    guard items.first == "channels", items.count >= 2, isUUID(items[1]),
      items.count == 2 || ((items.count == 4 || (items.count == 6 && items[4] == "replies"))
        && items[2] == "threads" && isUUID(items[3])),
      canOpenFromChannels(path) else { return path }
    return pathname(path)
  }

  static func parts(_ path: String) -> [String] {
    pathname(path).split(separator: "/").map(String.init)
  }

  static func query(_ path: String, _ name: String) -> String? {
    URLComponents(string: path)?.queryItems?.first { $0.name == name }?.value
  }

  static func unreadAlertsOnly(_ path: String) -> Bool {
    let value = query(path, "unread")
    return value == "true" || value == "1"
  }

  /// The message a link asks to open at (`?message=` or `?messageId=`), when it is a UUID.
  static func message(_ path: String) -> String? {
    let raw = query(path, "message") ?? query(path, "messageId")
    return raw.flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
  }

  static func tab(_ path: String) -> String? {
    query(path, "tab").flatMap { validRoomTabs.contains($0) ? $0 : nil }
  }

  /// The call a push tap asks a room to answer (`?incomingCall=`), when it is a UUID.
  static func incomingCall(_ path: String) -> String? {
    query(path, "incomingCall").flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
  }

  /// The agent a trigger's link asks to connect a repository with (`?repositorySetup=`), when it is a UUID.
  static func repositorySetup(_ path: String) -> String? {
    query(path, "repositorySetup").flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
  }

  /// A shared Files address starts at the same file as the web list, only in
  /// the chat or channel that supplied the cursor. The API still checks access.
  static func fileCursor(_ path: String) -> String? {
    let route = parts(path)
    guard let cursor = query(path, "files-cursor"), query(path, "tab") == "files", canOpenFromChannels(path),
      route.count == 2 || route.count == 4 else { return nil }
    let scope = query(path, "files-view") == "thread" ? route.last : route[1]
    guard let scope, query(path, "files-scope") == scope else { return nil }
    return cursor
  }

  static func infoSection(_ path: String) -> String? {
    query(path, "section").flatMap { validInfoSections.contains($0) ? $0 : nil }
  }

  static func research(_ path: String) -> String? {
    guard let value = query(path, "research") else { return nil }
    return (value == "new" || UUID(uuidString: value) != nil) ? value : nil
  }

  static func channelFilter(_ path: String) -> String? {
    query(path, "channelId").flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
  }

  /// One channel's unread messages (`?channelId=`): a list by thread, not the inbox's triage.
  static func channelUnread(_ path: String) -> String? {
    guard [["unread-messages"], ["channels", "inbox", "unread"]].contains(parts(path)) else { return nil }
    return channelFilter(path)
  }

  private static func isUUID(_ text: String) -> Bool { UUID(uuidString: text) != nil }

  private static func isResearchValue(_ value: String?) -> Bool {
    guard let value else { return false }
    return value == "new" || isUUID(value)
  }

  private static func hasOnlyQuery(_ url: URLComponents, allowed: (String, String?) -> Bool) -> Bool {
    guard url.query != nil else { return true }
    guard let items = url.queryItems, !items.isEmpty else { return false }
    return items.allSatisfy { allowed($0.name, $0.value) }
  }

  private static func nonEmptyQuery(_ components: URLComponents, _ name: String) -> String? {
    guard let value = components.queryItems?.first(where: { $0.name == name })?.value, !value.isEmpty else {
      return nil
    }
    return value
  }

  static func inboxRoute(_ path: String) -> InboxRoute? {
    guard path.hasPrefix("/"), !path.hasPrefix("//"), let url = URLComponents(string: path),
      url.fragment == nil else { return nil }
    let encodedSegments = url.percentEncodedPath.split(separator: "/")
    let segments = encodedSegments.compactMap { $0.removingPercentEncoding }
    guard encodedSegments.count == segments.count else { return nil }
    guard !segments.isEmpty else { return nil }
    let agentCard = url.queryItems?.contains { $0.name == "agentCard" } == true

    if (segments == ["threads"] && research(path) == nil) || segments == ["channels", "inbox", "threads"] {
      return .threads
    }
    if channelUnread(path) != nil {
      return nil
    }
    if segments == ["unread-messages"] || segments == ["channels", "inbox", "unread"] {
      return .unread(.all)
    }
    if segments == ["channels", "inbox", "direct"] {
      return .unread(.direct)
    }
    if segments == ["channels", "inbox", "shared"] {
      return .unread(.shared)
    }
    if segments.count == 4, segments[0] == "channels", segments[1] == "inbox", segments[2] == "projects",
       UUID(uuidString: segments[3]) != nil {
      return .unread(.project(segments[3]))
    }

    let mailSegments: [String]?
    if segments[0] == "mail" {
      mailSegments = Array(segments.dropFirst())
    } else if segments.count >= 2, segments[0] == "channels", segments[1] == "inbox" {
      if segments.count == 2 || (segments.count == 3 && segments[2] == "all") {
        mailSegments = []
      } else if segments.count == 3, segments[2] == "compose" {
        mailSegments = ["compose"]
      } else if segments.count >= 3, segments[2] == "mail" {
        mailSegments = Array(segments.dropFirst(3))
      } else {
        mailSegments = nil
      }
    } else {
      mailSegments = nil
    }

    guard let mailSegments, !agentCard || opensAgentCard(url, mail: mailSegments) else { return nil }
    let folder = nonEmptyQuery(url, "folder")
    let filter = nonEmptyQuery(url, "filter")

    func composeTarget(account: MailAccountRouteRef?) -> MailComposeRouteTarget {
      let rawMode = nonEmptyQuery(url, "mode")
      let mode: String? = (rawMode == "reply_all" || nonEmptyQuery(url, "replyAll") == "1")
        ? "replyAll"
        : (nonEmptyQuery(url, "forward") != nil ? "forward" : rawMode)
      return MailComposeRouteTarget(
        account: account,
        folder: folder,
        threadID: nonEmptyQuery(url, "threadId"),
        draftID: nonEmptyQuery(url, "draftId"),
        agentCardID: nonEmptyQuery(url, "agentCard"),
        replyMessageID: nonEmptyQuery(url, "reply") ?? nonEmptyQuery(url, "forward"),
        mode: mode,
        to: nonEmptyQuery(url, "to"),
        subject: nonEmptyQuery(url, "subject"),
        body: nonEmptyQuery(url, "body")
      )
    }

    if mailSegments.isEmpty {
      if segments[0] == "mail" { return .mailAccounts }
      return .mailInbox(account: nil, folder: folder, filter: filter)
    }
    if mailSegments == ["compose"] {
      return .mailCompose(composeTarget(account: nil))
    }
    guard mailSegments.count >= 2, mailSources.contains(mailSegments[0]),
          UUID(uuidString: mailSegments[1]) != nil else {
      return nil
    }
    let account = MailAccountRouteRef(source: mailSegments[0], accountID: mailSegments[1])
    if mailSegments.count == 2 {
      return .mailInbox(account: account, folder: folder, filter: filter)
    }
    if mailSegments.count == 3 {
      if mailSegments[2] == "compose" {
        return .mailCompose(composeTarget(account: account))
      }
      if !mailSegments[2].isEmpty {
        return .mailThread(account: account, threadID: mailSegments[2], folder: folder)
      }
    }
    if mailSegments.count == 4, mailSegments[2] == "threads", !mailSegments[3].isEmpty {
      return .mailThread(account: account, threadID: mailSegments[3], folder: folder)
    }
    return nil
  }

  /// Canonical mail destinations supported on regular iOS builds.
  /// Edit on an agent's mail card. Only the composer reads it, and only what names the mailbox and the
  /// conversation may stand beside it: the card itself holds the recipients and the text.
  private static func opensAgentCard(_ url: URLComponents, mail: [String]) -> Bool {
    let items = url.queryItems ?? []
    return mail.count == 3 && mail[2] == "compose" && ["gmail", "mailbox"].contains(mail[0])
      && Set(items.map(\.name)).count == items.count
      && items.allSatisfy { ["agentCard", "folder", "threadId"].contains($0.name) && $0.value?.isEmpty == false }
      && nonEmptyQuery(url, "agentCard").map(isUUID) == true
  }

  static func connectedMailRoute(_ path: String) -> InboxRoute? {
    guard path.hasPrefix("/"), let url = URLComponents(string: path), url.fragment == nil,
      !url.percentEncodedPath.contains("//"),
      hasOnlyQuery(url, allowed: { name, _ in connectedMailQueryKeys.contains(name) }) else { return nil }
    let segments = url.percentEncodedPath.split(separator: "/")
    if segments == ["channels", "inbox", "all"] || segments == ["channels", "inbox", "mail", "compose"] {
      return inboxRoute(path)
    }
    guard segments.count >= 5, segments.starts(with: ["channels", "inbox", "mail"]),
      mailSources.contains(String(segments[3])), isUUID(String(segments[4])) else { return nil }
    // The web registry declares the explicit /threads/:threadId form.
    guard segments.count == 5 || (segments.count == 6 && segments[5] == "compose")
      || (segments.count == 7 && segments[5] == "threads") else { return nil }
    return inboxRoute(path)
  }

  static func encodedRouteSegment(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/%"))) ?? value
  }

  static func canonicalPath(for route: InboxRoute) -> String {
    var components = URLComponents()
    var queryItems: [URLQueryItem] = []

    switch route {
    case .threads:
      components.percentEncodedPath = "/channels/inbox/threads"
    case .unread(let scope):
      switch scope {
      case .all: components.percentEncodedPath = "/channels/inbox/unread"
      case .project(let projectID): components.percentEncodedPath = "/channels/inbox/projects/" + encodedRouteSegment(projectID)
      case .direct: components.percentEncodedPath = "/channels/inbox/direct"
      case .shared: components.percentEncodedPath = "/channels/inbox/shared"
      }
    case .mailAccounts:
      components.percentEncodedPath = "/mail"
    case .mailInbox(let account, let folder, let filter):
      if let account {
        components.percentEncodedPath = "/channels/inbox/mail/\(encodedRouteSegment(account.source))/\(encodedRouteSegment(account.accountID))"
      } else {
        components.percentEncodedPath = "/channels/inbox/all"
      }
      if let folder, !folder.isEmpty { queryItems.append(URLQueryItem(name: "folder", value: folder)) }
      if let filter, !filter.isEmpty { queryItems.append(URLQueryItem(name: "filter", value: filter)) }
    case .mailThread(let account, let threadID, let folder):
      components.percentEncodedPath = "/channels/inbox/mail/\(encodedRouteSegment(account.source))/\(encodedRouteSegment(account.accountID))/threads/\(encodedRouteSegment(threadID))"
      if let folder, !folder.isEmpty { queryItems.append(URLQueryItem(name: "folder", value: folder)) }
    case .mailCompose(let target):
      if let account = target.account {
        components.percentEncodedPath = "/channels/inbox/mail/\(encodedRouteSegment(account.source))/\(encodedRouteSegment(account.accountID))/compose"
      } else {
        components.percentEncodedPath = "/channels/inbox/mail/compose"
      }
      if let folder = target.folder, !folder.isEmpty { queryItems.append(URLQueryItem(name: "folder", value: folder)) }
      if let threadID = target.threadID, !threadID.isEmpty { queryItems.append(URLQueryItem(name: "threadId", value: threadID)) }
      if let draftID = target.draftID, !draftID.isEmpty { queryItems.append(URLQueryItem(name: "draftId", value: draftID)) }
      if let card = target.agentCardID, !card.isEmpty {
        queryItems.append(URLQueryItem(name: "agentCard", value: card))
      }
      if let reply = target.replyMessageID, !reply.isEmpty { queryItems.append(URLQueryItem(name: "reply", value: reply)) }
      if let mode = target.mode, !mode.isEmpty { queryItems.append(URLQueryItem(name: "mode", value: mode)) }
      if let to = target.to, !to.isEmpty { queryItems.append(URLQueryItem(name: "to", value: to)) }
      if let subject = target.subject, !subject.isEmpty { queryItems.append(URLQueryItem(name: "subject", value: subject)) }
      if let body = target.body, !body.isEmpty { queryItems.append(URLQueryItem(name: "body", value: body)) }
    }

    if !queryItems.isEmpty { setFormQuery(queryItems, on: &components) }
    return components.string ?? components.percentEncodedPath
  }

  static func setFormQuery(_ items: [URLQueryItem], on components: inout URLComponents) {
    components.queryItems = items
    // Both the web app and the API parse a literal plus as a form-encoded space.
    components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
  }

  /// Keep a route in the native stack whenever ChatPage or native inbox views handle its complete address.
  static func canOpenFromChannels(_ path: String) -> Bool {
    if inboxRoute(path) != nil || channelUnread(path) != nil { return true }
    guard path.hasPrefix("/"), !path.hasPrefix("//"), let url = URLComponents(string: path),
      url.fragment == nil else { return false }
    let parts = url.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: false).dropFirst().map(String.init)
    if parts == ["threads"] {
      return hasOnlyQuery(url) { name, value in name == "research" && isResearchValue(value) }
    }
    if parts == ["unread-messages"] {
      return hasOnlyQuery(url) { name, value in name == "channelId" && value.map(isUUID) == true }
    }
    if parts == ["alerts"] {
      return hasOnlyQuery(url) { name, _ in validAlertsQueryKeys.contains(name) }
    }
    guard parts.count >= 2, parts[0] == "channels", isUUID(parts[1]) else { return false }
    if parts.count == 3 {
      if parts[2] == "info" {
        return hasOnlyQuery(url) { name, value in
          guard let value else { return false }
          return (name == "section" && validInfoSections.contains(value))
            || (name == "tab" && validTabs.contains(value))
        }
      }
      return url.query == nil && ["files", "search"].contains(parts[2])
    }
    let tool = parts.count == 4 || (parts.count == 6 && parts[2] == "threads" && isUUID(parts[3]))
    if tool && parts.suffix(2) == ["tools", "conversations"] {
      return url.query == nil
    }
    if tool && parts.suffix(2) == ["tools", "browser"] {
      return hasOnlyQuery(url) { name, value in
        guard let value else { return false }
        return (["handoff", "take"].contains(name) && isUUID(value))
          || (name == "session" && ["personal", "team", "private"].contains(value))
      }
    }
    if parts.count >= 4 && parts[2] == "info" {
      let rest = Array(parts.dropFirst(3))
      guard rest == ["members"] || rest == ["members", "add"] else { return false }
      return hasOnlyQuery(url) { name, value in
        guard let value else { return false }
        return (name == "section" && validInfoSections.contains(value))
          || (name == "tab" && validTabs.contains(value))
      }
    }
    if parts.count >= 5 && parts[2] == "threads" && isUUID(parts[3]) && parts[4] == "info" {
      let rest = Array(parts.dropFirst(5))
      guard rest.isEmpty || rest == ["members"] || rest == ["members", "add"] else { return false }
      return hasOnlyQuery(url) { name, value in
        guard let value else { return false }
        return (name == "section" && validInfoSections.contains(value))
          || (name == "tab" && validTabs.contains(value))
      }
    }
    let isRoom = parts.count == 2
    let isThread = parts.count == 4 && parts[2] == "threads" && isUUID(parts[3])
    let isReply = parts.count == 6 && parts[2] == "threads" && isUUID(parts[3])
      && parts[4] == "replies" && isUUID(parts[5])
    guard isRoom || isThread || isReply else { return false }
    let items = url.queryItems ?? []
    let singular = ["tab", "files-view", "files-cursor", "files-page", "files-scope"]
    guard singular.allSatisfy({ key in items.filter { $0.name == key }.count <= 1 }) else { return false }
    let files = items.contains { $0.name == "tab" && $0.value == "files" }
    return hasOnlyQuery(url) { name, value in
      guard let value else { return false }
      if name == "message" || name == "messageId" { return isUUID(value) }
      if name == "research" { return isResearchValue(value) }
      if name == "tab" && !isReply { return validRoomTabs.contains(value) }
      if files {
        if name == "files-view" { return isThread && value == "thread" }
        if name == "files-scope" { return isUUID(value) }
        if name == "files-page" { return !value.isEmpty && value.allSatisfy { $0.isASCII && $0.isNumber } }
        if name == "files-cursor" || name == "files-trail" {
          return !value.isEmpty && value.allSatisfy {
            $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_")
          }
        }
      }
      // A push names the call to answer here; a reply thread has none.
      if name == "incomingCall" || name == "repositorySetup" { return !isReply && isUUID(value) }
      return false
    }
  }
}
