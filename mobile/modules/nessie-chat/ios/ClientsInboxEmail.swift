import SwiftUI
import UniformTypeIdentifiers

/// The Clients API sends Markdown and file IDs. Its media check explains document sharing before Send.
struct ClientsInboxEmailEditor: View {
  let api: ChatAPI
  @Binding var message: String
  @Binding var files: [ChatDraftFile]
  @Binding var ready: Bool
  @Bindable var media: InboxEmailMediaReview
  @State private var insert: ClientsMailInsert?
  @State private var picking = false
  @State private var uploading = false
  @State private var error = ""

  var body: some View {
    ReachRichEditor(words: $message, title: mailText("compose.message"))
      .task(id: message) { await media.load(api: api, body: message) }
    ReachPictures(api: api, words: $message, editable: true)
    HStack {
      Menu(mailText("media.insert")) {
        ForEach(ClientsMailInsert.allCases) { kind in Button(kind.title) { insert = kind } }
      }
      Spacer()
      Button(inboxText("composer.attachFiles")) { picking = true }.disabled(uploading || files.count >= 10)
    }.buttonStyle(.borderless)
    .sheet(item: $insert) { kind in
      ClientsMailMedia(api: api, kind: kind) { markdown in message += (message.isEmpty ? "" : "\n\n") + markdown }
    }
    .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { result in
      Task {
        uploading = true
        ready = false
        defer { uploading = false; ready = true }
        do {
          let url = try result.get()
          let scoped = url.startAccessingSecurityScopedResource()
          defer { if scoped { url.stopAccessingSecurityScopedResource() } }
          let bytes = try Data(contentsOf: url, options: .mappedIfSafe)
          let file = try await api.upload(bytes, name: url.lastPathComponent,
            mime: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream")
          guard api.isActive, UUID(uuidString: file.id) != nil else { throw URLError(.badServerResponse) }
          files.append(ChatDraftFile(id: file.id, filename: url.lastPathComponent))
          error = ""
        } catch { if (error as NSError).code != NSUserCancelledError { self.error = inboxReason(error) } }
      }
    }
    ForEach(files, id: \.id) { file in
      Button { files.removeAll { $0.id == file.id } } label: {
        Label(file.filename, systemImage: "xmark.circle")
      }.accessibilityLabel(L("Remove attachment") + ", " + file.filename)
        .disabled(uploading)
    }
    ClientsInboxMediaDisclosure(api: api, media: media, message: message)
    if !error.isEmpty { Text(error).foregroundStyle(.red) }
    if uploading { ProgressView() }
  }
}

@MainActor @Observable final class InboxEmailMediaReview {
  var checked = ""
  var check = ChatValue.null
  var error = ""

  func needsCheck(_ body: String) -> Bool {
    body.contains("![") || body.contains("/documents/")
  }

  func allowed(_ body: String) -> Bool {
    guard needsCheck(body) else { return true }
    return checked == body && check != .null && check["refusals"].items.isEmpty &&
      !check["documents"].items.contains { ["cannotShare", "unavailable"].contains($0["state"].text) }
  }

  func load(api: ChatAPI, body: String) async {
    checked = ""
    check = .null
    error = ""
    guard needsCheck(body) else { return }
    do {
      try await Task.sleep(for: .milliseconds(250))
      let result = try await api.get("/api/v1/comms/email-media/check", "POST", ["body": body])
      try Task.checkCancellation()
      checked = body
      check = result
    } catch { if !Task.isCancelled { self.error = inboxReason(error) } }
  }

  func validate(api: ChatAPI, body: String, reviewedBody: String? = nil) async throws {
    guard needsCheck(body) else { return }
    let previous = check
    let reviewed = allowed(reviewedBody ?? body)
    let latest = try await api.get("/api/v1/comms/email-media/check", "POST", ["body": body])
    try Task.checkCancellation()
    check = latest
    checked = body
    guard reviewed, previous == latest, allowed(body) else { throw ChatFailure(message: mailText("media.sendUnavailable")) }
  }
}

struct ClientsInboxMediaDisclosure: View {
  let api: ChatAPI
  @Bindable var media: InboxEmailMediaReview
  let message: String
  var body: some View {
    ForEach(media.check["documents"].items, id: \.self) { item in
      Text(item["title"].text + " · " + mailText(item["state"].text == "shared" ? "media.alreadyShared" :
        item["state"].text == "willShare" ? "media.willShare" : "media.sendUnavailable")).font(.footnote)
    }
    if !media.check["refusals"].items.isEmpty { Text(mailText("media.sendUnavailable")).foregroundStyle(.red) }
    if !media.error.isEmpty {
      Text(media.error).foregroundStyle(.red)
      Button(inboxText("tickets.retry")) { Task { await media.load(api: api, body: message) } }
    } else if media.needsCheck(message) && media.checked != message { ProgressView() }
  }
}

struct ClientsInboxSignature: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let navigate: (String) -> Void
  var body: some View {
    if !endpoint["mailboxConnectionId"].text.isEmpty {
      ClientsMailSignature(api: api,
        account: .object(["id": endpoint["mailboxConnectionId"], "address": endpoint["address"]]),
        included: .constant(nil), navigate: navigate, allowsOverride: false)
        .id(endpoint["mailboxConnectionId"].text)
    }
  }
}

@MainActor @Observable final class ClientsInboxFirstDraft {
  private static let sessions = NSMapTable<ChatDrafts, NSMutableDictionary>.weakToStrongObjects()
  static func forSender(_ id: String, api: ChatAPI) -> ClientsInboxFirstDraft {
    let session = sessions.object(forKey: api.drafts) ?? NSMutableDictionary()
    if let existing = session[id] as? ClientsInboxFirstDraft { return existing }
    let draft = ClientsInboxFirstDraft()
    session[id] = draft
    sessions.setObject(session, forKey: api.drafts)
    return draft
  }
  var to = "" { didSet { if to != oldValue { edited() } } }
  var subject = "" { didSet { if subject != oldValue { edited() } } }
  var text = "" { didSet { if text != oldValue { edited() } } }
  var files: [ChatDraftFile] = [] { didSet { if files != oldValue { edited() } } }
  var failed = false
  var pendingConversation = ""
  var pendingMessage = ""
  var existing = ""
  var key = UUID()
  var busy = false
  var pending: [String: Any]?
  func clear() {
    pending = nil
    failed = false
    pendingMessage = ""
    pendingConversation = ""
    to = ""
    subject = ""
    text = ""
    files = []
    edited()
  }
  private func edited() { key = UUID(); existing = "" }
}
