import SwiftUI
import UIKit

/// An app's connection fields (`ConnectionField`): what a person gives besides the credential when the app lives
/// at their own address, a Freshdesk subdomain or an Odoo server. The server validates and normalises every value
/// again before building an address from it; here only a missing required value is caught before sending, and the
/// server's refusal is shown beside the field it names, in the words the web card uses.
enum NativeConnectionFields {
  static func label(_ field: ChatValue, app: String) -> String {
    let label = NativeConnectionFieldCopy.label(kind: field["kind"].text, app: app)
    return field["required"].yes ? label : String(format: L("%@ (optional)"), label)
  }

  static func help(_ field: ChatValue, app: String) -> String {
    NativeConnectionFieldCopy.help(kind: field["kind"].text, app: app, example: field["example"].text)
  }

  /// What was typed for each declared field, trimmed, with a missing required value named.
  static func check(_ fields: [ChatValue], _ typed: [String: String])
    -> (values: [String: String], errors: [String: String])
  {
    var values: [String: String] = [:]
    var errors: [String: String] = [:]
    for field in fields {
      let key = field["key"].text
      let text = (typed[key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if !text.isEmpty {
        values[key] = text
      } else if field["required"].yes {
        errors[key] = L("Enter this to connect.")
      }
    }
    return (values, errors)
  }

  private static func message(_ code: String, field: ChatValue?, app: String) -> String {
    switch code {
    case "required": return L("Enter this to connect.")
    case "unreachable": return L("Nessie cannot reach this address. Check it and try again.")
    case "different":
      return String(
        format: L(
          "%@ is already connected here at a different address. Enter that address, or remove the other connection in Apps first."),
        app)
    case "invalid":
      guard let field else { return L("Nessie does not recognize this detail.") }
      return NativeConnectionFieldCopy.invalid(
        kind: field["kind"].text, app: app, example: field["example"].text)
    default: return L("Nessie does not recognize this detail.")
    }
  }

  /// The server's refusal of the fields, by field; `nil` when the error is about something else.
  static func refusals(_ error: Error, fields: [ChatValue], app: String) -> [String: String]? {
    guard let failure = error as? ChatFailure, failure.code == "CONNECTION_FIELDS_INVALID" else { return nil }
    var shown: [String: String] = [:]
    var saidDifferent = false
    for issue in failure.details["connectionFields"].items {
      let key = issue["key"].text
      guard let field = fields.first(where: { $0["key"].text == key }) else { continue }
      // An address another connection already holds is one fact about every field: said once, under the first.
      if issue["code"].text == "different" {
        if saidDifferent { continue }
        saidDifferent = true
      }
      shown[key] = message(issue["code"].text, field: field, app: app)
    }
    return shown.isEmpty ? nil : shown
  }
}

/// The inputs for an app's connection fields.
struct NativeConnectionFieldInputs: View {
  @EnvironmentObject private var palette: ChatPalette
  let fields: [ChatValue]
  let app: String
  @Binding var values: [String: String]
  let errors: [String: String]
  let disabled: Bool
  /// A field the person edits no longer shows the server's refusal of what it held.
  let edited: (String) -> Void

  var body: some View {
    ForEach(Array(fields.enumerated()), id: \.offset) { _, field in
      let key = field["key"].text
      let kind = field["kind"].text
      VStack(alignment: .leading, spacing: 4) {
        Text(NativeConnectionFields.label(field, app: app)).font(.subheadline)
        TextField(
          "", text: Binding(get: { values[key] ?? "" }, set: { values[key] = $0; edited(key) }),
          prompt: Text(field["example"].text)
        )
        .keyboardType(kind == "server_url" ? .URL : kind == "account_email" ? .emailAddress : .default)
        .textContentType(kind == "account_email" ? .emailAddress : nil)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
        .textFieldStyle(.roundedBorder).disabled(disabled)
        Text(NativeConnectionFields.help(field, app: app)).font(.caption).foregroundStyle(palette.textMuted)
        if let error = errors[key] { Text(error).font(.caption).foregroundStyle(palette.danger) }
      }
    }
  }
}

/// The address a person registers in their own app, with a way to copy it.
struct NativeRedirectURI: View {
  @EnvironmentObject private var palette: ChatPalette
  let value: String
  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(L("Redirect URI")).font(.caption.weight(.semibold))
      Text(value).font(.caption.monospaced()).textSelection(.enabled)
      NativeCardButton(title: L("Copy")) { UIPasteboard.general.string = value }
    }
  }
}
