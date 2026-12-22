import SwiftUI
import UIKit

/// What a bar's controls do. The page keeps every handler; the bar names what was pressed.
struct StackBarActions {
  let perform: (_ id: String, _ entry: String?) -> Void
  let back: () -> Void
}

/// A bar control drawn by SwiftUI keeps its hosting controller alive with the item.
final class HostedBarItem: UIBarButtonItem {
  var host: UIViewController?
  var fittedWidth: NSLayoutConstraint?
  /// The header of a tab's first screen that this item leads (`TabHeader.swift`).
  var tab: TabHeaderBar?
  /// What the team switcher does now. The same control stays while the rest of its bar changes.
  fileprivate var team: TeamPress?
}

private final class TeamPress {
  var open: () -> Void
  init(_ open: @escaping () -> Void) { self.open = open }
}

@MainActor
enum StackBarBuilder {
  /// Draw `bar` in `screen`'s navigation item. `root` is the bottom of the stack, where the
  /// system offers no Back of its own; `rootBack` is false where that screen has no Back at all.
  /// `pushedBack` keeps the system Back button visible on a pushed menu whose own descriptor has no leading control.
  static func apply(
    _ bar: StackBar?, to screen: UIViewController, root: Bool, rootBack: Bool = true,
    pushedBack: Bool = false, palette: ChatPalette, actions: StackBarActions
  ) {
    let item = screen.navigationItem
    item.backButtonDisplayMode = .minimal
    if item.pinnedTrailingGroup != nil { item.pinnedTrailingGroup = nil }
    guard let bar else {
      item.title = nil
      item.titleView = nil
      item.leftBarButtonItem = nil
      item.rightBarButtonItems = nil
      item.hidesBackButton = root
      return
    }
    let team = bar.leading == "team"
    // A team leading owns the title lane; the page keeps the screen's accessible heading.
    title(team ? "" : bar.title, subtitle: team ? nil : bar.subtitle, on: item, palette: palette)
    item.hidesBackButton = true
    if team {
      let control = teamItem(item.leftBarButtonItem, label: bar.leadingLabel, palette: palette) {
        actions.perform("team", "16")
      }
      if item.leftBarButtonItem !== control { item.leftBarButtonItem = control }
    } else {
      item.leftBarButtonItem = nil
    }
    if bar.leading == "back" {
      if root, !rootBack {
        // Nothing leads: the title stands alone.
      } else if root {
        let back = UIBarButtonItem(
          title: nil, image: UIImage(systemName: "chevron.backward"),
          primaryAction: UIAction { _ in actions.back() }, menu: nil)
        back.accessibilityLabel = bar.leadingLabel
        item.leftBarButtonItem = back
      } else {
        // UIKit reads `backAction` from the previous controller in the stack; `refreshBars()` binds it there.
        item.hidesBackButton = false
      }
    } else if !team, !root, pushedBack {
      item.hidesBackButton = false
    }
    var trailing = bar.items.filter { $0.kind != "account" && $0.kind != "focus" }.map { control($0, palette, actions) }
    if !bar.overflow.isEmpty { trailing.append(more(bar.overflow, actions)) }
    trailing += bar.items.filter { $0.kind == "focus" }.map { control($0, palette, actions) }
    trailing += bar.items.filter { $0.kind == "account" }.map { control($0, palette, actions) }
    // UIKit lists the trailing-most control first.
    item.rightBarButtonItems = trailing.reversed()
  }

  /// The iPad's list column: the shell's own controls beside the sections or a section's list.
  /// A column that narrow has room for the account and one More, so everything else folds into it.
  static func applyColumn(
    _ bar: StackBar?, title: String?, team: Bool, extra: UIBarButtonItem?, to screen: UIViewController,
    palette: ChatPalette, actions: StackBarActions
  ) {
    let item = screen.navigationItem
    item.backButtonDisplayMode = .minimal
    item.title = title
    item.leftBarButtonItem = team && bar?.leading == "team"
      ? teamItem(nil, label: bar?.leadingLabel, palette: palette) { actions.perform("team", "16") } : nil
    var trailing: [UIBarButtonItem] = []
    if let extra { trailing.append(extra) }
    if let bar {
      let all = bar.items + bar.overflow
      let folded = all.filter { $0.kind != "account" }
      if !folded.isEmpty { trailing.append(more(folded, actions)) }
      trailing += all.filter { $0.kind == "account" }.map { control($0, palette, actions) }
    }
    // UIKit lists the trailing-most control first.
    item.rightBarButtonItems = trailing.reversed()
  }

  private static func title(_ title: String, subtitle: String?, on item: UINavigationItem, palette: ChatPalette) {
    item.title = title
    if #available(iOS 26.0, *) {
      item.subtitle = subtitle
      item.titleView = nil
      return
    }
    guard let subtitle, !subtitle.isEmpty else {
      item.titleView = nil
      return
    }
    let ink = UIColor(palette.railInk)
    let heading = UILabel()
    heading.text = title
    heading.font = .preferredFont(forTextStyle: .headline)
    heading.textColor = ink
    let detail = UILabel()
    detail.text = subtitle
    detail.font = .preferredFont(forTextStyle: .caption1)
    detail.textColor = ink.withAlphaComponent(0.75)
    let stack = UIStackView(arrangedSubviews: [heading, detail])
    stack.axis = .vertical
    stack.alignment = .center
    stack.isAccessibilityElement = true
    stack.accessibilityTraits = .header
    stack.accessibilityLabel = title + ", " + subtitle
    item.titleView = stack
  }

  private static func image(_ symbol: String?) -> UIImage? {
    symbol.flatMap { UIImage(systemName: $0) }
  }

  static func control(_ item: StackBar.Item, _ palette: ChatPalette, _ actions: StackBarActions) -> UIBarButtonItem {
    let label = item.badge > 0 ? item.label + ", " + String(item.badge) : item.label
    if item.kind == "account" {
      let button = accountItem(label: item.label, palette: palette) { actions.perform(item.id, nil) }
      button.isEnabled = !item.disabled
      return button
    }
    let button: UIBarButtonItem
    if item.kind == "menu" {
      let glyph = image(item.symbol)
      button = UIBarButtonItem(
        title: glyph == nil ? item.label : nil, image: glyph, primaryAction: nil,
        menu: menu(item.entries, owner: item.id, actions))
    } else {
      let symbol = item.kind == "focus" ? (item.checked ? "moon.fill" : "moon") : item.symbol
      let glyph = image(symbol)
      button = UIBarButtonItem(
        title: glyph == nil ? item.label : nil, image: glyph,
        primaryAction: UIAction { _ in actions.perform(item.id, nil) }, menu: nil)
      button.isSelected = item.selected || (item.kind == "toggle" && item.checked)
      if item.primary && glyph == nil { button.style = .done }
    }
    button.isEnabled = !item.disabled
    button.accessibilityLabel = label
    if item.kind == "focus" { button.accessibilityValue = L(item.checked ? "On" : "Off") }
    if item.danger { button.tintColor = UIColor(palette.danger) }
    if #available(iOS 26.0, *), item.badge > 0 { button.badge = .count(item.badge) }
    return button
  }

  /// The page's menu, drawn as the system's: separators become groups, notes become quiet rows.
  private static func menu(_ entries: [StackBar.Entry], owner: String, _ actions: StackBarActions) -> UIMenu {
    var groups: [[UIMenuElement]] = [[]]
    for entry in entries {
      switch entry.kind {
      case "separator":
        groups.append([])
      case "note":
        groups[groups.count - 1].append(UIAction(title: entry.label ?? "", attributes: .disabled) { _ in })
      default:
        let id = entry.id
        let action = UIAction(
          title: entry.label ?? "", image: image(entry.symbol),
          attributes: entry.disabled == true ? .disabled : [],
          state: entry.checked == true ? .on : .off
        ) { _ in actions.perform(owner, id) }
        if let detail = entry.detail, !detail.isEmpty { action.subtitle = detail }
        groups[groups.count - 1].append(action)
      }
    }
    let filled = groups.filter { !$0.isEmpty }
    if filled.count <= 1 { return UIMenu(children: filled.first ?? []) }
    return UIMenu(children: filled.map { UIMenu(options: .displayInline, children: $0) })
  }

  /// Controls that did not fit keep their order and their own behaviour inside More.
  static func more(_ items: [StackBar.Item], _ actions: StackBarActions) -> UIBarButtonItem {
    let children: [UIMenuElement] = items.map { item in
      if item.kind == "menu" {
        return UIMenu(title: item.label, image: image(item.symbol), children: menu(item.entries, owner: item.id, actions).children)
      }
      let action = UIAction(
        title: item.label, image: image(item.kind == "focus" ? "moon" : item.symbol),
        attributes: item.disabled ? .disabled : [], state: item.checked || item.selected ? .on : .off
      ) { _ in actions.perform(item.id, nil) }
      if item.badge > 0 { action.subtitle = String(item.badge) }
      return action
    }
    let button = UIBarButtonItem(
      title: nil, image: UIImage(systemName: "ellipsis"), primaryAction: nil, menu: UIMenu(children: children))
    let waiting = items.reduce(0) { $0 + $1.badge }
    button.accessibilityLabel = L("More actions")
    if waiting > 0 {
      button.accessibilityValue = String(waiting)
      if #available(iOS 26.0, *) { button.badge = .count(waiting) }
    }
    return button
  }

  static func hosted<Content: View>(_ content: Content, palette: ChatPalette) -> HostedBarItem {
    let host = UIHostingController(rootView: LocalizedChatRoot(palette: palette, content: content))
    host.view.backgroundColor = .clear
    host.sizingOptions = .intrinsicContentSize
    // The bar gives a custom view the room its constraints ask for. Without them the control
    // drew at its full width but took presses only on its first few points.
    let size = host.sizeThatFits(in: CGSize(width: 260, height: 44))
    host.view.translatesAutoresizingMaskIntoConstraints = false
    let width = host.view.widthAnchor.constraint(equalToConstant: max(36, size.width.rounded(.up)))
    let height = host.view.heightAnchor.constraint(equalToConstant: max(36, size.height.rounded(.up)))
    NSLayoutConstraint.activate([width, height])
    let item = HostedBarItem(customView: host.view)
    item.host = host
    item.fittedWidth = width
    // The team mark and the account picture are whole controls, not glyphs on shared glass.
    if #available(iOS 26.0, *) { item.hidesSharedBackground = true }
    return item
  }

  private static func teamItem(
    _ kept: UIBarButtonItem?, label: String?, palette: ChatPalette, open: @escaping () -> Void
  ) -> UIBarButtonItem {
    if let kept = kept as? HostedBarItem, let press = kept.team {
      press.open = open
      kept.accessibilityLabel = label
      return kept
    }
    let press = TeamPress(open)
    let item = hosted(StackTeamControl { press.open() }, palette: palette)
    item.team = press
    item.accessibilityLabel = label
    return item
  }

  private static func accountItem(label: String, palette: ChatPalette, open: @escaping () -> Void) -> UIBarButtonItem {
    let item = hosted(StackAccountControl(label: label, open: open), palette: palette)
    item.accessibilityLabel = label
    return item
  }
}

/// The team switcher, as the Channels home draws it, from the identity the shell publishes.
private struct StackTeamControl: View {
  @EnvironmentObject private var palette: ChatPalette
  let open: () -> Void

  var body: some View {
    ChannelsTeamButton(
      name: palette.values["teamName"] ?? "", photo: palette.values["teamPhoto"] ?? "",
      availableWidth: 190, open: open)
  }
}

private struct StackAccountControl: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject private var sessions = ChatSessions.shared
  let label: String
  let open: () -> Void

  private var activeAPI: ChatAPI? {
    sessions.sessions.values.first { $0.isActive && !$0.userID.isEmpty }
  }

  private var resolvedPhoto: String {
    if let published = palette.values["userPhoto"], !published.isEmpty {
      return published
    }
    guard let api = activeAPI else { return "" }
    let me = (api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation))?.me["user"] ?? .null
    return ChatAvatarSpec.person(
      id: api.userID, uoaSub: me["uoaSub"].text,
      attachment: me["avatarAttachmentId"].text, remote: me["avatarUrl"].text) ?? ""
  }

  var body: some View {
    Button(action: open) {
      ChatAvatar(
        name: palette.values["userName"] ?? label, photo: resolvedPhoto, size: 36,
        background: palette.accent, foreground: palette.onAccent, border: palette.rail,
        presence: palette.values["presence"], round: true
      )
      .environment(\.chatAPI, activeAPI)
      .drawingGroup()
    }
    .buttonStyle(.plain)
    .accessibilityLabel(label)
  }
}
