import Foundation

/// Wording of the Connections catalogue, with the same `{{name}}` placeholders the web strings use.
func connectionsText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "Connections")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

/// One permission in a provider's capability catalog, as the picker shows it. The words
/// come from the Connections catalogue, translated from the web's settings-connections copy.
struct ConnectionCapability: Identifiable, Hashable {
  let id: String
  /// "googleCapability" or "microsoftCapability": the wording group in the Connections catalogue.
  let group: String
  /// Microsoft 365 can reserve a permission for a tenant administrator; grant-all skips it.
  let adminConsent: Bool
  var label: String { connectionsText(group + "." + id + ".label") }
  var detail: String { connectionsText(group + "." + id + ".description") }
}

/// Google and Microsoft consent, permission by permission, through the provider's own
/// sign-in in the system browser with a return link only this app can answer.
/// Mirrors the web's CapabilityPicker and the shared native consent-return contract.
enum ClientsConnections {
  /// The catalog order is the web picker order.
  static let google: [ConnectionCapability] = [
    "gmail.read", "gmail.compose", "gmail.send", "gmail.modify", "calendar.read", "calendar.freebusy",
    "calendar.write", "meet.create", "contacts.read", "drive.read", "docs.read", "docs.write",
    "sheets.read", "sheets.write", "slides.read",
  ].map { ConnectionCapability(id: $0, group: "googleCapability", adminConsent: false) }

  static let microsoft: [ConnectionCapability] = [
    "mail.read", "mail.write", "mail.send", "calendar.read", "calendar.write", "teams.teams.read",
    "teams.channels.read", "teams.channels.send", "teams.chats.read", "teams.chats.send",
    "teams.meetings.create", "onedrive.read", "sharepoint.read", "excel.write",
  ].map { ConnectionCapability(id: $0, group: "microsoftCapability", adminConsent: false) }

  static func catalog(_ provider: String) -> [ConnectionCapability] {
    provider == "google" ? google : provider == "microsoft" ? microsoft : []
  }

  /// What one person can grant alone; an administrator-only permission stays out of grant-all.
  static func selfGrantable(_ provider: String) -> [ConnectionCapability] {
    catalog(provider).filter { !$0.adminConsent }
  }

  /// Which app this build is decides the scheme the provider's return link targets.
  static func appIdentity() -> (scheme: String, app: String) {
    let schemes = (Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]])?
      .flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] } ?? []
    return schemes.contains("nessie-family") ? ("nessie-family", "family") : ("nessie", "nessie")
  }

  /// Body of `POST /api/v1/comms/connections/:provider/start` for a native consent.
  /// The state is this app's own: the return link is only accepted while it matches.
  static func startBody(capabilities: [String], state: String, connectionId: String? = nil,
                        loginHint: String? = nil) -> [String: Any] {
    let identity = appIdentity()
    var body: [String: Any] = [
      "capabilities": capabilities,
      "nativeReturn": ["app": identity.app, "transport": "session", "state": state],
    ]
    if let connectionId { body["connectionId"] = connectionId }
    if let loginHint, loginHint.contains("@") { body["loginHint"] = loginHint }
    return body
  }

  /// The only acceptable consent return: this app's scheme, the callback path, no fragment,
  /// exactly the state this app started with, and this provider's own outcome.
  /// The callback carries no code or token, and nothing here records what a provider hands back.
  static func validCallback(_ url: URL, scheme: String, provider: String, state: String) -> Bool {
    guard url.scheme == scheme, url.host == "consent", url.path == "/callback",
      url.user == nil, url.password == nil, url.fragment == nil else { return false }
    let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? []
    guard items.count <= 3, Set(items.map(\.name)).isSubset(of: ["state", "connected", "error", "provider"]),
      items.contains(URLQueryItem(name: "state", value: state)) else { return false }
    if let connected = items.first(where: { $0.name == "connected" })?.value { return connected == provider }
    guard let error = items.first(where: { $0.name == "error" })?.value,
      error.range(of: #"^[a-z_]{1,40}$"#, options: .regularExpression) != nil else { return false }
    return items.first(where: { $0.name == "provider" })?.value == provider
  }

  /// True when the provider's entry in `/api/v1/comms/providers` offers sign-in here.
  static func offered(_ providers: ChatValue, _ provider: String) -> Bool {
    providers["providers"].items.contains {
      $0["provider"].text == provider && $0["available"].yes
    }
  }

  /// A capability the operator has not approved is shown but never requested.
  static func approved(_ providers: ChatValue, _ provider: String, _ capability: String) -> Bool {
    guard let entry = providers["providers"].items.first(where: { $0["provider"].text == provider })
    else { return false }
    let approved = entry["approvedCapabilities"]
    return approved == .null || approved.items.contains { $0.text == capability }
  }

  static func offeredCalendars(_ providers: ChatValue) -> [String] {
    ["google", "microsoft"].filter {
      offered(providers, $0) && approved(providers, $0, "calendar.read")
    }
  }
}
