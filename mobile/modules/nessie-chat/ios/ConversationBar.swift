import SwiftUI
import UIKit

/// One thing a conversation's bar can do. The same list draws the phone stack's system bar and
/// the SwiftUI bar a page draws for itself where no stack draws one.
enum ConversationCommand: String, Hashable {
  case join, favorite, rename, reminders, people, agent, details, call, endCall
  case search, mute, archive, leave, web, moveUpdates
}

struct ConversationBarItem: Hashable, Identifiable {
  let command: ConversationCommand
  let title: String
  let symbol: String?
  let priority: Int
  var primary = false
  /// A switch the menu shows ticked; nil for a plain action.
  var checked: Bool?
  var destructive = false
  var disabled = false
  var id: ConversationCommand { command }
}

/// What fits in the bar and what folds into More, by the same width rule the page's bar follows:
/// a detail screen holds two controls on a narrow phone and three from 414 points, and More
/// is one of them. Join is the room's way in, so it never folds away.
struct ConversationBarLayout {
  let inline: [ConversationBarItem]
  /// The More menu's sections: everything else, then what removes or hides, then Open in web.
  let groups: [[ConversationBarItem]]

  init(_ items: [ConversationBarItem], width: CGFloat) {
    let ordered = items.sorted { $0.priority > $1.priority }
    let hasJoin = ordered.contains { $0.command == .join }
    var room = max(0, (width >= 414 ? 2 : 1) - (hasJoin ? 1 : 0))
    var shown: [ConversationBarItem] = []
    var rest: [ConversationBarItem] = []
    for item in ordered {
      if item.command == .join {
        shown.append(item)
      } else if [ConversationCommand.favorite, .call].contains(item.command), room > 0, !item.disabled {
        shown.append(item)
        room -= 1
      } else {
        rest.append(item)
      }
    }
    inline = shown
    groups = [
      rest.filter { !$0.destructive && $0.command != .web },
      rest.filter { $0.destructive },
      rest.filter { $0.command == .web },
    ].filter { !$0.isEmpty }
  }

  /// The width the bar has: the scene's, which is the phone's.
  @MainActor static var screenWidth: CGFloat {
    UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first?.screen.bounds.width ?? 390
  }
}

enum ConversationBarButtons {
  /// UIKit lists the trailing-most control first: More, then the inline controls right to left.
  @MainActor
  static func items(
    _ layout: ConversationBarLayout, perform: @escaping (ConversationCommand) -> Void
  ) -> [UIBarButtonItem] {
    func action(_ item: ConversationBarItem) -> UIAction {
      var attributes: UIMenuElement.Attributes = []
      if item.disabled { attributes.insert(.disabled) }
      if item.destructive { attributes.insert(.destructive) }
      return UIAction(
        title: item.title, image: item.symbol.flatMap { UIImage(systemName: $0) },
        attributes: attributes, state: item.checked == true ? .on : .off
      ) { _ in perform(item.command) }
    }
    let sections = layout.groups.map { UIMenu(options: .displayInline, children: $0.map(action)) }
    let more = UIBarButtonItem(
      title: nil, image: UIImage(systemName: "ellipsis"), primaryAction: nil,
      menu: UIMenu(children: sections))
    more.accessibilityLabel = L("More actions")
    var buttons = [more]
    for item in layout.inline.reversed() {
      let button = UIBarButtonItem(
        title: item.symbol == nil ? item.title : nil, image: item.symbol.flatMap { UIImage(systemName: $0) },
        primaryAction: UIAction { _ in perform(item.command) }, menu: nil)
      button.accessibilityLabel = item.title
      button.accessibilityIdentifier = "nessie.native.chat." + item.command.rawValue
      if item.primary { button.style = .done }
      buttons.append(button)
    }
    return buttons
  }
}

/// The bar a page draws for itself where no navigation stack draws one for it.
struct ConversationBarToolbar: ViewModifier {
  @EnvironmentObject private var palette: ChatPalette
  let enabled: Bool
  let state: ChatPageBarState
  let perform: (ConversationCommand) -> Void

  private func menuLabel(_ item: ConversationBarItem) -> some View {
    Label(item.title, systemImage: item.checked == true ? "checkmark" : (item.symbol ?? "circle"))
  }

  func body(content: Content) -> some View {
    if enabled {
      let layout = ConversationBarLayout(state.items, width: ConversationBarLayout.screenWidth)
      content
        .navigationTitle(state.title).navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(palette.rail, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(palette.railScheme, for: .navigationBar)
        .toolbar {
          ToolbarItemGroup(placement: .navigationBarTrailing) {
            ForEach(layout.inline) { item in
              Button { perform(item.command) } label: {
                if let symbol = item.symbol {
                  Image(systemName: symbol).foregroundStyle(palette.railInk)
                } else {
                  Text(item.title).bold().foregroundStyle(palette.railInk)
                }
              }
              .accessibilityLabel(item.title)
              .accessibilityIdentifier("nessie.native.chat." + item.command.rawValue)
            }
            Menu {
              ForEach(layout.groups.indices, id: \.self) { index in
                Section {
                  ForEach(layout.groups[index]) { item in
                    Button(role: item.destructive ? .destructive : nil) { perform(item.command) } label: {
                      menuLabel(item)
                    }.disabled(item.disabled)
                  }
                }
              }
            } label: {
              Image(systemName: "ellipsis.circle").foregroundStyle(palette.railInk)
                .accessibilityLabel(L("More actions"))
            }
          }
        }
        .tint(palette.railInk)
    } else {
      content
    }
  }
}
