import UIKit

/// In large-phone landscape the Clients menu sits beside the same detail controller the phone uses in portrait.
extension PhoneStackHost {
  var phoneClientsMenu: MenuScreenController? { phoneClientsColumn?.topViewController as? MenuScreenController }

  func setPhoneClientsSplit(_ enabled: Bool) {
    guard enabled != (phoneClientsColumn != nil) else { return }
    if enabled, let route {
      let sidebar = menuScreen(Route(kind: "menu", key: route.key, address: "/comms",
        generation: route.generation, parent: nil))
      phoneClientsColumn = UINavigationController(rootViewController: sidebar)
      attachPhoneClientsColumn()
      setPhoneClientsMenuEnabled(!overlayOpen)
      applyPalette(force: true)
      refreshPhoneClientsBar()
      if screens.count > 1, let previousMenu = screens.first as? MenuScreenController,
         samePage(previousMenu.address, "/comms") {
        show(Array(screens.dropFirst()), animated: false)
      }
    } else {
      detachPhoneClientsColumn()
      phoneClientsColumn = nil
      if let route, route.kind == "chat", route.parent != nil,
         let top = screens.last as? ChatScreenController, top.ledgerKey == route.key,
         !(screens.first is MenuScreenController) {
        // The phone's Back path uses its menu again. Keep the detail and its SwiftUI state.
        let root = menuScreen(Route(kind: "menu", key: "", address: "/comms",
          generation: route.generation, parent: nil))
        root.layerKey = nil
        show([root] + screens, animated: false)
      }
    }
    for case let web as WebScreenController in screens { web.barIsRoot = screens.first !== web }
    refreshBars()
    if let surface { layout(surface.bounds) }
  }

  func attachPhoneClientsColumn() {
    guard let column = phoneClientsColumn, column.parent == nil,
          let parent = navigation.parent, let surface else { return }
    parent.addChild(column)
    surface.insertSubview(column.view, belowSubview: overlay)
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
    if keeper.parking.frame != detail { keeper.parking.frame = detail }
  }

  func showPhoneClientsMenu(_ menu: Menu) {
    guard let sidebar = phoneClientsMenu, let route, route.generation == menu.generation,
          route.key == menu.routeKey, menu.model.id == "clients" else { return }
    sidebar.update(owner: menu.owner, routeKey: menu.routeKey, revision: menu.revision, model: menu.model)
    refreshPhoneClientsBar()
  }

  func retirePhoneClientsMenu(owner: String) {
    guard let sidebar = phoneClientsMenu, sidebar.menuOwner == owner else { return }
    // Keep the rows in place during a dialog or publisher handoff. The retired owner takes no commands.
    sidebar.menuOwner = nil
  }

  func refreshPhoneClientsBar() {
    guard let sidebar = phoneClientsMenu else { return }
    StackBarBuilder.applyColumn(bars[Self.shellLayer], title: sidebar.state.snapshot?.model.label ?? L("Clients"),
      team: true, extra: nil, to: sidebar, palette: palette, actions: rootActions { Self.shellLayer })
  }

  func setPhoneClientsMenuEnabled(_ enabled: Bool) {
    phoneClientsColumn?.view.isUserInteractionEnabled = enabled
    phoneClientsColumn?.view.alpha = enabled ? 1 : 0.55
  }
}
