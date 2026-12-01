import SwiftUI
import UniformTypeIdentifiers

private final class MailComposeFields: ObservableObject {
  @Published var to = "" { didSet { saveEdits() } }
  @Published var cc = "" { didSet { saveEdits() } }
  @Published var bcc = "" { didSet { saveEdits() } }
  @Published var subject = "" { didSet { saveEdits() } }
  @Published var message = "" { didSet { saveEdits() } }
  @Published var files: [ChatValue] = [] { didSet { saveEdits() } }
  @Published var retained: [ChatValue] = [] { didSet { saveEdits() } }
  @Published var signature: Bool? { didSet { saveEdits() } }
  @Published var busy = false
  var inReplyTo: String?
  var threadID: String?
  var hydrated = false
  var accountKey = ""
  weak var writer: ChatAPI?
  var storage: ClientsMailDraftStore?
  var providerStorage: ClientsMailDraftStore?
  var liveFingerprints = Set<String>()
  var baseline = ClientsMailDraft()
  @Published var storageError: String?
  var snapshot: ClientsMailDraft {
    ClientsMailDraft(to: to, cc: cc, bcc: bcc, subject: subject, message: message, signature: signature,
      uploads: files.compactMap(ClientsMailDraft.Upload.init))
  }
  func apply(_ draft: ClientsMailDraft) {
    if let value = draft.to { to = value }
    if let value = draft.cc { cc = value }
    if let value = draft.bcc { bcc = value }
    if let value = draft.subject { subject = value }
    if let value = draft.message { message = value }
    signature = draft.signature
    files = draft.uploads.map(\.wire)
  }
  private func saveEdits() {
    guard writer?.isActive == true else { return }
    do {
      if let storage { try storage.save(snapshot.edits(since: baseline)) }
      else if let providerStorage {
        let retainedIDs = Set(retained.map { $0["fingerprint"].text })
        try providerStorage.save(ClientsMailProviderFiles(uploads: files.compactMap(ClientsMailDraft.Upload.init),
          removedFingerprints: liveFingerprints.subtracting(retainedIDs)))
      }
      storageError = nil
    }
    catch { storageError = error.localizedDescription }
  }
}

private final class MailFormCache: NSObject {
  var forms: [String: MailComposeFields] = [:]
  static let sessions = NSMapTable<ChatDrafts, MailFormCache>.weakToStrongObjects()
  static func fields(_ scope: ChatDrafts, key: String, accountKey: String) -> MailComposeFields {
    let cache = sessions.object(forKey: scope) ?? MailFormCache()
    sessions.setObject(cache, forKey: scope)
    if let form = cache.forms[key] { return form }
    let form = MailComposeFields()
    form.accountKey = accountKey
    cache.forms[key] = form
    return form
  }
}

/// Restore ordinary edits only after validating their mailbox and reply. Provider and agent content stays live.
struct ClientsMailCompose: View {
  let api: ChatAPI
  let account: ChatValue
  let route: ClientsMailRoute
  let navigate: (String) -> Void
  private let storage: ClientsMailDraftStore
  private var receiptKey: String { storage.key }
  @StateObject private var form: MailComposeFields
  @State private var receipt: MailSendReceipt
  @State private var loaded = false
  @State private var verifiedReadyID: String?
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
    let storage = ClientsMailDraftStore(api: api, route: route)
    self.storage = storage
    let key = storage.key
    _form = StateObject(wrappedValue: MailFormCache.fields(api.drafts, key: key, accountKey: storage.accountKey))
    _receipt = State(initialValue: MailSendReceipt(draftID: route.query["draftId"]))
  }
  static func begin(_ api: ChatAPI, path: String, navigate: (String) -> Void) {
    let store = ClientsMailDraftStore(api: api, route: ClientsMailRoute(path))
    if (try? store.readReceipt())?.finished == true {
      try? store.clearFinished()
      MailFormCache.sessions.object(forKey: api.drafts)?.forms.removeValue(forKey: store.key)
    }
    navigate(path)
  }
  static func forgetForms(api: ChatAPI, source: String, accountID: String) {
    let route = ClientsMailRoute("/mail/" + ClientsMailRoute.encode(source) + "/" + ClientsMailRoute.encode(accountID))
    let store = ClientsMailDraftStore(api: api, route: route)
    try? store.clearAccountDrafts()
    guard let cache = MailFormCache.sessions.object(forKey: api.drafts) else { return }
    for form in cache.forms.values where form.accountKey == store.accountKey {
      form.storage = nil
      form.providerStorage = nil
    }
    cache.forms = cache.forms.filter { $0.value.accountKey != store.accountKey }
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
        if receipt.finished || ["delivery_unknown", "update_unknown"].contains(receipt.state) {
          Button(mailText(receipt.state == "delivery_unknown" ? "compose.checkedSent" : "mail.newEmail")) {
            do {
              if !receipt.finished {
                let previous = receipt
                receipt.state = "acknowledged"
                do { try persist() }
                catch { receipt = previous; throw error }
              }
              navigate(route.path(route.base + "/compose", ["compose": UUID().uuidString]))
            } catch { self.error = error.localizedDescription }
          }
        }
        if receipt.state == "unsupported" {
          ForEach(Array(unsupportedFiles.enumerated()), id: \.offset) { _, file in
            Label(file["filename"].text, systemImage: "paperclip")
          }
          Link(mailText("compose.openGmailDraft"), destination: URL(string: "https://mail.google.com/mail/u/0/#drafts")!)
        }
      }
      if let storageError = form.storageError { Text(storageError).foregroundStyle(.red) }
      if let error {
        Text(error).foregroundStyle(.red)
        if recreateDraft {
          Button(mailText("compose.newGmailDraft")) {
            receipt = MailSendReceipt()
            do { try persist() } catch { self.error = error.localizedDescription; return }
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
      await checkMessageMedia()
    }
    .task(id: [receipt.state, String(attempt), loaded ? "ready" : "loading"]) {
      if loaded && ["sending", "dispatching", "updating", "checking"].contains(receipt.state) {
        await observeStatus()
      }
    }
  }
  @MainActor private func checkMessageMedia() async {
    guard loaded, receipt.state == "draft", needsMedia else { return }
    let checked = form.message
    mediaError = false
    do {
      try await Task.sleep(for: .milliseconds(350))
      let result = try await api.get("/api/email-media/check", "POST", ["body": checked])
      try Task.checkCancellation()
      media = result
      mediaBody = checked
    } catch {
      guard !Task.isCancelled else { return }
      media = nil
      mediaError = true
      self.error = mailText("media.checkFailed")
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
    case "acknowledged": return mailText("compose.deliveryUnconfirmed")
    case "update_unknown": return mailText("compose.updateUnconfirmed")
    default: return mailText("compose.deliveryUnconfirmed")
    }
  }
  private func persist() throws {
    try storage.save(receipt)
    if receipt.finished || receipt.draftID != nil {
      form.storage = nil
      try storage.clearDraft()
      if receipt.finished {
        form.providerStorage = nil
        try storage.clearProviderFiles()
        MailFormCache.sessions.object(forKey: api.drafts)?.forms.removeValue(forKey: receiptKey)
      }
    }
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
    loaded = false
    error = nil
    do {
      while form.busy { try await Task.sleep(for: .milliseconds(100)) }
      guard api.isActive, account["canCompose"].yes, account.id == route.accountID,
        account["source"].text == route.source, !route.ambiguous,
        route.query["reply"] == nil || route.query["threadId"] != nil else {
        throw ChatFailure(message: mailText("mail.draftGone"))
      }
      form.storage = nil
      form.providerStorage = nil
      receipt = try storage.readReceipt() ?? MailSendReceipt(draftID: route.query["draftId"])
      if !gmail, receipt.state == "draft", let action = receipt.actionID, verifiedReadyID != action {
        receipt.state = "checking"
        try persist()
      }
      if !gmail, ["checking", "dispatching"].contains(receipt.state), MailSendReceipt.action(receipt.actionID ?? "") == nil {
        receipt.state = "delivery_unknown"
        try persist()
      }
      if let routedDraft = route.query["draftId"] {
        guard gmail, UUID(uuidString: routedDraft) != nil, receipt.draftID == routedDraft,
          route.query["agentCard"] == nil, route.query["reply"] == nil else {
          throw ChatFailure(message: mailText("mail.draftGone"))
        }
      }
      if route.query["agentCard"] != nil { try await prefill() }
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
              let live = draft["attachments"].items
              if live.contains(where: { $0["fingerprint"].text.isEmpty }) { receipt.state = "unsupported" }
              else {
                let selection = try storage.providerFiles()
                form.liveFingerprints = Set(live.map { $0["fingerprint"].text })
                form.retained = live.filter { !selection.removedFingerprints.contains($0["fingerprint"].text) }
                form.files = selection.uploads.map(\.wire)
                form.writer = api
                form.providerStorage = storage
              }
            } else { receipt.state = "unsupported" }
          }
        } else if route.query["agentCard"] == nil {
          // Re-fetch the authorized reply before reapplying any local edits.
          form.to = ""; form.cc = ""; form.bcc = ""; form.subject = ""; form.message = ""
          form.inReplyTo = nil; form.threadID = nil
          form.files = []; form.signature = nil
          try await prefill()
          try Task.checkCancellation()
          guard api.isActive else { throw CancellationError() }
          form.baseline = form.snapshot
          if let saved = try storage.readDraft() { form.apply(saved) }
          form.writer = api
          form.storage = storage
        }
        form.hydrated = true
      }
      try Task.checkCancellation()
      loaded = true
    } catch { if !Task.isCancelled { loaded = false; self.error = error.localizedDescription } }
  }
  @MainActor private func prefill() async throws {
    if let id = route.query["agentCard"] {
      guard UUID(uuidString: id) != nil, route.query["draftId"] == nil else {
        throw ChatFailure(message: mailText("mail.draftGone"))
      }
      let card = try await api.get("/api/agent-cards/" + id)
      try Task.checkCancellation()
      guard api.isActive else { throw CancellationError() }
      let reference = card["mailCompose"]
      let href = card["actions"].items.first(where: { $0["key"].text == "edit" })?["href"].text ?? ""
      let destination = ClientsMailRoute(href)
      let values = card["resolution"]["values"]
      guard card["cardId"].text == id, href.hasPrefix("/mail/"), !destination.ambiguous,
        Set(destination.query.keys).isSubset(of: ["folder", "threadId"]),
        route.query.filter({ $0.key != "agentCard" }) == destination.query,
        reference["source"].text == route.source, reference["accountId"].text == account.id,
        reference["folder"].text == (route.folder ?? ""),
        destination.parts == route.parts, destination.query["folder"] == route.folder,
        destination.query["threadId"] == route.query["threadId"],
        reference["threadId"].text == (route.query["threadId"] ?? ""),
        card["resolution"]["actionKey"].text == "edit", ["to", "cc", "bcc", "subject", "body"].allSatisfy({ if case .string = values[$0] { return true }; return false })
      else { throw ChatFailure(message: mailText("mail.draftGone")) }
      if !form.hydrated { populate(values, provider: false) }
      form.inReplyTo = reference["inReplyTo"].text
      form.threadID = reference["threadId"].text
    } else if let id = route.query["threadId"], let reply = route.query["reply"] {
      guard account["canRead"].yes else { throw ChatFailure(message: mailText("mail.unavailable")) }
      let thread = try await api.get(route.conversation(id))
      try Task.checkCancellation()
      guard api.isActive else { throw CancellationError() }
      let messages = thread["messages"].items
      guard thread.id == id, let target = messages.first(where: { $0.id == reply }), target["threadId"].text == id else { throw ChatFailure(message: mailText("mail.loadConversationError")) }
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
    do {
      if let latest = try storage.readReceipt() {
        receipt = latest
        guard latest.state == "draft" else { return }
        if !gmail, let action = latest.actionID, verifiedReadyID != action {
          receipt.state = "checking"
          try persist()
          return
        }
      }
    } catch { self.error = error.localizedDescription; return }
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
    var crossedSendBoundary = false
    do {
      if let store = form.storage { try store.save(form.snapshot.edits(since: form.baseline)) }
      try persist()
      if gmail {
        input["retainedAttachmentFingerprints"] = form.retained.map { $0["fingerprint"].text }
        let draft: ChatValue
        if let id = receipt.draftID {
          draft = try await api.get(route.endpoint + "/drafts/" + ClientsMailRoute.encode(id), "PATCH", input)
        } else {
          input["idempotencyKey"] = receipt.requestID
          draft = try await api.get(route.endpoint + "/drafts", "POST", input)
        }
        guard UUID(uuidString: draft.id) != nil, receipt.draftID == nil || receipt.draftID == draft.id,
          !draft["contentFingerprint"].text.isEmpty else { throw URLError(.badServerResponse) }
        receipt.draftID = draft.id
        // The provider now owns these files. Undo must read them from the live draft exactly once.
        form.providerStorage = nil
        try storage.clearProviderFiles()
        input = ["draftId": draft.id, "expectedFingerprint": draft["contentFingerprint"].text]
      } else {
        input["idempotencyKey"] = receipt.requestID
        input["folder"] = route.folder
      }
      // Persist the lock before starting the request. A process killed during SMTP dispatch cannot expose Send again.
      verifiedReadyID = nil
      receipt.state = "checking"
      try persist()
      crossedSendBoundary = true
      let result = try await api.get(route.endpoint + "/send", "POST", input)
      if gmail {
        let state = result["status"].text
        receipt.state = ["sent", "sending"].contains(state) ? state : "checking"
      } else { receipt.acceptSMTPResponse(result) }
      setDeadline(result)
      do { try persist() } catch { self.error = error.localizedDescription }
    } catch {
      let failure = error as? ChatFailure
      let code = failure?.code ?? ""
      if crossedSendBoundary {
        if gmail { receipt.state = "checking" }
        else { receipt.acceptSMTPFailure(code: failure?.code, action: failure?.details["actionId"].text ?? "") }
        do { try persist() } catch { self.error = error.localizedDescription; return }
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
        else { receipt.state = "delivery_unknown"; try persist(); return }
        let status = try await api.get(path)
        try Task.checkCancellation()
        guard !form.busy else { continue }
        let state = status["state"].text
        let expectedID = gmail ? receipt.draftID : receipt.actionID
        guard status.id == expectedID else { throw ChatFailure(message: mailText("compose.deliveryCheck")) }
        if gmail {
          guard ["draft", "sent", "sending", "dispatching", "updating", "update_unknown",
                 "discarded", "delivery_unknown"].contains(state) else { throw ChatFailure(message: mailText("compose.deliveryCheck")) }
          receipt.state = state
        } else {
          guard ["ready", "dispatching", "sent", "delivery_unknown"].contains(state) else {
            throw ChatFailure(message: mailText("compose.deliveryCheck"))
          }
          verifiedReadyID = state == "ready" ? status.id : nil
          receipt.state = state == "ready" ? "draft" : state
        }
        setDeadline(status)
        try persist()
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
      try persist()
      error = nil
    } catch { self.error = mailText("compose.undoFailed"); attempt += 1 }
  }
}
