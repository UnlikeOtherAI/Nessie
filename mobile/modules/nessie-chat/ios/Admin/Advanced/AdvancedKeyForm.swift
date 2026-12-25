import NessieUI
import SwiftUI

/// Saves a new key, or the details and the value of one that exists. The value stays in this view only.
struct AdvancedKeyForm: View {
  let session: AdminSession
  let projects: [ChatValue]
  var key: AdvancedKey?
  let saved: () -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var name: String
  @State private var description: String
  @State private var userName: String
  @State private var address: String
  @State private var note: String
  @State private var value = ""
  @State private var scope = "personal"
  @State private var project = ""
  @State private var locked = false
  @State private var tried = false
  @State private var nameTaken = false

  init(session: AdminSession, projects: [ChatValue], key: AdvancedKey? = nil, saved: @escaping () -> Void) {
    self.session = session
    self.projects = projects
    self.key = key
    self.saved = saved
    _name = State(initialValue: key?.name ?? "")
    _description = State(initialValue: key?.raw["description"].text ?? "")
    _userName = State(initialValue: key?.raw["userName"].text ?? "")
    _address = State(initialValue: key?.raw["webAddress"].text ?? "")
    _note = State(initialValue: key?.raw["note"].text ?? "")
  }

  private var scopes: [String] {
    guard session.viewer.isOwnerOrAdmin else { return ["personal"] }
    return ["personal", "project", "team", "organization"]
      .filter { $0 != "team" || !session.viewer.teamID.isEmpty }
  }

  private var normalName: String { name.advancedTrimmed.uppercased() }

  private var webAddress: String {
    let typed = address.advancedTrimmed
    if typed.isEmpty || typed.range(of: "^[A-Za-z][A-Za-z0-9+.-]*:", options: .regularExpression) != nil {
      return typed
    }
    return "https://" + typed
  }

  private var nameError: String? {
    if nameTaken { return adminText("settings.secrets.nameTaken") }
    guard tried else { return nil }
    if normalName.isEmpty { return adminText("settings.secrets.keyRequired") }
    return normalName.range(of: "^[A-Z][A-Z0-9_]*$", options: .regularExpression) == nil
      ? adminText("settings.secrets.keyInvalid") : nil
  }

  private var valueError: String? {
    tried && key == nil && value.isEmpty ? adminText("settings.secrets.valueRequired") : nil
  }

  private var addressError: String? {
    guard tried, !webAddress.isEmpty else { return nil }
    let url = URL(string: webAddress)
    let web = ["http", "https"].contains(url?.scheme?.lowercased() ?? "") && url?.host?.isEmpty == false
    return web ? nil : adminText("settings.secrets.webAddressInvalid")
  }

  private var projectError: String? {
    tried && key == nil && scope == "project" && project.isEmpty
      ? adminText("settings.secrets.projectRequired") : nil
  }

  var body: some View {
    AdvancedNotice(
      key == nil ? adminText("settings.secrets.createDescription") : adminText("settings.secrets.editDescription"))
    AdvancedInput(
      label: adminText("settings.secrets.secretKey"), text: $name,
      placeholder: adminText("settings.secrets.keyPlaceholder"), required: true,
      help: adminText("settings.secrets.keyHelp"), error: nameError, code: true
    )
    .onChange(of: name) { nameTaken = false }
    .onDisappear { value = "" }
    if key != nil {
      AdvancedInput(label: adminText("settings.secrets.description"), text: limited($description, 1_000))
    }
    AdvancedInput(
      label: key == nil ? adminText("settings.secrets.value") : adminText("settings.secrets.newValue"),
      text: $value, required: key == nil,
      help: key == nil ? nil : adminText("settings.secrets.newValueHelp"), error: valueError, secure: true)
    AdvancedInput(
      label: adminText("settings.secrets.userName"), text: limited($userName, 200), code: true)
    AdvancedInput(
      label: adminText("settings.secrets.webAddress"), text: limited($address, 2_048), error: addressError,
      code: true)
    AdvancedLongInput(label: adminText("settings.secrets.note"), text: limited($note, 1_000))
    if key == nil { audience }
    AdvancedOutcome(actions: actions)
    AdvancedButton(
      actions.busy != nil ? adminText("settings.common.saving")
        : key == nil ? adminText("settings.secrets.saveSecurely") : adminText("settings.secrets.saveChanges"),
      variant: .primary, loading: actions.busy != nil, action: save)
  }

  private func limited(_ text: Binding<String>, _ most: Int) -> Binding<String> {
    Binding(get: { text.wrappedValue }, set: { text.wrappedValue = String($0.prefix(most)) })
  }

  @ViewBuilder private var audience: some View {
    if scopes.count > 1 {
      AdvancedChoice(
        label: adminText("settings.secrets.availableTo"), selection: $scope,
        options: scopes.map { NessieOption($0, adminText("settings.secrets.audience." + $0)) })
    } else {
      AdvancedNotice(adminText("settings.secrets.withheldScope", [
        "scopes": ["project", "team", "organization"].map(AdvancedKey.scopeName).joined(separator: ", ")
      ]))
    }
    if scope == "project" {
      AdvancedField(adminText("settings.secrets.project"), required: true, error: projectError) {
        NessieSelect(
          adminText("settings.secrets.chooseProject"), selection: $project,
          options: projects.map { NessieOption($0.id, $0["name"].text) })
      }
    }
    if scope != "personal" {
      NessieSection {
        NessieSwitchRow(
          adminText("settings.secrets.lockLabel"), detail: adminText("settings.secrets.lockCopy"), isOn: $locked)
      }
    }
  }

  private func save() {
    tried = true
    guard nameError == nil, valueError == nil, addressError == nil, projectError == nil else { return }
    if let key { update(key) } else { create() }
  }

  private func create() {
    var body: [String: Any] = ["name": normalName, "scopeType": scope, "value": value]
    switch scope {
    case "project": body["scopeId"] = project
    case "team": body["scopeId"] = session.viewer.teamID
    case "organization": body["scopeId"] = session.viewer.organizationID
    default: break
    }
    if locked, scope != "personal" { body["locked"] = true }
    if let filled = userName.advancedTrimmed.advancedFilled { body["userName"] = filled }
    if let filled = webAddress.advancedFilled { body["webAddress"] = filled }
    if let filled = note.advancedTrimmed.advancedFilled { body["note"] = filled }
    let sent = body
    actions.run("save", saying: adminText("settings.secrets.saveFailed")) {
      try await session.post("/api/v1/workflows/secrets", sent)
      value = ""
      saved()
    }
  }

  private func update(_ key: AdvancedKey) {
    let path = "/api/v1/workflows/secrets/" + advancedSegment(key.id)
    let details: [String: Any] = [
      "description": advancedOrNull(description.advancedTrimmed.advancedFilled), "name": normalName,
      "note": advancedOrNull(note.advancedTrimmed.advancedFilled),
      "userName": advancedOrNull(userName.advancedTrimmed.advancedFilled),
      "webAddress": advancedOrNull(webAddress.advancedFilled)
    ]
    let next = value
    actions.run("save", saying: adminText("settings.secrets.updateFailed"), recover: { error in
      value = ""
      guard (error as? ChatFailure)?.code == "SECRET_NAME_TAKEN" else { return nil }
      nameTaken = true
      return adminText("settings.secrets.nameTaken")
    }, work: {
      try await session.patch(path, details)
      if !next.isEmpty { try await session.post(path + "/rotate", ["value": next]) }
      value = ""
      saved()
    })
  }
}
