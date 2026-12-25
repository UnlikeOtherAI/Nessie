import NessieUI
import SwiftUI
import UniformTypeIdentifiers

// Files can return the same URL after a preview or upload fails.
// A new choice must restart the reader even if the path hasn't changed.
struct AdminFileSelection: Equatable {
  let id = UUID()
  let url: URL
}

struct AdminFilePicker: View {
  let item: AdminSnapshot.Item
  let types: [UTType]
  let busy: Bool
  @Binding var selected: AdminFileSelection?
  let error: String?
  let onFailure: () -> Void
  @State private var picking = false

  var body: some View {
    NessieFormField(
      item.label ?? "", isRequired: item.required ?? (item.kind == .templateUpload || item.kind == .pushUpload),
      help: item.detail, error: error
    ) {
      NessieButton(selected?.url.lastPathComponent ?? L("Choose file"), variant: .secondary, fullWidth: true) {
        picking = true
      }.disabled(busy)
    }.nessiePageMargin()
      .fileImporter(isPresented: $picking, allowedContentTypes: types) { result in
        do {
          selected = AdminFileSelection(url: try result.get())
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
  @State private var file: AdminFileSelection?
  @State private var failure: String?
  /// The chosen photo, for a controller that has this app crop it.
  @State private var photo: UIImage?

  private var avatar: Bool { item.kind == .teamAvatar || item.kind == .profileAvatar }
  private var types: [UTType] {
    if item.kind == .workflowFile { return [.json] }
    if item.kind == .themeArchive { return [.zip] }
    return avatar ? [.png, .jpeg, .webP] : [.pdf, .jpeg, .png]
  }
  private var limit: Int {
    if item.kind == .themeArchive { return 128 * 1_024 }
    return item.kind == .teamAvatar ? 1_024 * 1_024 : 5_000_000
  }
  private var permitted: Bool {
    if item.kind == .workflowFile {
      let parts = URLComponents(string: api.path)
      return parts?.path == "/admin/automations"
        && parts?.queryItems?.first { $0.name == "tab" }?.value == "workflows"
    }
    if item.kind == .themeArchive {
      return api.showsPersonalSettings("appearance")
    }
    if item.kind == .profileAvatar {
      if let id = item.fileId, id == "new" || UUID(uuidString: id) != nil {
        return URLComponents(string: api.path)?.path == "/admin/agents/" + id
      }
      return ["/admin/personal/profile", "/settings/profile", "/admin/organisation", "/admin/organisation?tab=profile"]
        .contains(api.path)
    }
    if avatar {
      let parts = api.path.split(separator: "?").first?.split(separator: "/") ?? []
      return parts.count == 3 && parts[0] == "admin" && parts[1] == "teams" && String(parts[2]) == item.fileId
    }
    return item.kind == .smsEvidence && api.path.hasPrefix("/admin/phone-numbers/")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      AdminFilePicker(item: item, types: types, busy: busy || item.disabled == true,
                      selected: $file, error: failure) {
        failure = item.error
        completed(#"{"picked":false}"#)
      }
      if let crop = item.crop, let photo {
        NessieAvatar(name: item.label ?? "", image: Image(uiImage: crop.applied(to: photo)), size: .xxl, shape: .tile)
          .nessiePageMargin()
      }
    }
    .task(id: file) { await choose(file) }
    .task(id: item.selected) {
      if let attempt = item.selected { await read(attempt) }
    }
  }

  /// A photo answers with its size, so the controller knows which way it can be moved.
  @MainActor private func choose(_ next: AdminFileSelection?) async {
    photo = nil
    guard let next else { return }
    failure = nil
    guard item.kind == .profileAvatar else {
      completed(#"{"picked":true}"#)
      return
    }
    busy = true
    let decoded = await Self.photo(next.url, limit: limit)
    busy = false
    guard !Task.isCancelled else { return }
    guard let decoded else {
      failure = item.error
      completed(#"{"picked":false}"#)
      return
    }
    photo = decoded
    completed(#"{"picked":true,"width":\#(Int(decoded.size.width)),"height":\#(Int(decoded.size.height))}"#)
  }

  nonisolated private static func photo(_ url: URL, limit: Int) async -> UIImage? {
    guard let data = try? await AdminFilePicker.read(url, limit: limit) else { return nil }
    return AdminCrop.photo(data)
  }

  @MainActor private func read(_ attempt: String) async {
    busy = true
    defer { busy = false }
    var receipt = ["attempt": attempt]
    if let crop = item.crop {
      if api.isActive, api.isAdminPage, permitted, let photo, let file = file?.url,
         let bytes = crop.applied(to: photo).pngData() {
        receipt["name"] = file.deletingPathExtension().lastPathComponent + ".png"
        receipt["type"] = UTType.png.preferredMIMEType
        receipt["size"] = String(bytes.count)
        receipt["data"] = bytes.base64EncodedString()
      }
    } else if api.isActive, api.isAdminPage, permitted,
       let file = file?.url, let mime = UTType(filenameExtension: file.pathExtension)?.preferredMIMEType,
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
