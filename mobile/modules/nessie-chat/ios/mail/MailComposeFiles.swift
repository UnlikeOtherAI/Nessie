import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

struct MailContactSuggestion: Identifiable, Equatable {
  let email: String
  let name: String
  var id: String { email }

  init?(address: String, name: String? = nil) {
    let parsed = MailAddressParser.parse(address)
    guard let email = parsed.email, MailAddressParser.isValidEmail(email) else { return nil }
    self.email = email
    self.name = name ?? parsed.name
  }
}

/// What will happen to the pictures and documents an email shows, as the server judges them.
struct MailMediaReview: Equatable {
  struct Document: Equatable, Identifiable {
    let id: String
    let title: String
    let note: String
    let refused: Bool
  }

  var checking = false
  var failed = false
  var refusals: [String] = []
  var documents: [Document] = []
  var blocked: Bool { !refusals.isEmpty || documents.contains(where: \.refused) }

  static func concerns(_ text: String) -> Bool { text.contains("![") || text.contains("/documents/") }

  init(failed: Bool = false) { self.failed = failed }

  init(_ answer: ChatValue) {
    refusals = answer["refusals"].items.map { MailRefusal.problem($0["code"].text, $0["title"].text) }
    documents = answer["documents"].items.enumerated().map { index, row in
      let title = row["title"].text
      let refused = ["cannotShare", "unavailable"].contains(row["state"].text)
      let note: String
      switch row["state"].text {
      case "cannotShare": note = MailRefusal.problem("EMAIL_DOCUMENT_NOT_SHAREABLE", title)
      case "unavailable": note = MailRefusal.problem("EMAIL_DOCUMENT_UNAVAILABLE", title)
      case "shared": note = mailText("media.alreadyShared")
      default: note = mailText("media.willShare")
      }
      return Document(id: String(index), title: title, note: note, refused: refused)
    }
  }
}

enum MailForwardQuote {
  /// The words the web and Gmail put above a forwarded email. Mail programs look for them.
  static func text(_ message: MailMessageItem) -> String {
    [
      "", "---------- Forwarded message ---------", "From: " + (message.fromRaw ?? ""),
      "Date: " + (message.receivedAt ?? ""), "Subject: " + message.subject,
      "To: " + message.to.joined(separator: ", "), "", plain(message)
    ].joined(separator: "\n")
  }

  static func plain(_ message: MailMessageItem) -> String {
    guard message.bodyFormat == "html" else { return message.body }
    let text = message.body
      .replacingOccurrences(of: "(?is)<(style|script|head)[^>]*>.*?</\\1>", with: " ", options: .regularExpression)
      .replacingOccurrences(of: "<[^>]+>", with: " ", options: .regularExpression)
    return [("&nbsp;", " "), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&#39;", "'"), ("&amp;", "&")]
      .reduce(text) { $0.replacingOccurrences(of: $1.0, with: $1.1) }
      .replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
      .trimmingCharacters(in: .whitespacesAndNewlines)
  }
}

/// Files join the email only once the server holds them. Send waits, and a file that failed says so.
extension MailComposeModel {
  static let fileLimit = 10
  private static let byteLimit = 25 * 1024 * 1024

  var fileRoom: Int { Self.fileLimit - content.fileCount - pendingFiles.count }

  func attach(_ urls: [URL]) {
    let files = urls.map { url in
      PendingFile(
        name: url.lastPathComponent,
        mime: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
      ) {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        return try Data(contentsOf: url, options: .mappedIfSafe)
      }
    }
    start(files)
  }

  func attach(_ photos: [PhotosPickerItem]) {
    let files = photos.enumerated().map { index, photo in
      let type = photo.supportedContentTypes.first ?? .image
      let name = "photo-\(index + 1)." + (type.preferredFilenameExtension ?? "jpg")
      return PendingFile(name: name, mime: type.preferredMIMEType ?? "image/jpeg") {
        guard let data = try await photo.loadTransferable(type: Data.self) else { throw CocoaError(.fileReadUnknown) }
        return data
      }
    }
    start(files)
  }

  func attach(_ document: NessiePickedDocument) {
    guard fileRoom > 0, !content.documents.contains(where: { $0.id == document.id }) else { return }
    content.documents.append(document)
  }

  private func start(_ files: [PendingFile]) {
    guard phase == .editing else { return }
    let accepted = files.prefix(max(0, fileRoom))
    pendingFiles += accepted
    if accepted.count < files.count { error = mailText("filesTooLarge") }
    for file in accepted { Task { await upload(file) } }
  }

  func retry(_ file: PendingFile) {
    guard let index = pendingFiles.firstIndex(where: { $0.id == file.id }) else { return }
    pendingFiles[index].failed = nil
    Task { await upload(file) }
  }

  func remove(_ file: PendingFile) { pendingFiles.removeAll { $0.id == file.id } }

  private func upload(_ file: PendingFile) async {
    var reason = mailText("media.uploadFailed", file.name)
    do {
      let data = try await file.load()
      let held = content.uploads.reduce(0) { $0 + $1.bytes } + content.live.reduce(0) { $0 + $1.bytes }
        + content.forwarded.reduce(0) { $0 + $1.bytes }
      guard data.count <= Self.byteLimit - held else {
        reason = mailText("filesTooLarge")
        throw CocoaError(.fileReadTooLarge)
      }
      let answer = try await api.upload(data, name: file.name, mime: file.mime)
      guard api.isActive, let saved = MailComposeUpload(answer, name: file.name, size: data.count) else {
        throw URLError(.badServerResponse)
      }
      // Removed while it was on its way: it must not come back.
      guard phase == .editing, pendingFiles.contains(where: { $0.id == file.id }) else { return }
      pendingFiles.removeAll { $0.id == file.id }
      content.uploads.append(saved)
    } catch {
      guard let index = pendingFiles.firstIndex(where: { $0.id == file.id }) else { return }
      pendingFiles[index].failed = reason
    }
  }
}
