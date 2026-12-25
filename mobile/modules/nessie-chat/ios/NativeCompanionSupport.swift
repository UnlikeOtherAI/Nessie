import SwiftUI
import UIKit

/// A file a card fetched for the person to keep: it is written to its own temporary folder, handed to the
/// system share sheet, and the folder is removed when the sheet closes.
struct CompanionFile: Identifiable {
  let id = UUID()
  let folder: URL
  let url: URL

  /// Writes `data` under `name`, with the last path component only so a server-chosen name cannot escape.
  static func make(_ data: Data, name: String) throws -> CompanionFile {
    let file = try destination(name: name)
    do {
      try data.write(to: file.url, options: .atomic)
      return file
    } catch {
      file.remove()
      throw error
    }
  }

  static func destination(name: String) throws -> CompanionFile {
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let last = (name as NSString).lastPathComponent
    let safe = last.isEmpty || last == "." || last == ".." ? "file" : last
    let url = folder.appendingPathComponent(safe)
    return CompanionFile(folder: folder, url: url)
  }

  func remove() { try? FileManager.default.removeItem(at: folder) }
}

struct CompanionShareSheet: UIViewControllerRepresentable {
  let url: URL
  func makeUIViewController(context: Context) -> UIActivityViewController {
    UIActivityViewController(activityItems: [url], applicationActivities: nil)
  }
  func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}

/// Whether the viewer is an owner or admin of the organisation: the roles the server asks for before it lets
/// someone retry a workflow or add a shared address. The server still decides every press.
@MainActor func companionViewerIsAdmin(_ api: ChatAPI) async -> Bool {
  guard let me = try? await api.get("/api/auth/me") else { return false }
  return me["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) }
}

/// A line of caption text in the card's muted colour.
struct CompanionCaption: View {
  @EnvironmentObject private var palette: ChatPalette
  let text: String
  var danger = false
  var body: some View {
    Text(text).font(.caption).foregroundStyle(danger ? palette.danger : palette.textMuted)
      .frame(maxWidth: .infinity, alignment: .leading).fixedSize(horizontal: false, vertical: true)
  }
}
