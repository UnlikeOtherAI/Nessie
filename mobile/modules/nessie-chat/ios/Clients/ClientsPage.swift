import SwiftUI

/// A replacement API can start at the same revision as the one it replaces.
struct ClientsGrant: Hashable {
  private let client: ObjectIdentifier
  private let revision: Int

  init(_ api: ChatAPI) {
    client = ObjectIdentifier(api)
    revision = api.credentialRevision
  }
}

struct ClientsReadKey: Equatable {
  let grant: ClientsGrant
  var query: [String: String] = [:]
}

private struct ClientsPageVisibility: EnvironmentKey {
  static let defaultValue = false
}

private struct InboxDraftActivity: EnvironmentKey {
  static let defaultValue: (Bool) -> Void = { _ in }
}

extension EnvironmentValues {
  var inboxDraftActivity: (Bool) -> Void {
    get { self[InboxDraftActivity.self] }
    set { self[InboxDraftActivity.self] = newValue }
  }

  var nativeClientsPageVisible: Bool {
    get { self[ClientsPageVisibility.self] }
    set { self[ClientsPageVisibility.self] = newValue }
  }
}

struct ClientsPage: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let path: String
  let action: ChatAction
  @State private var visible = false

  var body: some View {
    Group {
      if let route = ClientsRoute(path: path) {
        if route.part(0) == "compose" {
          ClientsComposePage(api: api, route: route, action: action)
        } else {
          page(route).navigationBarTitleDisplayMode(.inline)
        }
      } else {
        ClientsUnavailableView()
      }
    }
    .id(pageOwner)
    .environment(\.nativeClientsPageVisible, visible)
    .onAppear { visible = true }
    .onDisappear { visible = false }
    .tint(palette.link)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("nessie.native.clients")
  }

  private var pageOwner: ObjectIdentifier {
    let route = ClientsRoute(path: path)
    switch route?.section {
    case .inbox, .outbox, .outreach, .newsletter, .newsletterContent:
      return ObjectIdentifier(api.drafts)
    case .forms where route?.part(1) == "newsletter":
      return ObjectIdentifier(api.drafts)
    default:
      return ObjectIdentifier(api)
    }
  }

  private func navigate(_ path: String) {
    guard api.isActive, path.hasPrefix("/"), !path.hasPrefix("//") else { return }
    action("navigate", path)
  }

  @ViewBuilder private func page(_ route: ClientsRoute) -> some View {
    switch route.section {
    case .dashboard: ClientsWorkPage(api: api, route: path, navigate: navigate)
    case .contacts: ClientsContactsPage(api: api, route: path, navigate: navigate)
    case .records, .businesses: ClientsRecordsPage(api: api, route: path, navigate: navigate)
    case .inbox:
      ClientsInboxPage(api: api, route: path, navigate: navigate)
        .environment(\.inboxDraftActivity, { action("defer-push", $0 ? "true" : "false") })
    case .outreach, .outbox: ClientsOutreachPage(api: api, route: path, navigate: navigate)
    case .newsletter, .newsletterContent: ClientsNewsletterPage(api: api, route: path, navigate: navigate)
    case .accounts, .connect: ClientsAccountsPage(api: api, route: path, navigate: navigate)
    case .settings: ClientsSettingsPage(api: api, route: path, navigate: navigate)
    case .mail: ClientsMailPage(api: api, route: path, navigate: navigate)
    case .calendar: ClientsCalendarPage(api: api, route: path, navigate: navigate)
    case .forms:
      if route.part(1) == "newsletter" { ClientsNewsletterPage(api: api, route: path, navigate: navigate) }
      else { ClientsFormsPage(api: api, route: path, navigate: navigate) }
    case .crmSettings:
      if route.part(1) == "profile-model" { ClientsRecordsPage(api: api, route: path, navigate: navigate) }
      else { ClientsSettingsPage(api: api, route: path, navigate: navigate) }
    case .addContacts: ClientsComposePage(api: api, route: route, action: action)
    }
  }
}

struct ClientsUnavailableView: View {
  var body: some View {
    ContentUnavailableView(LC(.shared, "Not available in the app yet"), systemImage: "iphone.slash")
  }
}

extension ClientsRoute {
  /// What the bar says before the screen has read anything. Screens replace it with the
  /// name of what they show once they know it.
  var defaultTitle: String {
    let p = parts
    switch section {
    case .dashboard: return part(1) == "tasks" ? LC(.shared, p.count > 2 ? "Task" : "Tasks") : LC(.shared, "Dashboard")
    case .inbox: return part(1) == "conversations" ? LC(.shared, "Conversation") : LC(.shared, "Inbox")
    case .outbox: return LC(.shared, "Outbox")
    case .contacts: return p.count > 2 ? LC(.shared, "Contact") : LC(.shared, "Contacts")
    case .addContacts: return part(1) == "clients-list" ? LC(.shared, "New list") : LC(.shared, "Add contacts")
    case .records: return LC(.shared, "Customer record")
    case .crmSettings:
      switch part(1) {
      case "sales-lifecycle": return LC(.shared, "Lifecycle")
      case "fields": return LC(.shared, "Fields")
      default: return LC(.shared, "Customer records")
      }
    case .businesses:
      if part(1) == "locations" { return LC(.shared, "Locations") }
      return p.count > 2 ? LC(.shared, "Business") : LC(.shared, "Businesses")
    case .newsletter: return p.count > 2 ? LC(.shared, "Campaign") : LC(.shared, "Newsletter")
    case .newsletterContent: return LC(.shared, "Email content")
    case .forms:
      if part(1) == "newsletter" { return LC(.shared, "Signup form") }
      return p.count > 2 ? LC(.shared, "Contact form") : LC(.shared, "Contact forms")
    case .outreach:
      switch part(2) {
      case "batches": return LC(.shared, "Batch")
      case "templates": return LC(.shared, "Template")
      default: return LC(.shared, "Outreach")
      }
    case .accounts: return p.count > 2 ? LC(.shared, "Channel") : LC(.shared, "Channels")
    case .connect: return LC(.shared, "Add a channel")
    case .settings:
      switch p.last {
      case "saved-replies": return LC(.shared, "Saved replies")
      case "email-tracking": return LC(.shared, "Email tracking")
      case "translation-settings": return LC(.shared, "Translation")
      default: return LC(.shared, "Clients")
      }
    case .mail:
      if p.last == "compose" { return LC(.shared, "New email") }
      return LC(.shared, "Mailboxes")
    case .calendar: return LC(.shared, "Calendar")
    }
  }
}
