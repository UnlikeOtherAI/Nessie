import NessieFamilyUI
import NessieUI
import SwiftUI

/// The native Nessie Family host on iOS. Routes every family address to its SwiftUI screen, built
/// from the family's design system (`NessieFamilyUI`) and tied to the family's grant.
struct FamilyPage: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let path: String
  /// The first screen of its section.
  var isRoot = false
  let action: ChatAction

  var body: some View {
    Group {
      if let route = FamilyRoute(path: path) {
        page(route).navigationBarTitleDisplayMode(.inline)
      } else {
        ClientsUnavailableView()
      }
    }
    // A query only asks the screen for something (`?new=`); taking it off again keeps the screen.
    .id(ChatPath.pathname(path))
    .id(ObjectIdentifier(api))
    .tint(palette.link)
    .familyAppearance(palette)
    .environment(\.chatAPI, api)
    .environment(\.familyRoot, isRoot)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("nessie.native.family")
  }

  private func navigate(_ destination: String) {
    guard api.isActive, destination.hasPrefix("/"), !destination.hasPrefix("//") else { return }
    action("navigate", destination)
  }

  private func replace(_ destination: String) {
    guard api.isActive, destination.hasPrefix("/"), !destination.hasPrefix("//") else { return }
    action("replace", destination)
  }

  private func back() { action("back", "") }

  @ViewBuilder private func page(_ route: FamilyRoute) -> some View {
    switch route.section {
    case .home: FamilyHomePage(api: api, navigate: navigate, changed: { action("changed", "") })
    case .more: FamilyMorePage(api: api, navigate: navigate)
    case .chats: FamilyChatsPage(api: api, navigate: navigate)
    case .chat:
      FamilyConversationPage(
        api: api, channelID: route.value(2), replyThread: route.replyRoot == nil ? nil : route.value(4),
        replyRoot: route.replyRoot, navigate: navigate, replace: replace)
    case .newChat:
      FamilyNewChatPage(
        api: api, people: route.askedAll("person"), helper: route.asked("helper"), opened: replace, back: back)
    case .lists: FamilyListsPage(api: api, navigate: navigate)
    case .list: FamilyListPage(api: api, boardID: route.value(2), navigate: navigate, back: back)
    case .calendar:
      FamilyCalendarPage(
        api: api, newEntryDay: route.newEntryDay, navigate: navigate, openSettings: { navigate(FamilyRoute.myself) })
    case .helpers: FamilyHelpersPage(api: api, asked: route.asked("tab"), navigate: navigate)
    case .notes: FamilyNotesPage(api: api, navigate: navigate)
    case .note: FamilyNotePage(api: api, pageID: route.value(2), back: back)
    case .safe: FamilySafePage(api: api, asked: route.asked("tab"))
    case .parents, .people, .plan, .child, .childChat, .childMemories: parents(route)
    case .myself:
      FamilyMePage(
        api: api, navigate: navigate, signOut: { action("logout", "") },
        accountChanged: { action("account", "") }, chooseFamily: { action("family", $0) })
    case .help: FamilyHelpPage(api: api)
    case .setup: FamilySetupPage(api: api, step: route.value(2), navigate: navigate, replace: replace)
    }
  }

  @ViewBuilder private func parents(_ route: FamilyRoute) -> some View {
    switch route.section {
    case .people: FamilyPeoplePage(api: api)
    case .plan: FamilyPlanPage(api: api)
    case .child: FamilyChildPage(api: api, userID: route.value(3), asked: route.asked("tab"), navigate: navigate)
    case .childChat: FamilyChildChatPage(api: api, userID: route.value(3), threadID: route.value(5))
    case .childMemories: FamilyChildMemoriesPage(api: api, userID: route.value(3))
    default: FamilyParentsPage(api: api, navigate: navigate)
    }
  }
}

/// What was refused, in the family's words, under the control that asked.
struct FamilyRefusal: View {
  let text: String

  init(_ text: String) { self.text = text }

  var body: some View { Text(text).famText(.note, \.danger).fixedSize(horizontal: false, vertical: true) }
}

/// The same as a notice of its own, among shared components.
struct FamilyRefusalLine: View {
  let text: String
  /// It stands inside a section card, where a row would.
  var inCard = false

  var body: some View {
    if inCard {
      NessieNotice(text, tone: .danger).familyCardBlock()
    } else {
      NessieNotice(text, tone: .danger).nessiePageMargin()
    }
  }
}

extension View {
  /// Words, a field or buttons standing in a section card where a row would: set in from the
  /// card's edges as a row is. A section sets its children flush, as rows want.
  func familyCardBlock() -> some View {
    frame(maxWidth: .infinity, alignment: .leading)
      .nessiePageMargin()
      .padding(.vertical, NessieSpace.s12)
  }
}
