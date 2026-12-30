import Foundation
import NessieUI

extension ChatPath.MailComposeRouteTarget {
  /// The email answers or forwards a message of a conversation.
  var replies: Bool { threadID?.isEmpty == false && mode != "new" && agentCardID == nil && draftID == nil }
  /// A provider's draft and an agent's card are one email. Once it is sent, opening them again must not offer it.
  var once: Bool { draftID != nil || agentCardID != nil }
  /// The buttons and the web name the same answers differently.
  var answersAll: Bool { mode == "replyAll" || mode == "reply_all" }
}

/// A file a provider draft already holds.
struct MailLiveFile: Hashable, Identifiable {
  let fingerprint: String
  let filename: String
  let bytes: Int
  var id: String { fingerprint }
}

/// What the person sees in the composer.
struct MailComposeContent: Equatable {
  struct Recipients: Equatable {
    var chips: [String] = []
    /// Still being typed. It counts as a recipient the moment the email is saved or sent.
    var typing = ""

    init(_ chips: [String] = []) { self.chips = chips }
    init(text: String) { chips = Self.split(text) }

    var all: [String] { Self.unique(chips + Self.split(typing)) }
    var text: String { all.joined(separator: ", ") }

    mutating func commit() {
      chips = all
      typing = ""
    }

    static func split(_ text: String) -> [String] {
      unique(text.components(separatedBy: CharacterSet(charactersIn: ",;\n")).flatMap { part -> [String] in
        let trimmed = part.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return [] }
        if let email = MailAddressParser.parse(trimmed).email { return [email] }
        // A name typed without an address stays one entry, for the person to correct.
        guard trimmed.contains("@") else { return [trimmed] }
        return trimmed.split(whereSeparator: \.isWhitespace).map { $0.lowercased() }
      })
    }

    private static func unique(_ values: [String]) -> [String] {
      var seen = Set<String>()
      return values.filter { seen.insert($0.lowercased()).inserted }
    }
  }

  var to = Recipients()
  var cc = Recipients()
  var bcc = Recipients()
  var subject = ""
  /// Markdown, or the words themselves while the email is `plain`.
  var message = ""
  var plain = false
  /// What the plain words looked like before, so that turning Plain off again loses no formatting.
  private var formatted: Formatted?
  /// Nil leaves the mailbox's own signature setting in charge.
  var signature: Bool?
  var uploads: [MailComposeUpload] = []
  var documents: [NessiePickedDocument] = []
  var forwarded: [MailForwardedFile] = []
  var live: [MailLiveFile] = []

  var fileCount: Int { uploads.count + documents.count + forwarded.count + live.count }
  var recipients: [String] { to.all + cc.all + bcc.all }
  var invalidRecipients: [String] { recipients.filter { !MailAddressParser.isValidEmail($0) } }
  var isBlank: Bool {
    recipients.isEmpty && subject.isEmpty && message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      && fileCount == 0
  }
  /// The server takes 1 to 50 recipients in To, a one-line subject and a message.
  var canBeSaved: Bool {
    !to.all.isEmpty && invalidRecipients.isEmpty && [to, cc, bcc].allSatisfy { $0.all.count <= 50 }
      && !message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
  }

  var files: MailDraftFiles {
    MailDraftFiles(uploads: uploads, documents: documents, forwarded: forwarded, kept: live.map(\.fingerprint))
  }

  func stored(since base: MailComposeContent, keepsFiles: Bool) -> MailStoredDraft {
    func changed(_ value: String, _ before: String) -> String? { value == before ? nil : value }
    return MailStoredDraft(
      to: changed(to.text, base.to.text), cc: changed(cc.text, base.cc.text),
      bcc: changed(bcc.text, base.bcc.text), subject: changed(subject, base.subject),
      message: changed(message, base.message), signature: signature == base.signature ? nil : signature,
      plain: plain == base.plain ? nil : plain, files: keepsFiles || files != base.files ? files : nil)
  }

  private struct Formatted: Equatable {
    let words: String
    let markdown: String
  }

  /// A plain email sends exactly what the person sees and typed, with no Markdown signs in it.
  mutating func setPlain(_ next: Bool) {
    guard next != plain else { return }
    plain = next
    if next {
      let words = NessieRichMarkdown.plainText(message)
      formatted = Formatted(words: words, markdown: message)
      message = words
    } else {
      message = formatted?.words == message ? formatted?.markdown ?? "" : NessieRichMarkdown.markdown(message)
      formatted = nil
    }
  }

  /// Adds text that was not typed into the message, such as dictated words.
  mutating func append(words: String) {
    let gap = message.isEmpty || message.hasSuffix("\n") ? "" : " "
    message += gap + (plain ? words : NessieRichMarkdown.markdown(words))
  }

  mutating func apply(_ draft: MailStoredDraft) {
    if let value = draft.to { to = Recipients(text: value) }
    if let value = draft.cc { cc = Recipients(text: value) }
    if let value = draft.bcc { bcc = Recipients(text: value) }
    if let value = draft.subject { subject = value }
    if let value = draft.message { message = value }
    if let value = draft.signature { signature = value }
    if let value = draft.plain { plain = value }
    if let files = draft.files {
      uploads = files.uploads
      documents = files.documents
      forwarded = files.forwarded
      live = live.filter { files.kept.contains($0.fingerprint) }
    } else if let earlier = draft.uploads, !earlier.isEmpty { uploads = earlier }
  }

  func payload(source: String) -> [String: Any] {
    var fields: [String: Any] = [
      "to": to.all, "cc": cc.all, "bcc": bcc.all,
      "subject": String(subject.map { $0.isNewline ? " " : $0 }), "body": message,
      "format": plain ? "plain" : "rich", "attachmentIds": uploads.map(\.id),
      "documentIds": documents.map(\.id), "forwardedAttachments": forwarded.map(\.payload)
    ]
    if let signature { fields["includeSignature"] = signature }
    if source == "gmail" { fields["retainedAttachmentFingerprints"] = live.map(\.fingerprint) }
    return fields
  }
}

/// Every refusal of the mail routes the web has words for, in the person's language.
enum MailRefusal {
  static let media: Set<String> = [
    "EMAIL_PICTURE_UNAVAILABLE", "EMAIL_PICTURE_UNSUPPORTED", "EMAIL_PICTURE_TOO_LARGE", "EMAIL_MEDIA_LIMIT",
    "EMAIL_DOCUMENT_UNAVAILABLE", "EMAIL_DOCUMENT_NOT_SHAREABLE", "EMAIL_DOCUMENT_NOT_SHARED"
  ]

  static func text(_ error: Error, _ fallback: String) -> String {
    guard let failure = error as? ChatFailure else { return mailText(fallback) }
    switch failure.code {
    case "ATTACHMENTS_TOO_LARGE": return mailText("filesTooLarge")
    case "ATTACHMENTS_UNAVAILABLE": return mailText("filesUnavailable")
    case "ALREADY_SENT": return mailText("compose.alreadySent")
    case "DELIVERY_UNKNOWN": return mailText("compose.unknownDelivery")
    case "RECIPIENT_DOMAIN_UNREACHABLE":
      return mailText(
        "compose.domainUnreachable", failure.details["domains"].items.map { $0["domain"].text }.joined(separator: ", "))
    case let code where media.contains(code):
      let refusals = failure.details["refusals"].items.map { problem($0["code"].text, $0["title"].text) }
      return refusals.isEmpty ? problem(code, failure.details["title"].text) : refusals.joined(separator: "\n")
    default: return chatFormRefusal(failure, fallback: mailText(fallback))
    }
  }

  static func problem(_ code: String, _ title: String) -> String {
    let known = media.contains(code) ? code : "EMAIL_DOCUMENT_UNAVAILABLE"
    let name = title.isEmpty
      ? mailText(known.hasPrefix("EMAIL_DOCUMENT_") ? "media.document" : "media.picture") : title
    return mailText("media." + known, name)
  }
}
