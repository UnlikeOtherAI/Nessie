import Foundation

/// One part of Clients that the app draws natively. The raw values are the wire
/// names the shell advertises to the page (`window.__nessieNativeShell.nativeClients`)
/// and must match `NativeClientsSection` in
/// `admin/src/layouts/admin-shell/native-clients-routes.ts`.
///
/// A section is advertised only once its screens are finished (`isNative` on its
/// own screen type), so an installed build never claims a page it cannot draw.
enum ClientsSection: String, CaseIterable {
  /// `/comms/dashboard`, `/comms/tasks`, `/comms/tasks/:taskId`
  case dashboard
  /// `/comms/inbox`, `/comms/conversations/:id`, `/comms/conversations/:id/client`
  case inbox
  /// `/comms/outbox`, `/comms/outbox/:itemId`
  case outbox
  /// `/comms/customers`, `/comms/customers/:contactId`
  case contacts
  /// The Contacts "+" sheets: `/compose/clients-contacts`, `/compose/clients-list`
  case addContacts
  /// `/comms/customers/:provider/:teamId/:recordId`, `/comms/objects/...`, `/comms/records/...`
  case records
  /// `/comms/profile-model/...`, `/comms/fields/:kind`, `/comms/crm-settings`, `/comms/sales-lifecycle`
  case crmSettings
  /// `/comms/businesses`, `/comms/businesses/:provider/:teamId/:recordId`, `/comms/locations`
  case businesses
  /// `/comms/newsletter`, `/comms/newsletter/campaigns/:campaignId`
  case newsletter
  /// `/comms/newsletter/campaigns/:campaignId/content`
  case newsletterContent
  /// `/comms/newsletter/forms/:formId`, `/comms/contact-forms`, `/comms/contact-forms/:formId`
  case forms
  /// `/comms/outreach`, `/comms/outreach/batches/:batchId`, `/comms/outreach/templates/:templateId`
  case outreach
  /// `/comms/accounts`, `/comms/accounts/:id`, `/comms/accounts/:id/activity/...`
  case accounts
  /// `/comms/accounts/connect` and the Inbox "+" (`/compose/clients-channel`)
  case connect
  /// `/comms/saved-replies`, `/comms/email-tracking`, `/comms/translation-settings`, `/compose/clients-intro`
  case settings
  /// `/mail`, `/mail/:source/:accountId`, `.../threads/:threadId`, `.../compose`
  case mail
  /// `/calendar`
  case calendar

  /// Whether this build draws the section. Each section's screen owns its own flag.
  var isNative: Bool {
    switch self {
    case .dashboard: return ClientsDashboardScreen.isNative
    case .inbox: return ClientsInboxScreen.isNative
    case .outbox: return ClientsOutboxScreen.isNative
    case .contacts: return ClientsContactsScreen.isNative
    case .addContacts: return ClientsAddContactsScreen.isNative
    case .records: return ClientsRecordsScreen.isNative
    case .crmSettings: return ClientsCrmSettingsScreen.isNative
    case .businesses: return ClientsBusinessesScreen.isNative
    case .newsletter: return ClientsNewsletterScreen.isNative
    case .newsletterContent: return ClientsNewsletterContentScreen.isNative
    case .forms: return ClientsFormsScreen.isNative
    case .outreach: return ClientsOutreachScreen.isNative
    case .accounts: return ClientsAccountsScreen.isNative
    case .connect: return ClientsConnectScreen.isNative
    case .settings: return ClientsSettingsScreen.isNative
    case .mail: return ClientsMailScreen.isNative
    case .calendar: return ClientsCalendarScreen.isNative
    }
  }

  /// What the shell tells the page this build draws.
  static var nativeSections: [String] { allCases.filter(\.isNative).map(\.rawValue) }
}

/// A Clients address the app draws: which section owns it, and the address taken apart.
///
/// Parsing is structural only. Each section validates its own identifiers and query
/// values, and treats anything it does not understand as absent rather than failing.
struct ClientsRoute: Equatable {
  let section: ClientsSection
  /// The full address as the page navigated to it, query included.
  let path: String
  /// Path segments without the leading slash and without the query.
  let parts: [String]
  /// The query, first value per name.
  let query: [String: String]

  init?(path: String) {
    let parts = ChatPath.parts(path)
    guard let section = Self.section(of: parts) else { return nil }
    self.section = section
    self.path = path
    self.parts = parts
    var query: [String: String] = [:]
    for item in URLComponents(string: path)?.queryItems ?? [] where query[item.name] == nil {
      query[item.name] = item.value ?? ""
    }
    self.query = query
  }

  /// The segment at `index`, or nil when the address is shorter.
  func part(_ index: Int) -> String? { parts.indices.contains(index) ? parts[index] : nil }

  /// The address with its query replaced (nil values removed), for links to the same page.
  func with(query changes: [String: String?]) -> String {
    var next = query
    for (key, value) in changes { next[key] = value }
    // The parts are as the address carried them, already encoded.
    return ClientsLink.api("/" + parts.joined(separator: "/"), next.mapValues { Optional($0) })
  }

  private static func section(of parts: [String]) -> ClientsSection? {
    guard let first = parts.first else { return nil }
    switch first {
    case "mail": return .mail
    case "calendar": return parts.count == 1 ? .calendar : nil
    case "compose":
      switch parts.count == 2 ? parts[1] : "" {
      case "clients-contacts", "clients-list": return .addContacts
      case "clients-channel": return .connect
      case "clients-intro": return .settings
      default: return nil
      }
    case "comms": break
    default: return nil
    }
    guard parts.count >= 2 else { return nil }
    switch parts[1] {
    case "dashboard", "tasks": return .dashboard
    case "inbox", "conversations": return .inbox
    case "outbox": return .outbox
    case "customers":
      // A CRM record lives under the customers address with its provider and team.
      return parts.count >= 5 ? .records : .contacts
    case "objects", "records": return .records
    case "profile-model", "fields", "crm-settings", "sales-lifecycle": return .crmSettings
    case "businesses", "locations": return .businesses
    case "newsletter":
      if parts.count >= 3, parts[2] == "forms" { return .forms }
      if parts.count == 5, parts[2] == "campaigns", parts[4] == "content" { return .newsletterContent }
      return .newsletter
    case "contact-forms": return .forms
    case "outreach": return .outreach
    case "accounts":
      return parts.count == 3 && parts[2] == "connect" ? .connect : .accounts
    case "saved-replies", "email-tracking", "translation-settings": return .settings
    default: return nil
    }
  }
}

/// Builds app addresses for navigation. Values are percent-encoded; keys are sorted so
/// the same destination always produces the same address.
enum ClientsLink {
  /// An app address from raw (unencoded) segments, such as ids read from the server.
  static func path(_ parts: [String], query: [String: String?] = [:]) -> String {
    let encoded = parts.map { $0.addingPercentEncoding(withAllowedCharacters: segmentSet) ?? $0 }
    let base = "/" + encoded.joined(separator: "/")
    let items = query.compactMap { key, value in value.map { (key, $0) } }.sorted { $0.0 < $1.0 }
    guard !items.isEmpty else { return base }
    let pairs = items.map { key, value in
      (key.addingPercentEncoding(withAllowedCharacters: componentSet) ?? key) + "="
        + (value.addingPercentEncoding(withAllowedCharacters: componentSet) ?? value)
    }
    return base + "?" + pairs.joined(separator: "&")
  }

  /// An API address with a query, encoded the same way.
  static func api(_ path: String, _ query: [String: String?] = [:]) -> String {
    let items = query.compactMap { key, value in value.map { (key, $0) } }.sorted { $0.0 < $1.0 }
    guard !items.isEmpty else { return path }
    let pairs = items.map { key, value in
      (key.addingPercentEncoding(withAllowedCharacters: componentSet) ?? key) + "="
        + (value.addingPercentEncoding(withAllowedCharacters: componentSet) ?? value)
    }
    return path + (path.contains("?") ? "&" : "?") + pairs.joined(separator: "&")
  }

  /// One path segment (an id from the server), encoded so it cannot change the address's shape.
  static func segment(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: segmentSet) ?? value
  }

  private static let segmentSet: CharacterSet = {
    var set = CharacterSet.urlPathAllowed
    set.remove(charactersIn: "/?#")
    return set
  }()

  private static let componentSet: CharacterSet = {
    var set = CharacterSet.urlQueryAllowed
    set.remove(charactersIn: "&=+?#")
    return set
  }()
}
