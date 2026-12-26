import NessieUI
import SwiftUI

@MainActor struct ClientsInboxNew: View {
  let api: ChatAPI
  let senders: [ChatValue]
  let navigate: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var chosen = ""
  @State private var ready = true
  @State private var media = InboxEmailMediaReview()
  @State private var receipt: InboxSendReceipt?
  @State private var unconfirmedCredit = false
  private var draft: ClientsInboxFirstDraft { .forSender(sender.id, api: api) }
  private var busy: Bool { draft.busy }
  @State private var error = ""
  @State private var creditRefused = false
  private var sender: ChatValue { senders.first { $0.id == chosen } ?? senders.first ?? .null }
  private var email: Bool { sender["provider"].text == "email" }
  var body: some View {
    @Bindable var draft = self.draft
    NavigationStack {
      ThemedForm {
        Picker(inboxText("newEmail.from"), selection: Binding(get: { sender.id }, set: { chosen = $0; error = ""; creditRefused = false })) {
          ForEach(senders, id: \.id) { Text($0["address"].text).tag($0.id) }
        }
        TextField(inboxText(email ? "newEmail.to" : "newSms.to"), text: $draft.to).disabled(draft.pending != nil)
          .keyboardType(email ? .emailAddress : .phonePad).textInputAutocapitalization(.never).autocorrectionDisabled()
        if email {
          TextField(inboxText("newEmail.subject"), text: $draft.subject).disabled(draft.pending != nil)
          ClientsInboxEmailEditor(api: api, message: $draft.text, files: $draft.files, ready: $ready, media: media)
            .disabled(draft.pending != nil).id(sender.id)
          ClientsInboxSignature(api: api, endpoint: sender, navigate: { path in dismiss(); navigate(path) })
        } else {
          TextField(inboxText("newSms.message"), text: $draft.text, axis: .vertical).lineLimit(3...8).disabled(draft.pending != nil)
          Text(inboxSmsEstimate(draft.text)).font(.caption)
        }
        Text(inboxText(email ? "newEmail.messageHelp" : "newSms.messageHelp")).font(.footnote)
        if !draft.pendingConversation.isEmpty {
          Text(inboxText(draft.failed ? "reader.delivery.failed" : "reader.deliveryUnknown"))
          Button(inboxText("sender.openConversation")) { open(draft.pendingConversation) }
        }
        if !draft.existing.isEmpty {
          Text(inboxText("newSms.existingSaved"))
          Button(inboxText("newSms.openExisting")) { open(draft.existing) }
        }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
        if creditRefused { ClientsInboxFunding(api: api, unconfirmed: unconfirmedCredit) }
        if receipt == nil && !error.isEmpty { Button(inboxText("tickets.retry")) { restore() } }
        Button(inboxText(draft.failed ? "reader.retryFailed" : draft.pending == nil ? "composer.send" : "reader.checkDelivery")) {
          if draft.failed { editFailed() } else { Task { await send() } }
        }
          .disabled(receipt == nil || draft.pending == nil && (sender == .null || draft.to.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || email && (!ready || !media.allowed(draft.text) || draft.subject.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)))
      }
      .disabled(busy).interactiveDismissDisabled(busy)

      .navigationTitle(inboxText("newMessage"))
      .task(id: sender.id) { restore() }
      .toolbar { Button(inboxText("newSms.cancel")) { dismiss() }.disabled(busy) }
    }
  }
  private func restore() {
    do {
      let store = try InboxSendReceipt(api, lane: "first", id: sender.id)
      if let saved = try store.read() {
        draft.to = saved.body["to"] as? String ?? ""
        draft.subject = saved.body["subject"] as? String ?? ""
        draft.text = saved.body["body"] as? String ?? ""
        draft.files = saved.files
        draft.failed = saved.lane == "first-failed"
        draft.pending = saved.body
        draft.pendingConversation = saved.conversation
        draft.pendingMessage = saved.message
        error = ""
      }
      receipt = store
    } catch { receipt = nil; self.error = inboxReason(error) }
  }
  private func finish(_ state: String, id: String, receipt: InboxSendReceipt) throws {
    if state == "sent" {
      try receipt.clear()
      draft.clear()
      open(id)
    } else if let payload = draft.pending {
      try receipt.save(payload, lane: "first-failed", messageID: draft.pendingMessage, conversationID: id, files: draft.files)
      draft.failed = true
      draft.pendingConversation = id
      error = inboxText("reader.delivery.failed")
    }
  }

  private func editFailed() {
    guard let receipt else { return }
    do {
      try receipt.clear()
      draft.pending = nil
      draft.failed = false
      draft.pendingMessage = ""
      draft.pendingConversation = ""
      draft.key = UUID()
      error = ""
    } catch { self.error = inboxReason(error) }
  }

  private func open(_ id: String) {
    dismiss()
    navigate(inboxPath("/comms/conversations/" + inboxSegment(id), ["endpoint": sender.id]))
  }
  @MainActor private func send() async {
    guard !busy, let receipt else { return }
    let draft = self.draft
    draft.busy = true
    defer { draft.busy = false }
    var payload: [String: Any] = ["endpointId": sender.id, "to": draft.to.trimmingCharacters(in: .whitespacesAndNewlines),
      "body": draft.text, "idempotencyKey": draft.key.uuidString]
    if email { payload["subject"] = draft.subject; payload["attachmentIds"] = draft.files.map(\.id) }
    let checking = draft.pending != nil
    creditRefused = false
    error = ""
    payload = draft.pending ?? payload
    do {
      if checking, !draft.pendingMessage.isEmpty, !draft.pendingConversation.isEmpty {
        let live = try await api.get("/api/v1/comms/conversations/" + inboxSegment(draft.pendingConversation))
        if let message = live["messages"].items.first(where: { $0.id == draft.pendingMessage }),
          ["sent", "failed"].contains(message["deliveryState"].text) {
          try finish(message["deliveryState"].text, id: draft.pendingConversation, receipt: receipt)
          return
        }
      }
      if !checking, email { try await media.validate(api: api, body: draft.text) }
      try receipt.save(payload, lane: "first", messageID: draft.pendingMessage, conversationID: draft.pendingConversation, files: draft.files)
      draft.pending = payload
      let data = try await api.get("/api/v1/comms/" + (email ? "email" : "sms") + "/conversations", "POST", payload)
      let id = data["conversationId"].text
      let state = data["deliveryState"].text
      draft.pendingMessage = data["messageId"].text
      if data["existing"].yes && data["messageId"].text.isEmpty {
        try receipt.clear()
        draft.pending = nil
        draft.existing = id
      } else if ["sent", "failed"].contains(state) { try finish(state, id: id, receipt: receipt) }
      else {
        draft.pendingConversation = id
        draft.pendingMessage = data["messageId"].text
        try receipt.save(payload, lane: "first", messageID: draft.pendingMessage, conversationID: id, files: draft.files)
        error = inboxText("reader.deliveryUnknown")
      }
    } catch {
      self.error = inboxReason(error)
      if let problem = error as? ChatFailure {
        creditRefused = problem.code == "BILLING_SMS_INSUFFICIENT_CREDITS" || ["PREPAID_UNAVAILABLE", "UOA_BILLING_UNCONFIGURED"].contains(problem.code)
        unconfirmedCredit = problem.status == 503
        // A replay can lose sender access before the API looks up the original delivery.
        let refused = (400..<500).contains(problem.status ?? 0)
          && !["DELIVERY_UNKNOWN", "SEND_KEY_REUSED"].contains(problem.code)
        if !checking, draft.pendingMessage.isEmpty, refused || creditRefused {
          do { try receipt.clear(); draft.pending = nil; draft.key = UUID() }
          catch { self.error = inboxReason(error) }
        }
      }
      if draft.pending != nil { self.error = inboxText("reader.deliveryUnknown") }
    }
  }
}

struct ClientsInboxFirstDelivery: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let state: String
  let navigate: (String) -> Void
  let refresh: () async -> Void
  @State private var showing = false
  var body: some View {
    Group {
      if !state.isEmpty {
        Button(inboxText(state == "failed" ? "reader.retryFailed" : "reader.checkDelivery")) { showing = true }
          .sheet(isPresented: $showing, onDismiss: { Task { await refresh() } }) {
            ClientsInboxNew(api: api, senders: [endpoint], navigate: navigate)
          }
        Text(inboxText("reader.delivery." + state)).font(.caption)
      }
    }
  }
  @MainActor static func reconcile(api: ChatAPI, id: String, endpoint: ChatValue, messages: [ChatValue]) throws -> String {
    let store = try InboxSendReceipt(api, lane: "first", id: endpoint.id)
    guard let saved = try store.read(), saved.conversation == id else { return "" }
    let draft = ClientsInboxFirstDraft.forSender(endpoint.id, api: api)
    let state = messages.first { $0.id == saved.message }?["deliveryState"].text ?? (saved.lane == "first-failed" ? "failed" : "delivery_unknown")
    if state == "sent" { try store.clear(); draft.clear(); return "" }
    else if state == "failed" && saved.lane != "first-failed" {
      try store.save(saved.body, lane: "first-failed", messageID: saved.message, conversationID: id, files: saved.files)
    }
    return state
  }
}

struct ClientsInboxTicket: View {
  let api: ChatAPI
  let base: String
  let anchor: String
  let close: () -> Void
  @State private var ticketStore: InboxSendReceipt?
  @State private var frozen: [String: Any]?
  @State private var projects: [ChatValue] = []
  @State private var selection = InboxTicketSelection()
  @State private var replaceDraft = false
  @State private var automaticRequested = false
  @State private var drafting: UUID?
  private var projectPreference: String { ["clients.ticket.project", api.endpoint.absoluteString, api.drafts.scope.organization, api.teamID, api.userID].joined(separator: "|") }
  @State private var project = ""
  @State private var title = ""
  @State private var summary = ""
  @State private var detail = ""
  @State private var instruction = ""
  @State private var response = ChatValue.null
  @State private var files = Set<String>()
  @State private var key = UUID()
  @State private var busy = false
  @State private var error = ""

  var body: some View {
    NavigationStack {
      ThemedForm {
        if let frozen {
          Text(frozen["title"] as? String ?? "")
          Button(inboxText("tickets.retry")) { Task { await submitTicket(frozen, replay: true) } }
        } else if ticketStore == nil {
          if error.isEmpty { ProgressView() }
          else { Button(inboxText("tickets.retry")) { Task { await restoreTicket() } } }
        } else {
          Picker(inboxText("project"), selection: Binding(get: { project }, set: { id in
            selection = InboxTicketSelection()
            project = id
          })) {
            Text(inboxText("tickets.projectRequired")).tag("")
            ForEach(projects, id: \.id) { Text($0.label).tag($0.id) }
          }
          ClientsInboxTicketOptions(api: api, project: project, selection: selection).id(project)
          if let destination = projects.first(where: { $0.id == project }) {
            Text(inboxText(files.isEmpty ? "tickets.audience" : "tickets.audienceWithFiles")
              .replacingOccurrences(of: "{{project}}", with: destination.label)).font(.footnote)
          }
          TextField(inboxText("tickets.instructionLabel"), text: $instruction, axis: .vertical)
          if drafting != nil { NessieSpinner(inboxText("tickets.drafting")) }
          if response != .null {
            Text(inboxText("tickets.writtenIn").replacingOccurrences(of: "{{language}}", with: draftLanguage))
              .font(.footnote)
          }
          Button(inboxText(response == .null ? "tickets.draftWithAi" : "tickets.draftAgain")) {
            if title.isEmpty && detail.isEmpty && summary.isEmpty { Task { await draftTicket() } }
            else { replaceDraft = true }
          }.disabled(!selection.ready)
          TextField(inboxText("ticketTitle"), text: $title)
          TextField(inboxText("ticketSummary"), text: $summary, axis: .vertical)
          TextField(inboxText("ticketDescription"), text: $detail, axis: .vertical)
          if !response["files"].items.isEmpty {
            Section(inboxText("tickets.files")) {
              ForEach(response["files"].items, id: \.self) { file in
                let id = file["attachmentId"].text
                Toggle(file["name"].text, isOn: Binding(get: { files.contains(id) },
                  set: { if $0 { files.insert(id) } else { files.remove(id) } }))
              }
            }
          }
          Button(inboxText("tickets.create")) { Task { await create() } }
            .disabled(!selection.ready || selection.uploading || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
      }.disabled(busy).interactiveDismissDisabled(busy)
      .navigationTitle(inboxText("tickets.create"))
      .toolbar {
        if drafting != nil {
          Button(inboxText("tickets.writeMyself")) { drafting = nil; busy = false }
        }
        Button(inboxText("tickets.cancel"), action: close).disabled(busy && drafting == nil)
      }
      .task {
        await restoreTicket()
        do {
          projects = try await api.get("/api/v1/tasks/projects").items
            .filter { $0["viewerCanWrite"] != .flag(false) && $0["archivedAt"].text.isEmpty }
          let previous = UserDefaults.standard.string(forKey: projectPreference)
          project = projects.first { $0.id == previous }?.id ?? projects.first?.id ?? ""
        }
        catch { self.error = inboxReason(error) }
      }
      .alert(inboxText("tickets.replaceTitle"), isPresented: $replaceDraft) {
        Button(inboxText("tickets.cancel"), role: .cancel) {}
        Button(inboxText("tickets.replace")) { Task { await draftTicket() } }
      } message: { Text(inboxText("tickets.replaceBody")) }
      .onChange(of: project) { _, _ in UserDefaults.standard.set(project, forKey: projectPreference) }
      .onChange(of: selection.board) { _, _ in response = .null; files.removeAll() }
      .onChange(of: selection.ready) { _, ready in
        if ready && !automaticRequested && title.isEmpty && detail.isEmpty && summary.isEmpty {
          automaticRequested = true
          Task { await draftTicket() }
        }
      }
    }
  }
  private var draftLanguage: String {
    let tag = response["draft"]["language"].text
    return tag == "und" ? inboxText("translation.unknownLanguage")
      : chatLocale().localizedString(forIdentifier: tag) ?? tag
  }
  private func draftReason(_ error: Error) -> String {
    guard let failure = error as? ChatFailure else { return inboxText("tickets.draftFailed") }
    if failure.code == "TICKET_DRAFT_MODEL_UNAVAILABLE" { return inboxText("tickets.modelUnavailable") }
    if failure.status == 402 { return inboxText("tickets.noCredits") }
    return inboxReason(failure, fallback: "tickets.draftFailed")
  }
  @MainActor private func draftTicket() async {
    guard !busy else { return }
    busy = true
    let generation = UUID()
    drafting = generation
    defer { if drafting == generation { busy = false; drafting = nil } }
    var input = ["projectId": project, "boardId": selection.board]
    if !anchor.isEmpty { input["anchorMessageId"] = anchor }
    // The server takes no more than this of what the draft should focus on.
    if !instruction.isEmpty { input["instruction"] = String(instruction.prefix(500)) }
    do {
      let result = try await api.get(base + "/ticket-draft", "POST", input)
      guard drafting == generation else { return }
      response = result
      let draft = response["draft"]
      title = draft["title"].text
      summary = draft["purpose"].text
      detail = draft["detail"].text
      selection.type = draft["typeId"].text
      selection.priority = draft["priority"].text
      files = Set(response["files"].items.filter { $0["suggested"].yes }.map { $0["attachmentId"].text })
      error = ""
    } catch { if drafting == generation { self.error = draftReason(error) } }
  }
  @MainActor private func restoreTicket() async {
    do {
      let store = try InboxSendReceipt(api, lane: "ticket", id: base)
      frozen = try store.read()?.body
      ticketStore = store
      if let frozen { _ = try await alreadyCreated(frozen, store: store) }
    } catch { self.error = inboxReason(error) }
  }

  @MainActor private func alreadyCreated(_ body: [String: Any], store: InboxSendReceipt) async throws -> Bool {
    guard let request = body["requestId"] as? String else { throw CocoaError(.fileReadCorruptFile) }
    let list = try await api.get(base + "/tickets")
    guard list["tickets"].items.contains(where: { $0["taskId"].text.caseInsensitiveCompare(request) == .orderedSame }) else { return false }
    try store.clear()
    close()
    return true
  }

  @MainActor private func submitTicket(_ input: [String: Any], replay: Bool) async {
    guard !busy, let store = ticketStore else { return }
    busy = true
    defer { busy = false }
    do {
      if replay, try await alreadyCreated(input, store: store) { return }
      try store.save(input, lane: "ticket")
      frozen = input
      do {
        let created = try await api.get(base + "/tickets", "POST", input)
        guard let expected = input["requestId"] as? String,
          created.id.caseInsensitiveCompare(expected) == .orderedSame else { throw URLError(.badServerResponse) }
      } catch {
        if let failure = error as? ChatFailure, [400, 409, 422].contains(failure.status ?? 0) {
          try store.clear()
          frozen = nil
          key = UUID()
          if title.isEmpty { title = input["title"] as? String ?? ""; summary = input["purpose"] as? String ?? ""; detail = input["detail"] as? String ?? "" }
        }
        throw error
      }
      try store.clear()
      close()
    } catch { self.error = inboxReason(error) }
  }

  @MainActor private func create() async {
    guard !busy, frozen == nil else { return }
    var input: [String: Any] = ["requestId": key.uuidString, "projectId": project, "title": title,
      "purpose": summary, "detail": detail, "conversationAttachmentIds": Array(files)]
    let span = response["span"]
    if span != .null {
      input["span"] = ["fromMessageId": span["fromMessageId"].text, "toMessageId": span["toMessageId"].text]
    } else if !anchor.isEmpty { input["span"] = ["fromMessageId": anchor, "toMessageId": anchor] }
    selection.apply(to: &input)
    await submitTicket(input, replay: false)
  }
}
