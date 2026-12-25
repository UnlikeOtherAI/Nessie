import UIKit

/// In large-phone landscape the Clients menu sits beside the same detail controller the phone uses in portrait.
extension PhoneStackHost {
  private static let clients = "/comms"

  private var phoneClientsMenu: MenuScreenController? { phoneClientsColumn?.topViewController as? MenuScreenController }

  func setPhoneClientsSplit(_ enabled: Bool) {
    guard enabled != (phoneClientsColumn != nil) else { return }
    if enabled {
      phoneClientsColumn = UINavigationController(rootViewController: menuScreen(Self.clients))
      attachPhoneClientsColumn()
      applyPalette(force: true)
      refreshPhoneClientsBar()
      if screens.count > 1, let previousMenu = screens.first as? MenuScreenController,
         samePage(previousMenu.address, Self.clients) {
        show(Array(screens.dropFirst()), animated: false)
      }
    } else {
      detachPhoneClientsColumn()
      phoneClientsColumn = nil
      if let route, route.parent != nil,
         let top = screens.last as? ChatScreenController, top.ledgerKey == route.key,
         !(screens.first is MenuScreenController) {
        // The phone's Back path uses its menu again. Keep the detail and its SwiftUI state.
        show([menuScreen(Self.clients)] + screens, animated: false)
      }
    }
    if let surface { layout(surface.bounds) }
  }

  func attachPhoneClientsColumn() {
    guard let column = phoneClientsColumn, column.parent == nil,
          let parent = navigation.parent, let surface else { return }
    parent.addChild(column)
    surface.addSubview(column.view)
    column.didMove(toParent: parent)
  }

  func detachPhoneClientsColumn() {
    guard let column = phoneClientsColumn, column.parent != nil else { return }
    column.willMove(toParent: nil)
    column.view.removeFromSuperview()
    column.removeFromParent()
  }

  func layoutPhoneColumns(_ bounds: CGRect) {
    let detail: CGRect
    if let column = phoneClientsColumn, let surface {
      let leading: CGRectEdge = surface.effectiveUserInterfaceLayoutDirection == .rightToLeft ? .maxXEdge : .minXEdge
      let split = bounds.divided(atDistance: min(260, floor(bounds.width * 0.35)), from: leading)
      if column.view.frame != split.slice { column.view.frame = split.slice }
      detail = split.remainder
    } else {
      detail = bounds
    }
    if navigation.view.frame != detail { navigation.view.frame = detail }
  }

  /// The core's rows for the column: it tells the list apart from the history, by the section.
  func showPhoneClientsMenu() {
    guard let sidebar = phoneClientsMenu, let menu = core.menus[Self.clients],
          menu.generation == route?.generation else { return }
    sidebar.update(menu)
    refreshPhoneClientsBar()
  }

  func refreshPhoneClientsBar() {
    guard let sidebar = phoneClientsMenu else { return }
    StackBarBuilder.applyColumn(
      columnBar, title: sidebar.state.snapshot?.model.label ?? L("Clients"), team: true,
      extra: attention(in: "/comms").map { StackBarBuilder.attentionItem(palette, open: $0) }, to: sidebar,
      palette: palette
    ) { [weak self] id in self?.send("stack", "bar", id, nil) }
  }
}
