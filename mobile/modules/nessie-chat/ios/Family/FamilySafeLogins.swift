import NessieUI
import SwiftUI

/// The Safe's logins, each with its password behind Show and Copy.
struct FamilySafeLogins: View {
  @ObservedObject var store: FamilySafeStore
  let projectID: String
  let changed: () -> Void
  let say: (String) -> Void

  private struct Editing: Identifiable {
    let login: FamilySafeLogin?
    var id: String { login?.reference ?? "" }
  }

  @Environment(\.openURL) private var openURL
  @State private var editing: Editing?
  @State private var removing: FamilySafeLogin?

  var body: some View {
    NessieLoadState(store.logins, retry: changed, content: { logins in
      NessieButton(familyHouseText("safe.logins.add"), icon: .plus, variant: .primary, fullWidth: true) {
        editing = Editing(login: nil)
      }
      .nessiePageMargin()
      if logins.isEmpty {
        NessieEmptyState(familyHouseText("safe.logins.emptyParent"), icon: .lock)
      }
      ForEach(logins) { login in row(login) }
    })
    .sheet(item: $editing) { target in
      FamilySafeLoginSheet(
        api: store.api, projectID: projectID, login: target.login,
        close: { editing = nil }, saved: {
          editing = nil
          changed()
        })
    }
    .nessieConfirm(
      familyHouseText("safe.logins.removeTitle", ["login": removing?.purpose ?? ""]),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      message: familyHouseText("safe.logins.removeBody"),
      confirmTitle: familyHouseText("safe.logins.remove"), cancelTitle: familyHouseText("safe.logins.keep")
    ) {
      if let login = removing { Task { await remove(login) } }
    }
  }

  @ViewBuilder private func row(_ login: FamilySafeLogin) -> some View {
    NessieSection(login.purpose) {
      if !login.userName.isEmpty {
        NessieValueRow(familyHouseText("safe.login.userName"), value: login.userName)
      }
      if !login.webAddress.isEmpty {
        NessieValueRow(familyHouseText("safe.login.url"), value: login.webAddress)
        if let link = FamilySafeLogin.link(login.webAddress) {
          NessieLink(familyHouseText("safe.documents.open"), icon: .externalLink) { openURL(link) }
            .nessiePageMargin()
        }
      }
      if login.mayManage {
        FamilySafeReveal(api: store.api, reference: login.reference, purpose: login.purpose)
      } else {
        NessieValueRow(familyHouseText("safe.login.password"), value: "••••••••")
          .accessibilityLabel(familyHouseText("safe.logins.hidden"))
      }
      if !login.note.isEmpty {
        NessieValueRow(familyHouseText("safe.login.note"), value: login.note)
      }
      if login.mayManage {
        NessieButtonRow {
          NessieButton(familyHouseText("safe.logins.edit"), size: .compact) { editing = Editing(login: login) }
            .accessibilityLabel(familyHouseText("safe.logins.editOne", ["login": login.purpose]))
          NessieButton(familyHouseText("safe.logins.remove"), size: .compact, destructive: true) {
            removing = login
          }
          .accessibilityLabel(familyHouseText("safe.logins.removeOne", ["login": login.purpose]))
        }
        .nessiePageMargin()
      }
    }
  }

  @MainActor private func remove(_ login: FamilySafeLogin) async {
    removing = nil
    do {
      let path = "/api/v1/workflows/secrets/" + ClientsLink.segment(login.reference) + "/revoke"
      try await store.api.get(path, "POST", [:])
      guard store.api.isActive else { return }
      changed()
    } catch {
      guard store.api.isActive else { return }
      say(familyHouseText("safe.logins.removeFailed", ["login": login.purpose]))
    }
  }
}

/// Add a login, or change one. An empty password on a change keeps the password it has.
struct FamilySafeLoginSheet: View {
  let api: ChatAPI
  let projectID: String
  let login: FamilySafeLogin?
  let close: () -> Void
  let saved: () -> Void

  @State private var purpose: String
  @State private var userName: String
  @State private var address: String
  @State private var note: String
  @State private var password = ""
  @State private var saving = false
  @State private var purposeError: String?
  @State private var passwordError: String?
  @State private var addressError: String?
  @State private var problem: String?

  init(
    api: ChatAPI, projectID: String, login: FamilySafeLogin?, close: @escaping () -> Void,
    saved: @escaping () -> Void
  ) {
    self.api = api
    self.projectID = projectID
    self.login = login
    self.close = close
    self.saved = saved
    _purpose = State(initialValue: login?.purpose ?? "")
    _userName = State(initialValue: login?.userName ?? "")
    _address = State(initialValue: login?.webAddress ?? "")
    _note = State(initialValue: login?.note ?? "")
  }

  var body: some View {
    NessieSheetScaffold(
      login.map { familyHouseText("safe.login.editTitle", ["login": $0.purpose]) }
        ?? familyHouseText("safe.login.addTitle"),
      confirm: NessieSheetAction(
        familyHouseText(login == nil ? "safe.login.save" : "safe.login.saveChanges"),
        disabled: saving, isLoading: saving
      ) { Task { await save() } },
      onClose: close
    ) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if let problem { NessieNotice(problem, tone: .danger) }
        NessieFormField(familyHouseText("safe.login.for"), isRequired: true, error: purposeError) {
          NessieTextField(familyHouseText("safe.login.forPlaceholder"), text: $purpose)
        }
        NessieFormField(familyHouseText("safe.login.userName")) {
          NessieTextField("", text: $userName)
            .autocorrectionDisabled().textInputAutocapitalization(.never)
        }
        NessieFormField(familyHouseText("safe.login.url"), error: addressError) {
          NessieTextField("example.com", text: $address)
            .autocorrectionDisabled().textInputAutocapitalization(.never).keyboardType(.URL)
        }
        NessieFormField(
          familyHouseText(login == nil ? "safe.login.password" : "safe.login.newPassword"),
          isRequired: login == nil,
          help: login == nil ? nil : familyHouseText("safe.login.keepPassword"), error: passwordError
        ) {
          NessieTextField("", text: $password, isSecure: true)
            .autocorrectionDisabled().textInputAutocapitalization(.never)
            .textContentType(.newPassword)
        }
        NessieFormField(familyHouseText("safe.login.note")) {
          NessieTextArea("", text: $note)
        }
      }
      .nessiePageMargin()
    }
    .interactiveDismissDisabled(saving)
    .onDisappear { password = "" }
  }

  private func optional(_ text: String, _ limit: Int) -> Any {
    let trimmed = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(limit))
    return trimmed.isEmpty ? NSNull() : trimmed
  }

  @MainActor private func save() async {
    let name = String(purpose.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
    let normalized = FamilySafeLogin.normalized(address)
    purposeError = name.isEmpty ? familyHouseText("safe.login.forRequired") : nil
    passwordError = login == nil && password.isEmpty ? familyHouseText("safe.login.passwordRequired") : nil
    addressError = !normalized.isEmpty && FamilySafeLogin.link(normalized) == nil
      ? familyHouseText("safe.login.urlInvalid") : nil
    problem = nil
    guard purposeError == nil, passwordError == nil, addressError == nil, !saving else { return }
    saving = true
    defer { saving = false }
    var body: [String: Any] = [
      "description": name, "userName": optional(userName, 200), "webAddress": optional(normalized, 2_048),
      "note": optional(note, 1_000)
    ]
    do {
      if let login {
        let path = "/api/v1/workflows/secrets/" + ClientsLink.segment(login.reference)
        try await api.get(path, "PATCH", body)
        if !password.isEmpty { try await api.get(path + "/rotate", "POST", ["value": password]) }
      } else {
        body["name"] = FamilySafeLogin.secretName(name)
        body["scopeType"] = "project"
        body["scopeId"] = projectID
        body["value"] = password
        try await api.get("/api/v1/workflows/secrets", "POST", body)
      }
      guard api.isActive else { return }
      password = ""
      saved()
    } catch {
      guard api.isActive else { return }
      password = ""
      let code = (error as? ChatFailure)?.code
      problem = familyHouseText(
        code == "SECRETS_NOT_CONFIGURED" ? "safe.login.notConfigured" : "safe.login.failed")
    }
  }
}
