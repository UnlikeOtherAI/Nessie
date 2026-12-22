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
      item.label ?? "", isRequired: item.required ?? (item.kind != .newsImage && item.kind != .signatureImage),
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
