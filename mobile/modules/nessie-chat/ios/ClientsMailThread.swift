import QuickLook
import SwiftUI
import UniformTypeIdentifiers

enum ClientsMailDate {
  static func parse(_ value: String) -> Date? {
    (try? Date(value, strategy: Date.ISO8601FormatStyle(includingFractionalSeconds: true))) ??
      (try? Date(value, strategy: .iso8601))
  }
}

struct ClientsMailThread: View {
  let api: ChatAPI
  let account: ChatValue
  let route: ClientsMailRoute
  @Environment(\.scenePhase) private var scenePhase
  let thread: String
  let revision: Int
  let navigate: (String) -> Void
  @State private var conversation: ChatValue?
  @State private var error: String?
  @State private var retry = 0
  @State private var marked: [String] = []
  var body: some View {
    List {
      if let conversation {
        if conversation["earlierMessagesMayExist"].yes { Text(mailText("compose.earlier")).font(.caption) }
        ForEach(conversation["messages"].items, id: \.id) { message in
          Section {
            ClientsMailMessage(api: api, route: route, message: message)
            if account["canCompose"].yes {
              Button(mailText("compose.reply")) { reply(message, all: false) }
              let recipients = ClientsMailRecipients(message, own: account["address"].text, all: true)
              let single = ClientsMailRecipients(message, own: account["address"].text, all: false)
              if recipients.to.count + recipients.cc.count > single.to.count {
                Button(mailText("compose.replyAll")) { reply(message, all: true) }
              }
            }
          }
        }
      } else if error == nil { ProgressView() }
      if let error {
        Text(error)
        Button(mailText("mail.tryAgain")) { retry += 1 }
      }
    }
    .navigationTitle(conversation?["messages"].items.first?["subject"].text.nonEmpty ?? mailText("mail.conversation"))
    .task(id: [revision, retry, scenePhase == .active ? 1 : 0]) {
      guard scenePhase == .active else { return }
      error = nil
      var opened = false
      do {
        let value = try await api.get(route.conversation(thread))
        guard !Task.isCancelled, api.isActive, value.id == thread else { return }
        opened = true
        conversation = value
        let ids = value["messages"].items.map(\.id)
        if ids != marked && !ids.isEmpty {
          var fields: [String: Any] = ["messageIds": ids]
          fields["folder"] = route.folder
          _ = try await api.get(route.endpoint + "/threads/" + ClientsMailRoute.encode(thread) + "/read", "POST", fields)
          marked = ids
        }
      } catch {
        guard !Task.isCancelled else { return }
        if !opened { conversation = nil }
        self.error = mailText(!opened ? "mail.loadConversationError" : "mail.markReadError")
      }
    }
  }
  private func reply(_ message: ChatValue, all: Bool) {
    var params = ["threadId": thread, "reply": message.id]
    if all { params["replyAll"] = "1" }
    ClientsMailCompose.begin(api, path: route.path(route.base + "/compose", params), navigate: navigate)
  }
}

extension String {
  fileprivate var nonEmpty: String? { isEmpty ? nil : self }
}

struct ClientsMailRecipients {
  let to: [String]
  let cc: [String]
  static func valid(_ value: String) -> Bool {
    !value.contains(where: \.isNewline) && value.utf8.count <= 320 &&
      value.range(of: #"(?i)^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"#, options: .regularExpression) != nil
  }
  init(_ message: ChatValue, own: String, all: Bool) {
    var seen: Set<String> = [own.lowercased()]
    func unique(_ values: [String]) -> [String] {
      values.compactMap { raw in
        guard !raw.contains(where: \.isNewline) else { return nil }
        let trimmed = raw.trimmingCharacters(in: .whitespaces)
        let value: String
        if let open = trimmed.firstIndex(of: "<"), trimmed.filter({ $0 == "<" }).count == 1,
           trimmed.filter({ $0 == ">" }).count == 1, trimmed.last == ">" {
          value = String(trimmed[trimmed.index(after: open)..<trimmed.index(before: trimmed.endIndex)])
        } else { value = trimmed }
        let address = value.trimmingCharacters(in: .whitespaces).lowercased()
        return Self.valid(address) && seen.insert(address).inserted ? address : nil
      }
    }
    let sender = message["replyTo"].text.nonEmpty ?? message["from"].text
    to = unique([sender] + (all ? message["to"].items.map(\.text) : []))
    cc = all ? unique(message["cc"].items.map(\.text)) : []
  }
}

private struct ClientsMailFile: FileDocument {
  static var readableContentTypes: [UTType] { [.data] }
  let data: Data
  init(_ data: Data) { self.data = data }
  init(configuration: ReadConfiguration) throws {
    guard let contents = configuration.file.regularFileContents else { throw CocoaError(.fileReadUnknown) }
    data = contents
  }
  func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}

private struct ClientsMailMessage: View {
  let api: ChatAPI
  let route: ClientsMailRoute
  let message: ChatValue
  @State private var revealedBody: String?
  private var reveal: Bool { revealedBody == message["body"].text }
  private struct OpenAttachment: Hashable {
    let file: ChatValue
    let preview: Bool
  }
  @State private var download: OpenAttachment?
  @State private var previewURL: URL?
  @State private var previewFolder: URL?
  @State private var document: ClientsMailFile?
  @State private var filename = ""
  @State private var exporting = false
  @State private var error: String?
  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      header
      messageContent
    }
    .buttonStyle(.borderless)
    .task(id: download) { await downloadAttachment() }
    .quickLookPreview($previewURL)
    .onChange(of: previewURL) { previous, current in
      if previous != nil && current == nil { removePreview() }
    }
    .onDisappear(perform: removePreview)
    .fileExporter(isPresented: $exporting, document: document, contentType: .data, defaultFilename: filename) { result in
      document = nil
      if case .failure(let problem) = result { error = problem.localizedDescription }
    }
  }
  private var header: some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(message["from"].text.nonEmpty ?? mailText("compose.unknownSender")).font(.headline)
      if let date = ClientsMailDate.parse(message["receivedAt"].text) { Text(date.formatted()).font(.caption) }
      ForEach(["to", "cc"], id: \.self) { key in
        let addresses = message[key].items.map(\.text).joined(separator: ", ")
        if !addresses.isEmpty { Text(mailText("compose." + key) + "  " + addresses).font(.caption) }
      }
    }
  }
  @ViewBuilder private var messageContent: some View {
    if message["bodyFormat"].text == "html" {
      if message["blockedRemoteContent"].yes && !reveal {
        Text(mailText("mail.remoteImagesBlocked")).font(.caption)
        Button(mailText("mail.loadImages")) { revealedBody = message["body"].text }
      }
      ClientsNativeHTMLView(html: message["body"].text, remoteImages: reveal)
    } else { Text(verbatim: message["body"].text).textSelection(.enabled) }
    ForEach(Array(message["attachments"].items.enumerated()), id: \.offset) { _, file in
      Button { download = OpenAttachment(file: file, preview: true) } label: {
        Label(file["filename"].text, systemImage: "paperclip")
      }
      .contextMenu {
        Button(mailText("preview")) { download = OpenAttachment(file: file, preview: true) }
        Button(mailText("download")) { download = OpenAttachment(file: file, preview: false) }
      }
      .disabled(download != nil || !file["downloadPath"].text.hasPrefix(route.endpoint + "/threads/"))
    }
    if download != nil { ProgressView() }
    if let error { Text(error).foregroundStyle(.red) }
  }
  @MainActor private func downloadAttachment() async {
    guard let download else { return }
    let file = download.file
    defer { self.download = nil }
    guard file["downloadPath"].text.hasPrefix(route.endpoint + "/threads/") else { return }
    error = nil
    do {
      let data = try await api.bytes(file["downloadPath"].text)
      guard !Task.isCancelled, api.isActive else { return }
      let name = (file["filename"].text as NSString).lastPathComponent
      filename = ["", ".", ".."].contains(name) ? "attachment" : name
      if download.preview {
        removePreview()
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        previewFolder = folder
        let url = folder.appendingPathComponent(filename)
        try data.write(to: url, options: [.atomic, .completeFileProtection])
        previewURL = url
      } else {
        document = ClientsMailFile(data)
        exporting = true
      }
    } catch {
      removePreview()
      if !Task.isCancelled { self.error = error.localizedDescription }
    }
  }
  private func removePreview() {
    guard let folder = previewFolder else { return }
    try? FileManager.default.removeItem(at: folder)
    previewFolder = nil
  }
}
