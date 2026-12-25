import NessieUI
import SwiftUI

/// Keep credentials inside this sheet. Never add them to an Admin draft or a bridge action.
struct AdminBrowserSetup: View {
  let api: ChatAPI
  let item: AdminSnapshot.Item
  @Binding var busy: Bool
  let completed: () -> Void
  @State private var key = ""
  @State private var project: String?
  @State private var attempted = false
  @State private var failed = false

  private var projectID: String { project ?? item.project ?? "" }
  private var missingKey: Bool { key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
  private var missingProject: Bool { projectID.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  var body: some View {
    NessieFormField(
      item.label ?? "", isRequired: true,
      error: attempted && missingKey ? item.requiredMessage : nil
    ) {
      NessieTextField(item.placeholder ?? "", text: $key, isSecure: true, hasError: attempted && missingKey)
        .secretOnScreen(!key.isEmpty)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
    }.disabled(busy).nessiePageMargin()
    NessieFormField(
      item.projectLabel ?? "", isRequired: true, help: item.detail,
      error: attempted && missingProject ? item.requiredMessage : nil
    ) {
      NessieTextField(
        "", text: Binding(get: { projectID }, set: { project = $0 }), hasError: attempted && missingProject
      ).textInputAutocapitalization(.never).autocorrectionDisabled()
    }.disabled(busy).nessiePageMargin()
    if failed {
      NessieNotice(item.error ?? "", tone: .danger).nessiePageMargin()
    }
    NessieButton((busy ? item.progress : item.submit) ?? "", fullWidth: true) {
      attempted = true
      failed = false
      if !missingKey && !missingProject { busy = true }
    }.disabled(busy).nessiePageMargin()
      .task(id: busy) {
        if busy { await save() }
      }
  }

  @MainActor private func save() async {
    defer { busy = false }
    guard api.isActive, api.isAdminPage, api.path == "/admin/advanced/browsers",
      api.adminScreen?.screen.sheet?.items.contains(where: { $0.kind == .browserSetup && $0.id == item.id }) == true
    else { return }
    do {
      try Task.checkCancellation()
      try await api.get("/api/v1/executors/browser-cloud/connections", "POST", [
        "apiKey": key.trimmingCharacters(in: .whitespacesAndNewlines),
        "projectId": projectID.trimmingCharacters(in: .whitespacesAndNewlines),
        "scope": "platform"
      ])
      key = ""
      if api.isActive && !Task.isCancelled { completed() }
    } catch {
      if !Task.isCancelled { failed = true }
    }
  }
}
