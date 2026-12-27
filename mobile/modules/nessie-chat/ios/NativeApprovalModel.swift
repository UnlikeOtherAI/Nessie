import Foundation

/// The kinds of approval that carry a decision of their own, told apart the way the web card (`ApprovalGate`)
/// tells them apart. Everything else is an ordinary tool gate or a publication.
enum NativeApprovalKind: Equatable {
  case tool, deepCrm, outreach, record, ticketPublication, clientsReply

  static let deepCrmAction = "deepcrm.tool.continue"
  static let outreachAction = "clients.batch.send"
  static let recordAction = "clients.record.apply"

  /// The request row's action decides as well as the card's: a worker of the previous build stamped the
  /// origin card `tool.invoke`.
  static func of(gate: ChatValue, approval: ChatValue) -> NativeApprovalKind {
    let actions = [gate["action"].text, approval["action"].text]
    if actions.contains(deepCrmAction) { return .deepCrm }
    if actions.contains(outreachAction) { return .outreach }
    if actions.contains(recordAction) { return .record }
    switch gate["toolName"].text {
    case "clients_reply": return .clientsReply
    case "ticket_comment_add" where approval["context"]["publicationPreview"].yes: return .ticketPublication
    default: return .tool
    }
  }
}

/// What every specialised card checks before it offers a press.
enum NativeApprovalModel {
  /// The publication result belongs to delivery. A human decision on its own cannot supply it.
  static func publicationMessage(_ approval: ChatValue) -> String? {
    switch approval["documentPublicationOutcome"].text {
    case "published": return "The reviewed version was published."
    case "changed": return "The document changed or moved. This approval published nothing. Any earlier published version was kept."
    case "denied": return "Publishing access changed. This approval published nothing. Any earlier published version was kept."
    case "missing": return "The document could not be found. This approval published nothing."
    case "review_required": return "Check the document and request a fresh review."
    case "processing": return "Approval received. Publication is pending."
    case "unknown": return "The record does not show whether this version was published."
    default: return nil
    }
  }

  /// The request that was read is the one the card names, for the tool the card names.
  static func bound(gate: ChatValue, approval: ChatValue) -> Bool {
    let id = gate["approvalId"].text.lowercased()
    guard !id.isEmpty, approval.id.lowercased() == id else { return false }
    let tool = gate["toolName"].text
    return tool.isEmpty || approval["toolName"].text == tool
  }

  /// A request is live only while the card and the request both say pending and it has not run out.
  static func isLive(gate: ChatValue, approval: ChatValue, settled: String?, now: Date = Date()) -> Bool {
    guard settled == nil, gate["status"].text == "pending", approval["status"].text == "pending" else { return false }
    return !isExpired(approval, now: now)
  }

  static func isExpired(_ approval: ChatValue, now: Date = Date()) -> Bool {
    guard let date = NativeApprovalTime.parse(approval["expiresAt"].text) else { return false }
    return date <= now
  }

  /// The tools whose approval card says who will receive a message once it is approved.
  static let sendTools: Set<String> = ["clients_reply", "clients_text", "email_send", "email_subscribers_send",
    "gmail_draft_send", "m365_send", "mailbox_send"]

  /// What an answered send says in place of "will receive": the web card's `answeredSendLine`. Approval is not
  /// delivery, so an approved send is not called sent. Nil while the request is pending.
  static func answeredSendLine(tool: String, status: String) -> String? {
    guard sendTools.contains(tool), !status.isEmpty, status != "pending" else { return nil }
    return status == "approved" ? "Approved to be sent." : "Not sent."
  }

  /// Who answered a request is said on its settled card, as the web card's `ApprovalDecisionLine` does. The format
  /// takes the name and the time. Nil for a request nobody answered: its status alone says it expired.
  static func decisionFormat(_ approval: ChatValue) -> String? {
    guard !approval["resolverId"].text.isEmpty, !approval["resolvedAt"].text.isEmpty else { return nil }
    switch approval["status"].text {
    case "approved": return "Approved by %1$@ · %2$@"
    case "rejected": return "Rejected by %1$@ · %2$@"
    default: return nil
    }
  }

  /// A person's display name in the team's people; empty when they are not among them.
  static func personName(_ people: ChatValue, id: String) -> String {
    people.items.first { sameID($0.id, id) }?["displayName"].text ?? ""
  }

  static func sameID(_ left: String, _ right: String) -> Bool {
    !left.isEmpty && left.lowercased() == right.lowercased()
  }

  /// A path the server named for a file, accepted only when it is the exact file route of this approval.
  static func isTicketFilePath(_ path: String, approval: String, file: String) -> Bool {
    path.lowercased() == "/api/v1/workflows/approvals/" + approval.lowercased() + "/ticket-comment/files/" + file.lowercased()
  }
}

enum NativeApprovalTime {
  static func parse(_ text: String) -> Date? {
    guard !text.isEmpty else { return nil }
    let precise = ISO8601DateFormatter()
    precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = precise.date(from: text) { return date }
    let plain = ISO8601DateFormatter()
    plain.formatOptions = [.withInternetDateTime]
    return plain.date(from: text)
  }

  /// "5 minutes ago", in the reader's language.
  static func relative(_ text: String, locale: Locale, now: Date = Date()) -> String {
    guard let date = parse(text) else { return "" }
    let formatter = RelativeDateTimeFormatter()
    formatter.locale = locale
    formatter.unitsStyle = .full
    return formatter.localizedString(for: date, relativeTo: now)
  }

  /// A moment on the reader's own clock.
  static func moment(_ text: String, locale: Locale) -> String {
    guard let date = parse(text) else { return text }
    let formatter = DateFormatter()
    formatter.locale = locale
    formatter.dateStyle = .medium
    formatter.timeStyle = .short
    return formatter.string(from: date)
  }

  /// A calendar date as a day, not a moment: `2026-12-24` reads the same everywhere.
  static func day(_ text: String, locale: Locale) -> String {
    let parser = DateFormatter()
    parser.locale = Locale(identifier: "en_US_POSIX")
    parser.timeZone = TimeZone(identifier: "UTC")
    parser.dateFormat = "yyyy-MM-dd"
    parser.isLenient = false
    guard let date = parser.date(from: text) else { return text }
    let formatter = DateFormatter()
    formatter.locale = locale
    formatter.timeZone = TimeZone(identifier: "UTC")
    formatter.dateStyle = .medium
    formatter.timeStyle = .none
    return formatter.string(from: date)
  }

  /// A moment in UTC, the way a batch's schedule is stated.
  static func utcMoment(_ text: String, locale: Locale) -> String {
    guard let date = parse(text) else { return text }
    let formatter = DateFormatter()
    formatter.locale = locale
    formatter.timeZone = TimeZone(identifier: "UTC")
    formatter.dateStyle = .medium
    formatter.timeStyle = .short
    return formatter.string(from: date) + " UTC"
  }

  /// "23 hours", "14 minutes": how long a request waited before it expired.
  static func waited(created: String, expires: String, locale: Locale) -> String? {
    guard let start = parse(created), let end = parse(expires), end > start else { return nil }
    var calendar = Calendar(identifier: .gregorian)
    calendar.locale = locale
    let formatter = DateComponentsFormatter()
    formatter.calendar = calendar
    formatter.allowedUnits = [.hour, .minute]
    formatter.unitsStyle = .full
    formatter.maximumUnitCount = 1
    return formatter.string(from: end.timeIntervalSince(start))
  }
}

// MARK: - The frozen email

/// Where the complete frozen email of a send is read. Only the pinned approver can read it, so a person who
/// cannot read it cannot approve it.
struct NativeMailSource: Equatable {
  let tool: String

  /// The sends the web card draws as the message itself, HTML included. The other two draw the text part.
  var rendersHTML: Bool { ["gmail_draft_send", "mailbox_send", "email_subscribers_send"].contains(tool) }

  static func of(tool: String) -> NativeMailSource? {
    ["gmail_draft_send", "email_send", "email_subscribers_send", "mailbox_send"].contains(tool)
      ? NativeMailSource(tool: tool) : nil
  }

  func path(approval: String) -> String {
    switch tool {
    case "gmail_draft_send": return "/api/v1/comms/gmail/drafts/approvals/" + approval + "/draft"
    case "email_send": return "/api/v1/comms/agent-email/approvals/" + approval + "/draft"
    case "email_subscribers_send": return "/api/v1/comms/agent-email/approvals/" + approval + "/subscriber-email"
    case "clients_reply": return "/api/v1/comms/approvals/" + approval + "/draft"
    default: return "/api/v1/comms/mailbox-connections/approvals/" + approval + "/draft"
    }
  }

  /// A form needs words to send; a full message may be only its formatted part.
  func sendable(_ draft: NativeMailDraft) -> Bool {
    if rendersHTML, draft.html != nil { return true }
    return !draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }
}

/// The complete draft an approver reads before a send: every address, the text and every attachment.
struct NativeMailDraft: Equatable {
  struct Covered: Equatable {
    let subject: String
    let occurredAt: String
    let replyTarget: Bool
  }

  let from: String
  let recipients: [String]
  let copied: [String]
  let bcc: [String]
  let subject: String
  let text: String
  let html: String?
  /// Each file by its name, type and address. Whoever approves the email may open them first.
  let attachments: [ChatValue]
  let repliedCount: Int?
  let repliedAt: String
  let covered: [Covered]
  let sources: [String]

  /// Nil unless this is the pending draft of exactly this approval.
  init?(_ value: ChatValue, approvalID: String) {
    guard NativeApprovalModel.sameID(value["approvalId"].text, approvalID), value["status"].text == "pending",
      case .string(let text) = value["text"], !value["to"].items.isEmpty
    else { return nil }
    from = value["mailboxAddress"].text
    recipients = value["to"].items.map(\.text)
    copied = value["cc"].items.map(\.text)
    bcc = value["bcc"].items.map(\.text)
    subject = value["subject"].text
    self.text = text
    if case .string(let markup) = value["html"] { html = markup } else { html = nil }
    attachments = value["attachments"].items
    let reply = value["replyReference"]
    repliedCount = reply == .null ? nil : reply["coveredCount"].count
    repliedAt = reply["occurredAt"].text
    covered = value["coveredEmails"].items.map {
      Covered(subject: $0["subject"].text, occurredAt: $0["occurredAt"].text, replyTarget: $0["replyTarget"].yes)
    }
    sources = value["externalDisclosureSources"].items.map(\.text).filter { !$0.isEmpty }
  }

  /// The text part as it leaves, and the signature under it (RFC 3676's `-- ` line).
  var signed: (body: String, signature: String?) {
    guard let split = text.range(of: "\n-- \n", options: .backwards) else { return (text, nil) }
    let body = String(text[..<split.lowerBound]).trimmingCharacters(in: .whitespacesAndNewlines)
    let signature = String(text[split.upperBound...]).trimmingCharacters(in: .whitespacesAndNewlines)
    return (body, signature.isEmpty ? nil : signature)
  }
}

// MARK: - A comment on its way to a ticket

/// Delivery is separate from the human decision and can outlive the readable comment.
enum TicketPublicationReceipt: Equatable {
  case posted, notCopied, unknown

  static func read(_ context: ChatValue, draftState: String?) -> Self? {
    if context["publicationPosted"].yes {
      return context["publicationNotCopied"].yes ? .notCopied : .posted
    }
    return context["publicationUnconfirmed"].yes || draftState == "unknown" ? .unknown : nil
  }
}

/// The exact comment and its screenshots, read by the person the approval belongs to.
struct NativeTicketDraft: Equatable {
  struct File: Equatable {
    let id: String
    let name: String
    let mime: String
    let path: String
    let inline: Bool
  }

  static let mimeTypes: Set<String> = ["image/png", "image/jpeg", "image/webp", "image/gif"]

  let body: String
  let awaitsAnswer: Bool
  let state: String
  let title: String
  let key: String
  let files: [File]
  let expiresAt: Date

  init?(_ value: ChatValue, approvalID: String) {
    guard NativeApprovalModel.sameID(value["approvalId"].text, approvalID), case .string(let body) = value["body"],
      let deadline = NativeApprovalTime.parse(value["expiresAt"].text),
      ["pending", "approved", "unknown", "completed"].contains(value["state"].text),
      value["destination"]["provider"].text == "linear", case .array(let entries) = value["files"]
    else { return nil }
    var files: [File] = []
    var ids: Set<String> = []
    for entry in entries {
      let id = entry["id"].text
      let path = entry["previewPath"].text
      guard UUID(uuidString: id) != nil, ids.insert(id.lowercased()).inserted, Self.mimeTypes.contains(entry["mime"].text),
        NativeApprovalModel.isTicketFilePath(path, approval: approvalID, file: id)
      else { return nil }
      files.append(File(id: id, name: entry["filename"].text, mime: entry["mime"].text, path: path,
        inline: entry["inline"].yes))
    }
    self.body = body
    expiresAt = deadline
    awaitsAnswer = value["awaitsAnswer"].yes
    state = value["state"].text
    title = value["destination"]["ticketTitle"].text
    key = value["destination"]["externalKey"].text
    self.files = files
  }

  func reviewed(pictures: Set<String>, missing: Set<String>) -> Bool {
    missing.isEmpty && files.allSatisfy { pictures.contains($0.id) }
  }

  func isReadable(at instant: Date = Date()) -> Bool { instant < expiresAt }

  /// Markdown images are not drawn inside the text: a screenshot of this comment stands where it is named,
  /// and any other picture is named by its address so nothing the comment posts goes unseen.
  func shownBody(screenshot: String, image: String) -> String {
    var shown = body
    let pattern = #"!\[([^\]]*)\]\(([^)\s]*)[^)]*\)"#
    guard let regex = try? NSRegularExpression(pattern: pattern) else { return shown }
    let source = body as NSString
    let matches = regex.matches(in: body, range: NSRange(location: 0, length: source.length)).reversed()
    for match in matches {
      let alt = source.substring(with: match.range(at: 1))
      let target = source.substring(with: match.range(at: 2))
      let replacement: String
      if let file = files.first(where: { $0.path == target }) {
        replacement = String(format: screenshot, file.name)
      } else {
        replacement = String(format: image, alt.isEmpty ? target : alt + " " + target)
      }
      if let range = Range(match.range, in: shown) { shown.replaceSubrange(range, with: replacement) }
    }
    return shown
  }
}
