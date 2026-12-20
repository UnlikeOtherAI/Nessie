import SwiftUI
import UniformTypeIdentifiers

/// A submission belongs to the admitted session. Reopening the conversation replays the exact request.
@MainActor @Observable private final class InboxDelivery {
  private static let sessions = NSMapTable<ChatDrafts, NSMutableDictionary>.weakToStrongObjects()
  static func forConversation(_ id: String, in drafts: ChatDrafts) -> InboxDelivery {
    let session = sessions.object(forKey: drafts) ?? NSMutableDictionary()
    if let existing = session[id] as? InboxDelivery { return existing }
    let delivery = InboxDelivery()
    session[id] = delivery
    sessions.setObject(session, forKey: drafts)
    return delivery
  }
  var body: [String: Any]?
  var preparingOutbox = false
  var retryKey: UUID?
  var templateFields: Set<String> = []
  var sending = false
  var messageID = ""
  var needsEdit = false
}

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
  @State private var confirmRegenerate = false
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

  var body: some View {
    @Bindable var writing = draft
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        if conversation["permissions"]["canNote"].yes && !streams.isEmpty {
          Picker(inboxText("reader.composerMode"), selection: $note) {
            Text(inboxText("reader.reply")).tag(false)
            Text(inboxText("reader.internalNote")).tag(true)
          }.pickerStyle(.segmented).fixedSize()
        } else { Text(inboxText(isNote ? "composer.noteHint" : "reader.reply")).font(.caption) }
        if !isNote {
          Spacer()
          Menu {
            ForEach(streams, id: \.id) { item in
              Button(address(item)) { choice = item.id; error = ""; status = "" }
            }
          } label: { Text(address(stream)).font(.caption).lineLimit(2) }
        }
      }.disabled(busy || pending != nil)
      if streams.isEmpty && conversation["permissions"]["canReply"].yes && conversation["streams"].items.contains(where: { $0["replyWindow"]["state"].text == "closed" }) {
        Text(inboxText("reader.windowClosed")).font(.caption)
      } else if !isNote && stream == .null { Text(inboxText("reader.noReplyTarget")).font(.caption) }
      if !isNote, let closes = inboxDate(stream["replyWindow"]["closesAt"].text) {
        Text(inboxFormat("window.byDate", ["date": closes.formatted(date: .abbreviated, time: .omitted),
          "time": closes.formatted(date: .omitted, time: .shortened)])).font(.caption)
      }
      if !isNote && stream["provider"].text == "sms" { Text(inboxSmsEstimate(writing.text)).font(.caption) }
      TextField(inboxText(isNote ? "reader.notePlaceholder" : "reader.replyPlaceholder"), text: Binding(get: { writing.text }, set: { writing.text = $0; signalTyping() }), axis: .vertical)
        .lineLimit(1...5).textFieldStyle(.roundedBorder).disabled(busy || pending != nil)
      if !isNote && stream["provider"].text == "email" {
        ClientsInboxMediaDisclosure(api: api, media: plainMedia, message: writing.text)
      }
      if !isNote {
        ForEach(writing.attachments, id: \.id) { file in
          Button { writing.attachments.removeAll { $0.id == file.id } } label: {
            Label(file.filename, systemImage: "xmark.circle")
          }.accessibilityLabel(L("Remove attachment") + ", " + file.filename)
            .disabled(busy || pending != nil)
        }
      }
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
          Button { importing = true } label: { Image(systemName: "paperclip") }
            .accessibilityLabel(inboxText("composer.attachFiles")).disabled(busy || pending != nil || writing.attachments.count >= 10)
        }
        if !isNote && !stream["outboxReplyAnchorId"].text.isEmpty && writing.attachments.isEmpty {
          Button(inboxText("outbox.followup.prepare")) { Task { await send(outbox: true) } }
            .disabled(busy || pending != nil || writing.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        Spacer()
        if busy { ProgressView() }
        Button(inboxText(delivery.preparingOutbox ? "outbox.followup.retry" : pending != nil ? "reader.checkDelivery" : isNote ? "reader.addNote" : "composer.send")) {
          Task { await send() }
        }.buttonStyle(.borderedProminent)
          .disabled(pending == nil && !isNote && stream["provider"].text == "email" && !plainMedia.allowed(writing.text))
          .disabled(receipt == nil || delivery.needsEdit || delivery.sending || busy || (pending == nil && ((writing.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && (isNote || writing.attachments.isEmpty)) || (!isNote && latest(stream).id.isEmpty))))
      }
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
    .padding().background(.regularMaterial)
    .onAppear { restore() }
    .onChange(of: writing.hasContent || delivery.sending || busy || reviewing, initial: true) { _, editing in
      holdPush(editing)
    }
    .task(id: [stream.id, isNote ? "note" : "reply"]) { await readReview() }
    .onChange(of: writing.text) { _, _ in editedReview() }
    .onChange(of: writing.attachments) { _, _ in editedReview() }
    .onChange(of: messages) { _, fresh in reconcile(fresh) }
    .onChange(of: delivery.sending) { _, sending in if !sending { reconcile(messages) } }
    .onChange(of: [stream.id, isNote ? "note" : "reply"]) { _, _ in signalTyping(stop: true) }
    .task(id: [writing.text, stream.id, isNote ? "note" : "reply"]) {
      await plainMedia.load(api: api, body: !isNote && stream["provider"].text == "email" ? writing.text : "")
    }
    .onDisappear {
      holdPush(false)
      signalTyping(stop: true)
    }
    .sheet(isPresented: $reviewing) {
      NavigationStack {
        Form {
          LabeledContent(inboxText("newEmail.from"), value: emailDraft["mailboxAddress"].text)
          LabeledContent(inboxText("mail.to"), value: emailDraft["to"].items.map(\.text).joined(separator: ", "))
          LabeledContent(inboxText("newEmail.subject"), value: emailDraft["subject"].text)
          ClientsInboxEmailEditor(api: api, message: $writing.text, files: $writing.attachments, ready: $emailReady, media: plainMedia)
            .disabled(pending != nil)
          ForEach(["cc", "bcc"], id: \.self) { field in
            if !emailDraft[field].items.isEmpty {
              LabeledContent(inboxText(field == "cc" ? "mail.cc" : "mail.bcc"), value: emailDraft[field].items.map(\.text).joined(separator: ", "))
            }
          }
          if let account = endpoints.first(where: { $0.id == stream["endpointId"].text }) {
            ClientsInboxSignature(api: api, endpoint: account, navigate: { path in reviewing = false; navigate(path) })
          }
          if !error.isEmpty { Text(error).foregroundStyle(.red) }
          Button(inboxText(pending == nil ? "composer.send" : "reader.checkDelivery")) { Task { await send(prepared: true) } }
            .disabled((writing.text.isEmpty && writing.attachments.isEmpty) || busy || (pending == nil && (!emailReady || !plainMedia.allowed(writing.text))))
          Button(inboxText("tickets.draftAgain")) { confirmRegenerate = true }.disabled(pending != nil)
        }.disabled(busy).interactiveDismissDisabled(busy)
        .navigationTitle(inboxText("composer.emailDraft"))
        .alert(inboxText("tickets.replaceTitle"), isPresented: $confirmRegenerate) {
          Button(inboxText("tickets.cancel"), role: .cancel) {}
          Button(inboxText("tickets.replace")) { Task { await prepareEmail(regenerate: true) } }
        } message: { Text(inboxText("tickets.replaceBody")) }
        .toolbar { Button(inboxText("close")) { reviewing = false }.disabled(busy) }
      }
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
        writing.text += (writing.text.isEmpty ? "" : " ") + body
      }, navigate: navigate)
    }
    .fileImporter(isPresented: $importing, allowedContentTypes: [.item]) { result in
      Task {
        busy = true
        defer { busy = false }
        do {
          let url = try result.get()
          let access = url.startAccessingSecurityScopedResource()
          defer { if access { url.stopAccessingSecurityScopedResource() } }
          let file = try await api.upload(Data(contentsOf: url), name: url.lastPathComponent,
            mime: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream")
          writing.attachments.append(ChatDraftFile(id: file.id, filename: url.lastPathComponent))
        } catch { self.error = error.localizedDescription }
      }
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
    } catch { receipt = nil; self.error = error.localizedDescription }
  }
  private func reconcile(_ fresh: [ChatValue]) {
    guard pending != nil && !delivery.sending, !delivery.messageID.isEmpty,
      let message = fresh.first(where: { $0.id == delivery.messageID }),
      ["sent", "failed"].contains(message["deliveryState"].text) else { return }
    do { try settle(message["deliveryState"].text) } catch { self.error = error.localizedDescription }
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
  private func address(_ stream: ChatValue) -> String {
    [endpoints.first { $0.id == stream["endpointId"].text }?["address"].text ?? "",
     stream["customerAddress"].text].filter { !$0.isEmpty }.joined(separator: " → ")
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
        "files": draft.attachments.map { ["id": $0.id, "filename": $0.filename] }], lane: "review")
    } catch { self.error = error.localizedDescription }
  }

  @MainActor private func readReview() async {
    guard pending == nil else { return }
    emailDraft = .null
    reviewStore = nil
    guard !isNote, stream["provider"].text == "email" else { return }
    do {
      let store = try InboxSendReceipt(api, lane: "email-review", id: conversation.id + "/" + stream.id)
      try restoreReview(store)
    } catch { self.error = error.localizedDescription }
  }

  @discardableResult private func restoreReview(_ store: InboxSendReceipt) throws -> Bool {
    guard let saved = try store.read(), let header = saved.body["header"] as? [String: Any] else { return false }
    let model = try JSONDecoder().decode(ChatValue.self, from: JSONSerialization.data(withJSONObject: header))
    guard model["streamId"].text == stream.id else { throw CocoaError(.fileReadCorruptFile) }
    let files = try JSONDecoder().decode([ChatDraftFile].self, from: JSONSerialization.data(withJSONObject: saved.body["files"] ?? []))
    emailDraft = model
    reviewStore = store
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
        draft.text = emailDraft["body"].text
        reviewKey = UUID()
      }
      error = ""
      reviewing = true
      persistReview()
    } catch { self.error = error.localizedDescription }
  }

  @MainActor private func send(outbox: Bool = false, prepared explicitReview: Bool = false) async {
    let prepared = !outbox && (explicitReview || activeReview)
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
          payload = ["expectedRevision": conversation["revision"].count, "streamId": stream.id,
            "expectedSendFenceRevision": conversation["sendFenceRevision"].count, "inReplyToMessageId": anchor,
            "idempotencyKey": (delivery.retryKey ?? UUID()).uuidString]
          if prepared {
            payload["composeMode"] = "draft"
            payload["idempotencyKey"] = reviewKey.uuidString
            for field in ["streamId", "inReplyToMessageId"] { payload[field] = emailDraft[field].text }
            for field in ["expectedRevision", "expectedSendFenceRevision"] { payload[field] = emailDraft[field].count }
          }
          if outbox {
            payload["message"] = ["body": body]
          } else {
            let outgoing: (body: String, source: [String: String]?)
            if prepared { outgoing = (body, nil) } else { outgoing = try await translated(body, anchor: anchor) }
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
      self.error = error.localizedDescription
      if let problem = error as? ChatFailure, pending != nil {
        let code = problem.code
        let definite = (400..<500).contains(problem.status ?? 0) && code != "DELIVERY_UNKNOWN"
        creditUnconfirmed = stream["provider"].text == "sms" && ["PREPAID_UNAVAILABLE", "UOA_BILLING_UNCONFIGURED"].contains(code)
        creditRefused = (problem.status == 402 && code == "BILLING_SMS_INSUFFICIENT_CREDITS") || creditUnconfirmed
        let known = ["EMAIL_THREADING_UNAVAILABLE": "threadingUnavailable", "REPLY_WINDOW_CLOSED": "windowClosed",
          "MESSAGE_TOO_LONG": "tooLong", "CHANNEL_NEEDS_RECONNECTING": "needsReconnecting", "RECIPIENT_UNAVAILABLE": "recipientUnavailable",
          "REPLY_UNAVAILABLE": "replyUnavailable", "SEND_KEY_REUSED": "replyChanged", "ATTACHMENTS_UNAVAILABLE": "filesUnavailable",
          "ATTACHMENTS_TOO_LARGE": "filesTooLarge", "ATTACHMENTS_UNSUPPORTED": "filesUnsupported"]
        if let key = known[code] { self.error = inboxText("reader." + key) }
        else if problem.status == 409 { self.error = inboxText("reader.replyChanged") }
        if ["CHANNEL_NEEDS_RECONNECTING", "REPLY_UNAVAILABLE"].contains(code) { repairEndpoint = stream["endpointId"].text }
        if delivery.messageID.isEmpty && (definite || known[code] != nil || creditRefused) {
          do {
            try receipt.clear()
            delivery.needsEdit = problem.status == 422 || ["CHANNEL_NEEDS_RECONNECTING", "RECIPIENT_UNAVAILABLE"].contains(code)
            delivery.preparingOutbox = false
            pending = nil
            delivery.retryKey = UUID()
          } catch { self.error = error.localizedDescription }
        }
      }
      if pending != nil { status = inboxText(delivery.preparingOutbox ? "outbox.followup.unknown" : "reader.deliveryUnknown") }
      await refresh()
    }
  }

  private func translated(_ body: String, anchor: String) async throws -> (body: String, source: [String: String]?) {
    let translation = detail["translation"]
    guard translation["active"].yes, !body.isEmpty else { return (body, nil) }
    let policy = detail["clientLanguagePolicy"]
    var target = policy["preferredLanguage"].text
    if target.isEmpty { target = policy["languages"].items.first?.text ?? "" }
    if target.isEmpty {
      let detected = try await api.get(base + "/messages/" + inboxSegment(anchor) + "/translation", "POST",
        ["targetLanguage": translation["targetLanguage"].text])
      target = detected["sourceLanguage"].text
      if inboxLanguage(target) == inboxLanguage(translation["targetLanguage"].text) { return (body, nil) }
    }
    guard !target.isEmpty && target != "und" else { return (body, nil) }
    let result = try await api.get(base + "/reply-translation", "POST", ["body": body, "targetLanguage": target])
    guard inboxLanguage(result["sourceLanguage"].text) != inboxLanguage(target) else { return (body, nil) }
    return (result["body"].text, ["body": body, "sourceLanguage": result["sourceLanguage"].text,
      "targetLanguage": result["targetLanguage"].text])
  }
}
