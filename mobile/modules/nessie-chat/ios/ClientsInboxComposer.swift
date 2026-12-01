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
}

@MainActor struct ClientsInboxComposer: View {
  let api: ChatAPI
  let detail: ChatValue
  let endpoints: [ChatValue]
  let messages: [ChatValue]
  let navigate: (String) -> Void
  let refresh: () async -> Void
  @State private var note = false
  @State private var choice = ""
  @State private var importing = false
  @State private var savedReplies = false
  @State private var templates = false
  @State private var emailDraft = ChatValue.null
  @State private var emailBody = ""
  @State private var reviewing = false
  @State private var typingStream = ""
  @State private var typingAt = Date.distantPast
  private var delivery: InboxDelivery { .forConversation(conversation.id, in: api.drafts) }
  @State private var error = ""
  @State private var status = ""
  private var pending: [String: Any]? {
    get { delivery.body }
    nonmutating set { delivery.body = newValue }
  }
  @State private var busy = false
  private var conversation: ChatValue { detail["conversation"] }
  private var base: String { "/api/comms/conversations/" + inboxSegment(conversation.id) }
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
      TextField(inboxText(isNote ? "reader.notePlaceholder" : "reader.replyPlaceholder"), text: $writing.text, axis: .vertical)
        .lineLimit(1...5).textFieldStyle(.roundedBorder).disabled(busy || pending != nil)
      if !isNote {
        ForEach(writing.attachments, id: \.id) { file in
          Button { writing.attachments.removeAll { $0.id == file.id } } label: {
            Label(file["filename"].text, systemImage: "xmark.circle")
          }.disabled(busy || pending != nil)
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
          .disabled(busy || (pending == nil && ((writing.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && (isNote || writing.attachments.isEmpty)) || (!isNote && latest(stream).id.isEmpty))))
      }
      if !error.isEmpty { Text(error).font(.caption).foregroundStyle(.red) }
      if !status.isEmpty { Text(status).font(.caption) }
    }
    .padding().background(.regularMaterial)
    .onChange(of: [writing.text, stream.id, isNote ? "note" : "reply"]) { _, _ in signalTyping() }
    .onDisappear { signalTyping(stop: true) }
    .sheet(isPresented: $reviewing) {
      NavigationStack {
        Form {
          LabeledContent(inboxText("newEmail.from"), value: emailDraft["mailboxAddress"].text)
          LabeledContent(inboxText("mail.to"), value: emailDraft["to"].items.map(\.text).joined(separator: ", "))
          LabeledContent(inboxText("newEmail.subject"), value: emailDraft["subject"].text)
          TextField(inboxText("newEmail.message"), text: $emailBody, axis: .vertical)
          if !error.isEmpty { Text(error).foregroundStyle(.red) }
          Button(inboxText(pending == nil ? "composer.send" : "reader.checkDelivery")) { Task { await send(prepared: true) } }
            .disabled(emailBody.isEmpty || busy)
        }.disabled(busy).interactiveDismissDisabled(busy)
        .navigationTitle(inboxText("composer.emailDraft"))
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
          writing.attachments.append(file)
        } catch { self.error = error.localizedDescription }
      }
    }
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

  @MainActor private func prepareEmail() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      emailDraft = try await api.get(base + "/email-draft", "POST", ["streamId": stream.id,
        "inReplyToMessageId": latest(stream).id, "expectedRevision": conversation["revision"].count,
        "expectedSendFenceRevision": conversation["sendFenceRevision"].count, "body": draft.text])
      emailBody = emailDraft["body"].text
      error = ""
      reviewing = true
    } catch { self.error = error.localizedDescription }
  }

  @MainActor private func send(outbox: Bool = false, prepared: Bool = false) async {
    guard !busy && !delivery.sending else { return }
    delivery.sending = true
    defer { delivery.sending = false }
    let writing = draft
    busy = true
    defer { busy = false }
    error = ""
    status = ""
    let body = (prepared ? emailBody : writing.text).trimmingCharacters(in: .whitespacesAndNewlines)
    do {
      if isNote && pending == nil && !prepared {
        guard !body.isEmpty else { return }
        try await api.get(base + "/notes", "POST", ["body": body])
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
            "idempotencyKey": (delivery.retryKey ?? writing.messageKey).uuidString]
          if prepared {
            for field in ["streamId", "inReplyToMessageId"] { payload[field] = emailDraft[field].text }
            for field in ["expectedRevision", "expectedSendFenceRevision"] { payload[field] = emailDraft[field].count }
          }
          if outbox {
            payload["message"] = ["body": body]
            delivery.preparingOutbox = true
          } else {
            let outgoing: (body: String, source: [String: String]?)
            if prepared { outgoing = (body, nil) } else { outgoing = try await translated(body, anchor: anchor) }
            let limit = stream["replyLimit"]
            let used = limit["unit"].text == "utf8_bytes" ? outgoing.body.utf8.count : outgoing.body.unicodeScalars.count
            guard limit == .null || used <= limit["max"].count else { throw ChatFailure(message: inboxText("reader.tooLong")) }
            payload["body"] = outgoing.body
            payload["translationSource"] = outgoing.source
            payload["attachmentIds"] = writing.attachments.map(\.id)
          }
          pending = payload
        }
        if delivery.preparingOutbox {
          let result = try await api.get(base + "/outbox-drafts", "POST", payload)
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
        if state == "sent" { pending = nil; delivery.retryKey = nil; writing.clear(); reviewing = false }
        if state == "failed" { pending = nil; delivery.retryKey = UUID() }
      }
      await refresh()
    } catch {
      // A definite API refusal allows a corrected submission. A lost response keeps its exact request for replay.
      if error is ChatFailure { pending = nil; delivery.preparingOutbox = false }
      self.error = error.localizedDescription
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
