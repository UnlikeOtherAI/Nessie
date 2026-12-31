import Foundation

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

  /// What Finance takes. A file that is too large is refused there, with the reason.
  var isFinanceEligible: Bool {
    let type = contentType.lowercased()
    return type == "application/pdf" || type.hasPrefix("image/")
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
  let replyReferences: [String]
  let providerSent: Bool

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
    self.senderName = parsed.name.isEmpty ? (parsed.email ?? mailText("compose.unknownSender")) : parsed.name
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
    self.attachments = value["attachments"].items.enumerated().map {
      MailAttachmentItem(index: $0.offset, value: $0.element)
    }
    let zip = value["downloadZipPath"].text
    self.downloadZipPath = zip.isEmpty ? nil : zip
    self.calendarInvite = MailCalendarInviteItem(value: value["calendarInvite"])
    let reply = value["inReplyTo"].text
    self.inReplyTo = reply.isEmpty ? nil : reply
    self.references = value["references"].items.map(\.text).filter { !$0.isEmpty }
    self.replyReferences = value["replyReferences"].items.map(\.text).filter { !$0.isEmpty }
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
