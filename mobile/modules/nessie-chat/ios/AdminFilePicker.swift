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

/// The selected file stays on this device until the user presses Upload.
/// Review mode reports only the file type, name and length.
struct AdminDocumentPicker: View {
  let api: ChatAPI
  let item: AdminSnapshot.Item
  @Binding var busy: Bool
  let completed: (String) -> Void
  @State private var file: URL?
  @State private var failure: String?

  private var avatar: Bool { item.kind == .teamAvatar || item.kind == .profileAvatar }
  private var types: [UTType] {
    if item.kind == .invoiceLogo { return [.png, .jpeg] }
    if item.kind == .workflowFile { return [.json] }
    if item.kind == .themeArchive { return [.zip] }
    return avatar ? [.png, .jpeg, .webP] : [.pdf, .jpeg, .png]
  }
  private var limit: Int {
    if item.kind == .invoiceLogo { return 2 * 1_024 * 1_024 }
    if item.kind == .themeArchive { return 128 * 1_024 }
    return item.kind == .teamAvatar ? 1_024 * 1_024 : 5_000_000
  }
  private var permitted: Bool {
    if item.kind == .invoiceLogo {
      let parts = URLComponents(string: api.path)
      return parts?.path == "/admin/finance"
        && parts?.queryItems?.first { $0.name == "section" }?.value == "issuer"
        && parts?.queryItems?.first { $0.name == "tab" }?.value == "appearance"
    }
    if item.kind == .workflowFile {
      let parts = URLComponents(string: api.path)
      return parts?.path == "/admin/automations"
        && parts?.queryItems?.first { $0.name == "tab" }?.value == "workflows"
    }
    if item.kind == .themeArchive {
      return api.path.split(separator: "?").first == "/admin/personal/appearance"
    }
    if item.kind == .profileAvatar {
      if let id = item.fileId, id == "new" || UUID(uuidString: id) != nil {
        return URLComponents(string: api.path)?.path == "/admin/agents/" + id
      }
      return api.path == "/admin/personal/profile" || api.path == "/admin/organisation"
        || api.path == "/admin/organisation?tab=profile"
    }
    if avatar {
      let parts = api.path.split(separator: "?").first?.split(separator: "/") ?? []
      return parts.count == 3 && parts[0] == "admin" && parts[1] == "teams" && String(parts[2]) == item.fileId
    }
    return item.kind == .smsEvidence && api.path.hasPrefix("/admin/phone-numbers/")
  }

  var body: some View {
    AdminFilePicker(item: item, types: types, busy: busy || item.disabled == true,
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
    if api.isActive, api.isAdminPage, permitted,
       let file, let mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType,
       types.contains(where: { $0.preferredMIMEType == mime }),
       let bytes = try? await AdminFilePicker.read(file, limit: limit) {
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
