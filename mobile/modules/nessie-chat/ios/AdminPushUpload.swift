import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// The operating system grants access to one file. Send it only to the selected push provider's settings route.
struct AdminPushUpload: View {
  let api: ChatAPI
  let item: AdminSnapshot.Item
  @Binding var busy: Bool
  let completed: () -> Void

  @State private var selected: AdminFileSelection?
  @State private var keyID = ""
  @State private var teamID = ""
  @State private var topic = ""
  @State private var environment = "production"
  @State private var attempted = false
  @State private var failed = false

  private var apple: Bool { item.id == "apns" }
  private var missingTeam: Bool { trimmed(teamID).isEmpty }
  private var missingTopic: Bool { trimmed(topic).isEmpty }

  private func word(_ name: String) -> String { item.words?[name] ?? "" }
  private func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    AdminFilePicker(
      item: item, types: apple ? [.data] : [.json], busy: busy, selected: $selected,
      error: attempted && selected == nil ? word("file") : nil,
      onFailure: { failed = true }
    ).onChange(of: selected) { _, selection in
      guard let file = selection?.url else { return }
      failed = false
      if apple, let match = file.lastPathComponent.wholeMatch(of: #/AuthKey_([A-Za-z0-9]+)\.p8/#) {
        keyID = String(match.1)
      }
    }
    if apple { appleFields }
    if failed { NessieNotice(item.error ?? "", tone: .danger).nessiePageMargin() }
    NessieButton((busy ? item.progress : item.submit) ?? "", fullWidth: true) {
      attempted = true
      failed = false
      if selected != nil && (!apple || (!missingTeam && !missingTopic)) { busy = true }
    }.disabled(busy).nessiePageMargin()
      .task(id: busy) {
        if busy, let selected { await upload(selected.url) }
      }
  }

  @ViewBuilder private var appleFields: some View {
    NessieFormField(word("keyId")) {
      NessieTextField("ABC123DEFG", text: $keyID).autocorrectionDisabled()
    }.disabled(busy).nessiePageMargin()
    NessieFormField(
      word("teamId"), isRequired: true, error: attempted && missingTeam ? word("teamRequired") : nil
    ) {
      NessieTextField("TEAM123456", text: $teamID, hasError: attempted && missingTeam).autocorrectionDisabled()
    }.disabled(busy).nessiePageMargin()
    NessieFormField(
      word("topic"), isRequired: true, error: attempted && missingTopic ? word("topicRequired") : nil
    ) {
      NessieTextField("com.example.app", text: $topic, hasError: attempted && missingTopic)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
    }.disabled(busy).nessiePageMargin()
    NessieFormField(word("environment")) {
      NessieSelect(
        word("environment"), selection: $environment,
        options: ["production", "sandbox"].map { NessieOption($0, word($0)) })
    }.disabled(busy).nessiePageMargin()
  }

  @MainActor private func upload(_ file: URL) async {
    defer { busy = false }
    do {
      guard ["apns", "fcm"].contains(item.id), file.pathExtension.lowercased() == (apple ? "p8" : "json")
      else { throw CocoaError(.fileReadUnsupportedScheme) }
      var fields = [String: String]()
      if apple {
        fields = ["teamId": trimmed(teamID), "topic": trimmed(topic), "environment": environment]
        if !trimmed(keyID).isEmpty { fields["keyId"] = trimmed(keyID) }
      }
      let data = try await AdminFilePicker.read(file, limit: 1_024 * 1_024)
      try Task.checkCancellation()
      guard api.isActive, api.isAdminPage, api.path == "/admin/advanced/push",
        api.adminScreen?.screen.sheet?.items.contains(where: { $0.id == item.id && $0.kind == .pushUpload }) == true
      else { return }
      let result = try await api.upload(
        data, name: file.lastPathComponent, mime: apple ? "application/octet-stream" : "application/json",
        path: "/api/v1/billing-platform/platform/push/" + item.id, method: "PUT", fields: fields)
      guard result["ok"].yes else { failed = true; return }
      if api.isActive && !Task.isCancelled { completed() }
    } catch {
      if !Task.isCancelled { failed = true }
    }
  }
}
