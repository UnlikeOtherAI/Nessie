import Foundation

/// A conversation or inbox address: `/channels/<room>/threads/<thread>/replies/<root>`, optionally followed by
/// `?message=<id>` to open at one message, or `/channels/inbox/...` (and legacy `/mail/...`, `/threads`,
/// `/unread-messages`). The query is never part of an address segment.
enum ChatPath {
  enum InboxTriageScope: Equatable, Hashable {
    case all
    case project(String)
    case direct
    case shared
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
    var replyMessageID: String?
    var mode: String?
    var to: String?
    var subject: String?
    var body: String?
  }

  enum InboxRoute: Equatable, Hashable {
    case mailInbox(account: MailAccountRouteRef?, folder: String?, filter: String?)
    case mailThread(account: MailAccountRouteRef, threadID: String, folder: String?)
    case mailCompose(MailComposeRouteTarget)
    case threads
    case unread(InboxTriageScope)
  }

  private static let mailSources: Set<String> = ["gmail", "microsoft", "mailbox"]

  static func parts(_ path: String) -> [String] {
    let address = path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first ?? ""
    return address.split(separator: "/").map(String.init)
  }

  static func query(_ path: String, _ name: String) -> String? {
    URLComponents(string: path)?.queryItems?.first { $0.name == name }?.value
  }

  /// The message a link asks to open at, when it is one.
  static func message(_ path: String) -> String? {
    query(path, "message").flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
  }

  private static func nonEmptyQuery(_ components: URLComponents, _ name: String) -> String? {
    guard let value = components.queryItems?.first(where: { $0.name == name })?.value, !value.isEmpty else {
      return nil
    }
    return value
  }

  static func inboxRoute(_ path: String) -> InboxRoute? {
    guard path.hasPrefix("/"), let url = URLComponents(string: path), url.fragment == nil else { return nil }
    let segments = url.path.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
    guard !segments.isEmpty else { return nil }

    if segments == ["threads"] || segments == ["channels", "inbox", "threads"] {
      return .threads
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
      } else if segments.count >= 3, segments[2] == "mail" {
        mailSegments = Array(segments.dropFirst(3))
      } else {
        mailSegments = nil
      }
    } else {
      mailSegments = nil
    }

    guard let mailSegments else { return nil }
    let folder = nonEmptyQuery(url, "folder")
    let filter = nonEmptyQuery(url, "filter")

    func composeTarget(account: MailAccountRouteRef?) -> MailComposeRouteTarget {
      MailComposeRouteTarget(
        account: account,
        folder: folder,
        threadID: nonEmptyQuery(url, "threadId"),
        draftID: nonEmptyQuery(url, "draftId"),
        replyMessageID: nonEmptyQuery(url, "reply"),
        mode: nonEmptyQuery(url, "mode"),
        to: nonEmptyQuery(url, "to"),
        subject: nonEmptyQuery(url, "subject"),
        body: nonEmptyQuery(url, "body")
      )
    }

    if mailSegments.isEmpty {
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
    if mailSegments.count == 3, mailSegments[2] == "compose" {
      return .mailCompose(composeTarget(account: account))
    }
    if mailSegments.count == 4, mailSegments[2] == "threads", !mailSegments[3].isEmpty {
      return .mailThread(account: account, threadID: mailSegments[3], folder: folder)
    }
    return nil
  }

  static func canonicalPath(for route: InboxRoute) -> String {
    var components = URLComponents()
    var queryItems: [URLQueryItem] = []

    func encoded(_ value: String) -> String {
      value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? value
    }

    switch route {
    case .threads:
      components.path = "/channels/inbox/threads"
    case .unread(let scope):
      switch scope {
      case .all: components.path = "/channels/inbox/unread"
      case .project(let projectID): components.path = "/channels/inbox/projects/" + encoded(projectID)
      case .direct: components.path = "/channels/inbox/direct"
      case .shared: components.path = "/channels/inbox/shared"
      }
    case .mailInbox(let account, let folder, let filter):
      if let account {
        components.path = "/channels/inbox/mail/\(encoded(account.source))/\(encoded(account.accountID))"
      } else {
        components.path = "/channels/inbox/all"
      }
      if let folder, !folder.isEmpty { queryItems.append(URLQueryItem(name: "folder", value: folder)) }
      if let filter, !filter.isEmpty { queryItems.append(URLQueryItem(name: "filter", value: filter)) }
    case .mailThread(let account, let threadID, let folder):
      components.path = "/channels/inbox/mail/\(encoded(account.source))/\(encoded(account.accountID))/threads/\(encoded(threadID))"
      if let folder, !folder.isEmpty { queryItems.append(URLQueryItem(name: "folder", value: folder)) }
    case .mailCompose(let target):
      if let account = target.account {
        components.path = "/channels/inbox/mail/\(encoded(account.source))/\(encoded(account.accountID))/compose"
      } else {
        components.path = "/channels/inbox/mail/compose"
      }
      if let folder = target.folder, !folder.isEmpty { queryItems.append(URLQueryItem(name: "folder", value: folder)) }
      if let threadID = target.threadID, !threadID.isEmpty { queryItems.append(URLQueryItem(name: "threadId", value: threadID)) }
      if let draftID = target.draftID, !draftID.isEmpty { queryItems.append(URLQueryItem(name: "draftId", value: draftID)) }
      if let reply = target.replyMessageID, !reply.isEmpty { queryItems.append(URLQueryItem(name: "reply", value: reply)) }
      if let mode = target.mode, !mode.isEmpty { queryItems.append(URLQueryItem(name: "mode", value: mode)) }
      if let to = target.to, !to.isEmpty { queryItems.append(URLQueryItem(name: "to", value: to)) }
      if let subject = target.subject, !subject.isEmpty { queryItems.append(URLQueryItem(name: "subject", value: subject)) }
      if let body = target.body, !body.isEmpty { queryItems.append(URLQueryItem(name: "body", value: body)) }
    }

    if !queryItems.isEmpty { components.queryItems = queryItems }
    return components.string ?? components.path
  }

  /// Keep a route in the Channels stack only when ChatPage or native inbox views can consume its complete address.
  static func canOpenFromChannels(_ path: String) -> Bool {
    if inboxRoute(path) != nil { return true }
    guard path.hasPrefix("/channels/"), let url = URLComponents(string: path),
      url.fragment == nil else { return false }
    let parts = url.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: false).dropFirst().map(String.init)
    guard parts.count >= 2, parts[0] == "channels", UUID(uuidString: parts[1]) != nil else { return false }
    if parts.count == 3 {
      return url.query == nil && ["files", "info", "search"].contains(parts[2])
    }
    if url.query != nil {
      guard let items = url.queryItems, items.count == 1, items[0].name == "message",
        let id = items[0].value, UUID(uuidString: id) != nil else { return false }
    }
    if parts.count == 2 { return true }
    guard (parts.count == 4 || parts.count == 6), parts[2] == "threads",
      UUID(uuidString: parts[3]) != nil else { return false }
    return parts.count == 4 || (parts[4] == "replies" && UUID(uuidString: parts[5]) != nil)
  }
}
