import SwiftUI

/// Opens one of the family's files in the phone's own viewer. The file is fetched into a private
/// folder of its own, which is removed when the viewer closes or the screen goes away, so
/// nothing of the Safe or of a child's chat stays on the phone.
@MainActor
final class FamilyFileOpener: ObservableObject {
  @Published var preview: AttachmentFile?
  /// The id of the file being fetched.
  @Published private(set) var opening: String?
  private var folder: URL?

  /// `path` answers where the bytes are; it may read the server first to find out.
  func open(
    _ api: ChatAPI, id: String, name: String, path: @escaping () async throws -> String,
    failed: @escaping () -> Void
  ) {
    guard opening == nil else { return }
    opening = id
    Task { @MainActor in
      defer { opening = nil }
      do {
        let source = try await path()
        clean()
        let kept = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: kept, withIntermediateDirectories: true)
        folder = kept
        let named = (name as NSString).lastPathComponent
        let target = kept.appendingPathComponent(named.isEmpty || named == "." || named == ".." ? id : named)
        try await api.download(source, to: target)
        guard api.isActive else { return clean() }
        preview = AttachmentFile(url: target)
      } catch {
        clean()
        if api.isActive { failed() }
      }
    }
  }

  func clean() {
    if let folder { try? FileManager.default.removeItem(at: folder) }
    folder = nil
  }
}

private struct FamilyFilePreview: ViewModifier {
  @ObservedObject var opener: FamilyFileOpener

  func body(content: Content) -> some View {
    content
      .sheet(item: $opener.preview, onDismiss: opener.clean) { file in
        if let url = file.url { FilePreview(url: url).ignoresSafeArea() }
      }
      .onDisappear(perform: opener.clean)
  }
}

extension View {
  /// Shows what `opener` fetched, and clears it away afterwards.
  func familyFilePreview(_ opener: FamilyFileOpener) -> some View { modifier(FamilyFilePreview(opener: opener)) }
}
