import NessieUI
import SwiftUI

/// What the catalogue can honestly say about an app's sign-in, and the fields it asks for.
enum AppConnectCopy {
  static let shopifyID = "15c8ce94-3c9b-42a0-9edc-258acbf35197"
  static let devT3ID = "18a49f30-470a-41df-987a-130bfaa63842"

  static func statesAuth(_ app: ChatValue) -> Bool {
    let source = app["appSource"].text
    return source != "mcp_registry" && source != "nessie_catalog"
  }

  static func publisher(_ app: ChatValue) -> String? {
    guard let vendor = app["vendor"].appsText else { return nil }
    if app["nessieApp"].text == "connector" {
      return adminText("apps.connect.providerReviewed", ["vendor": vendor])
    }
    if app["trustLevel"].text == "community" {
      return adminText("apps.connect.providerCommunity", ["vendor": vendor])
    }
    return adminText("apps.connect.providerPublished", ["vendor": vendor])
  }

  static func authExpectation(_ app: ChatValue) -> String {
    let name = app["displayName"].text
    if !statesAuth(app) {
      return adminText("apps.connect.askSignIn", ["publisher": app["vendor"].appsText ?? name])
    }
    if app.id == shopifyID { return adminText("apps.shopifyAdmin.credentials") }
    switch app["authMethod"].text {
    case "oauth2": return adminText("apps.connect.oauthSignIn", ["name": name])
    case "none": return adminText("apps.connect.noSignInNeeded")
    default: return adminText("apps.connect.needsApiKey", ["name": name])
    }
  }

  static func authType(_ app: ChatValue) -> String {
    if !statesAuth(app) { return adminText("apps.connect.checked") }
    switch app["authMethod"].text {
    case "oauth2": return adminText("apps.connect.authNeeded")
    case "none": return adminText("apps.connect.noAuth")
    default: return adminText("apps.connect.keyNeeded")
    }
  }

  static func clientInstructions(_ app: ChatValue, serviceAccount: Bool) -> String {
    if app.id == shopifyID { return adminText("apps.shopifyAdmin.credentials") }
    let name = ["app": app["displayName"].text]
    return serviceAccount
      ? adminText("apps.ownClient.serviceAccountDetail", name) : adminText("apps.ownClient.detail", name)
  }

  static func guideKey(_ slug: String) -> String? {
    switch slug {
    case "shopify-admin": return adminText("apps.shopifyAdmin.setup")
    case "odoo": return adminText("apps.odoo.setup")
    case "google-analytics": return adminText("apps.googleAnalytics.setup")
    case "stripe": return adminText("apps.stripeApi.setup")
    default: return nil
    }
  }

  static func fieldLabel(_ field: ChatValue, app: String) -> String {
    let label = adminText("apps.fields.\(field["kind"].text).label", ["app": app])
    return field["required"].yes ? label : adminText("apps.fields.optional", ["label": label])
  }

  static func fieldHelp(_ field: ChatValue, app: String) -> String {
    adminText(
      "apps.fields.\(field["kind"].text).help", ["app": app, "example": field["example"].text])
  }

  static func fieldError(_ code: String, field: ChatValue, app: String) -> String {
    switch code {
    case "required": return adminText("apps.fields.required")
    case "unreachable": return adminText("apps.fields.unreachable")
    case "different": return adminText("apps.fields.different", ["app": app])
    default:
      return adminText(
        "apps.fields.\(field["kind"].text).invalid", ["app": app, "example": field["example"].text])
    }
  }

  static func values(_ fields: [ChatValue], _ typed: [String: String]) -> [String: String] {
    var out: [String: String] = [:]
    for field in fields {
      let key = field["key"].text
      let value = (typed[key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      if !value.isEmpty { out[key] = value }
    }
    return out
  }

  static func missing(_ fields: [ChatValue], _ typed: [String: String]) -> [String: String] {
    var out: [String: String] = [:]
    for field in fields where field["required"].yes {
      let key = field["key"].text
      if (typed[key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { out[key] = "required" }
    }
    return out
  }
}

/// The fields that say where an app lives, one input each.
struct AppConnectionFields: View {
  let app: ChatValue
  let fields: [ChatValue]
  @Binding var values: [String: String]
  let errors: [String: String]

  var body: some View {
    let name = app["displayName"].text
    ForEach(fields, id: \.appsFieldKey) { field in
      let key = field["key"].text
      NessieFormField(
        AppConnectCopy.fieldLabel(field, app: name), isRequired: field["required"].yes,
        help: AppConnectCopy.fieldHelp(field, app: name),
        error: errors[key].map { AppConnectCopy.fieldError($0, field: field, app: name) }
      ) {
        NessieTextField(
          field["example"].text,
          text: Binding(get: { values[key] ?? "" }, set: { values[key] = $0 }),
          hasError: errors[key] != nil
        )
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
      }
      .nessiePageMargin()
    }
  }
}

extension ChatValue {
  fileprivate var appsFieldKey: String { self["key"].text }
}

/// The link to the written setup steps of an app that needs them.
struct AppGuideRow: View {
  let session: AdminSession
  let slug: String

  var body: some View {
    if let detail = AppConnectCopy.guideKey(slug) {
      NessieSection {
        NessieListRow(
          adminText("common.helpRail.guide"), subtitle: detail, accessory: .chevron, subtitleLines: 8
        ) {
          session.openExternal("https://nessie.works/docs/mcp#\(slug)")
        }
      }
    }
  }
}
