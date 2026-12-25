import NessieUI
import SwiftUI

/// What every family screen is given: the admitted session, its address and the way out of it.
struct FamilyScreen {
  let api: ChatAPI
  let route: FamilyRoute
  let action: ChatAction

  func navigate(_ destination: String) {
    guard api.isActive, destination.hasPrefix("/"), !destination.hasPrefix("//") else { return }
    action("navigate", destination)
  }

  func back() { action("back", "") }
}

/// The native Nessie Family host on iOS. Routes each family address to its SwiftUI screen, built
/// from `NessieUI` components and tied to the active family's grant.
struct FamilyPage: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let path: String
  let action: ChatAction

  var body: some View {
    Group {
      if let route = FamilyRoute(path: path) {
        page(FamilyScreen(api: api, route: route, action: action)).navigationBarTitleDisplayMode(.inline)
      } else {
        ClientsUnavailableView()
      }
    }
    // A query only asks the screen for something (`?new=`); taking it off again keeps the screen.
    .id(ChatPath.pathname(path))
    .id(ObjectIdentifier(api))
    .tint(palette.link)
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("nessie.native.family")
  }

  @ViewBuilder private func page(_ screen: FamilyScreen) -> some View {
    switch screen.route.section {
    case .home:
      FamilyHomePage(screen: screen)
    case .chats:
      FamilyChatsPage(api: api, navigate: screen.navigate)
    case .newChat:
      FamilyNewChatPage(screen: screen)
    case .chat:
      FamilyConversationPage(screen: screen)
    case .lists:
      FamilyListsPage(api: api, navigate: screen.navigate)
    case .list:
      FamilyListPage(api: api, boardID: screen.route.value(2), navigate: screen.navigate, back: screen.back)
    case .calendar:
      FamilyCalendarPage(api: api, newEntryDay: screen.route.newEntryDay, navigate: screen.navigate)
    case .notes:
      FamilyNotesPage(screen: screen)
    case .helpers:
      FamilyHelpersPage(screen: screen)
    case .safe:
      FamilySafePage(screen: screen)
    case .parents:
      FamilyParentsPage(screen: screen)
    case .people:
      FamilyPeoplePage(screen: screen)
    case .child:
      FamilyChildPage(screen: screen)
    case .plan:
      FamilyPlanPage(screen: screen)
    case .me:
      FamilyMePage(screen: screen)
    case .help:
      FamilyHelpPage(screen: screen)
    case .setup:
      FamilySetupPage(screen: screen)
    }
  }
}

/// A plain line under a control: what was refused, in the family's words.
struct FamilyRefusalLine: View {
  let text: String

  var body: some View {
    NessieNotice(text, tone: .danger).nessiePageMargin()
  }
}
