import SwiftUI

/// What an app setup card asks of a person that is not a button: where an OAuth app signs in, an API key beside
/// the app's own address, and a person's own OAuth client. Each secret lives only in its form, is cleared when it
/// is sent or the form leaves the screen, and goes from the masked field to the server in one request.

/// What every form of the card shares: the app's fields, what was typed, and the server's refusal of it.
private struct NativeAppFieldState {
  var values: [String: String]
  /// What the form itself found missing.
  var errors: [String: String] = [:]
  /// Fields edited since the server last refused them.
  var edited: Set<String> = []

  init(initial: [String: String]) { values = initial }

  func shown(refused: [String: String]?) -> [String: String] {
    (refused ?? [:]).filter { !edited.contains($0.key) }.merging(errors) { _, own in own }
  }
}

/// Where an OAuth app at the customer's own address signs in, asked before its sign-in opens.
struct NativeAppSignInFields: View {
  let app: String
  let fields: [ChatValue]
  @Binding var values: [String: String]
  let refused: [String: String]?
  let busy: Bool
  let submit: ([String: String]) -> Void
  @State private var state = NativeAppFieldState(initial: [:])

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      NativeConnectionFieldInputs(
        fields: fields, app: app, values: $values, errors: state.shown(refused: refused), disabled: busy,
        edited: { state.edited.insert($0); state.errors[$0] = nil })
      NativeCardButton(
        title: String(format: L("Continue to %@ sign-in"), app), prominent: true, disabled: busy
      ) {
        let checked = NativeConnectionFields.check(fields, values)
        state.errors = checked.errors
        state.edited = []
        if checked.errors.isEmpty { submit(checked.values) }
      }
    }
  }
}

/// An app's API key, with its connection fields above it.
struct NativeAppKeyForm: View {
  @EnvironmentObject private var palette: ChatPalette
  let app: String
  let fields: [ChatValue]
  let refused: [String: String]?
  let busy: Bool
  let submit: (String, [String: String]) -> Void
  @State private var state: NativeAppFieldState
  @State private var secret = ""

  init(
    app: String, fields: [ChatValue], initial: [String: String], refused: [String: String]?, busy: Bool,
    submit: @escaping (String, [String: String]) -> Void
  ) {
    self.app = app
    self.fields = fields
    self.refused = refused
    self.busy = busy
    self.submit = submit
    _state = State(initialValue: NativeAppFieldState(initial: initial))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      NativeConnectionFieldInputs(
        fields: fields, app: app,
        values: Binding(get: { state.values }, set: { state.values = $0 }),
        errors: state.shown(refused: refused), disabled: busy,
        edited: { state.edited.insert($0); state.errors[$0] = nil })
      VStack(alignment: .leading, spacing: 4) {
        SecureField(L("API key"), text: $secret).textFieldStyle(.roundedBorder).disabled(busy)
          .secretOnScreen(!secret.isEmpty)
          .autocorrectionDisabled().textInputAutocapitalization(.never)
          .onChange(of: secret) { _, _ in state.errors["secret"] = nil }
        if let error = state.errors["secret"] { Text(error).font(.caption).foregroundStyle(palette.danger) }
      }
      NativeCardButton(title: L("Save and verify key"), prominent: true, disabled: busy) {
        let checked = NativeConnectionFields.check(fields, state.values)
        var errors = checked.errors
        if secret.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { errors["secret"] = L("Required") }
        state.errors = errors
        state.edited = []
        guard errors.isEmpty else { return }
        let sent = secret
        secret = ""
        submit(sent, checked.values)
      }
    }
    .onDisappear { secret = "" }
  }
}

/// A person's own OAuth client for an app whose vendor will not register Nessie by itself: the client id and
/// secret of the app they made, with the app's connection fields above them.
struct NativeAppClientForm: View {
  @EnvironmentObject private var palette: ChatPalette
  let app: String
  let agent: String
  let fields: [ChatValue]
  let refused: [String: String]?
  let busy: Bool
  let submit: (String, String, [String: String]) -> Void
  @State private var state: NativeAppFieldState
  @State private var clientID = ""
  @State private var clientSecret = ""

  init(
    app: String, agent: String, fields: [ChatValue], initial: [String: String], refused: [String: String]?,
    busy: Bool, submit: @escaping (String, String, [String: String]) -> Void
  ) {
    self.app = app
    self.agent = agent
    self.fields = fields
    self.refused = refused
    self.busy = busy
    self.submit = submit
    _state = State(initialValue: NativeAppFieldState(initial: initial))
  }

  private func masked(_ title: String, text: Binding<String>, key: String, secure: Bool) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(title).font(.subheadline)
      Group {
        if secure { SecureField("", text: text) } else { TextField("", text: text) }
      }
      .textFieldStyle(.roundedBorder).disabled(busy)
      .autocorrectionDisabled().textInputAutocapitalization(.never)
      .onChange(of: text.wrappedValue) { _, _ in state.errors[key] = nil }
      if let error = state.errors[key] { Text(error).font(.caption).foregroundStyle(palette.danger) }
    }
    .secretOnScreen(secure && !text.wrappedValue.isEmpty)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      NativeConnectionFieldInputs(
        fields: fields, app: app,
        values: Binding(get: { state.values }, set: { state.values = $0 }),
        errors: state.shown(refused: refused), disabled: busy,
        edited: { state.edited.insert($0); state.errors[$0] = nil })
      masked(L("Client ID"), text: $clientID, key: "clientId", secure: false)
      masked(L("Client secret"), text: $clientSecret, key: "clientSecret", secure: true)
      Text(String(format: L("%@ never sees the secret and it is not kept in this chat."), agent))
        .font(.caption).foregroundStyle(palette.textMuted)
      NativeCardButton(
        title: busy ? L("Saving…") : L("Save and connect"), prominent: true, disabled: busy
      ) {
        let checked = NativeConnectionFields.check(fields, state.values)
        var errors = checked.errors
        let id = clientID.trimmingCharacters(in: .whitespacesAndNewlines)
        let secret = clientSecret.trimmingCharacters(in: .whitespacesAndNewlines)
        if id.isEmpty { errors["clientId"] = L("Required") }
        if secret.isEmpty { errors["clientSecret"] = L("Required") }
        state.errors = errors
        state.edited = []
        guard errors.isEmpty else { return }
        clientSecret = ""
        submit(id, secret, checked.values)
      }
    }
    .onDisappear { clientSecret = "" }
  }
}
