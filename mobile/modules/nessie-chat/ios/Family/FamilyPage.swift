import NessieUI
import SwiftUI

/// The native Nessie Family host on iOS. Routes each family address this build draws to its
/// SwiftUI screen, built from `NessieUI` components and tied to the active family's grant.
struct FamilyPage: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let path: String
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
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("nessie.native.family")
  }

  private func navigate(_ destination: String) {
    guard api.isActive, destination.hasPrefix("/"), !destination.hasPrefix("//") else { return }
    action("navigate", destination)
  }

  @ViewBuilder private func page(_ route: FamilyRoute) -> some View {
    switch route.section {
    case .chats:
      FamilyChatsPage(api: api, navigate: navigate)
    case .lists:
      FamilyListsPage(api: api, navigate: navigate)
    case .list:
      FamilyListPage(api: api, boardID: route.value(2), navigate: navigate, back: { action("back", "") })
    case .calendar:
      FamilyCalendarPage(
        api: api, newEntryDay: route.newEntryDay, navigate: navigate, presentWeb: { action("present-web", "") })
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
