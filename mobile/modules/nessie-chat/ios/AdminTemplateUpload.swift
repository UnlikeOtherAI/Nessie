import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// The file stays on the device. Only the template key and the import report go to the route controller.
struct AdminTemplateUpload: View {
  let api: ChatAPI
  let item: AdminSnapshot.Item
  @Binding var busy: Bool
  let completed: (String) -> Void
  @State private var picking = false
  @State private var selected: URL?
  @State private var failure: String?

  var body: some View {
    NessieFormField(item.label ?? "", isRequired: true, help: item.detail, error: failure) {
      NessieButton(selected?.lastPathComponent ?? item.label ?? "", variant: .secondary, fullWidth: true) {
        picking = true
      }.disabled(busy)
    }.nessiePageMargin()
    .fileImporter(isPresented: $picking, allowedContentTypes: [.zip]) { result in
      do {
        selected = try result.get()
        failure = nil
      } catch {
        failure = item.error
        selected = nil
      }
    }
    NessieButton((busy ? item.progress : item.submit) ?? "", fullWidth: true) { busy = true }
      .disabled(busy || selected == nil || failure != nil)
      .nessiePageMargin()
      .task(id: busy) {
        if busy, let selected { await upload(selected) }
      }
  }

  @MainActor private func upload(_ url: URL) async {
    defer { busy = false }
    do {
      let data = try await Self.readPackage(url)
      try Task.checkCancellation()
      guard api.isActive, api.isAdminPage, api.path.hasPrefix("/admin/advanced/agent-templates"),
            api.adminScreen?.screen.sheet?.items.contains(where: {
              $0.id == item.id && $0.kind == .templateUpload
            }) == true
      else { return }
      let result = try await api.upload(
        data, name: url.lastPathComponent, mime: "application/zip", path: "/api/v1/agents/agent-templates/import")
      try Task.checkCancellation()
      if api.isActive { completed(try importReceipt(result)) }
    } catch {
      guard !Task.isCancelled else { return }
      let problems = (error as? ChatFailure)?.details["problems"].items.map(\.text) ?? []
      failure = ([item.error ?? ""] + problems).joined(separator: "\n")
    }
  }

  nonisolated private static func readPackage(_ url: URL) async throws -> Data {
    let scoped = url.startAccessingSecurityScopedResource()
    defer { if scoped { url.stopAccessingSecurityScopedResource() } }
    let limit = 64 * 1_024 * 1_024
    let file = try FileHandle(forReadingFrom: url)
    defer { try? file.close() }
    guard let data = try file.read(upToCount: limit + 1), data.count <= limit else {
      throw CocoaError(.fileReadTooLarge)
    }
    return data
  }

  private func importReceipt(_ result: ChatValue) throws -> String {
    let report = result["report"]
    let skills = report["skills"].items.map { row in
      ["name": row["name"].text, "slug": row["slug"].text, "state": row["state"].text, "skillId": row["skillId"].text]
    }
    let portraits: [[String: Any]] = report["portraits"].items.map { row in
      ["agentId": row["agentId"].text, "styles": row["styles"].items.map(\.text)]
    }
    let receipt: [String: Any] = [
      "key": result["template"]["key"].text, "report": ["skills": skills, "portraits": portraits] as [String: Any]
    ]
    let data = try JSONSerialization.data(withJSONObject: receipt)
    guard let text = String(data: data, encoding: .utf8) else { throw CocoaError(.fileReadCorruptFile) }
    return text
  }
}
