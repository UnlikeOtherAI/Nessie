import NessieUI
import SwiftUI

/// A login in the Safe is one secret of the parents' project: its value is the password, what
/// it is for is its description, and the user name, web address and note are the secret's own
/// fields (`admin/src/family/safe/safe-model.ts`). No read returns a password; Show asks for it.
struct FamilyLogin: Identifiable, Equatable {
  let secret: ChatValue
  var id: String { secret["reference"].text }
  var purpose: String {
    let said = secret["description"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    return !said.isEmpty ? said : !secret["provider"].text.isEmpty ? secret["provider"].text : secret["name"].text
  }
  var userName: String { secret["userName"].text }
  var webAddress: String { secret["webAddress"].text }
  var note: String { secret["note"].text }
  var manageable: Bool { secret["viewerMayManage"].yes }

  static func all(_ secrets: [ChatValue], project: String) -> [FamilyLogin] {
    secrets.filter {
      $0["scopeType"].text == "project" && $0["scopeId"].text == project && $0["status"].text == "active"
    }.map(FamilyLogin.init).sorted { $0.purpose.localizedCompare($1.purpose) == .orderedAscending }
  }

  /// The secret's key: `LOGIN_`, what it is for in capitals, and a random tail, so two logins
  /// for the same thing never collide. A family never sees it.
  static func secretName(_ purpose: String) -> String {
    let plain = purpose.folding(options: .diacriticInsensitive, locale: nil).uppercased()
    let stem = plain.unicodeScalars.map { scalar -> Character in
      (65...90).contains(scalar.value) || (48...57).contains(scalar.value) ? Character(scalar) : "_"
    }
    let joined = String(stem).split(separator: "_").joined(separator: "_").prefix(60)
    let letters = Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ")
    let tail = String((0..<6).map { _ in letters.randomElement() ?? "X" })
    return (["LOGIN", String(joined), tail].filter { !$0.isEmpty }).joined(separator: "_")
  }

  /// A web address as it is kept: with `https://` when none was typed. Nil when it is no address.
  static func address(_ typed: String) -> String? {
    let trimmed = typed.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.isEmpty { return "" }
    let whole = trimmed.range(of: "^[A-Za-z][A-Za-z0-9+.-]*:", options: .regularExpression) == nil
      ? "https://" + trimmed : trimmed
    guard let url = URL(string: whole), ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
      !(url.host ?? "").isEmpty
    else { return nil }
    return whole
  }

  /// The family's words for the reveal control, by the control's own names for them.
  static func revealWord(_ key: String) -> String {
    switch key {
    case "show", "hide", "copy", "copied", "hidesItself", "denied", "rateLimited", "failed":
      return familyText("safe.reveal." + key)
    case "verificationFailed": return familyText("safe.reveal.verify.failed")
    default: return familyText("safe.reveal.verify." + key)
    }
  }
}

/// The Safe's logins: each with who signs in and where, its password behind Show and Copy, and
/// for whoever may manage it Edit and Remove.
struct FamilySafeLogins: View {
  let api: ChatAPI
  let projectID: String
  let parent: Bool

  private struct Editing: Identifiable {
    let login: FamilyLogin?
    var id: String { login?.id ?? "new" }
  }

  @State private var phase: NessieLoadPhase<[FamilyLogin]> = .loading
  @State private var revision = 0
  @State private var editing: Editing?
  @State private var removing: FamilyLogin?
  @State private var refusal: String?

  var body: some View {
    NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { logins in
      NessieButton(familyText("safe.logins.add"), icon: .plus, variant: .primary) { editing = Editing(login: nil) }
        .nessiePageMargin()
      if let refusal { FamilyRefusalLine(text: refusal) }
      if logins.isEmpty {
        NessieEmptyState(familyText("safe.logins.emptyParent"), icon: .key)
      }
      ForEach(logins) { login in card(login) }
    })
    .sheet(item: $editing) { editing in
      FamilyLoginSheet(api: api, projectID: projectID, login: editing.login) { saved in
        self.editing = nil
        if saved { revision += 1 }
      }
    }
    .nessieConfirm(
      familyText("safe.logins.removeTitle", ["login": removing?.purpose ?? ""]),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
      message: familyText("safe.logins.removeBody"), confirmTitle: familyText("safe.logins.remove"),
      cancelTitle: familyText("safe.logins.keep")
    ) {
      if let login = removing { Task { await remove(login) } }
    }
    .task(id: revision) { await load() }
  }

  @ViewBuilder private func card(_ login: FamilyLogin) -> some View {
    NessieSection(login.purpose) {
      if !login.userName.isEmpty {
        NessieValueRow(familyText("safe.login.userName"), value: login.userName)
      }
      if !login.webAddress.isEmpty {
        NessieValueRow(familyText("safe.login.url"), value: login.webAddress)
      }
      if !login.note.isEmpty {
        NessieValueRow(familyText("safe.login.note"), value: login.note)
      }
      // The password's own block: clear of the rows above and the actions below.
      KeyReveal(
        api: api, reference: login.id, label: familyText("safe.login.password"), word: FamilyLogin.revealWord
      ) { true }
      .padding(.vertical, NessieSpace.s8)
      if login.manageable {
        NessieButtonRow {
          NessieButton(familyText("safe.logins.edit"), icon: .pencil, variant: .plain, size: .compact) {
            editing = Editing(login: login)
          }
          .accessibilityLabel(familyText("safe.logins.editOne", ["login": login.purpose]))
          NessieButton(
            familyText("safe.logins.remove"), icon: .trash, variant: .plain, size: .compact, destructive: true
          ) { removing = login }
          .accessibilityLabel(familyText("safe.logins.removeOne", ["login": login.purpose]))
        }
        .familyCardBlock()
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.safe.login")
  }

  @MainActor private func remove(_ login: FamilyLogin) async {
    refusal = nil
    let path = "/api/v1/workflows/secrets/" + ClientsLink.segment(login.id) + "/revoke"
    let done = (try? await api.page(path, "POST", [:])) != nil
    guard api.isActive else { return }
    if done { revision += 1 } else { refusal = familyText("safe.logins.removeFailed", ["login": login.purpose]) }
  }

  @MainActor private func load() async {
    do {
      let secrets = try await api.get("/api/v1/workflows/secrets").items
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(FamilyLogin.all(secrets, project: projectID))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("safe.logins.error"))
    }
  }
}

/// Add a login, or change one. A changed login keeps its password unless a new one is typed.
struct FamilyLoginSheet: View {
  let api: ChatAPI
  let projectID: String
  let login: FamilyLogin?
  /// Closed: true when something was saved.
  let close: (Bool) -> Void

  @State private var purpose = ""
  @State private var userName = ""
  @State private var url = ""
  @State private var password = ""
  @State private var note = ""
  @State private var errors: [String: String] = [:]
  @State private var saving = false

  var body: some View {
    NessieSheetScaffold(
      login.map { familyText("safe.login.editTitle", ["login": $0.purpose]) } ?? familyText("safe.login.addTitle"),
      confirm: NessieSheetAction(
        familyText(login == nil ? "safe.login.save" : "safe.login.saveChanges"), disabled: saving, isLoading: saving
      ) { Task { await save() } },
      onClose: { close(false) },
      content: {
        Group {
          NessieFormField(familyText("safe.login.for"), isRequired: true, error: errors["for"]) {
            NessieTextField(familyText("safe.login.forPlaceholder"), text: $purpose, hasError: errors["for"] != nil)
          }
          NessieFormField(familyText("safe.login.userName")) {
            NessieTextField("", text: $userName).autocorrectionDisabled().textInputAutocapitalization(.never)
          }
          NessieFormField(familyText("safe.login.url"), error: errors["url"]) {
            NessieTextField("", text: $url, hasError: errors["url"] != nil)
              .keyboardType(.URL)
              .autocorrectionDisabled()
              .textInputAutocapitalization(.never)
          }
          NessieFormField(
            familyText(login == nil ? "safe.login.password" : "safe.login.newPassword"), isRequired: login == nil,
            help: login == nil ? nil : familyText("safe.login.keepPassword"), error: errors["password"]
          ) {
            NessieTextField("", text: $password, isSecure: true, hasError: errors["password"] != nil)
          }
          NessieFormField(familyText("safe.login.note")) {
            NessieTextArea("", text: $note, minLines: 2, maxLines: 6)
          }
        }
        .nessiePageMargin()
        if let failure = errors["form"] { FamilyRefusalLine(text: failure) }
      })
    .privacySensitive()
    .onAppear {
      guard let login else { return }
      purpose = login.purpose
      userName = login.userName
      url = login.webAddress
      note = login.note
    }
  }

  @MainActor private func save() async {
    let forWhat = purpose.trimmingCharacters(in: .whitespacesAndNewlines)
    let address = FamilyLogin.address(url)
    var found: [String: String] = [:]
    if forWhat.isEmpty { found["for"] = familyText("safe.login.forRequired") }
    if login == nil, password.isEmpty { found["password"] = familyText("safe.login.passwordRequired") }
    if address == nil { found["url"] = familyText("safe.login.urlInvalid") }
    errors = found
    guard found.isEmpty else { return }
    saving = true
    defer { saving = false }
    func kept(_ text: String) -> Any {
      let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
      return trimmed.isEmpty ? NSNull() : trimmed
    }
    var fields: [String: Any] = [
      "description": forWhat, "userName": kept(userName), "webAddress": kept(address ?? ""), "note": kept(note)
    ]
    let secrets = "/api/v1/workflows/secrets"
    do {
      if let login {
        let path = secrets + "/" + ClientsLink.segment(login.id)
        try await api.get(path, "PATCH", fields)
        if !password.isEmpty { try await api.get(path + "/rotate", "POST", ["value": password]) }
      } else {
        fields["name"] = FamilyLogin.secretName(forWhat)
        fields["value"] = password
        fields["scopeType"] = "project"
        fields["scopeId"] = projectID
        try await api.get(secrets, "POST", fields)
      }
      password = ""
      guard api.isActive else { return }
      close(true)
    } catch {
      password = ""
      guard api.isActive else { return }
      let unready = (error as? ChatFailure)?.code == "SECRETS_NOT_CONFIGURED"
      errors = ["form": familyText(unready ? "safe.login.notConfigured" : "safe.login.failed")]
    }
  }
}
