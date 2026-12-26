import SwiftUI
import UniformTypeIdentifiers

@MainActor struct ClientsInboxComposer: View {
  let api: ChatAPI
  let detail: ChatValue
  let endpoints: [ChatValue]
  let messages: [ChatValue]
  let navigate: (String) -> Void
  let refresh: () async -> Void
  @Environment(\.inboxDraftActivity) private var holdPush
  @State private var note = false
  @State private var choice = ""
  @State private var importing = false
  @State private var savedReplies = false
  @State private var templates = false
  @State private var emailDraft = ChatValue.null
  /// What the person had typed before the draft took its place. It stays on this device.
  @State private var typedBefore = ""
  @State private var reviewing = false
  @State private var typingStream = ""
  @State private var typingAt = Date.distantPast
  @State private var receipt: InboxSendReceipt?
  @State private var creditRefused = false
  @State private var creditUnconfirmed = false
  @State private var repairEndpoint = ""
  @State private var emailReady = true
  @State private var plainMedia = InboxEmailMediaReview()
  @State private var reviewKey = UUID()
  @State private var reviewStore: InboxSendReceipt?
  private var delivery: InboxDelivery { .forConversation(conversation.id, in: api.drafts) }
  @State private var error = ""
  @State private var status = ""
  private var activeReview: Bool { !stream.id.isEmpty && !isNote && emailDraft["streamId"].text == stream.id && reviewStore != nil }
  private var pending: [String: Any]? {
    get { delivery.body }
    nonmutating set { delivery.body = newValue }
  }
  @State private var busy = false
  private var conversation: ChatValue { detail["conversation"] }
  private var base: String { "/api/v1/comms/conversations/" + inboxSegment(conversation.id) }
  private var streams: [ChatValue] {
    guard conversation["permissions"]["canReply"].yes else { return [] }
    return conversation["streams"].items.filter { stream in
      let window = stream["replyWindow"]
      return endpoints.contains { $0.id == stream["endpointId"].text && $0["canReply"].yes }
        && window["state"].text != "closed"
        && (inboxDate(window["closesAt"].text) ?? .distantFuture) > Date()
    }.sorted { latest($0)["occurredAt"].text > latest($1)["occurredAt"].text }
  }
  private var closedStream: ChatValue? {
    conversation["streams"].items.first { stream in
      endpoints.contains { $0.id == stream["endpointId"].text && $0["canReply"].yes }
    }
  }
  private var stream: ChatValue {
    let selected = pending?["streamId"] as? String ?? choice
    return selected.isEmpty ? streams.first ?? .null : streams.first { $0.id == selected } ?? .null
  }
  private func latest(_ stream: ChatValue) -> ChatValue {
    messages.last { $0["kind"].text == "inbound" && $0["streamId"].text == stream.id } ?? .null
  }
  private var isNote: Bool { pending == nil && (note || streams.isEmpty) && conversation["permissions"]["canNote"].yes }
  private var draft: ChatComposerDraft {
    let target = pending?["streamId"] as? String ?? stream.id
    return api.drafts.composer(channel: "clients:" + conversation.id, thread: isNote ? "note" : "reply:" + target)
  }

  private var canSend: Bool {
    guard receipt != nil, !delivery.needsEdit, !delivery.sending, !busy else { return false }
    if pending != nil { return true }
    let empty = draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    if empty && (isNote || draft.attachments.isEmpty) { return false }
    return isNote || !latest(stream).id.isEmpty
  }

  /// What a reply can carry, and the way to send it.
  private var tools: some View {
    HStack {
      if !isNote && stream["provider"].text == "email" && !latest(stream).id.isEmpty {
        Button { Task { await prepareEmail() } } label: { Image(systemName: "wand.and.stars") }
          .accessibilityLabel(inboxText("composer.draftWithAi")).disabled(busy || pending != nil)
      }
      if !isNote && ["email", "sms", "whatsapp"].contains(stream["provider"].text) {
        Button { templates = true } label: { Image(systemName: "doc.text") }
          .accessibilityLabel(inboxText("templates.composer.insert")).disabled(busy || pending != nil)
      }
      if !isNote && stream != .null {
        Button { savedReplies = true } label: { Image(systemName: "text.book.closed") }
          .accessibilityLabel(inboxText("composer.savedReplies")).disabled(busy || pending != nil)
      }
      if !isNote && ["email", "facebook"].contains(stream["provider"].text) {
        ClientsInboxAttachMenu(remaining: 10 - draft.attachments.count, files: { importing = true }, add: attach,
          failed: { error = inboxText("reader.replyError") })
          .disabled(busy || pending != nil || draft.attachments.count >= 10)
      }
      if !isNote && !stream["outboxReplyAnchorId"].text.isEmpty && draft.attachments.isEmpty && !activeReview {
        Button(inboxText("outbox.followup.prepare")) { Task { await send(outbox: true) } }
          .disabled(busy || pending != nil || draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
      Spacer()
      if busy { ProgressView() }
      Button(inboxText(delivery.preparingOutbox ? "outbox.followup.retry" : pending != nil ? "reader.checkDelivery" : isNote ? "reader.addNote" : "composer.send")) {
        Task { await send() }
      }.buttonStyle(.borderedProminent)
        .disabled(pending == nil && !isNote && stream["provider"].text == "email" && !plainMedia.allowed(draft.text))
        .disabled(!canSend)
    }
  }

  /// What went wrong or was done, and the way on.
  @ViewBuilder private var outcome: some View {
    if !error.isEmpty { Text(error).font(.caption).foregroundStyle(.red) }
    if receipt == nil { Button(inboxText("tickets.retry")) { restore() } }
    if !repairEndpoint.isEmpty { Button(inboxText("reader.openChannel")) { navigate("/comms/accounts/" + inboxSegment(repairEndpoint)) } }
    if creditRefused { ClientsInboxFunding(api: api, unconfirmed: creditUnconfirmed) }
    if delivery.needsEdit {
      Button(inboxText("reader.retryFailed")) {
        delivery.needsEdit = false
        delivery.retryKey = UUID()
        if activeReview { reviewKey = UUID(); persistReview() }
        status = ""
        error = ""
      }
    }
    if !status.isEmpty { Text(status).font(.caption) }
  }

  /// The stream and the way of writing in it: what the held draft and the typing sign belong to.
  private var place: [String] { [stream.id, isNote ? "note" : "reply"] }
  private var isEmail: Bool { !isNote && stream["provider"].text == "email" }

  private var fields: some View {
    let writing = draft
    return VStack(alignment: .leading, spacing: 6) {
      ClientsInboxComposerHeader(
        conversation: conversation, streams: streams, stream: stream, endpoints: endpoints,
        fixed: busy || pending != nil, isNote: isNote, note: $note
      ) { choice = $0; error = ""; status = "" }
      ClientsInboxComposerNotices(
        api: api, detail: detail, stream: stream, closed: streams.isEmpty ? closedStream : nil,
        noStreams: streams.isEmpty, isNote: isNote, words: writing.text)
      TextField(inboxText(isNote ? "reader.notePlaceholder" : "reader.replyPlaceholder"), text: typed, axis: .vertical)
        .lineLimit(1...5).textFieldStyle(.roundedBorder).disabled(busy || pending != nil)
      if isEmail {
        ClientsInboxMediaDisclosure(api: api, media: plainMedia, message: writing.text)
      }
      if !isNote {
        ForEach(writing.attachments, id: \.id) { file in
          Button { draft.attachments.removeAll { $0.id == file.id } } label: {
            Label(file.filename, systemImage: "xmark.circle")
          }.accessibilityLabel(Text(verbatim: L("Remove attachment") + ", " + file.filename))
            .disabled(busy || pending != nil)
        }
      }
      tools
      outcome
    }
    .padding().background(.regularMaterial)
  }

  private var typed: Binding<String> {
    let writing = draft
    return Binding(get: { writing.text }, set: { writing.text = $0; signalTyping() })
  }

  private var watched: some View {
    let writing = draft
    return fields
    .onAppear { restore() }
    .onChange(of: writing.hasContent || delivery.sending || busy || reviewing, initial: true) { _, editing in
      holdPush(editing)
    }
    .task(id: place) { await readReview() }
    .onChange(of: writing.text) { old, new in
      editedReview()
      if !isNote && stream != .null && pending == nil && inboxSlashTyped(old, new) { savedReplies = true }
    }
    .onChange(of: writing.attachments) { _, _ in editedReview() }
    .onChange(of: messages) { _, fresh in reconcile(fresh) }
    .onChange(of: delivery.sending) { _, sending in if !sending { reconcile(messages) } }
    .onChange(of: place) { _, _ in signalTyping(stop: true) }
    .task(id: [writing.text] + place) {
      await plainMedia.load(api: api, body: isEmail ? writing.text : "")
    }
    .onDisappear {
      holdPush(false)
      signalTyping(stop: true)
    }
  }

  var body: some View {
    @Bindable var writing = draft
    watched
    .sheet(isPresented: $reviewing) {
      ClientsInboxEmailReview(api: api, draft: emailDraft, message: $writing.text, files: $writing.attachments,
        ready: $emailReady, media: plainMedia, account: endpoints.first(where: { $0.id == stream["endpointId"].text }),
        busy: busy, checking: pending != nil, error: error,
        outboxAnchor: stream["outboxReplyAnchorId"].text,
        send: { Task { await send(prepared: true) } }, prepareOutbox: { Task { await send(outbox: true, prepared: true) } },
        regenerate: { Task { await prepareEmail(regenerate: true) } },
        discard: discardReview, navigate: { path in reviewing = false; navigate(path) },
        close: { reviewing = false })
    }
    .sheet(isPresented: $templates) {
      ClientsInboxTemplates(api: api, channel: stream["provider"].text, policy: detail["clientLanguagePolicy"],
        name: stream["customerDisplayName"].text, insert: { body, fields in
          writing.text += (writing.text.isEmpty ? "" : " ") + body
          delivery.templateFields.formUnion(fields)
        }, navigate: navigate)
    }
    .sheet(isPresented: $savedReplies) {
      ClientsInboxSavedReplies(api: api, team: api.teamID, bodyText: writing.text, insert: { body in
        writing.text = inboxWithSavedReply(writing.text, body)
      }, navigate: navigate)
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.item]) { result in
      guard let url = try? result.get() else { return }
      let access = url.startAccessingSecurityScopedResource()
      defer { if access { url.stopAccessingSecurityScopedResource() } }
      guard let data = try? Data(contentsOf: url) else { error = inboxText("reader.replyError"); return }
      Task {
        await attach([(url.lastPathComponent,
          UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream", data)])
      }
    }
  }

  @MainActor private func attach(_ picked: [(name: String, mime: String, data: Data)]) async {
    let writing = draft
    busy = true
    defer { busy = false }
    for item in picked where writing.attachments.count < 10 {
      do {
        let file = try await api.upload(item.data, name: item.name, mime: item.mime)
        writing.attachments.append(ChatDraftFile(id: file.id, filename: item.name))
      } catch { self.error = inboxText("reader.replyError") }
    }
  }
  private func restore() {
    do {
      let store = try InboxSendReceipt(api, lane: "reply", id: conversation.id)
      if pending == nil, let saved = try store.read() {
        delivery.preparingOutbox = saved.lane == "outbox"
        delivery.messageID = saved.message
        pending = saved.body
        if draft.attachments.isEmpty { draft.attachments = saved.files }
        if draft.text.isEmpty {
          let original = saved.body["translationSource"] as? [String: Any]
          let outbox = saved.body["message"] as? [String: Any]
          draft.text = (original?["body"] as? String) ?? (saved.body["body"] as? String) ?? (outbox?["body"] as? String) ?? ""
        }
        status = inboxText(delivery.preparingOutbox ? "outbox.followup.unknown" : "reader.deliveryUnknown")
      }
      receipt = store
      reconcile(messages)
    } catch { receipt = nil; self.error = inboxReason(error) }
  }
  private func reconcile(_ fresh: [ChatValue]) {
    guard pending != nil && !delivery.sending, !delivery.messageID.isEmpty,
      let message = fresh.first(where: { $0.id == delivery.messageID }),
      ["sent", "failed"].contains(message["deliveryState"].text) else { return }
    do { try settle(message["deliveryState"].text) } catch {
      self.error = inboxReason(error, fallback: "reader.replyError")
    }
  }
  private func settle(_ state: String) throws {
    let writing = draft
    if state == "sent", pending?["composeMode"] as? String == "draft", let streamID = pending?["streamId"] as? String {
      try InboxSendReceipt(api, lane: "email-review", id: conversation.id + "/" + streamID).clear()
      reviewing = false
      emailDraft = .null
      reviewStore = nil
    }
    try receipt?.clear()
    pending = nil
    delivery.messageID = ""
    delivery.needsEdit = state == "failed"
    delivery.retryKey = nil
    status = inboxText("reader.delivery." + state)
    if state == "sent" { writing.clear(); delivery.templateFields = []; reviewing = false }
  }
  private func signalTyping(stop: Bool = false) {
    let now = Date()
    let allowed = !stop && !isNote && pending == nil && !draft.text.isEmpty && ["facebook", "instagram"].contains(stream["provider"].text)
      && stream["replyWindow"]["state"].text == "open" && !stream["replyWindow"]["extended"].yes
    if !typingStream.isEmpty && (!allowed || stream.id != typingStream) {
      let previous = typingStream
      if now.timeIntervalSince(typingAt) < 20 {
        Task { _ = try? await api.get(base + "/typing", "POST", ["streamId": previous, "typing": false]) }
      }
      typingStream = ""
    }
    if allowed && (typingStream.isEmpty || now.timeIntervalSince(typingAt) >= 20) {
      typingStream = stream.id
      typingAt = now
      let target = stream.id
      Task { _ = try? await api.get(base + "/typing", "POST", ["streamId": target, "typing": true]) }
    }
  }
  private func editedReview() {
    guard activeReview, pending == nil, !busy else { return }
    reviewKey = UUID()
    persistReview()
  }

  private func persistReview() {
    guard activeReview, let reviewStore else { return }
    do {
      var header: [String: Any] = [:]
      for field in ["streamId", "inReplyToMessageId", "mailboxAddress", "subject"] { header[field] = emailDraft[field].text }
      for field in ["expectedRevision", "expectedSendFenceRevision"] { header[field] = emailDraft[field].count }
      for field in ["to", "cc", "bcc"] { header[field] = emailDraft[field].items.map(\.text) }
      try reviewStore.save(["idempotencyKey": reviewKey.uuidString, "body": draft.text, "header": header,
        "typed": typedBefore,
        "files": draft.attachments.map { ["id": $0.id, "filename": $0.filename] }], lane: "review")
    } catch { self.error = inboxReason(error, fallback: "reader.replyError") }
  }

  /// Lets the draft go. What the person had typed before it comes back, as on the web.
  private func discardReview() {
    guard pending == nil, let reviewStore else { return }
    do {
      try reviewStore.clear()
      reviewing = false
      emailDraft = .null
      self.reviewStore = nil
      draft.text = typedBefore
      typedBefore = ""
    } catch { self.error = inboxReason(error, fallback: "reader.replyError") }
  }

  @MainActor private func readReview() async {
    guard pending == nil else { return }
    emailDraft = .null
    reviewStore = nil
    guard !isNote, stream["provider"].text == "email" else { return }
    do {
      let store = try InboxSendReceipt(api, lane: "email-review", id: conversation.id + "/" + stream.id)
      try restoreReview(store)
    } catch { self.error = inboxReason(error, fallback: "reader.replyError") }
  }

  @discardableResult private func restoreReview(_ store: InboxSendReceipt) throws -> Bool {
    guard let saved = try store.read(), let header = saved.body["header"] as? [String: Any] else { return false }
    let model = try JSONDecoder().decode(ChatValue.self, from: JSONSerialization.data(withJSONObject: header))
    guard model["streamId"].text == stream.id else { throw CocoaError(.fileReadCorruptFile) }
    let files = try JSONDecoder().decode([ChatDraftFile].self, from: JSONSerialization.data(withJSONObject: saved.body["files"] ?? []))
    emailDraft = model
    reviewStore = store
    typedBefore = saved.body["typed"] as? String ?? ""
    draft.text = saved.body["body"] as? String ?? ""
    draft.attachments = files
    reviewKey = UUID(uuidString: saved.body["idempotencyKey"] as? String ?? "") ?? UUID()
    return true
  }

  @MainActor private func prepareEmail(regenerate: Bool = false) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let store = try InboxSendReceipt(api, lane: "email-review", id: conversation.id + "/" + stream.id)
      reviewStore = store
      let restored = regenerate ? false : try restoreReview(store)
      if !restored {
        emailDraft = try await api.get(base + "/email-draft", "POST", ["streamId": stream.id,
          "inReplyToMessageId": latest(stream).id, "expectedRevision": conversation["revision"].count,
          "expectedSendFenceRevision": conversation["sendFenceRevision"].count, "body": draft.text])
        if !regenerate { typedBefore = draft.text }
        draft.text = emailDraft["body"].text
        reviewKey = UUID()
      }
      error = ""
      reviewing = true
      persistReview()
    } catch { self.error = inboxReason(error, fallback: "reader.replyError") }
  }

  @MainActor private func send(outbox: Bool = false, prepared explicitReview: Bool = false) async {
    let prepared = explicitReview || (!outbox && activeReview)
    guard !busy && !delivery.sending, let receipt else { return }
    delivery.sending = true
    defer { delivery.sending = false }
    let writing = draft
    busy = true
    defer { busy = false }
    error = ""
    status = ""
    let body = writing.text.trimmingCharacters(in: .whitespacesAndNewlines)
    do {
      if isNote && pending == nil && !prepared {
        guard !body.isEmpty else { return }
        let key = try writing.beginSubmission()
        try await api.get(base + "/notes", "POST", ["body": body, "idempotencyKey": key.uuidString])
        writing.clear()
      } else {
        var payload: [String: Any]
        if let pending { payload = pending }
        else {
          let missing = delivery.templateFields.intersection(inboxTemplateFields(body))
          guard missing.isEmpty else {
            throw ChatFailure(message: inboxFormat("composer.templateFields", ["fields": missing.sorted().joined(separator: ", ")]))
          }
          let anchor = outbox ? stream["outboxReplyAnchorId"].text : latest(stream).id
          guard !stream.id.isEmpty, !anchor.isEmpty else { return }
          if outbox && prepared && (emailDraft["inReplyToMessageId"].text != anchor || emailDraft["streamId"].text != stream.id) {
            throw ChatFailure(message: inboxText("outbox.followup.changed"))
          }
          payload = ["expectedRevision": conversation["revision"].count, "streamId": stream.id,
            "expectedSendFenceRevision": conversation["sendFenceRevision"].count, "inReplyToMessageId": anchor,
            "idempotencyKey": (delivery.retryKey ?? UUID()).uuidString]
          if prepared {
            // The Outbox route takes no compose mode; the subject travels with the message.
            if !outbox { payload["composeMode"] = "draft" }
            payload["idempotencyKey"] = reviewKey.uuidString
            for field in ["streamId", "inReplyToMessageId"] { payload[field] = emailDraft[field].text }
            for field in ["expectedRevision", "expectedSendFenceRevision"] { payload[field] = emailDraft[field].count }
          }
          if outbox {
            payload["message"] = prepared ? ["body": body, "subject": emailDraft["subject"].text] : ["body": body]
          } else {
            let outgoing: (body: String, source: [String: String]?)
            if prepared { outgoing = (body, nil) } else {
              outgoing = try await inboxTranslatedReply(api, detail: detail, base: base, body, anchor: anchor)
            }
            let limit = stream["replyLimit"]
            let used = limit["unit"].text == "utf8_bytes" ? outgoing.body.utf8.count : outgoing.body.unicodeScalars.count
            guard limit == .null || used <= limit["max"].count else { throw ChatFailure(message: inboxText("reader.tooLong")) }
            payload["body"] = outgoing.body
            payload["translationSource"] = outgoing.source
            payload["attachmentIds"] = writing.attachments.map(\.id)
            if stream["provider"].text == "email" { try await plainMedia.validate(api: api, body: outgoing.body, reviewedBody: writing.text) }
          }
          try receipt.save(payload, lane: outbox ? "outbox" : "reply", files: writing.attachments)
          delivery.preparingOutbox = outbox
          pending = payload
          signalTyping(stop: true)
        }
        if delivery.preparingOutbox {
          let result = try await api.get(base + "/outbox-drafts", "POST", payload)
          if (payload["message"] as? [String: String])?["subject"] != nil, let streamID = payload["streamId"] as? String {
            try InboxSendReceipt(api, lane: "email-review", id: conversation.id + "/" + streamID).clear()
            reviewing = false
            emailDraft = .null
            reviewStore = nil
          }
          try receipt.clear()
          delivery.preparingOutbox = false
          pending = nil
          delivery.retryKey = nil
          writing.clear()
          navigate("/comms/outbox/" + inboxSegment(result.id) + "?view=to_review")
          return
        }
        let result = try await api.get(base + "/replies", "POST", payload)
        let state = result["deliveryState"].text
        status = inboxText("reader.delivery." + state)
        delivery.messageID = result["messageId"].text
        if state == "sent" || state == "failed" { try settle(state) }
        else { try receipt.save(payload, lane: "reply", messageID: delivery.messageID, files: writing.attachments) }
      }
      await refresh()
    } catch {
      self.error = inboxReason(error, fallback: "reader.replyError")
      if let problem = error as? ChatFailure, pending != nil {
        let code = problem.code
        let definite = (400..<500).contains(problem.status ?? 0) && code != "DELIVERY_UNKNOWN"
        creditUnconfirmed = stream["provider"].text == "sms" && ["PREPAID_UNAVAILABLE", "UOA_BILLING_UNCONFIGURED"].contains(code)
        creditRefused = (problem.status == 402 && code == "BILLING_SMS_INSUFFICIENT_CREDITS") || creditUnconfirmed
        let known = ["EMAIL_THREADING_UNAVAILABLE": "threadingUnavailable", "REPLY_WINDOW_CLOSED": "windowClosed",
          "MESSAGE_TOO_LONG": "tooLong", "CHANNEL_NEEDS_RECONNECTING": "needsReconnecting", "RECIPIENT_UNAVAILABLE": "recipientUnavailable",
          "REPLY_UNAVAILABLE": "replyUnavailable", "SEND_KEY_REUSED": "replyChanged", "ATTACHMENTS_UNAVAILABLE": "filesUnavailable",
          "ATTACHMENTS_TOO_LARGE": "filesTooLarge", "ATTACHMENTS_UNSUPPORTED": "filesUnsupported"]
        if delivery.preparingOutbox && definite {
          self.error = inboxText(problem.status == 409 ? "outbox.followup.changed" : "outbox.followup.refused")
        } else if let key = known[code] { self.error = inboxText("reader." + key) }
        else if problem.status == 409 { self.error = inboxText("reader.replyChanged") }
        if ["CHANNEL_NEEDS_RECONNECTING", "REPLY_UNAVAILABLE"].contains(code) { repairEndpoint = stream["endpointId"].text }
        if delivery.messageID.isEmpty && (definite || known[code] != nil || creditRefused) {
          do {
            try receipt.clear()
            delivery.needsEdit = problem.status == 422 || ["CHANNEL_NEEDS_RECONNECTING", "RECIPIENT_UNAVAILABLE"].contains(code)
            delivery.preparingOutbox = false
            pending = nil
            delivery.retryKey = UUID()
          } catch { self.error = inboxReason(error, fallback: "reader.replyError") }
        }
      }
      if pending != nil { status = inboxText(delivery.preparingOutbox ? "outbox.followup.unknown" : "reader.deliveryUnknown") }
      await refresh()
    }
  }
}
