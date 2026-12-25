import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// How much of the organization's storage is used, as the web's Documents strip says it, so that a person sees
/// a quota coming before an upload is refused. Draws nothing until the server has said.
struct DocsStorageRow: View {
  let api: ChatAPI

  @State private var used: Int64?
  @State private var limit: Int64?

  var body: some View {
    Group {
      if let used {
        NessieSection {
          NessieValueRow(docsText("storage.used"), value: value(used), tone: near(used) ? .danger : nil)
        }
      } else {
        LoadStandIn()
      }
    }
    .task { await load() }
  }

  private func value(_ used: Int64) -> String {
    [used, limit].compactMap { $0 }.map { ByteCountFormatter.string(fromByteCount: $0, countStyle: .file) }
      .joined(separator: " / ")
  }

  private func near(_ used: Int64) -> Bool {
    guard let limit, limit > 0 else { return false }
    return Double(used) / Double(limit) >= 0.9
  }

  @MainActor private func load() async {
    do {
      let found = try await api.get("/api/v1/knowledge/storage-usage?scopeType=organization")
      guard !Task.isCancelled, api.isActive else { return }
      used = Int64(found["usedBytes"].text)
      limit = Int64(found["limitBytes"].text)
    } catch {
      // A reading beside the list, not the page: what was last known stays unless it is no longer theirs to see.
      if DocsAPI.withdrawn(error) { used = nil }
    }
  }
}

/// Files dragged in from another app, uploaded into the folder they are dropped on.
struct DocsFileDrop: ViewModifier {
  /// Nil where nothing may be added.
  let receive: (([URL]) throws -> Void)?
  let failed: (String) -> Void

  func body(content: Content) -> some View {
    if let receive {
      content.onDrop(of: [.data], isTargeted: nil) { providers in
        // A dragged row of this app carries no file name and is not a file.
        let files = providers.filter { $0.suggestedName != nil }
        for provider in files { load(provider, into: receive) }
        return !files.isEmpty
      }
    } else {
      content
    }
  }

  private func load(_ provider: NSItemProvider, into receive: @escaping ([URL]) throws -> Void) {
    let refused = docsText("upload.failed")
    let failed = failed
    guard let type = provider.registeredTypeIdentifiers.first else { return failed(refused) }
    _ = provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
      // The system's file is gone when this returns, so it is copied here.
      do {
        guard let url else { throw CocoaError(.fileReadUnknown) }
        let folder = try DocsFiles.temporaryFolder()
        let copy = folder.appendingPathComponent(url.lastPathComponent)
        try FileManager.default.copyItem(at: url, to: copy)
        Task { @MainActor in
          defer { DocsFiles.remove(folder) }
          do {
            try receive([copy])
          } catch {
            failed(refused)
          }
        }
      } catch {
        Task { @MainActor in failed(refused) }
      }
    }
  }
}
