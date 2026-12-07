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
  var needsReauth: Bool { status == "needs_reauthorization" || summaryStatus == "needs_reauthorization" }
  var isDegraded: Bool { !needsReauth && (summaryStatus == "degraded" || status == "disabled") }
  var displayLabel: String { label.isEmpty ? address : label }

  var providerGlyph: String {
    switch source {
    case "gmail": return "G"
    case "microsoft": return "M"
    default: return "@"
    }
  }

  var providerName: String {
    switch source {
    case "gmail": return "Gmail"
    case "microsoft": return "Microsoft 365"
    default: return "IMAP"
    }
  }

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

  var rowModel: MailFolderRowModel {
    MailFolderRowModel(
      id: id, role: role, title: localizedTitle, unreadCount: unreadCount,
      accountId: accountID, source: source
    )
  }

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

  var sfSymbol: String {
    switch role {
    case "inbox": return "tray"
    case "flagged": return "flag"
    case "drafts": return "doc"
    case "sent": return "paperplane"
    case "archive": return "archivebox"
    case "junk": return "exclamationmark.shield"
    case "trash": return "trash"
    default: return "folder"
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
    self.senderName = parsed.name.isEmpty ? (parsed.email ?? L("Unknown sender")) : parsed.name
    self.senderEmail = parsed.email
    self.subject = value["subject"].text
    self.snippet = MailAddressParser.cleanSnippet(value["snippet"].text)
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

struct MailAttachmentItem: Identifiable, Hashable {
  let index: Int
  let filename: String
  let contentType: String
  let sizeBytes: Int
  let partId: String?
  let contentId: String?
  let inline: Bool
  let downloadPath: String?

  var id: String { "\(index):\(filename)" }

  var isFinanceEligible: Bool {
    let lower = contentType.lowercased().split(separator: ";").first.map(String.init) ?? ""
    return ["application/pdf", "image/jpeg", "image/jpg", "image/png"].contains(lower)
      && sizeBytes <= 5 * 1024 * 1024
  }

  var pillModel: MailAttachmentPillModel {
    MailAttachmentPillModel(
      index: index, filename: filename, mimeType: contentType, sizeBytes: sizeBytes,
      inline: inline, downloadPath: downloadPath
    )
  }

  init(index: Int, value: ChatValue) {
    self.index = index
    let name = value["filename"].text
    self.filename = name.isEmpty ? "attachment-\(index + 1)" : name
    let mime = value["contentType"].text
    self.contentType = mime.isEmpty ? "application/octet-stream" : mime
    self.sizeBytes = max(0, value["sizeBytes"].count)
    let part = value["partId"].text
    self.partId = part.isEmpty ? nil : part
    let cid = value["contentId"].text
    self.contentId = cid.isEmpty ? nil : cid
    self.inline = value["inline"].yes
    let dl = value["downloadPath"].text
    self.downloadPath = dl.isEmpty ? nil : dl
  }
}

struct MailCalendarInviteItem: Hashable {
  let uid: String
  let summary: String
  let startsAt: String
  let endsAt: String?
  let location: String?
  let organizer: String?
  var status: String

  init?(value: ChatValue) {
    let uid = value["uid"].text
    let startsAt = value["startsAt"].text
    guard !uid.isEmpty, !startsAt.isEmpty else { return nil }
    self.uid = uid
    self.summary = value["summary"].text
    self.startsAt = startsAt
    let end = value["endsAt"].text
    self.endsAt = end.isEmpty ? nil : end
    let loc = value["location"].text
    self.location = loc.isEmpty ? nil : loc
    let org = value["organizer"].text
    self.organizer = org.isEmpty ? nil : org
    let st = value["status"].text
    self.status = st.isEmpty ? "needs_action" : st
  }
}

struct MailDeliveryReportItem: Hashable {
  let action: String?
  let diagnostic: String?
  let finalRecipient: String?
  let originalMessageId: String?
  let status: String?

  init?(value: ChatValue) {
    guard value != .null else { return nil }
    let action = value["action"].text
    let diagnostic = value["diagnostic"].text
    let finalRecipient = value["finalRecipient"].text
    let originalMessageId = value["originalMessageId"].text
    let status = value["status"].text
    if action.isEmpty && diagnostic.isEmpty && finalRecipient.isEmpty && status.isEmpty { return nil }
    self.action = action.isEmpty ? nil : action
    self.diagnostic = diagnostic.isEmpty ? nil : diagnostic
    self.finalRecipient = finalRecipient.isEmpty ? nil : finalRecipient
    self.originalMessageId = originalMessageId.isEmpty ? nil : originalMessageId
    self.status = status.isEmpty ? nil : status
  }
}

struct MailMessageItem: Identifiable, Hashable {
  let id: String
  let messageId: String?
  let threadId: String
  let fromRaw: String?
  let senderName: String
  let senderEmail: String?
  let to: [String]
  let cc: [String]
  let replyTo: String?
  let subject: String
  let receivedAt: String?
  let arrivedAt: String?
  let body: String
  let bodyFormat: String
  let blockedRemoteContent: Bool
  let automated: Bool
  let deliveryReport: MailDeliveryReportItem?
  let attachments: [MailAttachmentItem]
  let downloadZipPath: String?
  var calendarInvite: MailCalendarInviteItem?
  let inReplyTo: String?
  let references: [String]
  let providerSent: Bool

  var cardModel: MailMessageCardModel {
    MailMessageCardModel(
      id: id, threadId: threadId, fromLabel: fromRaw ?? senderName, toLabels: to, ccLabels: cc,
      subject: subject, receivedAt: receivedAt, body: body, bodyFormat: bodyFormat,
      blockedRemoteContent: blockedRemoteContent, attachments: attachments.map(\.pillModel)
    )
  }

  init?(value: ChatValue) {
    let id = value.id
    guard !id.isEmpty else { return nil }
    self.id = id
    let msgID = value["messageId"].text
    self.messageId = msgID.isEmpty ? nil : msgID
    self.threadId = value["threadId"].text
    let rawFrom = value["from"].text
    self.fromRaw = rawFrom.isEmpty ? nil : rawFrom
    let parsed = MailAddressParser.parse(rawFrom)
    self.senderName = parsed.name.isEmpty ? (parsed.email ?? L("Unknown sender")) : parsed.name
    self.senderEmail = parsed.email
    self.to = value["to"].items.map(\.text).filter { !$0.isEmpty }
    self.cc = value["cc"].items.map(\.text).filter { !$0.isEmpty }
    let rt = value["replyTo"].text
    self.replyTo = rt.isEmpty ? nil : rt
    self.subject = value["subject"].text
    let rcv = value["receivedAt"].text
    self.receivedAt = rcv.isEmpty ? nil : rcv
    let arr = value["arrivedAt"].text
    self.arrivedAt = arr.isEmpty ? nil : arr
    self.body = value["body"].text
    self.bodyFormat = value["bodyFormat"].text == "html" ? "html" : "text"
    self.blockedRemoteContent = value["blockedRemoteContent"].yes
    self.automated = value["automated"].yes
    self.deliveryReport = MailDeliveryReportItem(value: value["deliveryReport"])
    self.attachments = value["attachments"].items.enumerated().map { MailAttachmentItem(index: $0.offset, value: $0.element) }
    let zip = value["downloadZipPath"].text
    self.downloadZipPath = zip.isEmpty ? nil : zip
    self.calendarInvite = MailCalendarInviteItem(value: value["calendarInvite"])
    let reply = value["inReplyTo"].text
    self.inReplyTo = reply.isEmpty ? nil : reply
    self.references = value["references"].items.map(\.text).filter { !$0.isEmpty }
    self.providerSent = value["providerSent"].yes
  }
}

struct MailConversationItem: Hashable {
  let id: String
  var messages: [MailMessageItem]
  let earlierMessagesMayExist: Bool

  init?(value: ChatValue) {
    let id = value.id
    guard !id.isEmpty else { return nil }
    self.id = id
    self.messages = value["messages"].items.compactMap(MailMessageItem.init)
    self.earlierMessagesMayExist = value["earlierMessagesMayExist"].yes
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

  func queryItems(filter: MailFilterTab, folder: String?, account: ChatPath.MailAccountRouteRef?, cursor: String?) -> [URLQueryItem] {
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

enum MailAddressParser {
  private static let emailPattern = try? NSRegularExpression(
    pattern: "^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$",
    options: [.caseInsensitive]
  )

  static func isValidEmail(_ value: String) -> Bool {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard (3...320).contains(trimmed.count),
          trimmed.rangeOfCharacter(from: .newlines) == nil,
          let emailPattern else { return false }
    let range = NSRange(location: 0, length: (trimmed as NSString).length)
    return emailPattern.firstMatch(in: trimmed, range: range) != nil
  }

  static func parse(_ raw: String?) -> (name: String, email: String?) {
    guard let raw else { return ("", nil) }
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { return ("", nil) }
    if let open = trimmed.lastIndex(of: "<"), let close = trimmed.lastIndex(of: ">"), open < close {
      let email = String(trimmed[trimmed.index(after: open)..<close]).trimmingCharacters(in: .whitespacesAndNewlines)
      let name = String(trimmed[..<open])
        .trimmingCharacters(in: .whitespacesAndNewlines)
        .trimmingCharacters(in: CharacterSet(charactersIn: "\"'"))
      return (name.isEmpty ? email : name, email.isEmpty ? nil : email.lowercased())
    }
    if trimmed.contains("@") && !trimmed.contains(" ") {
      return (trimmed, trimmed.lowercased())
    }
    return (trimmed, nil)
  }

  static func cleanSnippet(_ raw: String) -> String {
    let lines = raw
      .replacingOccurrences(of: "\r\n", with: "\n")
      .components(separatedBy: "\n")
      .map { $0.trimmingCharacters(in: .whitespaces) }
      .filter { !$0.isEmpty && !$0.hasPrefix(">") && !$0.hasPrefix("On ") && !$0.hasPrefix("-----Original") }
    let joined = lines.joined(separator: " ")
      .replacingOccurrences(of: #"\s+"#, with: " ", options: .regularExpression)
      .trimmingCharacters(in: .whitespacesAndNewlines)
    return joined.isEmpty ? raw.trimmingCharacters(in: .whitespacesAndNewlines) : joined
  }

  /// Flags an external sender when their display name matches a known team member but their domain does not.
  static func isPotentialImpersonation(senderName: String, senderEmail: String?, teamUsers: [ChatValue]) -> Bool {
    guard let senderEmail, let atIndex = senderEmail.lastIndex(of: "@") else { return false }
    let domain = String(senderEmail[senderEmail.index(after: atIndex)...]).lowercased()
    let normalizedSender = senderName.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !normalizedSender.isEmpty, normalizedSender != senderEmail.lowercased() else { return false }
    for user in teamUsers {
      let userName = user["displayName"].text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      let userEmail = user["email"].text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      guard !userName.isEmpty, userName == normalizedSender, !userEmail.isEmpty else { continue }
      if let userAt = userEmail.lastIndex(of: "@") {
        let userDomain = String(userEmail[userEmail.index(after: userAt)...])
        if userDomain != domain { return true }
      }
    }
    return false
  }
}

enum MailDateFormatting {
  static func tabular(_ raw: String?) -> String {
    guard let raw, let date = chatDate(raw) else { return "" }
    let calendar = Calendar.current
    let locale = chatLocale()
    if calendar.isDateInToday(date) {
      let f = DateFormatter()
      f.locale = locale
      f.timeStyle = .short
      f.dateStyle = .none
      return f.string(from: date)
    }
    if calendar.isDateInYesterday(date) {
      let f = DateFormatter()
      f.locale = locale
      f.doesRelativeDateFormatting = true
      f.dateStyle = .short
      f.timeStyle = .none
      return f.string(from: date)
    }
    if let weekAgo = calendar.date(byAdding: .day, value: -6, to: Date()), date >= weekAgo {
      let f = DateFormatter()
      f.locale = locale
      f.setLocalizedDateFormatFromTemplate("EEE")
      return f.string(from: date)
    }
    let f = DateFormatter()
    f.locale = locale
    f.setLocalizedDateFormatFromTemplate(calendar.isDate(date, equalTo: Date(), toGranularity: .year) ? "d MMM" : "d MMM y")
    return f.string(from: date)
  }

  static func full(_ raw: String?) -> String {
    guard let raw, let date = chatDate(raw) else { return "" }
    let f = DateFormatter()
    f.locale = chatLocale()
    f.dateStyle = .medium
    f.timeStyle = .short
    return f.string(from: date)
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
