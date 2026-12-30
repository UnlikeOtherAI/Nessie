import Foundation

/// Saving a provider draft, sending, and finding out what became of a send.
///
/// Only a server that says it did not take the email puts Send back. A slow or lost answer never does.
extension MailComposeModel {
  private static let states: Set<String> = [
    "sent", "held", "sending", "dispatching", "updating", "delivery_unknown", "update_unknown", "discarded"
  ]

  func readAction(_ id: String) async throws -> ChatValue {
    let action = try await api.get(MailEndpoint.sendAction(id))
    guard action.id == id, action["source"].text == source, action["connectionId"].text == account?.id else {
      throw ChatFailure(message: mailText("compose.deliveryCheck"))
    }
    return action
  }

  func take(_ action: ChatValue) {
    receipt.sendAfter = action["sendAfter"].text.isEmpty ? nil : action["sendAfter"].text
    let state = action["state"].text
    switch state {
    case "draft": receipt.reopen(undone: false)
    // Nothing left the server and it will not try again. Under the old name an edited email would be refused for
    // ever, and an undone one would answer "cancelled".
    case "cancelled", "ready": receipt.reopen(undone: true)
    default: receipt.state = Self.states.contains(state) ? state : "delivery_unknown"
    }
  }

  // MARK: Provider drafts

  /// One write at a time: two at once would leave two drafts, or the older text.
  func saveProviderDraft() async throws -> String {
    while let running = saving { _ = try? await running.value }
    guard phase == .editing else { throw CancellationError() }
    if let saved, saved.content == content { return saved.fingerprint }
    savingDraft = true
    let task = Task { () async throws -> String in
      defer {
        saving = nil
        savingDraft = false
      }
      return try await writeProviderDraft()
    }
    saving = task
    return try await task.value
  }

  private func writeProviderDraft() async throws -> String {
    guard let store else { throw CancellationError() }
    let written = content
    var fields = outgoing(written)
    let answer: ChatValue
    if let id = receipt.draftID {
      receipt.updating = true
      try store.save(receipt)
      let path = endpoint + "/drafts/" + ChatPath.encodedRouteSegment(id)
      do { answer = try await api.get(path, "PATCH", fields) } catch {
        await settleUpdate(error, of: id)
        throw error
      }
    } else {
      fields["idempotencyKey"] = receipt.requestID
      // Stored first: the same words sent again after a lost answer find the same draft.
      try store.save(receipt)
      do { answer = try await api.get(endpoint + "/drafts", "POST", fields) } catch {
        if (error as? ChatFailure)?.code == "DRAFT_CHANGED" { draftConflict = true }
        throw error
      }
    }
    let fingerprint = answer["contentFingerprint"].text
    guard UUID(uuidString: answer.id) != nil, receipt.draftID == nil || receipt.draftID == answer.id,
      !fingerprint.isEmpty else { throw URLError(.badServerResponse) }
    receipt.draftID = answer.id
    receipt.updating = nil
    try store.save(receipt)
    saved = (written, fingerprint)
    baseline = written
    draftConflict = false
    savedAt = Date()
    persist()
    return fingerprint
  }

  /// A lost answer to a change leaves the draft either way. Its action says whether it can be written again.
  private func settleUpdate(_ error: Error, of id: String) async {
    if (error as? ChatFailure)?.refusedDefinitively == true {
      receipt.updating = nil
    } else if let action = try? await readAction(id) { take(action) }
    try? store?.save(receipt)
    if !receipt.editing { phase = .outcome }
  }

  private func outgoing(_ content: MailComposeContent) -> [String: Any] {
    var fields = content.payload(source: source)
    if let providerThreadID, !providerThreadID.isEmpty { fields["providerThreadId"] = providerThreadID }
    if let inReplyTo, !inReplyTo.isEmpty { fields["inReplyTo"] = inReplyTo }
    if !references.isEmpty { fields["references"] = references }
    return fields
  }

  /// The first text may already be a draft in Gmail. The person chose to leave it there.
  func startNewDraft() {
    receipt = MailSendReceipt()
    draftConflict = false
    error = nil
    try? store?.save(receipt)
    scheduleAutosave()
  }

  // MARK: Sending

  func send() async {
    var next = content
    next.to.commit()
    next.cc.commit()
    next.bcc.commit()
    if next != content { content = next }
    guard canSend, let store else { return }
    guard content.invalidRecipients.isEmpty else {
      error = mailText("compose.fixRecipients")
      return
    }
    guard content.canBeSaved else {
      error = mailText("compose.recipientAndBody")
      return
    }
    error = nil
    busy = true
    defer { busy = false }
    // Another window may already have sent this email.
    if let latest = try? store.readReceipt(), !latest.editing {
      receipt = latest
      phase = .outcome
      return
    }
    await dispatch(store, retries: true)
  }

  private func dispatch(_ store: MailComposeDraftStore, retries: Bool) async {
    var request: [String: Any] = ["holdMs": 15_000]
    if hasProviderDraft {
      do {
        request["expectedFingerprint"] = try await saveProviderDraft()
        request["draftId"] = receipt.draftID
      } catch {
        if phase == .editing, !draftConflict { self.error = MailRefusal.text(error, "compose.sendFailed") }
        return
      }
    } else {
      request.merge(outgoing(content)) { _, new in new }
      request["idempotencyKey"] = receipt.requestID
      if let folder = target.folder, !folder.isEmpty { request["folder"] = folder }
    }
    receipt.state = "checking"
    sentHere = true
    do { try store.save(receipt) } catch {
      receipt.state = "draft"
      storageError = true
      return
    }
    do { accept(try await api.get(endpoint + "/send", "POST", request)) } catch {
      if !refused(error) { return }
      // The draft was changed elsewhere since it was read. What the person sees here is written, once.
      if retries, hasProviderDraft, (error as? ChatFailure)?.code == "DRAFT_CHANGED" {
        self.error = nil
        await dispatch(store, retries: false)
      }
    }
  }

  private func accept(_ answer: ChatValue) {
    let status = answer["status"].text
    receipt.actionID = MailSendReceipt.action(answer["actionId"].text)
      ?? (status == "held" ? MailSendReceipt.action(answer.id) : nil)
    receipt.sendAfter = answer["sendAfter"].text.isEmpty ? nil : answer["sendAfter"].text
    let known = status == "sent" || ["held", "sending", "dispatching"].contains(status) && receipt.action != nil
    receipt.state = known ? status : "delivery_unknown"
    try? store?.save(receipt)
    if status == "sent" { finish() } else { phase = .outcome }
  }

  /// True when the server said it did not take the email, so the person may write on.
  private func refused(_ error: Error) -> Bool {
    let failure = error as? ChatFailure
    let code = failure?.code ?? ""
    if let action = MailSendReceipt.action(failure?.details["actionId"].text ?? "") { receipt.actionID = action }
    let untaken = failure?.refusedDefinitively == true && !["DELIVERY_UNKNOWN", "SEND_KEY_REUSED"].contains(code)
    if untaken || Self.neverLeft(error) {
      receipt.reopen(undone: false)
      if MailRefusal.media.contains(code), !hasProviderDraft { receipt.requestID = UUID().uuidString.lowercased() }
      if code == "DRAFT_CHANGED" { saved = nil }
      try? store?.save(receipt)
      self.error = MailRefusal.text(error, "compose.sendFailed")
      return true
    }
    // Provider sends can be asked about by their draft. An SMTP send without a name cannot.
    receipt.state = receipt.action == nil ? "delivery_unknown" : "checking"
    try? store?.save(receipt)
    phase = .outcome
    return false
  }

  /// Without a connection nothing was sent. Every other lost answer leaves that open.
  private static func neverLeft(_ error: Error) -> Bool {
    let codes: [URLError.Code] = [.notConnectedToInternet, .dataNotAllowed, .cannotFindHost, .cannotConnectToHost]
    return (error as? URLError).map { codes.contains($0.code) } ?? false
  }

  /// Asks until the server knows. The web asks as often.
  func observe() async {
    var failures = 0
    while !Task.isCancelled, api.isActive, phase == .outcome, receipt.pending, let action = receipt.action {
      if !busy {
        do {
          let found = try await readAction(action)
          guard !Task.isCancelled, phase == .outcome, !busy, receipt.action == action else { return }
          failures = 0
          error = nil
          await settle(found)
          if !receipt.pending { return }
        } catch {
          failures += 1
          if failures > 2, !Task.isCancelled { self.error = mailText("compose.deliveryCheck") }
        }
      }
      try? await Task.sleep(for: .milliseconds(1500))
    }
  }

  private func settle(_ action: ChatValue) async {
    let before = receipt
    take(action)
    if receipt != before { try? store?.save(receipt) }
    if receipt.state == "sent", !target.once || sentHere {
      if sentHere { finish() } else { await follow() }
    } else if receipt.editing {
      await writeAgain()
      // The email is back because a mail server did not take it, so its writer has to know why.
      let why = action["state"].text == "ready" ? action["delivery"]["reason"].text : ""
      if !why.isEmpty { error = mailText("compose.notSent", MailDeliveryAlert.reason(why)) }
    }
  }

  /// The email is back with the person. A provider's draft is read again, so nothing in it is lost.
  private func writeAgain() async {
    error = nil
    if hasProviderDraft { saved = nil }
    await load()
  }

  func undo() async {
    guard !busy, let action = receipt.action else { return }
    busy = true
    error = nil
    defer { busy = false }
    do {
      _ = try await api.get(MailEndpoint.sendAction(action) + "/undo", "POST", [:])
      receipt.reopen(undone: true)
      try? store?.save(receipt)
      await writeAgain()
    } catch {
      let failure = error as? ChatFailure
      let late = failure?.status == 409 || failure?.code == "ALREADY_SENT"
      self.error = mailText(late ? "compose.alreadySent" : "compose.undoFailed")
    }
  }
}
