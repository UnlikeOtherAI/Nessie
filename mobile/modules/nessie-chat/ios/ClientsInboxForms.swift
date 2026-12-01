import SwiftUI

struct ClientsInboxNew: View {
  let api: ChatAPI
  let senders: [ChatValue]
  let navigate: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var chosen = ""
  @State private var to = ""
  @State private var subject = ""
  @State private var message = ""
  @State private var key = UUID()
  @State private var busy = false
  @State private var error = ""
  @State private var existing = ""
  private var sender: ChatValue { senders.first { $0.id == chosen } ?? senders.first ?? .null }
  private var email: Bool { sender["provider"].text == "email" }
  var body: some View {
    NavigationStack {
      Form {
        Picker(inboxText("newEmail.from"), selection: Binding(get: { sender.id }, set: { chosen = $0 })) {
          ForEach(senders, id: \.id) { Text($0["address"].text).tag($0.id) }
        }
        TextField(inboxText(email ? "newEmail.to" : "newSms.to"), text: $to)
          .keyboardType(email ? .emailAddress : .phonePad).textInputAutocapitalization(.never).autocorrectionDisabled()
        if email { TextField(inboxText("newEmail.subject"), text: $subject) }
        TextField(inboxText("newEmail.message"), text: $message, axis: .vertical).lineLimit(3...8)
        if !email { Text(inboxSmsEstimate(message)).font(.caption) }
        Text(inboxText(email ? "newEmail.messageHelp" : "newSms.messageHelp")).font(.footnote)
        if !existing.isEmpty {
          Text(inboxText("newSms.existingSaved"))
          Button(inboxText("newSms.openExisting")) { open(existing) }
        }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
        Button(inboxText("composer.send")) { Task { await send() } }
          .disabled(sender == .null || to.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            || message.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || email && subject.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
      .disabled(busy).interactiveDismissDisabled(busy)
      .onChange(of: [to, subject, message, chosen]) { _, _ in key = UUID(); existing = ""; error = "" }
      .navigationTitle(inboxText("newMessage"))
      .toolbar { Button(inboxText("newSms.cancel")) { dismiss() }.disabled(busy) }
    }
  }
  private func open(_ id: String) {
    dismiss()
    navigate(inboxPath("/comms/conversations/" + inboxSegment(id), ["endpoint": sender.id]))
  }
  @MainActor private func send() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    var payload: [String: Any] = ["endpointId": sender.id, "to": to.trimmingCharacters(in: .whitespacesAndNewlines),
      "body": message, "idempotencyKey": key.uuidString]
    if email { payload["subject"] = subject; payload["attachmentIds"] = [String]() }
    do {
      let data = try await api.get("/api/comms/" + (email ? "email" : "sms") + "/conversations", "POST", payload)
      if data["existing"].yes && data["messageId"].text.isEmpty { existing = data["conversationId"].text }
      else { open(data["conversationId"].text) }
    } catch { self.error = error.localizedDescription }
  }
}

struct ClientsInboxTicket: View {
  let api: ChatAPI
  let base: String
  let anchor: String
  let close: () -> Void
  @State private var projects: [ChatValue] = []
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
      Form {
        Picker(inboxText("project"), selection: $project) {
          Text(inboxText("tickets.projectRequired")).tag("")
          ForEach(projects, id: \.id) { Text($0.label).tag($0.id) }
        }
        if let destination = projects.first(where: { $0.id == project }) {
          Text(inboxText(files.isEmpty ? "tickets.audience" : "tickets.audienceWithFiles")
            .replacingOccurrences(of: "{{project}}", with: destination.label)).font(.footnote)
        }
        TextField(inboxText("tickets.instructionLabel"), text: $instruction, axis: .vertical)
        Button(inboxText("tickets.draftWithAi")) { Task { await draftTicket() } }
          .disabled(project.isEmpty || !title.isEmpty || !detail.isEmpty || !summary.isEmpty)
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
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
        Button(inboxText("tickets.create")) { Task { await create() } }
          .disabled(project.isEmpty || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }.disabled(busy).interactiveDismissDisabled(busy)
      .navigationTitle(inboxText("tickets.create"))
      .toolbar { Button(inboxText("tickets.cancel"), action: close).disabled(busy) }
      .task {
        do { projects = try await api.get("/api/projects").items }
        catch { self.error = error.localizedDescription }
      }
      .onChange(of: project) { _, _ in response = .null; files.removeAll() }
    }
  }
  @MainActor private func draftTicket() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    var input = ["projectId": project]
    if !anchor.isEmpty { input["anchorMessageId"] = anchor }
    if !instruction.isEmpty { input["instruction"] = instruction }
    do {
      response = try await api.get(base + "/ticket-draft", "POST", input)
      let draft = response["draft"]
      title = draft["title"].text
      summary = draft["purpose"].text
      detail = draft["detail"].text
      error = ""
    } catch { self.error = error.localizedDescription }
  }
  @MainActor private func create() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    var input: [String: Any] = ["requestId": key.uuidString, "projectId": project, "title": title,
      "purpose": summary, "detail": detail, "conversationAttachmentIds": Array(files)]
    let span = response["span"]
    if span != .null {
      input["span"] = ["fromMessageId": span["fromMessageId"].text, "toMessageId": span["toMessageId"].text]
    } else if !anchor.isEmpty { input["span"] = ["fromMessageId": anchor, "toMessageId": anchor] }
    for field in ["typeId", "priority"] where !response["draft"][field].text.isEmpty {
      input[field] = response["draft"][field].text
    }
    do { try await api.get(base + "/tickets", "POST", input); close() }
    catch { self.error = error.localizedDescription }
  }
}
