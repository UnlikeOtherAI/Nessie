import SwiftUI
import UIKit

// MARK: - Context

/// What a Clients screen can do beyond itself. Navigation always goes through the page's
/// history, so Back, the edge swipe, deep links and the iPad's columns behave as they do
/// everywhere else in the app (docs/navigation/native-stack.md).
struct ClientsContext {
  let api: ChatAPI
  let route: ClientsRoute
  fileprivate let action: ChatAction

  /// Open another address. Clients addresses this build draws are pushed as native
  /// screens; any other address opens where the page decides.
  func open(_ path: String) {
    guard path.hasPrefix("/"), !path.hasPrefix("//") else { return }
    action("navigate", path)
  }

  /// Leave this screen the way the system Back control would (or dismisses a sheet without confirming).
  func back() { action("back", "") }

  /// Finish a modal sheet positively without navigating elsewhere (for example, starting a trial or confirming a dialog).
  func confirm() { action("confirm", "") }

  /// Open a web address outside the app (a customer's website, a document link). Only
  /// https addresses leave the app; nothing else is opened.
  func openExternal(_ url: URL) {
    guard url.scheme?.lowercased() == "https", url.host != nil, url.user == nil, url.password == nil else { return }
    UIApplication.shared.open(url)
  }

  /// The signed-in person, as the session describes them.
  var userID: String { api.userID }
  var teamID: String { api.teamID }
  var organizationID: String { api.organizationID }
}

private struct ClientsContextKey: EnvironmentKey {
  static let defaultValue: ClientsContext? = nil
}

extension EnvironmentValues {
  /// Set by `ClientsPage` for every Clients screen.
  var clients: ClientsContext? {
    get { self[ClientsContextKey.self] }
    set { self[ClientsContextKey.self] = newValue }
  }
}

// MARK: - Bar

/// One control in a Clients screen's navigation bar.
struct ClientsBarAction: Hashable, Identifiable {
  enum Placement: Hashable { case inline, menu }
  let id: String
  let title: String
  let symbol: String?
  var placement: Placement = .menu
  var primary = false
  var destructive = false
  var disabled = false
  /// Shown ticked in a menu; nil for a plain action.
  var checked: Bool?
  /// A pull-down of choices (a filter, a sort). Pressing a child performs the child's id.
  var children: [ClientsBarAction] = []
}

struct ClientsBarState: Equatable {
  var title: String
  var actions: [ClientsBarAction] = []
}

/// The bar the stack draws above a Clients screen. The screen publishes its title and
/// actions; the stack draws them with system controls and reports presses back.
@MainActor final class ClientsBar: ObservableObject {
  @Published var state: ClientsBarState
  var perform: (String) -> Void = { _ in }

  init(_ state: ClientsBarState) { self.state = state }

  /// UIKit lists the trailing-most control first: More, then inline controls right to left.
  func items() -> [UIBarButtonItem] {
    func action(_ item: ClientsBarAction) -> UIMenuElement {
      if !item.children.isEmpty {
        return UIMenu(
          title: item.title, image: item.symbol.flatMap { UIImage(systemName: $0) },
          children: item.children.map(action))
      }
      var attributes: UIMenuElement.Attributes = []
      if item.disabled { attributes.insert(.disabled) }
      if item.destructive { attributes.insert(.destructive) }
      return UIAction(
        title: item.title, image: item.symbol.flatMap { UIImage(systemName: $0) },
        attributes: attributes, state: item.checked == true ? .on : .off
      ) { [weak self] _ in self?.perform(item.id) }
    }
    let menu = state.actions.filter { $0.placement == .menu }
    let inline = state.actions.filter { $0.placement == .inline }
    var buttons: [UIBarButtonItem] = []
    if !menu.isEmpty {
      let regular = menu.filter { !$0.destructive }.map(action)
      let destructive = menu.filter(\.destructive).map(action)
      let sections = [regular, destructive].filter { !$0.isEmpty }
        .map { UIMenu(options: .displayInline, children: $0) }
      let more = UIBarButtonItem(
        title: nil, image: UIImage(systemName: "ellipsis"), primaryAction: nil, menu: UIMenu(children: sections))
      more.accessibilityLabel = L("More actions")
      more.accessibilityIdentifier = "nessie.native.clients.more"
      buttons.append(more)
    }
    for item in inline.reversed() {
      let button: UIBarButtonItem
      if item.children.isEmpty {
        button = UIBarButtonItem(
          title: item.symbol == nil ? item.title : nil, image: item.symbol.flatMap { UIImage(systemName: $0) },
          primaryAction: UIAction { [weak self] _ in self?.perform(item.id) }, menu: nil)
      } else {
        button = UIBarButtonItem(
          title: item.symbol == nil ? item.title : nil, image: item.symbol.flatMap { UIImage(systemName: $0) },
          primaryAction: nil, menu: UIMenu(children: item.children.map(action)))
      }
      button.isEnabled = !item.disabled
      button.accessibilityLabel = item.title
      button.accessibilityIdentifier = "nessie.native.clients." + item.id
      if item.primary { button.style = .done }
      buttons.append(button)
    }
    return buttons
  }
}

private struct ClientsBarKey: EnvironmentKey {
  static let defaultValue: ClientsBar? = nil
}

extension EnvironmentValues {
  var clientsBar: ClientsBar? {
    get { self[ClientsBarKey.self] }
    set { self[ClientsBarKey.self] = newValue }
  }
}

/// Publishes a screen's title and bar controls. Call it once, on the screen's root view.
private struct ClientsBarModifier: ViewModifier {
  @Environment(\.clientsBar) private var bar
  @EnvironmentObject private var palette: ChatPalette
  let state: ClientsBarState
  let perform: (String) -> Void

  func body(content: Content) -> some View {
    if let bar {
      content.onChange(of: state, initial: true) { _, next in
        bar.perform = perform
        if bar.state != next { bar.state = next }
      }
      .onAppear { bar.perform = perform }
    } else {
      // Where no stack draws a bar (an older layout), the screen draws its own.
      content
        .navigationTitle(state.title).navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(palette.rail, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(palette.railScheme, for: .navigationBar)
        .toolbar {
          ToolbarItemGroup(placement: .topBarTrailing) {
            ForEach(state.actions.filter { $0.placement == .inline }) { item in
              ClientsToolbarControl(item: item, perform: perform)
            }
            let menu = state.actions.filter { $0.placement == .menu }
            if !menu.isEmpty {
              Menu {
                ForEach(menu) { item in ClientsToolbarControl(item: item, perform: perform) }
              } label: {
                Image(systemName: "ellipsis").accessibilityLabel(L("More actions"))
              }
            }
          }
        }
    }
  }
}

private struct ClientsToolbarControl: View {
  let item: ClientsBarAction
  let perform: (String) -> Void

  var body: some View {
    if item.children.isEmpty {
      Button(role: item.destructive ? .destructive : nil) { perform(item.id) } label: {
        Label(item.title, systemImage: item.checked == true ? "checkmark" : (item.symbol ?? "circle"))
      }
      .disabled(item.disabled)
    } else {
      Menu {
        ForEach(item.children) { child in ClientsToolbarControl(item: child, perform: perform) }
      } label: {
        Label(item.title, systemImage: item.symbol ?? "line.3.horizontal.decrease")
      }
    }
  }
}

extension View {
  /// The screen's title and bar controls. `perform` receives the pressed action's id.
  func clientsBar(
    _ title: String, actions: [ClientsBarAction] = [], perform: @escaping (String) -> Void = { _ in }
  ) -> some View {
    modifier(ClientsBarModifier(state: ClientsBarState(title: title, actions: actions), perform: perform))
  }
}

// MARK: - Page

/// The root of every native Clients screen: it reads the address, provides the context
/// and the bar, and hands the address to the section that owns it.
struct ClientsPage: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let path: String
  let action: ChatAction
  var bar: ClientsBar?

  var body: some View {
    Group {
      if let route = ClientsRoute(path: path) {
        section(route)
          .environment(\.clients, ClientsContext(api: api, route: route, action: action))
      } else {
        ClientsUnavailableView()
      }
    }
    .environment(\.clientsBar, bar)
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .foregroundStyle(palette.text)
    .tint(palette.link)
    .background { palette.surface.ignoresSafeArea(edges: .bottom) }
    .environment(\.colorScheme, palette.contentScheme)
    .clientsToasts()
    .accessibilityIdentifier("nessie.native.clients")
  }

  @ViewBuilder private func section(_ route: ClientsRoute) -> some View {
    switch route.section {
    case .dashboard: ClientsDashboardScreen(route: route)
    case .inbox: ClientsInboxScreen(route: route)
    case .outbox: ClientsOutboxScreen(route: route)
    case .contacts: ClientsContactsScreen(route: route)
    case .addContacts: ClientsAddContactsScreen(route: route)
    case .records: ClientsRecordsScreen(route: route)
    case .crmSettings: ClientsCrmSettingsScreen(route: route)
    case .businesses: ClientsBusinessesScreen(route: route)
    case .newsletter: ClientsNewsletterScreen(route: route)
    case .newsletterContent: ClientsNewsletterContentScreen(route: route)
    case .forms: ClientsFormsScreen(route: route)
    case .outreach: ClientsOutreachScreen(route: route)
    case .accounts: ClientsAccountsScreen(route: route)
    case .connect: ClientsConnectScreen(route: route)
    case .settings: ClientsSettingsScreen(route: route)
    case .mail: ClientsMailScreen(route: route)
    case .calendar: ClientsCalendarScreen(route: route)
    }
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
