import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// Picker results stay on the device. The editor issues an upload attempt only
/// after an article exists, and receives the URL for that exact article.
struct AdminNewsImage: View {
  let api: ChatAPI
  let item: AdminSnapshot.Item
  @Binding var busy: Bool
  let completed: (String) -> Void
  @State private var file: URL?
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
        guard let file else { return }
        busy = true
        defer { busy = false }
        do {
          let data = try await AdminFilePicker.read(file, limit: 5 * 1_024 * 1_024)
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
    if let id = item.fileId, UUID(uuidString: id) != nil, let image, let file,
       api.isActive, api.isAdminPage, api.path.split(separator: "?").first == "/admin/advanced/announcements",
       let mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType,
       ["image/png", "image/jpeg", "image/webp", "image/gif"].contains(mime) {
      let path = "/api/v1/billing-platform/platform/announcements/news/\(id)/image"
      let response = try? await api.upload(image, name: file.lastPathComponent, mime: mime, path: path)
      receipt["imageUrl"] = response?["imageUrl"].text
    }
    guard !Task.isCancelled, api.isActive, let payload = try? JSONEncoder().encode(receipt),
          let text = String(data: payload, encoding: .utf8) else { return }
    completed(text)
  }
}
