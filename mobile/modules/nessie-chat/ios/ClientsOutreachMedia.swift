import AVFoundation
import SwiftUI
import UniformTypeIdentifiers

/// Pictures ride as email attachments. Video thumbnails open the original document or web link.
struct ReachMedia: View {
  static let pictureTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"]
  let api: ChatAPI
  @Binding var words: String
  @State private var kind = ""
  @State private var documents = false
  @State private var picking = false
  @State private var link = ""
  @State private var selected = ChatValue.null
  @State private var preview: UIImage?
  @State private var previewHref = ""
  @State private var fallback = false
  @State private var problem = ""
  @State private var busy = false

  var documentHref: String { "/documents/" + selected["spaceId"].text + "/" + selected.id }
  var target: String { documents ? documentHref : link.trimmingCharacters(in: .whitespacesAndNewlines) }
  var name: String { documents ? selected.label : reachText("m.video") }
  var validTarget: Bool {
    if documents { return UUID(uuidString: selected.id) != nil }
    guard let url = URL(string: target), ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
      url.host != nil, url.user == nil, url.password == nil else { return false }
    return !target.contains(where: { $0.isWhitespace || "<>\\".contains($0) })
  }
  var body: some View {
    ReachPictures(api: api, words: $words, editable: true)
    Menu(reachText("m.insert")) {
      ForEach(["picture", "video", "document"], id: \.self) { type in
        Button(reachText("m." + type)) {
          kind = type; documents = type == "document"; selected = .null; resetPreview()
        }
      }
    }.disabled(busy)
    .fileImporter(isPresented: $picking,
      allowedContentTypes: kind == "video" ? [.png, .jpeg, .gif, .webP, .movie] : [.png, .jpeg, .gif, .webP]) { result in
      if case let .success(url) = result { Task { await useFile(url) } }
    }
    if !kind.isEmpty {
      Group {
        if kind != "document" && !fallback {
          Picker(reachText("m.source"), selection: $documents) {
            Text(reachText(kind == "video" ? "m.fromLink" : "m.fromComputer")).tag(false)
            Text(reachText("m.fromDocuments")).tag(true)
          }.onChange(of: documents) { _ in selected = .null; resetPreview() }
        }
        if documents && !fallback {
          ReachDocumentPicker(api: api, kind: kind, selected: $selected).id(kind)
            .onChange(of: selected) { _ in resetPreview() }
        }
        if kind == "video" {
          if !documents && !fallback {
            TextField(reachText("m.videoLink"), text: $link).keyboardType(.URL).textInputAutocapitalization(.never)
              .onChange(of: link) { _ in resetPreview() }
          }
          if let preview, previewHref == target {
            Image(uiImage: preview).resizable().scaledToFit().frame(maxHeight: 140)
            Button(reachText("m.insertVideo")) { Task { await insertStill(preview) } }
          } else if fallback {
            Text(reachText("m.noVideoPicture"))
            Button(reachText("chooseCover")) { picking = true }
            Button(reachText("m.changeVideo")) { resetPreview() }
          } else {
            Button(reachText("m.insertVideo")) { Task { await video() } }.disabled(!validTarget)
          }
        } else if kind == "picture" && !documents {
          Button(reachText("m.choosePicture")) { picking = true }
        } else {
          Button(reachText("m.add")) {
            if kind == "picture" {
              guard fileSize > 0 && fileSize <= 10_485_760, UUID(uuidString: attachmentID) != nil else {
                problem = reachText("m.pictureFormat"); return
              }
              insertPicture(attachmentID, alt: selected.label)
            } else { append("[" + escaped(selected.label) + "](" + documentHref + ")") }
          }.disabled(selected == .null)
        }
        if !problem.isEmpty { Text(problem).foregroundStyle(.red) }
        if busy { ProgressView() }
        Button(reachText("r.actions.cancel")) { kind = ""; resetPreview() }
      }.disabled(busy)
    }
  }
  private var attachmentID: String {
    selected[selected["publishedReadOnly"].yes ? "publishedVersion" : "latestVersion"]["attachmentId"].text
  }
  private var fileSize: Int { Int(selected["sizeBytes"].text) ?? selected["sizeBytes"].count }
  private func escaped(_ label: String) -> String {
    label.reduce(into: "") { result, char in
      if "\\\u{0060}*_[]<>".contains(char) { result.append("\\") }
      result.append(char.isNewline ? " " : char)
    }
  }
  private func resetPreview() { preview = nil; previewHref = ""; fallback = false; problem = "" }
  private func append(_ markup: String) {
    words += (words.isEmpty ? "" : "\n\n") + markup
    kind = ""; resetPreview()
  }
  private func insertPicture(_ id: String, alt: String) {
    let isVideo = kind == "video"
    let markup = "![" + escaped(alt) + "](/api/attachments/" + id + (isVideo ? "#play)" : ")")
    let href = target.contains("(") || target.contains(")") ? "<" + target + ">" : target
    append(isVideo ? "[" + markup + "](" + href + ")" : markup)
  }
  @MainActor private func useFile(_ url: URL) async {
    guard !busy else { return }
    busy = true; defer { busy = false }
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    do {
      let info = try url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey])
      if kind == "video" && info.contentType?.conforms(to: .movie) == true {
        preview = try await Self.frame(url); previewHref = target; return
      }
      guard let mime = info.contentType?.preferredMIMEType, Self.pictureTypes.contains(mime),
        let size = info.fileSize, size <= 10_485_760 else { problem = reachText("m.pictureFormat"); return }
      let file = try await api.upload(Data(contentsOf: url), name: url.lastPathComponent, mime: mime)
      guard UUID(uuidString: file.id) != nil else { throw URLError(.cannotParseResponse) }
      insertPicture(file.id, alt: kind == "video" ? name : url.lastPathComponent)
    } catch { problem = error.localizedDescription }
  }
  @MainActor private func video() async {
    guard validTarget && !busy else { return }
    busy = true; defer { busy = false }
    do {
      if documents {
        guard UUID(uuidString: attachmentID) != nil && (1...32 * 1024 * 1024).contains(fileSize) else {
          fallback = true; return
        }
        let data = try await api.bytes("/api/attachments/" + attachmentID)
        guard data.count <= 32 * 1024 * 1024 else { fallback = true; return }
        let ext = UTType(mimeType: selected["mime"].text)?.preferredFilenameExtension ?? "mov"
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
        defer { try? FileManager.default.removeItem(at: file) }
        try data.write(to: file, options: [.atomic, .completeFileProtection])
        preview = try await Self.frame(file); previewHref = target
      } else {
        let response = try await api.get("/api/v1/comms/email-media/link-preview", "POST", ["url": target])
        let id = response["attachmentId"].text
        guard UUID(uuidString: id) != nil else { throw URLError(.cannotParseResponse) }
        insertPicture(id, alt: response["title"].text.isEmpty ? name : response["title"].text)
      }
    } catch { fallback = true; problem = error.localizedDescription }
  }
  private static func frame(_ url: URL) async throws -> UIImage {
    let asset = AVURLAsset(url: url)
    let duration = try await asset.load(.duration).seconds
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 1200, height: 1200)
    let seconds = duration.isFinite ? max(0, min(1, duration / 2)) : 0
    let result = try await generator.image(at: CMTime(seconds: seconds, preferredTimescale: 600))
    return UIImage(cgImage: result.image)
  }
  @MainActor private func insertStill(_ image: UIImage) async {
    guard !busy, previewHref == target, let bytes = image.jpegData(compressionQuality: 0.9) else { return }
    busy = true; defer { busy = false }
    do {
      let file = try await api.upload(bytes, name: "video-preview.jpg", mime: "image/jpeg")
      guard UUID(uuidString: file.id) != nil else { throw URLError(.cannotParseResponse) }
      insertPicture(file.id, alt: name)
    } catch { problem = error.localizedDescription }
  }
}
