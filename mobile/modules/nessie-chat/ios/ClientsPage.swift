import SwiftUI

struct ClientsPage: View {
  @ObservedObject var api: ChatAPI
  @EnvironmentObject private var palette: ChatPalette
  let route: String
  let navigate: (String) -> Void

  private var pageIdentity: String {
    switch ClientsPageRoute(route) {
    case .records, .contacts, .calendar: return URLComponents(string: route)?.percentEncodedPath ?? route
    default: return route
    }
  }

  var body: some View {
    VStack(spacing: 0) {
      switch ClientsPageRoute(route) {
      case .work: ClientsWorkPage(api: api, route: route, navigate: navigate)
      case .inbox: ClientsInboxPage(api: api, route: route, navigate: navigate)
      case .contacts: ClientsContactsPage(api: api, route: route, navigate: navigate)
      case .records: ClientsRecordsPage(api: api, route: route, navigate: navigate)
      case .accounts: ClientsAccountsPage(api: api, route: route, navigate: navigate)
      case .newsletter: ClientsNewsletterPage(api: api, route: route, navigate: navigate)
      case .outreach: ClientsOutreachPage(api: api, route: route, navigate: navigate)
      case .settings: ClientsSettingsPage(api: api, route: route, navigate: navigate)
      case .forms: ClientsFormsPage(api: api, route: route, navigate: navigate)
      case .mail: ClientsMailPage(api: api, route: route, navigate: navigate)
      case .calendar: ClientsCalendarPage(api: api, route: route, navigate: navigate)
      case nil: EmptyView()
      }
    }
    .tint(palette.accent)
    .id(pageIdentity)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("nessie.clients.page")
  }
}
