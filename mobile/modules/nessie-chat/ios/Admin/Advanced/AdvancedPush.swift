import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// The credentials this installation sends phone notifications with. A stored key is never shown again.
struct AdvancedPushScreen: View {
  static let path = "/api/v1/billing-platform/platform/push/"

  let session: AdminSession
  @StateObject private var actions = AdvancedActions()

  var body: some View {
    AdminScreen(
      title: adminText("settings.push.title"), path: session.route.path,
      onRefresh: { await actions.refresh() }
    ) {
      AdvancedRead(
        key: "push", version: actions.version, failure: adminText("common.forms.actionFailed"),
        load: { try await session.get(Self.path + "status") },
        content: { status in
          ForEach(["apns", "fcm"], id: \.self) { provider in
            AdvancedPushProvider(session: session, provider: provider, credential: status[provider]) {
              actions.refresh()
            }
          }
        })
    }
  }
}

private struct AdvancedPushProvider: View {
  let session: AdminSession
  let provider: String
  let credential: ChatValue
  let changed: () -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var editing = false
  @State private var removing = false

  private var apple: Bool { provider == "apns" }
  private var configured: Bool { credential["configured"].yes }
  private var name: String { apple ? adminText("settings.push.apple") : adminText("settings.push.google") }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection(name) {
        NessieListRow(
          apple ? adminText("settings.push.signingKey") : adminText("settings.push.serviceAccount"),
          accessory: configured ? .pill(adminText("settings.push.configured"), tone: .success) : .chevron
        ) {
          actions.notice = nil
          editing = true
        }
        if configured { details }
      }
      AdvancedOutcome(actions: actions)
      if configured {
        AdvancedButton(
          apple ? adminText("settings.push.sendTest") : adminText("settings.push.validate"),
          loading: actions.busy == "test", disabled: actions.busy != nil, action: test)
        AdvancedButton(
          adminText("settings.common.remove"), destructive: true, loading: actions.busy == "remove",
          disabled: actions.busy != nil
        ) { removing = true }
      }
    }
    .nessieSheet(name, isPresented: $editing, size: .large) {
      AdvancedPushUpload(session: session, provider: provider) {
        editing = false
        actions.error = nil
        actions.notice = adminText("settings.push.feedback.saved")
        changed()
      }
    }
    .nessieConfirm(
      apple ? adminText("settings.push.removeApnsTitle") : adminText("settings.push.removeFcmTitle"),
      isPresented: $removing,
      message: apple ? adminText("settings.push.removeApnsBody") : adminText("settings.push.removeFcmBody"),
      confirmTitle: adminText("settings.common.remove"), cancelTitle: adminText("settings.common.cancel"),
      onConfirm: remove)
  }

  @ViewBuilder private var details: some View {
    if apple {
      NessieValueRow(adminText("settings.push.keyId"), value: credential["keyId"].text, isMonospaced: true)
      NessieValueRow(adminText("settings.push.teamId"), value: credential["teamId"].text, isMonospaced: true)
      NessieValueRow(adminText("settings.push.topic"), value: credential["topic"].text, isMonospaced: true)
      NessieValueRow(
        adminText("settings.push.environment"),
        value: credential["environment"].text == "sandbox"
          ? adminText("settings.push.environments.sandbox") : adminText("settings.push.environments.production"))
    } else {
      NessieValueRow(
        adminText("settings.push.projectId"), value: credential["projectId"].text, isMonospaced: true)
      NessieValueRow(
        adminText("settings.push.clientEmail"), value: credential["clientEmail"].text, isMonospaced: true)
    }
    NessieValueRow(
      adminText("settings.push.updated"), value: AdvancedCopy.dateTime(credential["updatedAt"].text))
  }

  private func test() {
    let body = ["provider": provider, "locale": chatLocale().identifier(.bcp47)]
    actions.run("test", saying: adminText("settings.push.feedback.testFailed"), exactly: true) {
      let answer = try await session.post(AdvancedPushScreen.path + "test", body)
      guard answer["ok"].yes else { throw ChatFailure(message: "") }
      actions.notice = adminText("settings.push.feedback.tested")
    }
  }

  private func remove() {
    actions.run("remove", saying: adminText("settings.push.feedback.removeFailed"), exactly: true) {
      let answer = try await session.delete(AdvancedPushScreen.path + provider)
      guard answer["ok"].yes else { throw ChatFailure(message: "") }
      actions.notice = adminText("settings.push.feedback.removed")
      changed()
    }
  }
}

/// Sends the chosen credential file to the provider's own settings route and keeps nothing of it.
private struct AdvancedPushUpload: View {
  let session: AdminSession
  let provider: String
  let saved: () -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var file: URL?
  @State private var keyID = ""
  @State private var teamID = ""
  @State private var topic = ""
  @State private var environment = "production"
  @State private var tried = false

  private var apple: Bool { provider == "apns" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedFilePick(
        label: apple ? adminText("settings.push.signingKey") : adminText("settings.push.serviceAccount"),
        types: apple ? [.data] : [.json], file: file, required: true,
        error: tried && file == nil ? adminText("settings.push.fileRequired") : nil,
        disabled: actions.busy != nil, picked: pick)
      if apple { appleFields.disabled(actions.busy != nil) }
      AdvancedOutcome(actions: actions)
      AdvancedButton(
        actions.busy == nil ? adminText("settings.push.save") : adminText("settings.common.saving"),
        variant: .primary, loading: actions.busy != nil, action: save)
    }
  }

  private var appleFields: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedInput(
        label: adminText("settings.push.keyId"), text: $keyID, placeholder: "ABC123DEFG", code: true)
      AdvancedInput(
        label: adminText("settings.push.teamId"), text: $teamID, placeholder: "TEAM123456", required: true,
        error: tried && teamID.advancedTrimmed.isEmpty ? adminText("settings.push.teamIdRequired") : nil,
        code: true)
      AdvancedInput(
        label: adminText("settings.push.bundleId"), text: $topic, placeholder: "com.example.app", required: true,
        error: tried && topic.advancedTrimmed.isEmpty ? adminText("settings.push.bundleIdRequired") : nil,
        code: true)
      AdvancedChoice(
        label: adminText("settings.push.environment"), selection: $environment,
        options: [
          NessieOption("production", adminText("settings.push.environments.production")),
          NessieOption("sandbox", adminText("settings.push.environments.sandbox"))
        ])
    }
  }

  private func pick(_ url: URL?) {
    file = url
    // Apple names the file after the key it holds.
    if apple, let match = url?.lastPathComponent.wholeMatch(of: #/AuthKey_([A-Za-z0-9]+)\.p8/#) {
      keyID = String(match.1)
    }
  }

  private func save() {
    tried = true
    guard let file else { return }
    var fields = [String: String]()
    if apple {
      guard !teamID.advancedTrimmed.isEmpty, !topic.advancedTrimmed.isEmpty else { return }
      fields = ["teamId": teamID.advancedTrimmed, "topic": topic.advancedTrimmed, "environment": environment]
      if !keyID.advancedTrimmed.isEmpty { fields["keyId"] = keyID.advancedTrimmed }
    }
    let kind = apple ? "p8" : "json"
    actions.run("save", saying: adminText("settings.push.feedback.saveFailed"), exactly: true) {
      guard file.pathExtension.lowercased() == kind else { throw CocoaError(.fileReadUnsupportedScheme) }
      let data = try await AdminFilePicker.read(file, limit: 1_024 * 1_024)
      let answer = try await session.api.upload(
        data, name: file.lastPathComponent, mime: apple ? "application/octet-stream" : "application/json",
        path: AdvancedPushScreen.path + provider, method: "PUT", fields: fields)
      guard answer["ok"].yes else { throw ChatFailure(message: "") }
      saved()
    }
  }
}
