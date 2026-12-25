import NessieUI
import SwiftUI

/// What a message carried (`CommsMessageAttachments`): pictures drawn in the timeline, videos and voice messages
/// that play there, every other file as a button, and a word about files Nessie does not hold.
struct ClientsInboxFiles: View {
  let api: ChatAPI
  let files: [ChatValue]
  let provider: String
  var retry: (() -> Void)?
  @State private var error = ""
  @State private var fetching = false
  @State private var preview: URL?
  @State private var directory: URL?

  private var stored: [ChatValue] { files.filter(Self.isStored) }
  private var recordings: [ChatValue] { stored.filter { Self.kind($0) != nil } }
  private var labels: [ChatValue] { files.filter { !Self.isStored($0) } }

  private static func isStored(_ file: ChatValue) -> Bool {
    !file["id"].text.isEmpty && !file["downloadUrl"].text.isEmpty
      && !file["contentType"].text.isEmpty && !file["name"].text.isEmpty
  }

  private static func kind(_ file: ChatValue) -> NessieMediaKind? {
    let type = file["contentType"].text.lowercased()
    return type.hasPrefix("video/") ? .video : type.hasPrefix("audio/") ? .audio : nil
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      buttons(stored.filter { $0["contentType"].text.hasPrefix("image/") })
      ForEach(recordings.filter { Self.kind($0) == .video }, id: \.id) { recording($0, .video) }
      ForEach(recordings.filter { Self.kind($0) == .audio }, id: \.id) { recording($0, .audio) }
      buttons(stored.filter { Self.kind($0) == nil && !$0["contentType"].text.hasPrefix("image/") })
      if !labels.isEmpty {
        ForEach(Array(labels.enumerated()), id: \.offset) { _, label in
          Label(inboxText("attachments." + label["kind"].text), systemImage: "paperclip")
        }
        let pending = labels.contains { $0["fetch"].text == "pending" }
        let failed = labels.contains { $0["fetch"].text == "failed" }
        if pending { Text(inboxText("attachments.fetching")).font(.caption) }
        if failed {
          Text(inboxText("attachments.failed")).font(.caption)
          if let retry { Button(inboxText("attachments.retry"), action: retry).buttonStyle(.borderless) }
        }
        if !pending && !failed && ["facebook", "instagram"].contains(provider) {
          Text(inboxFormat("attachments.openToView", ["provider": inboxText("providers." + provider)])).font(.caption)
        }
      }
      if fetching { ProgressView() }
      if !error.isEmpty { Text(error).foregroundStyle(.red).font(.caption) }
    }
    .filePreview($preview, api: api)
    .onChange(of: preview) { _, value in if value == nil { clean() } }
    .onDisappear { clean() }
  }

  private func buttons(_ files: [ChatValue]) -> some View {
    ForEach(files, id: \.id) { file in
      let thumbnail = file["thumbnailUrl"].text
      Button { Task { await open(file) } } label: {
        if file["contentType"].text.hasPrefix("image/") {
          ClientsInboxPicture(api: api, path: thumbnail.isEmpty ? file["downloadUrl"].text : thumbnail,
            name: file["name"].text)
        } else {
          Label(file["name"].text, systemImage: "paperclip")
        }
      }.buttonStyle(.borderless).disabled(fetching)
        .accessibilityLabel(inboxFormat("attachments.openNamed", ["name": file["name"].text]))
    }
  }

  /// A voice message is read at once, so its length shows; a video only when somebody plays it.
  private func recording(_ file: ChatValue, _ kind: NessieMediaKind) -> some View {
    MediaFileView(
      api: api,
      file: MediaFile(
        name: file["name"].text, kind: kind, place: .server(file["downloadUrl"].text), mime: file["contentType"].text),
      eager: kind == .audio, posterPath: file["thumbnailUrl"].text
    )
    .buttonStyle(.borderless)
  }

  @MainActor private func open(_ file: ChatValue) async {
    fetching = true
    defer { fetching = false }
    do {
      let bytes = try await api.bytes(file["downloadUrl"].text)
      guard api.isActive else { return }
      clean()
      let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      directory = folder
      let name = (file["name"].text as NSString).lastPathComponent
      let url = folder.appendingPathComponent(["", ".", "..", "/"].contains(name) ? UUID().uuidString : name)
      try bytes.write(to: url, options: [.atomic, .completeFileProtection])
      preview = url
      error = ""
    } catch { self.error = inboxReason(error) }
  }
  private func clean() {
    if let directory { try? FileManager.default.removeItem(at: directory) }
    directory = nil
  }
}

private struct ClientsInboxPicture: View {
  let api: ChatAPI
  let path: String
  let name: String
  @State private var image: UIImage?
  @State private var failed = false

  var body: some View {
    Group {
      if failed { Label(name, systemImage: "photo") } else {
        NessieAttachmentPreview(title: name, image: image, loadingLabel: inboxText("attachments.fetching"))
          .frame(height: 200)
      }
    }
    .task(id: path) {
      guard image == nil else { return }
      guard let bytes = try? await api.bytes(path),
        let picture = ChatAvatarImages.downsample(bytes, maxPixelSize: 900) else {
        if !Task.isCancelled { failed = true }
        return
      }
      image = picture
      failed = false
    }
  }
}
