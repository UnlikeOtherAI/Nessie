import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// Keep image bytes local. News attaches to a saved article, signatures to a private upload.
struct AdminImagePicker: View {
  let api: ChatAPI
  let item: AdminSnapshot.Item
  @Binding var busy: Bool
  let completed: (String) -> Void
  @State private var file: AdminFileSelection?
  @State private var failure: String?
  @State private var image: Data?

  var body: some View {
    AdminFilePicker(
      item: item, types: [.png, .jpeg, .webP, .gif], busy: busy || item.disabled == true,
      selected: $file, error: failure
    ) {
      failure = item.error
      completed(#"{"picked":false}"#)
    }
      .task(id: file) {
        guard let file = file?.url else { return }
        busy = true
        defer { busy = false }
        do {
          let limit = item.kind == .signatureImage ? 500_000 : 5 * 1_024 * 1_024
          let data = try await AdminFilePicker.read(file, limit: limit)
          try Task.checkCancellation()
          image = data
          failure = nil
          completed(#"{"picked":true}"#)
        } catch {
          guard !Task.isCancelled else { return }
          self.file = nil
          image = nil
          failure = item.error
          completed(#"{"picked":false}"#)
        }
      }
      .task(id: item.selected) {
        if let attempt = item.selected { await upload(attempt) }
      }
  }

  @MainActor private func upload(_ attempt: String) async {
    busy = true
    defer { busy = false }
    var receipt = ["attempt": attempt]
    let page = api.path.split(separator: "?").first
    if let image, let file = file?.url, api.isActive, api.isAdminPage,
       let mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType,
       ["image/png", "image/jpeg", "image/webp", "image/gif"].contains(mime) {
      if item.kind == .signatureImage, page == "/admin/email-addresses", image.count <= 500_000 {
        let response = try? await api.upload(image, name: file.lastPathComponent, mime: mime)
        receipt["attachmentId"] = response?["id"].text
      } else if item.kind == .newsImage, page == "/admin/advanced/announcements",
                let id = item.fileId, UUID(uuidString: id) != nil {
        let path = "/api/v1/billing-platform/platform/announcements/news/\(id)/image"
        let response = try? await api.upload(image, name: file.lastPathComponent, mime: mime, path: path)
        receipt["imageUrl"] = response?["imageUrl"].text
      }
    }
    guard !Task.isCancelled, api.isActive, let payload = try? JSONEncoder().encode(receipt),
          let text = String(data: payload, encoding: .utf8) else { return }
    completed(text)
  }
}
