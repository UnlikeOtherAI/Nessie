import NessieFamilyUI
import NessieUI
import SwiftUI

/// A place the family's tab bar or side column leads to.
enum FamilyTab: String, CaseIterable, Hashable {
  case home, chat, lists, calendar, helpers, notes, safe, parents, myself = "me", help, more

  var path: String {
    switch self {
    case .home: return FamilyRoute.home
    case .chat: return FamilyRoute.chats
    default: return FamilyRoute.home + "/" + rawValue
    }
  }

  var title: String {
    self == .more ? familyText("shell.navigation.more") : familyText("shell.sections." + rawValue)
  }

  var icon: NessieIconName {
    switch self {
    case .home: return .home
    case .chat: return .conversations
    case .lists: return .checklist
    case .calendar: return .calendar
    case .helpers: return .sparkles
    case .notes: return .note
    case .safe: return .lock
    case .parents: return .shieldCheck
    case .myself: return .person
    case .help: return .circleHelp
    case .more: return .more
    }
  }
}

/// What a person's bar holds and what sits behind More (`FAMILY_NAVIGATION` in
/// `admin/src/navigation/family-sections.ts`). It changes order and number, never what the person
/// may do: a grown-up gets four tabs and More, a child their helpers up front, a young child
/// three tabs and nothing else.
struct FamilyMenu: Equatable {
  let tabs: [FamilyTab]
  let more: [FamilyTab]

  static func of(_ viewer: FamilyViewer, keepsSafe: Bool) -> FamilyMenu {
    switch viewer.presentation {
    case .young:
      return FamilyMenu(tabs: [.home, .helpers, .chat], more: [])
    case .child:
      return FamilyMenu(tabs: [.home, .helpers, .chat, .lists], more: [.calendar, .notes, .myself, .help])
    case .grownUp:
      // The Safe is for parents and the grown-ups they let in; Parents is for parents. Neither
      // is ever a supervised member's.
      let adult = !viewer.supervised
      let behind: [FamilyTab] = [.helpers, .notes]
        + (adult && (viewer.parent || keepsSafe) ? [.safe] : [])
        + (adult && viewer.parent ? [.parents] : []) + [.myself, .help]
      return FamilyMenu(tabs: [.home, .chat, .lists, .calendar], more: behind)
    }
  }

  func holds(_ tab: FamilyTab) -> Bool { tabs.contains(tab) || more.contains(tab) }
}

/// The list behind the phone's last tab: what does not fit on the bar.
struct FamilyMorePage: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @State private var menu: FamilyMenu?

  var body: some View {
    FamilyScreen(familyText("shell.navigation.more")) {
      Group {
        if let menu {
          FamRows {
            ForEach(menu.more, id: \.self) { tab in
              FamRow(
                tab.title, action: { navigate(tab.path) }, mark: { FamRowIcon(tab.icon) }, trailing: { FamChevron() })
                .accessibilityIdentifier("family.more." + tab.rawValue)
            }
          }
        } else {
          FamWaiting(rows: 4)
        }
      }
      .nessiePageMargin()
    }
    .task {
      guard let viewer = try? await FamilyViewer.load(api) else { return }
      menu = FamilyMenu.of(viewer, keepsSafe: await FamilySafeAccess.keeps(api, viewer: viewer))
    }
  }
}
