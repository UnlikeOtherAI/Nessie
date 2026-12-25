import ImageIO
import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// The count of the team's pictures and Upload, as the web's `PicturePicker` has them. The new picture is the
/// one chosen.
struct NewsletterPictureUpload: View {
  let assets: NewsletterPictureChoices
  let added: (String) -> Void
  @State private var picking = false
  @State private var uploading = false
  @State private var failure = ""

  private static let types: [UTType] = [.png, .jpeg, .gif, .webP]

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if !failure.isEmpty { NessieNotice(failure, tone: .danger) }
      HStack(spacing: NessieSpace.s8) {
        if assets.loaded {
          Text(newsletterText("builder.pictures.count", ["count": assets.pictures.count.formatted()]))
            .nessieText(.body, .inkMuted)
        }
        Spacer(minLength: NessieSpace.s8)
        NessieButton(
          newsletterText(uploading ? "builder.pictures.uploading" : "builder.pictures.upload"), variant: .secondary,
          size: .compact
        ) { picking = true }
        .disabled(uploading)
      }
    }
    .fileImporter(isPresented: $picking, allowedContentTypes: Self.types) { result in
      guard let url = try? result.get() else { return }
      Task { await upload(url) }
    }
  }

  @MainActor private func upload(_ url: URL) async {
    uploading = true
    defer { uploading = false }
    failure = ""
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    guard let (bytes, mime) = picture(url) else {
      failure = newsletterText("native.pictureLimit")
      return
    }
    do {
      let path = "/api/v1/knowledge/spaces/" + assets.folder["spaceId"].text + "/files?parentPageId="
        + assets.folder["pageId"].text
      let page = try await assets.api.upload(bytes, name: url.lastPathComponent, mime: mime, path: path)
      await assets.refresh()
      added(page.id)
    } catch {
      failure = newsletterText("builder.pictures.uploadFailed")
    }
  }

  /// A file that is one of the kinds a mail app shows, by its content as well as its name, and small enough.
  private func picture(_ url: URL) -> (Data, String)? {
    let keys: Set<URLResourceKey> = [.fileSizeKey, .isRegularFileKey, .contentTypeKey]
    guard let info = try? url.resourceValues(forKeys: keys), info.isRegularFile == true, let size = info.fileSize,
          size > 0, size <= 25 * 1024 * 1024, let type = info.contentType, Self.types.contains(type),
          let source = CGImageSourceCreateWithURL(
            url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary),
          let actual = CGImageSourceGetType(source), (actual as String) == type.identifier,
          let mime = type.preferredMIMEType, UUID(uuidString: assets.folder["pageId"].text) != nil,
          UUID(uuidString: assets.folder["spaceId"].text) != nil,
          let bytes = try? Data(contentsOf: url, options: .mappedIfSafe) else { return nil }
    return (bytes, mime)
  }
}
