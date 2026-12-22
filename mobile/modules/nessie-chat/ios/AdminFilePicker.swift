import NessieUI
import SwiftUI
import UniformTypeIdentifiers

struct AdminFilePicker: View {
  let item: AdminSnapshot.Item
  let types: [UTType]
  let busy: Bool
  @Binding var selected: URL?
  let error: String?
  let onFailure: () -> Void
  @State private var picking = false

  var body: some View {
    NessieFormField(
      item.label ?? "", isRequired: item.required ?? (item.kind == .templateUpload || item.kind == .pushUpload),
      help: item.detail, error: error
    ) {
      NessieButton(selected?.lastPathComponent ?? item.label ?? "", variant: .secondary, fullWidth: true) {
        picking = true
      }.disabled(busy)
    }.nessiePageMargin()
      .fileImporter(isPresented: $picking, allowedContentTypes: types) { result in
        do {
          selected = try result.get()
        } catch {
          selected = nil
          onFailure()
        }
      }
  }

  nonisolated static func read(_ url: URL, limit: Int) async throws -> Data {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    let file = try FileHandle(forReadingFrom: url)
    defer { try? file.close() }
    guard let data = try file.read(upToCount: limit + 1), data.count <= limit else {
      throw CocoaError(.fileReadTooLarge)
    }
    return data
  }
}

/// The selected file stays on this device until the applicant presses Upload.
/// Review mode reports only the file type, name and length.
struct AdminEvidencePicker: View {
  let api: ChatAPI
  let item: AdminSnapshot.Item
  @Binding var busy: Bool
  let completed: (String) -> Void
  @State private var file: URL?
  @State private var failure: String?

  var body: some View {
    AdminFilePicker(item: item, types: [.pdf, .jpeg, .png], busy: busy || item.disabled == true,
                    selected: $file, error: failure) {
      failure = item.error
      completed(#"{"picked":false}"#)
    }
    .onChange(of: file) { _, next in
      if next != nil {
        failure = nil
        completed(#"{"picked":true}"#)
      }
    }
    .task(id: item.selected) {
      if let attempt = item.selected { await read(attempt) }
    }
  }

  @MainActor private func read(_ attempt: String) async {
    busy = true
    defer { busy = false }
    var receipt = ["attempt": attempt]
    if api.isActive, api.isAdminPage, api.path.hasPrefix("/admin/phone-numbers/"),
       let file, let mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType,
       ["application/pdf", "image/jpeg", "image/png"].contains(mime),
       let bytes = try? await AdminFilePicker.read(file, limit: 5_000_000) {
      receipt["name"] = file.lastPathComponent
      receipt["type"] = mime
      receipt["size"] = String(bytes.count)
      if item.checked != true { receipt["data"] = bytes.base64EncodedString() }
    }
    guard !Task.isCancelled, api.isActive, let payload = try? JSONEncoder().encode(receipt),
          let text = String(data: payload, encoding: .utf8) else { return }
    completed(text)
  }
}
