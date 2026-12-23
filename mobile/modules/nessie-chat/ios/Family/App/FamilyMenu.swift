import Combine
import NessieUI
import SwiftUI
import UIKit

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

extension FamilyViewer {
  /// Whether a screen opens by its address for this person (`familySectionVisible` on the web).
  /// Nothing of the Safe or of Parents is ever a supervised member's, and Parents is only a
  /// parent's: such an address lands on Home. A grown-up who was not let into the Safe still
  /// reaches its page, which says who it is for.
  func mayOpen(_ section: FamilySection) -> Bool {
    switch section {
    case .safe: return !supervised
    case .parents, .people, .plan, .child, .childChat, .childMemories: return !supervised && parent
    default: return true
    }
  }
}

/// What the bar and the column draw: the person's menu, where they are and what is waiting.
@MainActor
final class FamilyChrome: ObservableObject {
  @Published var menu: FamilyMenu
  @Published var selection: FamilyTab = .home
  @Published var waiting: [FamilyTab: Int] = [:]
  @Published var name = ""
  var select: (FamilyTab) -> Void = { _ in }

  init(menu: FamilyMenu) { self.menu = menu }

  /// The tabs of a phone: the person's own, and More when anything sits behind it.
  var barItems: [NessieTabItem<FamilyTab>] {
    (menu.tabs + (menu.more.isEmpty ? [] : [.more])).map {
      NessieTabItem($0, $0.title, icon: $0.icon, badge: waiting[$0].flatMap { $0 > 0 ? $0 : nil })
    }
  }

  var barSelection: FamilyTab { menu.tabs.contains(selection) ? selection : .more }
}

/// The phone's tab bar.
struct FamilyTabBar: View {
  @ObservedObject var chrome: FamilyChrome
  @EnvironmentObject private var palette: ChatPalette

  var body: some View {
    NessieTabBar(
      selection: Binding(get: { chrome.barSelection }, set: { chrome.select($0) }), items: chrome.barItems)
    .familyAppearance(palette)
    .accessibilityIdentifier("family.tabs")
  }
}

/// A tablet's side column: every section at once, and the person at the foot.
struct FamilySideColumn: View {
  @ObservedObject var chrome: FamilyChrome
  @EnvironmentObject private var palette: ChatPalette

  var body: some View {
    NessieScreen(surface: .grouped, width: .full, content: {
      NessiePageHeader(familyText("shell.navigation.logo"))
      NessieSection {
        ForEach((chrome.menu.tabs + chrome.menu.more).filter { $0 != .myself }, id: \.self) { tab in row(tab) }
      }
      NessieSection { row(.myself, title: chrome.name.isEmpty ? FamilyTab.myself.title : chrome.name) }
    })
    .familyAppearance(palette)
    .accessibilityIdentifier("family.column")
  }

  private func row(_ tab: FamilyTab, title: String? = nil) -> some View {
    let selected = chrome.selection == tab
    let waiting = chrome.waiting[tab] ?? 0
    return NessieListRow(
      title ?? tab.title, leading: .icon(tab.icon, tone: selected ? .accent : .neutral),
      accessory: waiting > 0 ? .badge(waiting) : .none, isEmphasized: selected, isSelected: selected, titleLines: 1
    ) { chrome.select(tab) }
    .accessibilityIdentifier("family.column." + tab.rawValue)
  }
}

/// The list behind the phone's last tab: what does not fit on the bar.
struct FamilyMorePage: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @State private var menu: FamilyMenu?

  var body: some View {
    NessieScreen(surface: .grouped, content: {
      if let menu {
        NessieSection {
          ForEach(menu.more, id: \.self) { tab in
            NessieListRow(tab.title, leading: .icon(tab.icon, tone: .accent), accessory: .chevron, titleLines: 1) {
              navigate(tab.path)
            }
            .accessibilityIdentifier("family.more." + tab.rawValue)
          }
        }
      } else {
        NessieSkeleton(.list, count: 4)
      }
    })
    .navigationTitle(familyText("shell.navigation.more"))
    .task {
      guard let viewer = try? await FamilyViewer.load(api) else { return }
      menu = FamilyMenu.of(viewer, keepsSafe: await FamilySafeAccess.keeps(api, viewer: viewer))
    }
  }
}
