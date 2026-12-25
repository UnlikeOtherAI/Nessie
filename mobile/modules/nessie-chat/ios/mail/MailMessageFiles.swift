import NessieUI
import SwiftUI

/// Fetches the files of a conversation for reading and for sharing. A copy lives only while it is shown.
@MainActor
final class MailFileReader: ObservableObject {
  @Published private(set) var fetching: String?
  @Published private(set) var failed: String?
  @Published var preview: URL?
  @Published var shared: DocsSharedFile?
  private let source: MailBridgeSource
  private var folder: URL?

  init(source: MailBridgeSource) { self.source = source }

  static func key(_ message: MailMessageItem, _ file: MailAttachmentItem?) -> String {
    message.id + ":" + (file.map { String($0.index) } ?? "zip")
  }

  private func path(_ message: MailMessageItem, _ rest: String) -> String {
    MailEndpoint.withFolder(
      MailEndpoint.thread(source.mailbox, source.thread, folder: nil) + "/messages/"
        + ChatPath.encodedRouteSegment(message.id) + "/" + rest, source.folder)
  }

  func open(_ file: MailAttachmentItem, of message: MailMessageItem) async {
    if let copy = await fetch(message, file) { preview = copy }
  }

  func share(_ file: MailAttachmentItem, of message: MailMessageItem) async {
    if let copy = await fetch(message, file) { shared = DocsSharedFile(url: copy) }
  }

  func shareAll(of message: MailMessageItem) async {
    if let copy = await fetch(message, nil) { shared = DocsSharedFile(url: copy) }
  }

  /// One file, or every file of the message in one archive.
  private func fetch(_ message: MailMessageItem, _ file: MailAttachmentItem?) async -> URL? {
    guard fetching == nil, source.api.isActive else { return nil }
    let key = Self.key(message, file)
    fetching = key
    failed = nil
    defer { fetching = nil }
    do {
      let place = file.map { $0.downloadPath ?? path(message, "attachments/\($0.index)") }
        ?? message.downloadZipPath ?? path(message, "attachments.zip")
      let bytes = try await source.api.bytes(place)
      guard source.api.isActive else { return nil }
      clean()
      let kept = FileManager.default.temporaryDirectory
        .appendingPathComponent(UUID().uuidString, isDirectory: true)
      try FileManager.default.createDirectory(at: kept, withIntermediateDirectories: true)
      folder = kept
      let name = mediaCopyName(file?.filename ?? "attachments.zip", mime: file?.contentType ?? "")
      let copy = kept.appendingPathComponent(name)
      try bytes.write(to: copy, options: [.atomic, .completeFileProtection])
      return copy
    } catch {
      if source.api.isActive { failed = message.id }
      return nil
    }
  }

  func clean() {
    if let folder { try? FileManager.default.removeItem(at: folder) }
    folder = nil
  }
}

/// What came with a message: each file opens in place, and its menu passes it on.
struct MailMessageFiles: View {
  let message: MailMessageItem
  @ObservedObject var reader: MailFileReader
  let save: (MailAttachmentItem) -> Void
  let sendToFinance: (MailAttachmentItem) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if message.attachments.count > 1 {
        let zipping = reader.fetching == MailFileReader.key(message, nil)
        NessieButton(
          mailText(zipping ? "attachments.downloadingZip" : "attachments.downloadAllZip"), icon: .fileArchive,
          size: .compact, isLoading: zipping
        ) { Task { await reader.shareAll(of: message) } }
      }
      ForEach(message.attachments) { file in
        HStack(spacing: NessieSpace.s4) {
          NessieAttachmentPill(
            name: file.filename,
            detail: reader.fetching == MailFileReader.key(message, file)
              ? L("Loading…") : MailDateFormatting.byteCount(file.sizeBytes),
            icon: file.icon, action: { Task { await reader.open(file, of: message) } })
            .accessibilityIdentifier("nessie.native.mail.attachment.\(file.index)")
          NessieMoreButton(items: actions(file))
        }
      }
      if reader.failed == message.id {
        NessieNotice(L("That file couldn’t be downloaded. Try again."), tone: .danger)
      }
    }
    .disabled(reader.fetching != nil)
  }

  private func actions(_ file: MailAttachmentItem) -> [NessieMenuItem] {
    var items = [NessieMenuItem(mailText("attachments.saveToDocs"), icon: .fileText) { save(file) }]
    if file.isFinanceEligible {
      items.append(NessieMenuItem(mailText("bridges.sendToFinance"), icon: .credits) { sendToFinance(file) })
    }
    items.append(NessieMenuItem(L("Share"), icon: .share) { Task { await reader.share(file, of: message) } })
    return items
  }
}

extension MailAttachmentItem {
  var icon: NessieIconName {
    let type = contentType.lowercased()
    if type.hasPrefix("image/") { return .fileImage }
    if type.hasPrefix("video/") { return .fileVideo }
    if type.hasPrefix("audio/") { return .fileAudio }
    if type == "application/pdf" { return .fileText }
    if type.contains("zip") || type.contains("archive") { return .fileArchive }
    if type.contains("spreadsheet") || type.contains("csv") { return .fileSpreadsheet }
    return .file
  }
}
