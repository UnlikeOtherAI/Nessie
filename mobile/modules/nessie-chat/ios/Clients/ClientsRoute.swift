import Foundation

/// One part of Clients. The names and addresses match `NATIVE_CLIENTS_SECTIONS` in
/// `admin/src/navigation/native-clients-routes.ts`.
enum ClientsSection: String {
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
  /// `/calendar`, `/calendar/events/:eventId`, `/calendar/crews/:id`, `/calendar/places/:id`, `/calendar/bookables/:id`
  case calendarPlan
}

/// A Clients address the app draws: which section owns it, and the address taken apart.
///
/// Parsing is structural only. Each section validates its own identifiers and query
/// values, and treats anything it does not understand as absent rather than failing.
struct ClientsRoute: Equatable {
  let section: ClientsSection
  /// The full address, query included.
  let path: String
  /// Path segments without the leading slash and without the query.
  let parts: [String]
  /// The query, first value per name.
  let query: [String: String]

  init?(path: String) {
    guard path.hasPrefix("/"), !ChatPath.pathname(path).contains("//"), !path.contains("#") else { return nil }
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

  private static let patterns: [(section: ClientsSection, parts: [Substring])] = {
    let routes: [(ClientsSection, String)] = [
      (.dashboard, "/comms/dashboard"),
      (.dashboard, "/comms/tasks"),
      (.dashboard, "/comms/tasks/:id"),
      (.inbox, "/comms/inbox"),
      (.inbox, "/comms/conversations/:id"),
      (.inbox, "/comms/conversations/:id/client"),
      (.outbox, "/comms/outbox"),
      (.outbox, "/comms/outbox/:id"),
      (.contacts, "/comms/customers"),
      (.contacts, "/comms/customers/:id"),
      (.addContacts, "/compose/clients-list"),
      (.addContacts, "/compose/clients-contacts"),
      (.records, "/comms/customers/:provider/:team/:id"),
      (.records, "/comms/objects/:provider/:team"),
      (.records, "/comms/objects/:provider/:team/:object"),
      (.records, "/comms/records/:provider/:team/:object/:id"),
      (.crmSettings, "/comms/profile-model/:provider/:team"),
      (.crmSettings, "/comms/fields/:kind"),
      (.crmSettings, "/comms/crm-settings"),
      (.crmSettings, "/comms/sales-lifecycle"),
      (.businesses, "/comms/businesses"),
      (.businesses, "/comms/locations"),
      (.businesses, "/comms/businesses/:provider/:team/:record"),
      (.newsletter, "/comms/newsletter"),
      (.newsletter, "/comms/newsletter/campaigns/:id"),
      (.newsletterContent, "/comms/newsletter/campaigns/:id/content"),
      (.forms, "/comms/newsletter/forms/:id"),
      (.forms, "/comms/contact-forms"),
      (.forms, "/comms/contact-forms/:id"),
      (.outreach, "/comms/outreach"),
      (.outreach, "/comms/outreach/batches/:id"),
      (.outreach, "/comms/outreach/templates/:id"),
      (.connect, "/comms/accounts/connect"),
      (.connect, "/compose/clients-channel"),
      (.accounts, "/comms/accounts"),
      (.accounts, "/comms/accounts/:id"),
      (.accounts, "/comms/accounts/:id/activity"),
      (.accounts, "/comms/accounts/:id/activity/threads/:thread"),
      (.accounts, "/comms/accounts/:id/activity/threads/:thread/replies/:root"),
      (.settings, "/comms/saved-replies"),
      (.settings, "/comms/email-tracking"),
      (.settings, "/comms/translation-settings"),
      (.settings, "/compose/clients-intro"),
      (.mail, "/mail"),
      (.mail, "/mail/:source/:account"),
      (.mail, "/mail/:source/:account/threads/:thread"),
      (.mail, "/mail/:source/:account/compose"),
      (.calendarPlan, "/calendar"),
      (.calendarPlan, "/calendar/events/:id"),
      (.calendarPlan, "/calendar/crews/:id"),
      (.calendarPlan, "/calendar/places/:id"),
      (.calendarPlan, "/calendar/bookables/:id"),
    ]
    return routes.map { ($0.0, $0.1.split(separator: "/")) }
  }()

  private static func section(of parts: [String]) -> ClientsSection? {
    patterns.first { pattern in
      parts.count == pattern.parts.count && zip(pattern.parts, parts).allSatisfy {
        $0.hasPrefix(":") || $0 == $1
      }
    }?.section
  }
}

/// Builds app addresses for navigation. Values are percent-encoded; keys are sorted so
/// the same destination always produces the same address.
enum ClientsLink {
  /// An app address from raw (unencoded) segments, such as ids read from the server.
  static func path(_ parts: [String], query: [String: String?] = [:]) -> String {
    let encoded = parts.map(segment)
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

  // A raw id may also be used as a filter value. Leave only unreserved bytes literal.
  private static let segmentSet = CharacterSet(charactersIn:
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

  private static let componentSet: CharacterSet = {
    var set = CharacterSet.urlQueryAllowed
    set.remove(charactersIn: "&=+?#")
    return set
  }()
}
