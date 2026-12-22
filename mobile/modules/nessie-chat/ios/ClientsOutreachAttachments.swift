import AVFoundation
import NessieUI
import Observation
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The Markdown a picture, a video or a document is written as in an email.
enum ReachMarkup {
  static func escaped(_ label: String) -> String {
    label.reduce(into: "") { result, char in
      if "\\\u{0060}*_[]<>".contains(char) { result.append("\\") }
      result.append(char.isNewline ? " " : char)
    }
  }
  static func link(_ content: String, to href: String) -> String {
    "[" + content + "](" + (href.contains("(") || href.contains(")") ? "<" + href + ">" : href) + ")"
  }
  static func picture(_ attachment: String, alt: String, href: String = "", play: Bool = false) -> String {
    let image = "![" + escaped(alt) + "](/api/attachments/" + attachment + (play && !href.isEmpty ? "#play)" : ")")
    return href.isEmpty ? image : link(image, to: href)
  }
  static func added(_ markup: String, to words: String) -> String {
    words + (words.isEmpty ? "" : "\n\n") + markup
  }
}

/// What a person adds to an email: pictures from the phone, which ride as attachments, and videos and
/// documents, which the email links to.
@MainActor @Observable final class ReachAttachments {
  enum Kind: String { case video, document }
  static let pictureTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"]
  static let pictureLimit = 10_485_760
  static let videoLimit = 32 * 1024 * 1024

  var choosingPhotos = false
  var choosingFiles = false
  var adding = false
  private(set) var kind = Kind.document
  private(set) var busy = false
  var problem = ""
  /// The video is one of the team's documents, not a web link.
  private(set) var fromDocuments = false
  private(set) var link = ""
  private(set) var selected = ChatValue.null
  /// No picture could be taken from the video, so the person chooses one.
  private(set) var needsCover = false

  var menu: [NessieMenuItem] {
    [
      NessieMenuItem(reachText("m.fromPhotos"), icon: .image, disabled: busy) { [self] in
        problem = ""; choosingPhotos = true
      },
      NessieMenuItem(reachText("m.fromFiles"), icon: .folder, disabled: busy) { [self] in
        problem = ""; choosingFiles = true
      },
      NessieMenuItem(reachText("m.video"), icon: .fileVideo, disabled: busy) { [self] in add(.video) },
      NessieMenuItem(reachText("m.document"), icon: .file, disabled: busy) { [self] in add(.document) }
    ]
  }

  private var documentHref: String { "/documents/" + selected["spaceId"].text + "/" + selected.id }
  private var target: String {
    kind == .document || fromDocuments ? documentHref : link.trimmingCharacters(in: .whitespacesAndNewlines)
  }
  private var attachment: String {
    selected[selected["publishedReadOnly"].yes ? "publishedVersion" : "latestVersion"]["attachmentId"].text
  }
  private var fileSize: Int { Int(selected["sizeBytes"].text) ?? selected["sizeBytes"].count }
  private var videoName: String { fromDocuments ? selected.label : reachText("m.video") }
  var ready: Bool {
    if kind == .document || fromDocuments { return UUID(uuidString: selected.id) != nil }
    guard let url = URL(string: target), ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
      url.host != nil, url.user == nil, url.password == nil else { return false }
    return !target.contains(where: { $0.isWhitespace || "<>\\".contains($0) })
  }

  private func add(_ kind: Kind) {
    self.kind = kind
    fromDocuments = false; link = ""
    select(.null)
    adding = true
  }
  func use(documents: Bool) { fromDocuments = documents; select(.null) }
  func type(link: String) { self.link = link; needsCover = false; problem = "" }
  func select(_ row: ChatValue) { selected = row; needsCover = false; problem = "" }

  /// Runs one addition at a time. A refusal is said in `problem`.
  private func work(_ body: () async throws -> String?) async -> String? {
    guard !busy else { return nil }
    busy = true; problem = ""
    defer { busy = false }
    do { return try await body() } catch { problem = error.localizedDescription; return nil }
  }

  func picture(_ photo: PhotosPickerItem, api: ChatAPI) async -> String? {
    await work {
      guard let data = try await photo.loadTransferable(type: Data.self) else { throw Self.unreadable }
      let id = try await Self.upload(data, name: "picture", type: photo.supportedContentTypes.first, api: api)
      return ReachMarkup.picture(id, alt: reachText("m.picture"))
    }
  }

  func picture(_ url: URL, api: ChatAPI) async -> String? {
    await work { ReachMarkup.picture(try await Self.upload(url, api: api), alt: url.lastPathComponent) }
  }

  /// The document or the video as chosen. Answers nil when a cover is needed first.
  func chosen(_ api: ChatAPI) async -> String? {
    await work {
      if kind == .document {
        guard Self.pictureTypes.contains(selected["mime"].text), (1...Self.pictureLimit).contains(fileSize),
          UUID(uuidString: attachment) != nil else {
          return ReachMarkup.link(ReachMarkup.escaped(selected.label), to: documentHref)
        }
        return ReachMarkup.picture(attachment, alt: selected.label)
      }
      do {
        return fromDocuments ? try await documentVideo(api) : try await linkedVideo(api)
      } catch {
        needsCover = true
        return nil
      }
    }
  }

  /// A picture, or a frame of a video, that stands for the video in the email.
  func cover(_ url: URL, api: ChatAPI) async -> String? {
    await work {
      let isVideo = UTType(filenameExtension: url.pathExtension)?.conforms(to: .movie) == true
      let id = isVideo ? try await Self.upload(frameOf: url, api: api) : try await Self.upload(url, api: api)
      return ReachMarkup.picture(id, alt: videoName, href: target, play: true)
    }
  }

  private func linkedVideo(_ api: ChatAPI) async throws -> String {
    let response = try await api.get("/api/v1/comms/email-media/link-preview", "POST", ["url": target])
    let id = response["attachmentId"].text
    guard UUID(uuidString: id) != nil else { throw URLError(.cannotParseResponse) }
    let title = response["title"].text
    return ReachMarkup.picture(id, alt: title.isEmpty ? videoName : title, href: target, play: true)
  }

  private func documentVideo(_ api: ChatAPI) async throws -> String {
    guard UUID(uuidString: attachment) != nil, (1...Self.videoLimit).contains(fileSize) else {
      throw Self.unreadable
    }
    let data = try await api.bytes("/api/attachments/" + attachment)
    guard data.count <= Self.videoLimit else { throw Self.unreadable }
    let ext = UTType(mimeType: selected["mime"].text)?.preferredFilenameExtension ?? "mov"
    let file = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
    defer { try? FileManager.default.removeItem(at: file) }
    try data.write(to: file, options: [.atomic, .completeFileProtection])
    let id = try await Self.upload(frameOf: file, api: api)
    return ReachMarkup.picture(id, alt: videoName, href: target, play: true)
  }

  private static var unreadable: ChatFailure { ChatFailure(message: reachText("m.pictureFormat")) }

  private static func upload(_ url: URL, api: ChatAPI) async throws -> String {
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    return try await upload(
      Data(contentsOf: url), name: url.deletingPathExtension().lastPathComponent,
      type: UTType(filenameExtension: url.pathExtension), api: api)
  }

  /// Mail programs show PNG, JPEG, GIF and WebP. Any other picture, and one too big to send, becomes a JPEG.
  private static func upload(_ data: Data, name: String, type: UTType?, api: ChatAPI) async throws -> String {
    var bytes = data, mime = type?.preferredMIMEType ?? "", ext = type?.preferredFilenameExtension ?? "jpg"
    if !pictureTypes.contains(mime) || data.count > pictureLimit {
      guard let jpeg = UIImage(data: data)?.jpegData(compressionQuality: 0.85), jpeg.count <= pictureLimit else {
        throw unreadable
      }
      bytes = jpeg; mime = "image/jpeg"; ext = "jpg"
    }
    let file = try await api.upload(bytes, name: name + "." + ext, mime: mime)
    guard UUID(uuidString: file.id) != nil else { throw URLError(.cannotParseResponse) }
    return file.id
  }

  private static func upload(frameOf url: URL, api: ChatAPI) async throws -> String {
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    let asset = AVURLAsset(url: url)
    let duration = try await asset.load(.duration).seconds
    let generator = AVAssetImageGenerator(asset: asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 1200, height: 1200)
    let seconds = duration.isFinite ? max(0, min(1, duration / 2)) : 0
    let frame = try await generator.image(at: CMTime(seconds: seconds, preferredTimescale: 600)).image
    guard let jpeg = UIImage(cgImage: frame).jpegData(compressionQuality: 0.9) else { throw unreadable }
    return try await upload(jpeg, name: "video-preview", type: .jpeg, api: api)
  }
}

extension View {
  /// Holds the pickers of `attachments`. Set it on a view that stays: the bar above the
  /// keyboard, whose menu opens them, goes away with the keyboard.
  func reachAttachments(_ attachments: ReachAttachments, api: ChatAPI, words: Binding<String>) -> some View {
    modifier(ReachAttachmentPickers(api: api, words: words, attachments: attachments))
  }
}

private struct ReachAttachmentPickers: ViewModifier {
  let api: ChatAPI
  @Binding var words: String
  @Bindable var attachments: ReachAttachments
  @State private var photos: [PhotosPickerItem] = []

  private func insert(_ markup: String?) {
    guard let markup else { return }
    words = ReachMarkup.added(markup, to: words)
    attachments.adding = false
  }

  func body(content: Content) -> some View {
    content
      .photosPicker(
        isPresented: $attachments.choosingPhotos, selection: $photos, matching: .images,
        preferredItemEncoding: .compatible)
      .onChange(of: photos) { _, chosen in
        guard !chosen.isEmpty else { return }
        photos = []
        Task { for photo in chosen { insert(await attachments.picture(photo, api: api)) } }
      }
      .fileImporter(isPresented: $attachments.choosingFiles, allowedContentTypes: [.image]) { result in
        if case let .success(url) = result { Task { insert(await attachments.picture(url, api: api)) } }
      }
      .nessieSheet(
        reachText("m." + attachments.kind.rawValue), isPresented: $attachments.adding,
        size: attachments.kind == .document ? .large : .medium,
        confirm: NessieSheetAction(
          reachText("m.add"), disabled: !attachments.ready || attachments.needsCover,
          isLoading: attachments.busy) { Task { insert(await attachments.chosen(api)) } }
      ) {
        ReachMediaForm(api: api, attachments: attachments, insert: insert)
      }
  }
}
