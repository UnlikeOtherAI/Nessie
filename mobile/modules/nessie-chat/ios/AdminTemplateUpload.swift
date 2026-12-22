import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// The file stays on the device. Only the template key and the import report go to the route controller.
struct AdminTemplateUpload: View {
  let api: ChatAPI
  let item: AdminSnapshot.Item
  @Binding var busy: Bool
  let completed: (String) -> Void
  @State private var selected: AdminFileSelection?
  @State private var failure: String?

  var body: some View {
    AdminFilePicker(item: item, types: [.zip], busy: busy, selected: $selected, error: failure) {
      failure = item.error
    }.onChange(of: selected) { _, newValue in
      if newValue != nil { failure = nil }
    }
    NessieButton((busy ? item.progress : item.submit) ?? "", fullWidth: true) { busy = true }
      .disabled(busy || selected == nil || failure != nil)
      .nessiePageMargin()
      .task(id: busy) {
        if busy, let selected { await upload(selected.url) }
      }
  }

  @MainActor private func upload(_ url: URL) async {
    defer { busy = false }
    do {
      let data = try await AdminFilePicker.read(url, limit: 64 * 1_024 * 1_024)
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
