import AVFoundation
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

struct ClientsMailMedia: View {
  let api: ChatAPI
  let kind: ClientsMailInsert
  let insert: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var useDocuments = false
  @State private var rows: [ChatValue] = []
  @State private var cursor: String?
  @State private var query = ""
  @State private var link = ""
  @State private var target: String?
  @State private var targetName = ""
  @State private var picking = false
  @State private var busy = false
  @State private var started = false
  @State private var error: String?
  private var documents: Bool { kind == .document || useDocuments }
  private static let mimes = ["image/png", "image/jpeg", "image/gif", "image/webp"]
  private var filteredRows: [ChatValue] {
    rows.filter { row in
      let mime = row["mime"].text
      let eligible: Bool
      switch kind {
      case .document: eligible = ["file", "document"].contains(row["kind"].text)
      case .video: eligible = mime.hasPrefix("video/")
      case .picture: eligible = Self.mimes.contains(mime)
      }
      return eligible && (query.isEmpty || row["title"].text.localizedCaseInsensitiveContains(query))
    }
  }
  var body: some View {
    NavigationStack {
      List {
        if kind != .document && target == nil {
          Picker(mailText("media.source"), selection: $useDocuments) {
            Text(mailText(kind == .video ? "media.fromLink" : "media.choosePicture")).tag(false)
            Text(mailText("media.fromDocuments")).tag(true)
          }.pickerStyle(.segmented)
        }
        if target != nil {
          Text(mailText("media.noVideoPicture"))
          Button(mailText("media.choosePicture")) { picking = true }
        } else if documents {
          if kind == .document { Text(mailText("media.documentHelp")).font(.caption) }
          TextField(mailText("picker.chooseItem"), text: $query)
          ForEach(filteredRows, id: \.id) { row in
            Button {
              Task { await select(row) }
            } label: {
              VStack(alignment: .leading) {
                Text(row["title"].text)
                Text(row["home"]["spaceName"].text).font(.caption)
              }
            }
          }
          if cursor != nil || (error != nil && !started) { Button(mailText("mail.next")) { Task { await more() } } }
        } else if kind == .picture {
          Button(mailText("media.choosePicture")) { picking = true }
        } else {
          Text(mailText("media.videoHelp"))
          TextField(mailText("media.videoLink"), text: $link).keyboardType(.URL)
            .autocorrectionDisabled().textInputAutocapitalization(.never)
          Button(mailText("media.add")) { Task { await preview() } }.disabled(link.isEmpty)
        }
        if let error { Text(error).foregroundStyle(.red) }
        if busy { ProgressView() }
      }
      .disabled(busy)
      .navigationTitle(kind.title)
      .toolbar { ToolbarItem(placement: .cancellationAction) { Button(mailText("setup.cancel")) { dismiss() } } }
      .interactiveDismissDisabled(busy)
      .task(id: documents) { if documents && !started { await more() } }
      .fileImporter(isPresented: $picking, allowedContentTypes: [.png, .jpeg, .gif, .webP]) { result in
        if case .success(let url) = result { Task { await uploadPicture(url) } }
      }
    }
  }
  @MainActor private func more() async {
    guard !busy else { return }
    busy = true; defer { busy = false }
    error = nil
    do {
      let path = "/api/v1/knowledge/latest" + (cursor.map { "?cursor=" + ClientsMailRoute.encode($0) } ?? "")
      let page = try await api.page(path)
      try Task.checkCancellation()
      rows += page["data"].items
      cursor = page["meta"]["hasMore"].yes ? page["meta"]["nextCursor"].text : nil
      started = true
    } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }
  private func label(_ title: String) -> String {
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
    guard UUID(uuidString: id) != nil else { error = mailText("media.pictureFormat"); return }
    let image = "![" + label(title) + "](/api/attachments/" + id.lowercased() + (href == nil ? "" : "#play") + ")"
    if let href {
      let safe = href.replacingOccurrences(of: "(", with: "%28").replacingOccurrences(of: ")", with: "%29")
      complete("[" + image + "](" + safe + ")")
    } else { complete(image) }
  }
  @MainActor private func select(_ row: ChatValue) async {
    guard !busy, UUID(uuidString: row.id) != nil, UUID(uuidString: row["home"]["spaceId"].text) != nil else { return }
    let path = "/documents/" + row["home"]["spaceId"].text + "/" + row.id
    if kind == .document { complete("[" + label(row["title"].text) + "](" + path + ")"); return }
    busy = true
    defer { busy = false }
    do {
      let page = try await api.get("/api/v1/knowledge/pages/" + row.id)
      let version = page[page["publishedReadOnly"].yes ? "publishedVersion" : "latestVersion"]
      let attachmentID = version["attachmentId"].text
      if kind == .video {
        let size = Int(row["sizeBytes"].text) ?? row["sizeBytes"].count
        guard size > 0, size <= 32 * 1024 * 1024, UUID(uuidString: attachmentID) != nil else {
          target = path; targetName = row["title"].text; return
        }
        let ext = UTType(mimeType: row["mime"].text)?.preferredFilenameExtension ?? "mp4"
        let tempURL = FileManager.default.temporaryDirectory
          .appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
        defer { try? FileManager.default.removeItem(at: tempURL) }
        try await api.download("/api/attachments/" + attachmentID, to: tempURL)
        let downloaded = (try? tempURL.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
        guard downloaded > 0, downloaded <= 32 * 1024 * 1024 else { throw CocoaError(.fileReadTooLarge) }
        let jpeg = try await Self.still(url: tempURL)
        let file = try await api.upload(jpeg, name: "video.jpg", mime: "image/jpeg")
        picture(file.id, title: row["title"].text, href: path)
      } else { picture(attachmentID, title: row["title"].text) }
    } catch {
      if kind == .video { target = path; targetName = row["title"].text }
      else { self.error = error.localizedDescription }
    }
  }
  private static func still(url: URL) async throws -> Data {
    let asset = AVURLAsset(url: url)
    let duration = try await asset.load(.duration)
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 1200, height: 1200)
    let time = CMTime(seconds: min(1, max(0, duration.seconds / 2)), preferredTimescale: 600)
    let (image, _) = try await generator.image(at: time)
    guard let jpeg = UIImage(cgImage: image).jpegData(compressionQuality: 0.85) else { throw CocoaError(.fileReadCorruptFile) }
    return jpeg
  }
  @MainActor private func preview() async {
    guard !busy else { return }
    let trimmed = link.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let url = URL(string: trimmed), ["https", "http"].contains(url.scheme?.lowercased() ?? ""),
          url.host != nil, url.user == nil, url.password == nil else {
      error = mailText("media.invalidVideoLink"); return
    }
    busy = true; defer { busy = false }
    error = nil
    do {
      let result = try await api.get("/api/v1/comms/email-media/link-preview", "POST", ["url": url.absoluteString])
      picture(result["attachmentId"].text, title: result["title"].text, href: url.absoluteString)
    } catch {
      target = url.absoluteString
      targetName = mailText("media.video")
    }
  }
  @MainActor private func uploadPicture(_ url: URL) async {
    guard !busy else { return }
    busy = true; defer { busy = false }
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    do {
      let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? ""
      let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize
      guard Self.mimes.contains(mime), let size, size > 0, size <= 10 * 1024 * 1024 else {
        error = mailText("media.pictureFormat"); return
      }
      let data = try Data(contentsOf: url, options: .mappedIfSafe)
      guard data.count <= 10 * 1024 * 1024 else { error = mailText("media.pictureFormat"); return }
      let file = try await api.upload(data, name: url.lastPathComponent, mime: mime)
      picture(file.id, title: target == nil ? url.deletingPathExtension().lastPathComponent : targetName, href: target)
    } catch { self.error = error.localizedDescription }
  }
}
