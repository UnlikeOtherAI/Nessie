import Foundation

/// Only destinations with an installed SwiftUI body can take over from the web shell.
enum ClientsPageRoute: CaseIterable {
  case work, inbox, contacts, records, accounts, newsletter, outreach, settings, forms, mail, calendar

  private var paths: [String] {
    switch self {
    case .work:
      return ["/comms/dashboard", "/comms/tasks", "/comms/tasks/:taskId"]
    case .inbox:
      return ["/comms/inbox", "/comms/conversations/:id", "/comms/conversations/:id/client"]
    case .contacts:
      return ["/comms/customers", "/comms/customers/:contactId", "/comms/customers/:provider/:teamId/:recordId"]
    case .records:
      return [
        "/comms/businesses", "/comms/businesses/:provider/:teamId/:recordId", "/comms/locations",
        "/comms/objects/:provider/:teamId", "/comms/objects/:provider/:teamId/:objectId",
        "/comms/records/:provider/:teamId/:objectId/:recordId", "/comms/profile-model/:provider/:teamId",
      ]
    case .accounts:
      return [
        "/comms/accounts", "/comms/accounts/connect", "/comms/accounts/:id",
        "/comms/accounts/:id/activity", "/comms/accounts/:id/activity/threads/:threadId",
        "/comms/accounts/:id/activity/threads/:threadId/replies/:rootMessageId",
      ]
    case .newsletter:
      return [
        "/comms/newsletter", "/comms/newsletter/campaigns/:campaignId",
        "/comms/newsletter/campaigns/:campaignId/content", "/comms/newsletter/forms/:formId",
      ]
    case .outreach:
      return [
        "/comms/outreach", "/comms/outreach/batches/:batchId", "/comms/outreach/templates/:templateId",
        "/comms/outbox", "/comms/outbox/:itemId",
      ]
    case .settings:
      return [
        "/comms/fields/:kind", "/comms/crm-settings", "/comms/saved-replies", "/comms/email-tracking",
        "/comms/sales-lifecycle", "/comms/translation-settings",
      ]
    case .forms:
      return ["/comms/contact-forms", "/comms/contact-forms/:formId"]
    case .mail:
      return ["/mail", "/mail/:source/:accountId", "/mail/:source/:accountId/threads/:threadId",
        "/mail/:source/:accountId/compose"]
    case .calendar:
      return ["/calendar"]
    }
  }

  private static let patterns = allCases.flatMap { page in
    page.paths.map { (page, $0.split(separator: "/")) }
  }

  init?(_ route: String) {
    guard route.hasPrefix("/"), !route.hasPrefix("//"),
      let url = URLComponents(string: route) else { return nil }
    let path = url.percentEncodedPath
    guard !path.contains("//") else { return nil }
    let parts = path.split(separator: "/")
    guard let match = Self.patterns.first(where: { _, pattern in
      parts.count == pattern.count && zip(pattern, parts).allSatisfy { name, value in
        name.hasPrefix(":") || name == value
      }
    }) else { return nil }
    self = match.0
  }
}
