import CryptoKit
import SwiftUI
import UniformTypeIdentifiers

private struct MailSendReceipt: Codable {
  var requestID = UUID().uuidString
  var draftID: String?
  var actionID: String?
  var state = "draft"
}

private final class MailComposeFields: ObservableObject {
  @Published var to = ""
  @Published var cc = ""
  @Published var bcc = ""
  @Published var subject = ""
  @Published var message = ""
  @Published var files: [ChatValue] = []
  @Published var retained: [ChatValue] = []
  @Published var signature: Bool?
  @Published var busy = false
  var inReplyTo: String?
  var threadID: String?
  var hydrated = false
  var accountID = ""
}

private final class MailFormCache: NSObject {
  var forms: [String: MailComposeFields] = [:]
  static let sessions = NSMapTable<ChatDrafts, MailFormCache>.weakToStrongObjects()
  static func fields(_ scope: ChatDrafts, key: String, accountID: String) -> MailComposeFields {
    let cache = sessions.object(forKey: scope) ?? MailFormCache()
    sessions.setObject(cache, forKey: scope)
    if let form = cache.forms[key] { return form }
    let form = MailComposeFields()
    form.accountID = accountID
    cache.forms[key] = form
    return form
  }
}

/// Retain the content-free send identity across suspension or process loss. Mail text stays in memory.
struct ClientsMailCompose: View {
  let api: ChatAPI
  let account: ChatValue
  let route: ClientsMailRoute
  let navigate: (String) -> Void
  private let receiptKey: String
  @StateObject private var form: MailComposeFields
  @State private var receipt: MailSendReceipt
  @State private var loaded = false
  @State private var error: String?
  @State private var attempt = 0
  @State private var picking = false
  @State private var insert: ClientsMailInsert?
  @State private var recreateDraft = false
  @State private var unsupportedFiles: [ChatValue] = []
  @State private var media: ChatValue?
  @State private var mediaBody: String?
  @State private var mediaError = false
  @State private var undoDeadline: Date?
  init(api: ChatAPI, account: ChatValue, route: ClientsMailRoute, navigate: @escaping (String) -> Void) {
    self.navigate = navigate
    self.api = api
    self.account = account
    self.route = route
    let key = Self.storageKey(api, route)
    receiptKey = key
    _form = StateObject(wrappedValue: MailFormCache.fields(api.drafts, key: key, accountID: account.id))
    let saved = UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode(MailSendReceipt.self, from: $0) }
    _receipt = State(initialValue: saved ?? MailSendReceipt(draftID: route.query["draftId"]))
  }
  private static func storageKey(_ api: ChatAPI, _ route: ClientsMailRoute) -> String {
    let scope = api.drafts.scope
    let identity = [scope.endpoint.absoluteString, scope.organization, scope.team, scope.user, route.base,
      route.folder, route.query["compose"], route.query["agentCard"], route.query["draftId"], route.query["threadId"],
      route.query["reply"], route.query["replyAll"]].map { value in value ?? "" }
    let hash = SHA256.hash(data: (try? JSONEncoder().encode(identity)) ?? Data())
    return "Nessie.mail.send." + hash.map { String(format: "%02x", $0) }.joined()
  }
  static func begin(_ api: ChatAPI, path: String, navigate: (String) -> Void) {
    let key = storageKey(api, ClientsMailRoute(path))
    if let bytes = UserDefaults.standard.data(forKey: key),
       let saved = try? JSONDecoder().decode(MailSendReceipt.self, from: bytes),
       ["sent", "discarded"].contains(saved.state) {
      UserDefaults.standard.removeObject(forKey: key)
      MailFormCache.sessions.object(forKey: api.drafts)?.forms.removeValue(forKey: key)
    }
    navigate(path)
  }
  static func forgetForms(api: ChatAPI, accountID: String) {
    guard let cache = MailFormCache.sessions.object(forKey: api.drafts) else { return }
    cache.forms = cache.forms.filter { $0.value.accountID != accountID }
  }
  private var gmail: Bool { route.source == "gmail" }
  private var needsMedia: Bool { !gmail && (form.message.contains("![") || form.message.contains("/documents/")) }
  private var mediaBlocked: Bool {
    needsMedia && (mediaBody != form.message || media == nil || !(media?["refusals"].items.isEmpty ?? true) ||
      media?["documents"].items.contains(where: { ["cannotShare", "unavailable"].contains($0["state"].text) }) == true)
  }
  var body: some View {
    Form {
      if !loaded {
        if error == nil { ProgressView() }
      } else if receipt.state == "draft" {
        LabeledContent(mailText("compose.from"), value: account["address"].text)
        recipient("compose.to", $form.to)
        recipient("compose.cc", $form.cc)
        recipient("compose.bcc", $form.bcc)
        TextField(mailText("compose.subject"), text: $form.subject)
        if gmail {
          TextField(mailText("compose.message"), text: $form.message, axis: .vertical).lineLimit(5...16)
        } else {
          ClientsMailEditor(text: $form.message)
        }
        if !gmail {
          Menu(mailText("media.insert")) {
            ForEach(ClientsMailInsert.allCases) { kind in Button(kind.title) { insert = kind } }
          }
        }
        ClientsMailSignature(api: api, account: account, included: $form.signature, navigate: navigate)
        attachments
        if needsMedia {
          if mediaError { Text(mailText("media.checkFailed")) }
          else if mediaBody != form.message { ProgressView() }
          else {
            ForEach(media?["documents"].items ?? [], id: \.self) { document in
              Text(document["title"].text)
              if ["willShare", "shared"].contains(document["state"].text) {
                Text(mailText(document["state"].text == "shared" ? "media.alreadyShared" : "media.willShare")).font(.caption)
              }
            }
            if mediaBlocked { Text(mailText("media.sendUnavailable")) }
          }
        }
        if account["canSend"].yes {
          Button(mailText("compose.send")) { Task { await send() } }
            .disabled(mediaBlocked || form.message.isEmpty || addresses(form.to).isEmpty)
        } else { Text(mailText("compose.cannotSend")) }
      } else {
        Text(outcome)
        if receipt.state == "sending", let undoDeadline, undoDeadline > Date.now {
          Button(mailText("compose.undoSend")) { Task { await undo() } }
        }
        if ["sent", "delivery_unknown", "update_unknown", "discarded"].contains(receipt.state) {
          Button(mailText(receipt.state == "delivery_unknown" ? "compose.checkedSent" : "mail.newEmail")) {
            navigate(route.path(route.base + "/compose", ["compose": UUID().uuidString]))
          }
        }
        if receipt.state == "unsupported" {
          ForEach(Array(unsupportedFiles.enumerated()), id: \.offset) { _, file in
            Label(file["filename"].text, systemImage: "paperclip")
          }
          Link(mailText("compose.openGmailDraft"), destination: URL(string: "https://mail.google.com/mail/u/0/#drafts")!)
        }
      }
      if let error {
        Text(error).foregroundStyle(.red)
        if recreateDraft {
          Button(mailText("compose.newGmailDraft")) {
            receipt = MailSendReceipt()
            persist()
            recreateDraft = false
            self.error = nil
          }
        }
        if !loaded || receipt.state != "draft" || mediaError {
          Button(mailText("mail.tryAgain")) { attempt += 1 }
        }
      }
      if form.busy { ProgressView() }
    }
    .disabled(form.busy)
    .navigationTitle(mailText("mail.compose"))
    .sheet(item: $insert) { kind in
      ClientsMailMedia(api: api, kind: kind) { markdown in
        if !form.message.isEmpty { form.message += "\n\n" }
        form.message += markdown
      }
    }
    .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { result in
      switch result {
      case .success(let url): Task { await upload(url) }
      case .failure(let problem): if (problem as NSError).code != NSUserCancelledError { error = problem.localizedDescription }
      }
    }
    .task(id: attempt) { await load() }
    .task(id: [form.message, String(attempt), loaded ? "1" : "0"]) {
      guard loaded, receipt.state == "draft", needsMedia else { return }
      let checked = form.message
      mediaError = false
      do {
        try await Task.sleep(for: .milliseconds(350))
        let result = try await api.get("/api/email-media/check", "POST", ["body": checked])
        try Task.checkCancellation()
        media = result
        mediaBody = checked
      } catch { if !Task.isCancelled { media = nil; mediaError = true; error = mailText("media.checkFailed") } }
    }
    .task(id: [receipt.state, String(attempt)]) {
      if ["sending", "dispatching", "updating", "checking"].contains(receipt.state) {
        await observeStatus()
      }
    }
  }
  private func recipient(_ key: String, _ field: Binding<String>) -> some View {
    TextField(mailText(key), text: field).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.emailAddress)
  }
  @ViewBuilder private var attachments: some View {
    ForEach(form.retained + form.files, id: \.self) { file in
      HStack {
        Label(file["filename"].text, systemImage: "paperclip")
        Spacer()
        Button {
          form.retained.removeAll { $0 == file }
          form.files.removeAll { $0 == file }
        } label: { Label(mailText("remove"), systemImage: "minus.circle").labelStyle(.iconOnly) }.buttonStyle(.borderless)
      }
    }
    Button(mailText("addAttachment")) { picking = true }.disabled(form.files.count + form.retained.count >= 10)
  }
  private var outcome: String {
    switch receipt.state {
    case "sent": return mailText("compose.sent")
    case "sending": return mailText("compose.queued")
    case "dispatching": return mailText("compose.delivering")
    case "checking": return mailText("compose.checking")
    case "updating": return mailText("compose.restoring")
    case "unsupported": return mailText("compose.unsupportedDraft")
    case "discarded": return mailText("mail.draftGone")
    case "update_unknown": return mailText("compose.updateUnconfirmed")
    default: return mailText("compose.deliveryUnconfirmed")
    }
  }
  private func persist() {
    if ["sent", "discarded"].contains(receipt.state) {
      MailFormCache.sessions.object(forKey: api.drafts)?.forms.removeValue(forKey: receiptKey)
    }
    if let bytes = try? JSONEncoder().encode(receipt) { UserDefaults.standard.set(bytes, forKey: receiptKey) }
  }
  private func addresses(_ field: String) -> [String] {
    field.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces).lowercased() }.filter { !$0.isEmpty }
  }
  private func populate(_ value: ChatValue, provider: Bool) {
    func field(_ key: String) -> String {
      provider ? value[key].items.map(\.text).joined(separator: ", ") : value[key].text
    }
    form.to = field("to"); form.cc = field("cc"); form.bcc = field("bcc")
    form.subject = value["subject"].text; form.message = value["body"].text
  }
  @MainActor private func load() async {
    error = nil
    do {
      if receipt.state == "draft" {
        if let id = receipt.draftID {
          guard gmail, UUID(uuidString: id) != nil else { throw ChatFailure(message: mailText("mail.draftGone")) }
          let draft = try await api.get("/api/gmail/drafts/" + id)
          try Task.checkCancellation()
          guard draft["connectionId"].text == route.accountID, draft.id == id else { throw ChatFailure(message: mailText("mail.draftGone")) }
          receipt.state = draft["state"].text
          unsupportedFiles = draft["attachments"].items
          setDeadline(draft)
          if receipt.state == "draft" {
            if draft["editable"].yes {
              populate(draft, provider: true)
              form.files = []
              form.retained = draft["attachments"].items
              if form.retained.contains(where: { $0["fingerprint"].text.isEmpty }) { receipt.state = "unsupported" }
            } else { receipt.state = "unsupported" }
          }
        } else if !form.hydrated || route.query["agentCard"] != nil {
          try await prefill()
        }
        form.hydrated = true
      }
      try Task.checkCancellation()
      loaded = true
    } catch { if !Task.isCancelled { loaded = false; self.error = error.localizedDescription } }
  }
  @MainActor private func prefill() async throws {
    if let id = route.query["agentCard"] {
      guard UUID(uuidString: id) != nil else { throw ChatFailure(message: mailText("mail.draftGone")) }
      let card = try await api.get("/api/agent-cards/" + id)
      let reference = card["mailCompose"]
      let href = card["actions"].items.first(where: { $0["key"].text == "edit" })?["href"].text ?? ""
      let destination = ClientsMailRoute(href)
      guard href.hasPrefix("/mail/"), Set(destination.query.keys).isSubset(of: ["folder", "threadId"]),
        reference["source"].text == route.source, reference["accountId"].text == account.id,
        reference["folder"].text == (route.folder ?? ""),
        destination.parts == route.parts, destination.query["folder"] == route.folder,
        destination.query["threadId"] == route.query["threadId"],
        reference["threadId"].text == (route.query["threadId"] ?? ""),
        card["resolution"]["actionKey"].text == "edit", case .object = card["resolution"]["values"]
      else { throw ChatFailure(message: mailText("mail.draftGone")) }
      if !form.hydrated { populate(card["resolution"]["values"], provider: false) }
      form.inReplyTo = reference["inReplyTo"].text
      form.threadID = reference["threadId"].text
    } else if let id = route.query["threadId"] {
      guard account["canRead"].yes else { throw ChatFailure(message: mailText("mail.unavailable")) }
      let thread = try await api.get(route.conversation(id))
      let messages = thread["messages"].items
      let target = route.query["reply"].map { reply in messages.first { $0.id == reply } } ?? messages.last
      guard thread.id == id, let target else { throw ChatFailure(message: mailText("mail.loadConversationError")) }
      let recipients = ClientsMailRecipients(target, own: account["address"].text, all: route.query["replyAll"] == "1")
      form.to = recipients.to.joined(separator: ", ")
      form.cc = recipients.cc.joined(separator: ", ")
      let subject = target["subject"].text
      form.subject = subject.lowercased().hasPrefix("re:") ? subject : "Re: " + subject
      form.threadID = id
      form.inReplyTo = target["messageId"].text
    }
  }
  @MainActor private func upload(_ url: URL) async {
    guard !form.busy else { return }
    form.busy = true
    defer { form.busy = false }
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    do {
      let limit = 25 * 1024 * 1024
      let retainedBytes = (form.retained + form.files).reduce(0) { count, file in
        count + (Int(file["sizeBytes"].text) ?? file["sizeBytes"].count)
      }
      guard let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= limit - retainedBytes else {
        throw ChatFailure(message: mailText("filesTooLarge"))
      }
      let data = try Data(contentsOf: url, options: .mappedIfSafe)
      guard data.count <= limit - retainedBytes else { throw ChatFailure(message: mailText("filesTooLarge")) }
      let file = try await api.upload(data, name: url.lastPathComponent,
        mime: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream")
      guard api.isActive, UUID(uuidString: file.id) != nil else { throw URLError(.badServerResponse) }
      form.files.append(file)
      error = nil
    } catch { self.error = error.localizedDescription }
  }
  @MainActor private func send() async {
    guard loaded, account["canSend"].yes, !form.busy, receipt.state == "draft", !mediaBlocked else { return }
    if let bytes = UserDefaults.standard.data(forKey: receiptKey),
       let latest = try? JSONDecoder().decode(MailSendReceipt.self, from: bytes) {
      receipt = latest
      guard latest.state == "draft" else { return }
    }
    let to = addresses(form.to), cc = addresses(form.cc), bcc = addresses(form.bcc)
    guard !to.isEmpty, !form.message.isEmpty else { error = mailText("compose.recipientAndBody"); return }
    guard [to, cc, bcc].allSatisfy({ $0.count <= 50 && $0.allSatisfy(ClientsMailRecipients.valid) })
    else { error = mailText("compose.fixRecipients"); return }
    form.busy = true
    defer { form.busy = false }
    error = nil
    var input: [String: Any] = ["to": to, "cc": cc, "bcc": bcc, "subject": form.subject, "body": form.message,
                                "attachmentIds": form.files.map(\.id)]
    if let ref = form.inReplyTo, !ref.isEmpty { input["inReplyTo"] = ref }
    if let thread = form.threadID, !thread.isEmpty { input["providerThreadId"] = thread }
    input["includeSignature"] = form.signature
    persist()
    var crossedSendBoundary = false
    do {
      if gmail {
        input["retainedAttachmentFingerprints"] = form.retained.map { $0["fingerprint"].text }
        let draft: ChatValue
        if let id = receipt.draftID {
          draft = try await api.get(route.endpoint + "/drafts/" + ClientsMailRoute.encode(id), "PATCH", input)
        } else {
          input["idempotencyKey"] = receipt.requestID
          draft = try await api.get(route.endpoint + "/drafts", "POST", input)
        }
        guard UUID(uuidString: draft.id) != nil, !draft["contentFingerprint"].text.isEmpty else { throw URLError(.badServerResponse) }
        receipt.draftID = draft.id
        input = ["draftId": draft.id, "expectedFingerprint": draft["contentFingerprint"].text]
      } else {
        input["idempotencyKey"] = receipt.requestID
        input["folder"] = route.folder
      }
      crossedSendBoundary = true
      receipt.state = "checking"
      persist()
      let result = try await api.get(route.endpoint + "/send", "POST", input)
      receipt.actionID = result["actionId"].text
      receipt.state = result["status"].text
      setDeadline(result)
      persist()
    } catch {
      let failure = error as? ChatFailure
      let code = failure?.code ?? ""
      if crossedSendBoundary {
        if let actionID = failure?.details["actionId"].text, UUID(uuidString: actionID) != nil {
          receipt.actionID = actionID
          receipt.state = "checking"
        } else if gmail {
          receipt.state = "checking"
        } else if let status = failure?.status, (400..<500).contains(status), code != "DELIVERY_UNKNOWN" {
          receipt.state = "draft"
          if code.hasPrefix("EMAIL_") { receipt.requestID = UUID().uuidString }
        } else { receipt.state = "delivery_unknown" }
        persist()
      }
      recreateDraft = gmail && code == "DRAFT_CHANGED" && receipt.draftID == nil
      switch code {
      case "DRAFT_CHANGED": self.error = mailText("compose.draftConflict")
      case "ATTACHMENTS_TOO_LARGE": self.error = mailText("filesTooLarge")
      case "ATTACHMENTS_UNAVAILABLE": self.error = mailText("filesUnavailable")
      default: self.error = error.localizedDescription
      }
    }
  }
  private func setDeadline(_ result: ChatValue) {
    let value = result["sendAfter"].text
    undoDeadline = ClientsMailDate.parse(value)
  }
  @MainActor private func observeStatus() async {
    while !Task.isCancelled && api.isActive {
      do {
        try await Task.sleep(for: .seconds(2))
        if form.busy { continue }
        let path: String
        if gmail, let id = receipt.draftID { path = "/api/gmail/drafts/" + ClientsMailRoute.encode(id) + "/status" }
        else if let id = receipt.actionID, !id.isEmpty { path = route.endpoint + "/send-actions/" + ClientsMailRoute.encode(id) }
        else { receipt.state = "delivery_unknown"; persist(); return }
        let status = try await api.get(path)
        try Task.checkCancellation()
        guard !form.busy else { continue }
        let state = status["state"].text
        receipt.state = state == "ready" ? "draft" : state
        setDeadline(status)
        persist()
        if receipt.state == "draft" { attempt += 1 }
        if !["sending", "dispatching", "updating"].contains(receipt.state) { return }
      } catch { if !Task.isCancelled { self.error = mailText("compose.deliveryCheck") }; return }
    }
  }
  @MainActor private func undo() async {
    guard !form.busy, gmail, let id = receipt.draftID, receipt.state == "sending" else { return }
    form.busy = true
    defer { form.busy = false }
    do {
      _ = try await api.get("/api/gmail/drafts/" + ClientsMailRoute.encode(id) + "/undo", "POST", [:])
      receipt.state = "checking"
      persist()
      error = nil
    } catch { self.error = mailText("compose.undoFailed"); attempt += 1 }
  }
}
