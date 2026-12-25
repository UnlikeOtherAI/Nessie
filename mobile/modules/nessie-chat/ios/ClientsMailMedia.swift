import AVFoundation
import NessieUI
import SwiftUI
import UniformTypeIdentifiers

enum ClientsMailInsert: String, Identifiable, CaseIterable {
  case picture, video, document
  var id: Self { self }
  var title: String {
    switch self {
    case .picture: return mailText("media.insertPicture")
    case .video: return mailText("media.insertVideo")
    case .document: return mailText("media.insertDocument")
    }
  }
}

/// Puts a picture, a video or a document into the text of an email.
struct ClientsMailMedia: View {
  let api: ChatAPI
  let kind: ClientsMailInsert
  let insert: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var useDocuments = false
  /// Nil while they are read.
  @State private var rows: [ChatValue]?
  @State private var cursor: String?
  @State private var listFailed = false
  @State private var attempt = 0
  @State private var query = ""
  @State private var link = ""
  /// Where a video opens whose picture has to be chosen by the person.
  @State private var target: String?
  @State private var targetName = ""
  @State private var picking = false
  @State private var busy = false
  @State private var error: String?

  private struct Request: Equatable {
    let shown: Bool
    let words: String
    let attempt: Int
  }

  private var documents: Bool { kind == .document || useDocuments }
  private var words: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
  private static let mimes = ["image/png", "image/jpeg", "image/gif", "image/webp"]
  private static let pictureLimit = 10 * 1024 * 1024
  private static let videoLimit = 32 * 1024 * 1024

  private var video: URL? {
    guard let url = URL(string: link.trimmingCharacters(in: .whitespacesAndNewlines)),
      ["https", "http"].contains(url.scheme?.lowercased() ?? ""), url.host != nil, url.user == nil,
      url.password == nil else { return nil }
    return url
  }

  private func fits(_ row: ChatValue) -> Bool {
    let mime = row["mime"].text
    switch kind {
    case .document: return ["file", "document", "spreadsheet"].contains(row["kind"].text)
    case .video: return mime.hasPrefix("video/")
    case .picture: return Self.mimes.contains(mime)
    }
  }

  var body: some View {
    NessieSheetScaffold(
      kind.title, subtitle: kind == .video ? mailText("media.videoHelp") : nil, onClose: { dismiss() }, content: {
        if let error { NessieNotice(error, tone: .danger).nessiePageMargin() }
        if target != nil {
          pictureOfVideo
        } else {
          if kind != .document { source }
          if documents {
            listing
          } else if kind == .picture {
            choosePicture
          } else {
            videoLink
          }
        }
        if busy { NessieSpinner() }
      })
    .disabled(busy)
    .interactiveDismissDisabled(busy)
    .task(id: Request(shown: documents, words: words, attempt: attempt)) { if documents { await read() } }
    .fileImporter(isPresented: $picking, allowedContentTypes: [.png, .jpeg, .gif, .webP]) { result in
      if case .success(let url) = result { Task { await uploadPicture(url) } }
    }
  }

  private var source: some View {
    NessieChipStrip {
      NessieChip(
        mailText(kind == .video ? "media.fromLink" : "media.choosePicture"), isSelected: !useDocuments,
        action: { useDocuments = false })
      NessieChip(mailText("media.fromDocuments"), isSelected: useDocuments, action: { useDocuments = true })
    }
  }

  private var choosePicture: some View {
    NessieButton(mailText("media.choosePicture"), icon: .image) { picking = true }.nessiePageMargin()
  }

  private var videoLink: some View {
    NessieFormField(
      mailText("media.videoLink"),
      error: link.isEmpty || video != nil ? nil : mailText("media.invalidVideoLink")
    ) {
      NessieTextField("https://", text: $link).keyboardType(.URL)
        .autocorrectionDisabled().textInputAutocapitalization(.never)
      NessieButton(mailText("media.add"), variant: .primary) { Task { await preview() } }.disabled(video == nil)
    }
    .nessiePageMargin()
  }

  private var pictureOfVideo: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      Text(mailText("media.selectedVideo", targetName)).nessieText(.body, .ink)
      Text(mailText("media.noVideoPicture")).nessieText(.footnote, .inkMuted)
      NessieButtonRow {
        NessieButton(mailText("media.choosePicture"), icon: .image, variant: .primary) { picking = true }
        NessieButton(mailText("media.changeVideo")) {
          target = nil
          error = nil
        }
      }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var listing: some View {
    if kind == .document {
      Text(mailText("media.documentHelp")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    }
    NessieSearchField(text: $query, placeholder: L("Search documents")).nessiePageMargin()
    if let rows {
      ForEach(rows, id: \.id) { row in
        NessieListRow(
          row["title"].text, subtitle: row["home"]["spaceName"].text.isEmpty ? nil : row["home"]["spaceName"].text,
          leading: .icon(kind == .picture ? .fileImage : kind == .video ? .fileVideo : .fileText)
        ) { Task { await select(row) } }
      }
      if rows.isEmpty && cursor == nil && !listFailed {
        NessieEmptyState(L("No matching documents"), icon: .fileText)
      }
    } else if !listFailed { NessieSkeleton(.list, count: 5) }
    if listFailed {
      NessieErrorState(mailText("documentPicker.loadError"), layout: .inline) {
        if rows == nil { attempt += 1 } else { Task { await more() } }
      }
    } else if cursor != nil {
      NessieButton(mailText("mail.next")) { Task { await more() } }.nessiePageMargin()
    }
  }

  // MARK: Reading Documents

  @MainActor private func read() async {
    rows = nil
    cursor = nil
    listFailed = false
    if words.isEmpty { return await more() }
    do {
      try await Task.sleep(for: .milliseconds(250))
      let hits = try await api.get("/api/v1/knowledge/search", "POST", ["query": words, "limit": 40]).items
      try Task.checkCancellation()
      rows = hits.map { $0["page"] == .null ? $0 : $0["page"] }.filter(fits)
    } catch { if !Task.isCancelled { listFailed = true } }
  }

  /// The newest documents first. A page without anything that fits is passed over.
  @MainActor private func more() async {
    listFailed = false
    let latest = "/api/v1/knowledge/latest"
    do {
      repeat {
        let next = cursor.map { MailEndpoint.query(latest, [URLQueryItem(name: "cursor", value: $0)]) } ?? latest
        let page = try await api.page(next)
        try Task.checkCancellation()
        let known = Set((rows ?? []).map(\.id))
        let found = page["data"].items.filter { fits($0) && !known.contains($0.id) }
        let after = page["meta"]["hasMore"].yes ? page["meta"]["nextCursor"].text : ""
        cursor = after.isEmpty ? nil : after
        if !found.isEmpty || cursor == nil { rows = (rows ?? []) + found }
        if !found.isEmpty { return }
      } while cursor != nil
    } catch { if !Task.isCancelled { listFailed = true } }
  }

  // MARK: Inserting

  /// A title as the text of a Markdown link.
  static func label(_ title: String) -> String {
    String(title.prefix(300)).replacingOccurrences(of: "\\", with: "\\\\")
      .replacingOccurrences(of: "[", with: "\\[").replacingOccurrences(of: "]", with: "\\]")
      .components(separatedBy: .newlines).joined(separator: " ")
  }

  private func complete(_ markdown: String) {
    guard api.isActive else { return }
    insert(markdown)
    dismiss()
  }

  private func picture(_ id: String, title: String, href: String? = nil) {
    guard UUID(uuidString: id) != nil else { return error = mailText("media.pictureFormat") }
    let place = "(/api/attachments/" + id.lowercased() + (href == nil ? "" : "#play") + ")"
    let image = "![" + Self.label(title) + "]" + place
    guard let href else { return complete(image) }
    let safe = href.replacingOccurrences(of: "(", with: "%28").replacingOccurrences(of: ")", with: "%29")
    complete("[" + image + "](" + safe + ")")
  }

  /// The person chooses the picture themselves when none could be made of the video.
  private func ask(_ place: String, _ name: String) {
    target = place
    targetName = name
  }

  @MainActor private func select(_ row: ChatValue) async {
    let title = row["title"].text
    let space = row["home"]["spaceId"].text.isEmpty ? row["spaceId"].text : row["home"]["spaceId"].text
    guard !busy, UUID(uuidString: row.id) != nil, UUID(uuidString: space) != nil else { return }
    let path = "/documents/" + space + "/" + row.id
    error = nil
    if kind == .document { return complete("[" + Self.label(title) + "](" + path + ")") }
    let size = Int(row["sizeBytes"].text) ?? row["sizeBytes"].count
    if kind == .picture, size > Self.pictureLimit {
      return error = mailText("media.EMAIL_PICTURE_TOO_LARGE", title)
    }
    busy = true
    defer { busy = false }
    do {
      let page = try await api.get("/api/v1/knowledge/pages/" + row.id)
      let version = page[page["publishedReadOnly"].yes ? "publishedVersion" : "latestVersion"]
      let file = version["attachmentId"].text
      if kind == .picture {
        guard UUID(uuidString: file) != nil else { return error = mailText("media.fileUnavailable", title) }
        return picture(file, title: title)
      }
      guard size > 0, size <= Self.videoLimit, UUID(uuidString: file) != nil else { return ask(path, title) }
      let still = try await Self.still(of: file, mime: row["mime"].text, api: api)
      picture(try await api.upload(still, name: "video.jpg", mime: "image/jpeg").id, title: title, href: path)
    } catch {
      if kind == .video {
        ask(path, title)
      } else { self.error = chatFormRefusal(error, fallback: mailText("media.fileUnavailable", title)) }
    }
  }

  private static func still(of file: String, mime: String, api: ChatAPI) async throws -> Data {
    let copy = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      .appendingPathExtension(UTType(mimeType: mime)?.preferredFilenameExtension ?? "mp4")
    defer { try? FileManager.default.removeItem(at: copy) }
    try await api.download("/api/attachments/" + file, to: copy)
    let bytes = (try? copy.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    guard bytes > 0, bytes <= videoLimit else { throw CocoaError(.fileReadTooLarge) }
    return try await still(url: copy)
  }

  private static func still(url: URL) async throws -> Data {
    let asset = AVURLAsset(url: url)
    let duration = try await asset.load(.duration)
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 1200, height: 1200)
    let time = CMTime(seconds: min(1, max(0, duration.seconds / 2)), preferredTimescale: 600)
    let (image, _) = try await generator.image(at: time)
    guard let jpeg = UIImage(cgImage: image).jpegData(compressionQuality: 0.85) else {
      throw CocoaError(.fileReadCorruptFile)
    }
    return jpeg
  }
  @MainActor private func preview() async {
    guard !busy, let url = video else { return }
    busy = true
    defer { busy = false }
    error = nil
    do {
      let result = try await api.get("/api/v1/comms/email-media/link-preview", "POST", ["url": url.absoluteString])
      let title = result["title"].text
      picture(
        result["attachmentId"].text, title: title.isEmpty ? mailText("media.video") : title, href: url.absoluteString)
    } catch { ask(url.absoluteString, url.absoluteString) }
  }

  @MainActor private func uploadPicture(_ url: URL) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    error = nil
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    do {
      let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? ""
      let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize
      guard Self.mimes.contains(mime), let size, size > 0, size <= Self.pictureLimit else {
        return error = mailText("media.pictureFormat")
      }
      let data = try Data(contentsOf: url, options: .mappedIfSafe)
      guard data.count <= Self.pictureLimit else { return error = mailText("media.pictureFormat") }
      let file = try await api.upload(data, name: url.lastPathComponent, mime: mime)
      let name = url.deletingPathExtension().lastPathComponent
      picture(file.id, title: target == nil || targetName == target ? name : targetName, href: target)
    } catch {
      self.error = chatFormRefusal(error, fallback: mailText("media.uploadFailed", url.lastPathComponent))
    }
  }
}
