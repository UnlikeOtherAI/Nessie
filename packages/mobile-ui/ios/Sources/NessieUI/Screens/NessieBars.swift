import SwiftUI

/// One action in a bar.
public struct NessieBarAction: Identifiable {
  public let id: String
  public var icon: NessieIconName
  public var label: String
  public var badge: Int?
  public var disabled: Bool
  public var action: () -> Void

  public init(
    id: String? = nil, _ icon: NessieIconName, label: String, badge: Int? = nil, disabled: Bool = false,
    action: @escaping () -> Void
  ) {
    self.id = id ?? label
    self.icon = icon
    self.label = label
    self.badge = badge
    self.disabled = disabled
    self.action = action
  }
}

/// What the leading edge of a top bar does.
public enum NessieBarLeading {
  case none
  /// Goes back one screen.
  case back(() -> Void)
  /// Leaves a flow or a full-screen cover.
  case close(() -> Void)
  /// Opens the section menu.
  case menu(label: String? = nil, () -> Void)
}

/// The bar at the top of a screen: where you are, the way back, and at most two actions plus “More”.
/// `primary` is the action that finishes the screen, such as Send, and stands outermost.
/// Use it where the host draws its own chrome. Inside a `NavigationStack`, use `nessieTopBar` instead,
/// which dresses the system bar the same way.
public struct NessieTopBar: View {
  @Environment(\.nessieTheme) private var theme
  @Environment(\.nessieStrings) private var strings
  private let title: String
  private let subtitle: String?
  private let leading: NessieBarLeading
  private let actions: [NessieBarAction]
  private let overflow: [[NessieMenuItem]]
  private let primary: NessieBarAction?

  public init(
    _ title: String, subtitle: String? = nil, leading: NessieBarLeading = .none,
    actions: [NessieBarAction] = [], overflow: [[NessieMenuItem]] = [], primary: NessieBarAction? = nil
  ) {
    self.title = title
    self.subtitle = subtitle
    self.leading = leading
    self.actions = actions
    self.overflow = overflow
    self.primary = primary
  }

  @ViewBuilder private var leadingButton: some View {
    switch leading {
    case .none: Color.clear.frame(width: NessieSpace.s12, height: NessieSize.touchTarget)
    case .back(let action): NessieIconButton(.back, label: strings.back, action: action)
    case .close(let action): NessieIconButton(.close, label: strings.close, action: action)
    case .menu(let label, let action): NessieIconButton(.menu, label: label ?? strings.more, action: action)
    }
  }

  public var body: some View {
    let palette = theme.bar
    HStack(spacing: NessieSpace.s0) {
      leadingButton
      VStack(alignment: .leading, spacing: NessieSpace.s0) {
        Text(title).nessieText(.heading, .ink).lineLimit(1).accessibilityAddTraits(.isHeader)
        if let subtitle, !subtitle.isEmpty { Text(subtitle).nessieText(.caption, .inkMuted).lineLimit(1) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, NessieSpace.s4)
      ForEach(actions.prefix(2)) { NessieBarButton(item: $0) }
      if !overflow.isEmpty { NessieMoreButton(sections: overflow) }
      if let primary { NessieBarButton(item: primary) }
    }
    .padding(.horizontal, NessieSpace.s4)
    .frame(height: NessieSize.barHeight)
    .nessieScope(.bar)
    .background(palette.surface.ignoresSafeArea(edges: .top))
    .overlay(alignment: .bottom) {
      Rectangle().fill(palette.divider).frame(height: NessieSize.borderWidth)
    }
  }
}

private struct NessieBarButton: View {
  let item: NessieBarAction

  var body: some View {
    NessieIconButton(item.icon, label: item.label, badge: item.badge, action: item.action).disabled(item.disabled)
  }
}

private struct NessieHostDressesBarKey: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /// True inside a UIKit navigation controller that colours its own bar for every screen. `nessieTopBar`
  /// then gives the bar only a title and its buttons. Colouring it again would turn the arrow of the
  /// system's Back light on glass that is pale too, which cannot be read.
  public var nessieHostDressesBar: Bool {
    get { self[NessieHostDressesBarKey.self] }
    set { self[NessieHostDressesBarKey.self] = newValue }
  }
}

/// The bar's own colours, where no host sets them.
private struct NessieBarDress: ViewModifier {
  @Environment(\.nessieHostDressesBar) private var hostDressesBar
  let palette: NessiePalette

  func body(content: Content) -> some View {
    if hostDressesBar {
      content
    } else {
      content
        .toolbarBackground(palette.surface, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(palette.scheme, for: .navigationBar)
    }
  }
}

private struct NessieTopBarModifier: ViewModifier {
  @Environment(\.nessieTheme) private var theme
  @Environment(\.nessieStrings) private var strings
  let title: String
  let leading: NessieBarLeading
  let actions: [NessieBarAction]
  let overflow: [[NessieMenuItem]]
  let primary: NessieBarAction?

  @ViewBuilder private var leadingButton: some View {
    switch leading {
    case .none, .back: EmptyView()
    case .close(let action): NessieIconButton(.close, label: strings.close, action: action)
    case .menu(let label, let action): NessieIconButton(.menu, label: label ?? strings.more, action: action)
    }
  }

  func body(content: Content) -> some View {
    let palette = theme.bar
    content
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .modifier(NessieBarDress(palette: palette))
      .toolbar {
        ToolbarItem(placement: .topBarLeading) { leadingButton.nessieScope(.bar) }.nessiePlainBarItem()
        ToolbarItemGroup(placement: .topBarTrailing) {
          ForEach(actions.prefix(2)) { NessieBarButton(item: $0).nessieScope(.bar) }
          // The menu's own icons take the tint. The system decides whether the menu is light or dark, so
          // they need its label colour: the bar's ink is lost on a light menu.
          if !overflow.isEmpty {
            NessieMoreButton(sections: overflow).tint(Color(uiColor: .label)).nessieScope(.bar)
          }
          if let primary { NessieBarButton(item: primary).nessieScope(.bar) }
        }
        .nessiePlainBarItem()
      }
  }
}

extension ToolbarContent {
  /// Bar buttons are plain icons on the bar's own colour, as on Android. From iOS 26 the system puts
  /// a glass capsule behind them that takes its tint from the screen, not from the bar: on a light
  /// screen that is pale glass under the bar's light icons, which cannot be read.
  @ToolbarContentBuilder
  fileprivate func nessiePlainBarItem() -> some ToolbarContent {
    if #available(iOS 26.0, *) {
      sharedBackgroundVisibility(.hidden)
    } else {
      self
    }
  }
}

extension View {
  /// Dresses the system navigation bar of this screen: title, bar colours, at most two actions and “More”.
  /// The system supplies Back; pass `.close` or `.menu` for a screen at the root of a cover or a section.
  /// `primary` is the action that finishes the screen, such as Send, and stands outermost.
  /// Where a UIKit host already colours the bar, it sets `nessieHostDressesBar`.
  public func nessieTopBar(
    _ title: String, leading: NessieBarLeading = .none, actions: [NessieBarAction] = [],
    overflow: [[NessieMenuItem]] = [], primary: NessieBarAction? = nil
  ) -> some View {
    modifier(
      NessieTopBarModifier(title: title, leading: leading, actions: actions, overflow: overflow, primary: primary))
  }
}

/// What a page adds to a bar whose title it sets itself: plain icons in the bar's own ink, as `nessieTopBar`
/// draws them. In a bare `ToolbarItem` the same buttons take the screen's ink, which is lost on a dark bar.
public struct NessieBarItems<Items: View>: ToolbarContent {
  private let placement: ToolbarItemPlacement
  private let items: Items

  public init(placement: ToolbarItemPlacement = .topBarTrailing, @ViewBuilder items: () -> Items) {
    self.placement = placement
    self.items = items()
  }

  public var body: some ToolbarContent {
    ToolbarItem(placement: placement) {
      HStack(spacing: 0) { items }.tint(Color(uiColor: .label)).nessieScope(.bar)
    }
    .nessiePlainBarItem()
  }
}

/// One destination of a `NessieTabBar`.
public struct NessieTabItem<Value: Hashable>: Identifiable {
  public let value: Value
  public let title: String
  public let icon: NessieIconName
  public let badge: Int?
  public var id: Value { value }

  public init(_ value: Value, _ title: String, icon: NessieIconName, badge: Int? = nil) {
    self.value = value
    self.title = title
    self.icon = icon
    self.badge = badge
  }
}

/// The bar at the bottom of the app that switches between its sections. Three to five destinations;
/// it never holds an action.
public struct NessieTabBar<Value: Hashable>: View {
  @Environment(\.nessieTheme) private var theme
  @Binding private var selection: Value
  private let items: [NessieTabItem<Value>]

  public init(selection: Binding<Value>, items: [NessieTabItem<Value>]) {
    self._selection = selection
    self.items = items
  }

  private func tab(_ item: NessieTabItem<Value>, palette: NessiePalette) -> some View {
    let selected = item.value == selection
    return Button {
      selection = item.value
    } label: {
      VStack(spacing: NessieSpace.s2) {
        NessieIcon(item.icon, size: .lg)
          .overlay(alignment: .topTrailing) {
            if let badge = item.badge, badge > 0 {
              NessieBadge(badge, tone: .danger).offset(x: NessieSpace.s12, y: -NessieSpace.s4)
            }
          }
        Text(item.title).nessieText(.micro).lineLimit(1)
      }
      .foregroundStyle(selected ? palette.link : palette.inkMuted)
      .frame(maxWidth: .infinity, minHeight: NessieSize.bottomBarHeight)
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .accessibilityAddTraits(selected ? [.isSelected] : [])
  }

  public var body: some View {
    let palette = theme.bar
    HStack(spacing: NessieSpace.s0) {
      ForEach(items) { item in tab(item, palette: palette) }
    }
    .padding(.horizontal, NessieSpace.s4)
    .nessieScope(.bar)
    .background(palette.surface.ignoresSafeArea(edges: .bottom))
    .overlay(alignment: .top) {
      Rectangle().fill(palette.divider).frame(height: NessieSize.borderWidth)
    }
  }
}
