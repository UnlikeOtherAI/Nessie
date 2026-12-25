import Foundation

enum MailFilterTab: String, CaseIterable, Identifiable {
  case all
  case unread
  case flagged
  case files

  var id: String { rawValue }

  var title: String {
    switch self {
    case .all: return L("All")
    case .unread: return L("Unread")
    case .flagged: return L("Flagged")
    case .files: return L("Files")
    }
  }
}

struct MailAccountItem: Identifiable, Hashable {
  let id: String
  let source: String
  let label: String
  let address: String
  let scope: String
  let status: String
  let canRead: Bool
  let canCompose: Bool
  let canSend: Bool
  var unreadCount: Int
  var draftCount: Int
  var summaryStatus: String

  var routeRef: ChatPath.MailAccountRouteRef {
    ChatPath.MailAccountRouteRef(source: source, accountID: id)
  }

  var key: String { source + ":" + id }
  var isPersonal: Bool { scope == "personal" }
  var displayLabel: String { label.isEmpty ? address : label }

  init?(value: ChatValue, summary: ChatValue? = nil) {
    let id = value.id
    let source = value["source"].text
    guard !id.isEmpty, ["gmail", "microsoft", "mailbox"].contains(source) else { return nil }
    self.id = id
    self.source = source
    self.label = value["label"].text
    self.address = value["address"].text
    self.scope = value["scope"].text.isEmpty ? "personal" : value["scope"].text
    self.status = value["status"].text.isEmpty ? "active" : value["status"].text
    self.canRead = value["canRead"].yes
    self.canCompose = value["canCompose"].yes
    self.canSend = value["canSend"].yes
    self.unreadCount = summary?["unreadCount"].count ?? 0
    self.draftCount = summary?["draftCount"].count ?? 0
    self.summaryStatus = summary?["status"].text ?? (self.status == "active" ? "ok" : self.status)
  }
}

struct MailFolderItem: Identifiable, Hashable {
  let id: String
  let name: String
  let role: String
  var unreadCount: Int
  let totalCount: Int?
  let selectable: Bool
  let accountID: String
  let source: String

  var localizedTitle: String {
    switch role {
    case "inbox": return L("Inbox")
    case "flagged": return L("Flagged")
    case "drafts": return L("Drafts")
    case "sent": return L("Sent")
    case "archive": return L("Archive")
    case "junk": return L("Junk")
    case "trash": return L("Trash")
    default: return name.isEmpty ? id : name
    }
  }

  init?(value: ChatValue, accountID: String, source: String) {
    let id = value.id
    guard !id.isEmpty else { return nil }
    self.id = id
    self.name = value["name"].text
    self.role = value["role"].text.isEmpty ? "custom" : value["role"].text
    self.unreadCount = value["unreadCount"].count
    if case .number = value["totalCount"] {
      self.totalCount = value["totalCount"].count
    } else {
      self.totalCount = nil
    }
    if case .flag(let flag) = value["selectable"] {
      self.selectable = flag
    } else {
      self.selectable = true
    }
    self.accountID = accountID
    self.source = source
  }
}

struct MailAccountBrief: Hashable {
  let source: String
  let accountID: String
  let address: String
  let label: String
  let scope: String

  var routeRef: ChatPath.MailAccountRouteRef {
    ChatPath.MailAccountRouteRef(source: source, accountID: accountID)
  }
}

struct MailThreadItem: Identifiable, Hashable {
  let id: String
  let fromRaw: String?
  let senderName: String
  let senderEmail: String?
  let subject: String
  let snippet: String
  let receivedAt: String?
  var unread: Bool
  var flagged: Bool
  let replied: Bool
  let forwarded: Bool
  let labelIds: [String]
  let folder: String?
  let accountRef: MailAccountBrief?
  let hasAttachments: Bool
  let messageCount: Int

  var compositeID: String {
    let src = accountRef?.source ?? ""
    let acc = accountRef?.accountID ?? ""
    let fld = folder ?? ""
    return [src, acc, fld, id].joined(separator: "|")
  }

  var rowModel: MailThreadRowModel {
    MailThreadRowModel(
      id: id, senderName: senderName, senderEmail: senderEmail, subject: subject, snippet: snippet,
      receivedAt: receivedAt, messageCount: messageCount, unread: unread, flagged: flagged,
      replied: replied, forwarded: forwarded, hasAttachments: hasAttachments,
      accountLabel: accountRef?.label, accountScope: accountRef?.scope
    )
  }

  init?(value: ChatValue, fallbackAccount: MailAccountItem? = nil, fallbackFolder: String? = nil) {
    let id = value.id
    guard !id.isEmpty else { return nil }
    self.id = id
    let rawFrom = value["from"].text
    self.fromRaw = rawFrom.isEmpty ? nil : rawFrom
    let parsed = MailAddressParser.parse(rawFrom)
    self.senderName = parsed.name.isEmpty ? (parsed.email ?? mailText("compose.unknownSender")) : parsed.name
    self.senderEmail = parsed.email
    self.subject = value["subject"].text
    self.snippet = value["snippet"].text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    let rawDate = value["receivedAt"].text
    self.receivedAt = rawDate.isEmpty ? nil : rawDate
    self.unread = value["unread"].yes
    self.flagged = value["flagged"].yes
    self.replied = value["replied"].yes
    self.forwarded = value["forwarded"].yes
    self.labelIds = value["labelIds"].items.map(\.text).filter { !$0.isEmpty }
    let itemFolder = value["folder"].text
    self.folder = itemFolder.isEmpty ? fallbackFolder : itemFolder
    let ref = value["accountRef"]
    if ref != .null, !ref["accountId"].text.isEmpty, !ref["source"].text.isEmpty {
      self.accountRef = MailAccountBrief(
        source: ref["source"].text,
        accountID: ref["accountId"].text,
        address: ref["address"].text,
        label: ref["label"].text,
        scope: ref["scope"].text.isEmpty ? "personal" : ref["scope"].text
      )
    } else if let fallbackAccount {
      self.accountRef = MailAccountBrief(
        source: fallbackAccount.source,
        accountID: fallbackAccount.id,
        address: fallbackAccount.address,
        label: fallbackAccount.displayLabel,
        scope: fallbackAccount.scope
      )
    } else {
      self.accountRef = nil
    }
    self.hasAttachments = value["hasAttachments"].yes
    self.messageCount = max(1, value["messageCount"].count)
  }
}

struct MailSearchQuery: Equatable {
  var text = ""
  var from = ""
  var to = ""
  var subject = ""
  var since = ""

  var hasRefinements: Bool {
    ![from, to, subject, since].allSatisfy { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  }

  var isEmpty: Bool {
    text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && !hasRefinements
  }

  func queryItems(
    filter: MailFilterTab, folder: String?, account: ChatPath.MailAccountRouteRef?, cursor: String?
  ) -> [URLQueryItem] {
    var items: [URLQueryItem] = [URLQueryItem(name: "pageSize", value: "25")]
    var effectiveFilter = filter
    var parsedFrom = from.trimmingCharacters(in: .whitespacesAndNewlines)
    var parsedTo = to.trimmingCharacters(in: .whitespacesAndNewlines)
    var parsedSubject = subject.trimmingCharacters(in: .whitespacesAndNewlines)
    var parsedSince = since.trimmingCharacters(in: .whitespacesAndNewlines)
    var parsedBefore = ""
    var freeTerms: [String] = []

    for token in text.split(whereSeparator: \.isWhitespace).map(String.init) {
      let lower = token.lowercased()
      if lower.hasPrefix("from:"), token.count > 5, parsedFrom.isEmpty {
        parsedFrom = String(token.dropFirst(5))
      } else if lower.hasPrefix("to:"), token.count > 3, parsedTo.isEmpty {
        parsedTo = String(token.dropFirst(3))
      } else if lower.hasPrefix("subject:"), token.count > 8, parsedSubject.isEmpty {
        parsedSubject = String(token.dropFirst(8))
      } else if lower.hasPrefix("since:"), token.count > 6, parsedSince.isEmpty {
        parsedSince = String(token.dropFirst(6))
      } else if lower.hasPrefix("before:"), token.count > 7, parsedBefore.isEmpty {
        parsedBefore = String(token.dropFirst(7))
      } else if lower == "has:file" || lower == "has:attachment" {
        effectiveFilter = .files
      } else if lower == "is:unread" {
        effectiveFilter = .unread
      } else if lower == "is:flagged" || lower == "is:starred" {
        effectiveFilter = .flagged
      } else {
        freeTerms.append(token)
      }
    }

    if account != nil, let folder, !folder.isEmpty {
      items.append(URLQueryItem(name: "folder", value: folder))
    }
    if effectiveFilter != .all {
      items.append(URLQueryItem(name: "filter", value: effectiveFilter.rawValue))
    }
    let queryText = freeTerms.joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)
    if !queryText.isEmpty { items.append(URLQueryItem(name: "query", value: String(queryText.prefix(500)))) }
    if !parsedFrom.isEmpty { items.append(URLQueryItem(name: "from", value: String(parsedFrom.prefix(200)))) }
    if !parsedTo.isEmpty { items.append(URLQueryItem(name: "to", value: String(parsedTo.prefix(200)))) }
    if !parsedSubject.isEmpty { items.append(URLQueryItem(name: "subject", value: String(parsedSubject.prefix(200)))) }
    if !parsedSince.isEmpty { items.append(URLQueryItem(name: "since", value: String(parsedSince.prefix(40)))) }
    if !parsedBefore.isEmpty { items.append(URLQueryItem(name: "before", value: String(parsedBefore.prefix(40)))) }
    if let cursor, !cursor.isEmpty { items.append(URLQueryItem(name: "cursor", value: cursor)) }
    return items
  }
}

enum MailDateFormatting {
  private static func text(_ date: Date, _ set: (DateFormatter) -> Void) -> String {
    let formatter = DateFormatter()
    formatter.locale = chatLocale()
    set(formatter)
    return formatter.string(from: date)
  }

  static func tabular(_ raw: String?) -> String {
    guard let raw, let date = chatDate(raw) else { return "" }
    let calendar = Calendar.current
    if calendar.isDateInToday(date) {
      return text(date) {
        $0.timeStyle = .short
        $0.dateStyle = .none
      }
    }
    if calendar.isDateInYesterday(date) {
      return text(date) {
        $0.doesRelativeDateFormatting = true
        $0.dateStyle = .short
        $0.timeStyle = .none
      }
    }
    if let weekAgo = calendar.date(byAdding: .day, value: -6, to: Date()), date >= weekAgo {
      return text(date) { $0.setLocalizedDateFormatFromTemplate("EEE") }
    }
    let sameYear = calendar.isDate(date, equalTo: Date(), toGranularity: .year)
    return text(date) { $0.setLocalizedDateFormatFromTemplate(sameYear ? "d MMM" : "d MMM y") }
  }

  static func full(_ raw: String?) -> String {
    guard let raw, let date = chatDate(raw) else { return "" }
    return text(date) {
      $0.dateStyle = .medium
      $0.timeStyle = .short
    }
  }

  static func byteCount(_ bytes: Int) -> String {
    ByteCountFormatter.string(fromByteCount: Int64(max(0, bytes)), countStyle: .file)
  }
}

enum MailDoorwayPath {
  static func url(from doorway: ChatValue) -> String? {
    let source = doorway["source"].text
    let accountID = doorway["accountId"].text
    let mode = doorway["mode"].text
    guard ["gmail", "microsoft", "mailbox"].contains(source),
          UUID(uuidString: accountID) != nil else { return nil }
    let ref = ChatPath.MailAccountRouteRef(source: source, accountID: accountID)
    let folder = doorway["folder"].text
    let folderOpt = folder.isEmpty ? nil : folder
    switch mode {
    case "account":
      return ChatPath.canonicalPath(for: .mailInbox(account: ref, folder: folderOpt, filter: nil))
    case "thread":
      let threadID = doorway["threadId"].text
      guard !threadID.isEmpty else { return nil }
      return ChatPath.canonicalPath(for: .mailThread(account: ref, threadID: threadID, folder: folderOpt))
    case "compose":
      let threadID = doorway["threadId"].text
      let draftID = doorway["draftId"].text
      return ChatPath.canonicalPath(for: .mailCompose(ChatPath.MailComposeRouteTarget(
        account: ref,
        folder: folderOpt,
        threadID: threadID.isEmpty ? nil : threadID,
        draftID: draftID.isEmpty ? nil : draftID
      )))
    default:
      return nil
    }
  }
}
