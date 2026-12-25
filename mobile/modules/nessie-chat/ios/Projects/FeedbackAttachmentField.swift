import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// One file for a piece of feedback: chosen, and read while it may still be read, or the screen itself.
struct FeedbackFile: Equatable {
  let name: String
  let mime: String
  let data: Data

  init(name: String, mime: String, data: Data) {
    self.name = name
    self.mime = mime
    self.data = data
  }

  init?(_ url: URL) {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    do {
      data = try Data(contentsOf: url)
    } catch {
      return nil
    }
    name = url.lastPathComponent
    mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
  }
}

struct FeedbackAttachmentField: View {
  @Binding var file: FeedbackFile?
  let disabled: Bool

  @State private var choosing = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if let file {
        if file.mime.hasPrefix("image/"), let picture = UIImage(data: file.data) {
          Image(uiImage: picture).resizable().scaledToFill().frame(width: 56, height: 56).clipped()
            .accessibilityLabel(projectsText("feedback.compose.attachmentPreview"))
        }
        NessieListRow("📎 " + file.name)
        NessieLink(projectsText("feedback.compose.remove"), destructive: true) { self.file = nil }
          .disabled(disabled)
      }
      NessieButton(
        projectsText(file == nil ? "feedback.compose.attachFile" : "feedback.compose.changeAttachment"),
        size: .compact
      ) { choosing = true }
      .disabled(disabled)
    }
    .fileImporter(isPresented: $choosing, allowedContentTypes: [.item]) { result in
      if case .success(let url) = result { file = FeedbackFile(url) }
    }
  }
}
