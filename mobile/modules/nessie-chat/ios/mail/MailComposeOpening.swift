import Foundation

/// What an email starts from: nothing, the message it answers, a provider's draft, or an agent's card.
extension MailComposeModel {
  func opening() async throws -> MailComposeContent? {
    inReplyTo = nil
    providerThreadID = nil
    saved = nil
    var opened = MailComposeContent()
    if let to = target.to { opened.to = .init(text: to) }
    opened.subject = target.subject ?? ""
    opened.message = target.body ?? ""
    if let card = target.agentCardID { opened = try await agentCard(card) }
    if target.replies, let thread = target.threadID { opened = try await reply(thread, onto: opened) }
    if let id = receipt.draftID { return try await providerDraft(id) }
    return opened
  }

  private func providerDraft(_ id: String) async throws -> MailComposeContent? {
    let draft: ChatValue
    do { draft = try await api.get(endpoint + "/drafts/" + ChatPath.encodedRouteSegment(id)) } catch {
      // Sending or discarding uses up the provider's draft. Its action still says which it was.
      guard let found = try? await readAction(id), found["state"].text != "draft" else { throw error }
      take(found)
      try store?.save(receipt)
      phase = .outcome
      return nil
    }
    let action = draft["action"]
    guard action.id == id, action["connectionId"].text == account?.id else {
      throw ChatFailure(message: mailText("mail.draftGone"))
    }
    if action["state"].text != "draft" {
      take(action)
      try store?.save(receipt)
      phase = .outcome
      return nil
    }
    let files = draft["attachments"].items
    if source == "gmail", !draft["editable"].yes || files.contains(where: { $0["fingerprint"].text.isEmpty }) {
      phase = .unsupported(
        mailText(
          draft["unsupportedReason"].text == "attachments" ? "compose.attachmentsDraft" : "compose.unsupportedDraft"),
        files.map { $0["filename"].text })
      return nil
    }
    var opened = MailComposeContent()
    opened.to = .init(draft["to"].items.compactMap { MailAddressParser.parse($0.text).email })
    opened.cc = .init(draft["cc"].items.compactMap { MailAddressParser.parse($0.text).email })
    opened.bcc = .init(draft["bcc"].items.compactMap { MailAddressParser.parse($0.text).email })
    opened.subject = draft["subject"].text
    opened.message = draft["body"].text
    opened.live = files.map {
      MailLiveFile(fingerprint: $0["fingerprint"].text, filename: $0["filename"].text, bytes: $0["sizeBytes"].count)
    }
    // Sent as it stands, the draft is not written again: writing it anew would drop its company signature.
    let fingerprint = action["contentFingerprint"].text
    if !fingerprint.isEmpty { saved = (opened, fingerprint) }
    return opened
  }

  /// The card the agent wrote and the person edited says who the email goes to, never the link to it.
  private func agentCard(_ id: String) async throws -> MailComposeContent {
    let card = try await api.get("/api/v1/agents/agent-cards/" + ChatPath.encodedRouteSegment(id))
    let reference = card["mailCompose"]
    let edit = card["actions"].items.first { $0["key"].text == "edit" }?["href"].text ?? ""
    let values = card["resolution"]["values"]
    var expected = target
    expected.agentCardID = nil
    guard card["cardId"].text == id, card["resolution"]["actionKey"].text == "edit",
      case .mailCompose(let destination)? = ChatPath.inboxRoute(edit), destination == expected,
      reference["source"].text == source, reference["accountId"].text == account?.id,
      reference["folder"].text == (target.folder ?? ""), reference["threadId"].text == (target.threadID ?? "")
    else { throw ChatFailure(message: mailText("mail.draftGone")) }
    inReplyTo = reference["inReplyTo"].text
    providerThreadID = reference["threadId"].text
    // Fields the person cleared are left out. They stay empty; the card's defaults do not come back.
    var opened = MailComposeContent()
    opened.to = .init(text: values["to"].text)
    opened.cc = .init(text: values["cc"].text)
    opened.bcc = .init(text: values["bcc"].text)
    opened.subject = values["subject"].text
    opened.message = values["body"].text
    return opened
  }

  private func reply(_ thread: String, onto opened: MailComposeContent) async throws -> MailComposeContent {
    guard let account, account.canRead else { throw ChatFailure(message: mailText("mail.unavailable")) }
    let value = try await api.get(MailEndpoint.thread(account.routeRef, thread, folder: target.folder))
    guard value.id == thread, let conversation = MailConversationItem(value: value) else {
      throw ChatFailure(message: mailText("mail.loadConversationError"))
    }
    let messages = conversation.messages
    let found = target.replyMessageID.map { id in messages.first { $0.id == id } } ?? messages.last
    guard let message = found else { throw ChatFailure(message: mailText("mail.loadConversationError")) }
    correspondents = conversation.messages.flatMap { [$0.fromRaw, $0.replyTo].compactMap { $0 } + $0.to + $0.cc }
      .compactMap { MailContactSuggestion(address: $0) }
    var next = opened
    func subject(_ prefix: String) -> String {
      message.subject.lowercased().hasPrefix(prefix.lowercased()) ? message.subject : prefix + " " + message.subject
    }
    if target.mode == "forward" {
      if next.subject.isEmpty { next.subject = subject("Fwd:") }
      next.message = MailForwardQuote.text(message)
      next.forwarded = message.attachments.prefix(10).map {
        MailForwardedFile(
          source: account.source, accountID: account.id, threadID: thread, messageID: message.id,
          index: $0.index, folder: target.folder, filename: $0.filename, bytes: $0.sizeBytes)
      }
      return next
    }
    providerThreadID = message.threadId.isEmpty ? thread : message.threadId
    inReplyTo = message.messageId
    references = message.replyReferences
    let recipients = MailRecipients.reply(to: message, own: account.address, all: target.answersAll)
    next.to = .init(recipients.to)
    next.cc = .init(recipients.cc)
    if next.subject.isEmpty { next.subject = subject("Re:") }
    return next
  }
}
