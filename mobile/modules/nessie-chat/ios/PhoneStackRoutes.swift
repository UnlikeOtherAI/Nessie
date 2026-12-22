import Combine
import os
import SwiftUI
import UIKit

extension PhoneStackHost {
  func destination(_ message: StackMessage) {
    guard let kind = message.kind, let key = message.key, let address = message.address,
      let generation = message.generation else { return }
    if message.clientsSplit == true, let previous = route, previous.generation != generation { idle() }
    if route?.key != key {
      phoneClientsMenu?.menuOwner = nil
      for waiter in barWaiters.values { waiter.cancel() }
      barWaiters = [:]
      // Which of its layers the page stands on follows in its own message.
      if kind != "chat" { layer = nil }
      if kind != "web" { poppedToWeb = nil }
      if pendingBackKey != key { pendingBackKey = nil }
    }
    route = Route(
      kind: kind, key: key, address: address, generation: generation, parent: message.parent,
      depth: max(0, message.depth ?? 0))
    setPhoneClientsSplit(message.clientsSplit == true && pad == nil)
    if navigation.isNavigationBarHidden { navigation.setNavigationBarHidden(false, animated: false) }
    pad?.routed()
    reconcile()
  }

  func reconcile() {
    guard let route, pendingBackKey != route.key else { return }
    if pad == nil, shouldDeferForPendingTab(route.address) { return }
    if routedMailCompose?.key != route.key || route.kind != "chat" { dismissRoutedMailCompose() }
    if route.kind == "chat", let mail = ChatPath.connectedMailRoute(route.address) {
      if let api = admittedRouteSession(route) { reconcileInbox(route, inboxRoute: mail, api: api) }
      return
    }
    if route.kind == "chat", let inboxRoute = ChatPath.inboxRoute(route.address), let api = activeInboxSession(route) {
      reconcileInbox(route, inboxRoute: inboxRoute, api: api)
      return
    }
    if let pad, pad.supplementaryController != nil {
      let keepSupplementary = route.kind == "chat" && (route.parent.flatMap(ChatPath.inboxRoute) != nil)
      if !keepSupplementary {
        pad.setSupplementary(nil)
      }
    }
    if (pad != nil || phoneClientsColumn != nil), route.kind != "menu" {
      reconcileDetail(route)
      return
    }
    switch route.kind {
    case "menu": reconcileMenu(route)
    case "chat": reconcileChat(route)
    default: reconcileWeb(route)
    }
  }

  func admittedRouteSession(_ route: Route) -> ChatAPI? {
    guard let owner = admissions.first(where: {
      $0.value.routeKey == route.key && $0.value.generation == route.generation && $0.value.path == route.address
    })?.key, let api = sessions[owner], api.isActive,
      api.generation == route.generation, api.path == route.address else { return nil }
    return api
  }

  func activeInboxSession(_ route: Route) -> ChatAPI? {
    if let owner = admissions.first(where: {
      $0.value.routeKey == route.key && $0.value.generation == route.generation
    })?.key, let api = sessions[owner], api.isActive, api.generation == route.generation,
       samePage(api.path, route.address) {
      return api.path == route.address ? api : (api.childPage(route.address) ?? api)
    }
    if let homeAPI = homeSession(route) {
      return home?.store.page(route.address) ?? homeAPI.childPage(route.address) ?? homeAPI
    }
    if let fallback = sessions.values.first(where: { $0.isActive && $0.generation == route.generation }) {
      return fallback.path == route.address ? fallback : (fallback.childPage(route.address) ?? fallback)
    }
    return nil
  }

  /// The person chose another tab a moment ago: what arrives next replaces the stack.
  func takeTabSwitch() -> Bool {
    defer { tabSwitchAt = nil }
    if pendingTab != nil { return true }
    return tabSwitchAt.map { Date().timeIntervalSince($0) < 1.5 } ?? false
  }

  var sessions: [String: ChatAPI] { ChatSessions.shared.sessions }

  func homeSession(_ route: Route) -> ChatAPI? {
    guard let owner = homeOwner, let api = sessions[owner], api.isActive, api.generation == route.generation,
      api.path == "/channels-home" else { return nil }
    return api
  }

  // MARK: - Routes

  /// A section's list is the bottom of the stack. Returning to it pops whatever the page pushed.
  func reconcileMenu(_ route: Route) {
    webPush?.cancel()
    webPush = nil
    clearPendingTabIfMatched(route.address)
    let switching = takeTabSwitch()
    if route.address == "/channels", let api = homeSession(route) {
      if let home = screens.first as? HomeScreenController, home.api === api {
        // The conversations and inbox views the home opened are its own; only the page's screens leave.
        let kept = screens.prefix {
          $0 is HomeScreenController
            || ($0 as? ChatScreenController)?.homeOwned == true
            || ($0 as? InboxScreenController)?.homeOwned == true
        }
        show(Array(kept), animated: true)
      } else if let home = screens.first as? HomeScreenController, home.matchesCachedScope(of: api) {
        home.attach(api: api) { [weak self] id, value in
          self?.send(api.owner, id, value, nil)
        }
        settle()
      } else if let retained = takeRetainedHome(for: api) {
        replaceRoot(retained)
      } else {
        replaceRoot(homeScreen(api))
      }
      return
    }
    if route.address == "/channels", (screens.first as? HomeScreenController)?.isCachedOnly == true {
      return
    }
    // The list is published a moment after its route. Returning to a list this stack still
    // holds does not wait for that: it is there already, and takes the newer rows when they come.
    let published = menus[route.key].flatMap { $0.generation == route.generation ? $0 : nil }
      ?? Self.normalizedAddress(route.address).flatMap {
        let cached = menusByAddress[$0]
        return cached?.generation == route.generation ? cached : nil
      }
    let idleRoot = screens.count == 1
      && (screens.first as? WebScreenController).map { $0.ledgerKey == nil && $0.layerKey == nil } == true
    if !switching && !screens.isEmpty && !idleRoot && samePage(route.address, "/settings") {
      if let index = screens.lastIndex(where: {
        ($0 as? MenuScreenController).map {
          samePage($0.address, "/settings") || ($0.menuID != nil && $0.menuID == published?.model.id)
        } == true
      }), let target = screens[index] as? MenuScreenController {
        if let published {
          target.update(owner: published.owner, routeKey: published.routeKey, revision: published.revision, model: published.model)
        }
        target.routeKey = route.key
        target.address = route.address
        if target.layerKey == nil { target.layerKey = layer }
        show(Array(screens[...index]), animated: index != screens.count - 1)
      } else {
        let pushed = menuScreen(route)
        if let published {
          pushed.update(owner: published.owner, routeKey: published.routeKey, revision: published.revision, model: published.model)
        }
        show(screens + [pushed], animated: true)
      }
      refreshBars()
      return
    }
    if !switching, let root = screens.first as? MenuScreenController,
      samePage(root.address, route.address) || (root.menuID != nil && root.menuID == published?.model.id) {
      if let published {
        root.update(owner: published.owner, routeKey: published.routeKey, revision: published.revision, model: published.model)
      }
      root.routeKey = route.key
      root.address = route.address
      if root.layerKey == nil { root.layerKey = layer }
      show([root], animated: true)
    } else if let published {
      let root = menuScreen(route)
      root.update(owner: published.owner, routeKey: published.routeKey, revision: published.revision, model: published.model)
      replaceRoot(root)
    } else if switching || !(screens.first is MenuScreenController) || !samePage((screens.first as? MenuScreenController)?.address, route.address) {
      // A tab the person just chose shows its own empty surface rather than the previous tab.
      replaceRoot(menuScreen(route))
    }
    refreshBars()
  }

  func homeScreen(_ api: ChatAPI, inSplitColumn: Bool = false) -> HomeScreenController {
    let home = HomeScreenController(api: api, palette: palette, inSplitColumn: inSplitColumn) { [weak self] id, value in
      self?.send(api.owner, id, value, nil)
    }
    home.homeNavigation.open = { [weak self] path in self?.openFromHome(path) }
    home.homeNavigation.conversation = { [weak self] id, value in self?.conversation(nil, id, value) }
    return home
  }

  func syncPadHome() {
    guard let pad else { return }
    let activeAPI: ChatAPI? = homeOwner.flatMap { owner in
      guard let api = sessions[owner], api.isActive, api.path == "/channels-home" else { return nil }
      return api
    }
    if let activeAPI {
      if let cachedHome = pad.homeController, cachedHome.matchesCachedScope(of: activeAPI) {
        cachedHome.attach(api: activeAPI) { [weak self] id, value in
          self?.send(activeAPI.owner, id, value, nil)
        }
      } else if pad.homeController?.api !== activeAPI {
        pad.setHome(homeScreen(activeAPI, inSplitColumn: true))
      }
    } else if pad.homeController != nil, pad.homeController?.isCachedOnly != true {
      pad.setHome(nil)
    }
  }

  func menuScreen(_ route: Route) -> MenuScreenController {
    let screen = MenuScreenController(routeKey: route.key, address: route.address, palette: palette) {
      [weak self] owner, revision, id, value in
      self?.send("menu/" + owner, id, value, revision)
    }
    screen.layerKey = layer
    return screen
  }

  /// A conversation the page's ledger admitted. It goes over whatever is on screen, or back
  /// to where it already is.
  func reconcileChat(_ route: Route) {
    webPush?.cancel()
    webPush = nil
    guard let owner = admissions.first(where: {
      $0.value.routeKey == route.key && $0.value.generation == route.generation
    })?.key, let api = sessions[owner], api.isActive, api.generation == route.generation, api.path == route.address
    else { return }
    clearPendingTabIfMatched(route.address)
    if let index = screens.lastIndex(where: {
      guard let chat = $0 as? ChatScreenController, !chat.homeOwned else { return false }
      return chat.api.drafts === api.drafts && samePage(chat.path, route.address)
    }), let chat = screens[index] as? ChatScreenController {
      _ = takeTabSwitch()
      chat.bind(api, ledgerKey: route.key)
      show(Array(screens[...index]), animated: true)
      return
    }
    let chat = takeRetainedTabRoot(for: route, api: api) ?? ChatScreenController(
      api: api, path: api.path, ledgerKey: route.key,
      titleHint: (screens.last as? MenuScreenController)?.pressedTitle, palette: palette
    ) { [weak self] screen, id, value in self?.conversation(screen, id, value) }
    if let top = screens.last as? ChatScreenController, top.api.isAdminPage && api.isAdminPage,
      isAgentsTab(top.path) && isAgentsTab(route.address) {
      show(Array(screens.dropLast()) + [chat], animated: false)
    } else if takeTabSwitch() || screens.isEmpty || navigation.isNavigationBarHidden
      || screens.first is TabLoadingScreenController {
      show(rootBeneath(route) + [chat], animated: false, fade: true)
    } else if let top = screens.last as? WebScreenController,
      samePage(top.address, route.address),
      top.ledgerKey == route.key || (route.parent.map { !samePage(top.address, $0) } ?? true) {
      // The same conversation, handed from the page to the app: it changes in place.
      show(Array(screens.dropLast()) + [chat], animated: false, fade: true)
    } else if screens.count == 1, let idle = screens.first as? WebScreenController, idle.ledgerKey == nil,
      route.parent != nil {
      // The app opened on this conversation: its list is beneath it, as Back expects.
      show(rootBeneath(route) + [chat], animated: false, fade: true)
    } else {
      show(screens + [chat], animated: true)
    }
  }

  /// What a conversation opened cold rests on: the Channels home when it leads back there.
  func rootBeneath(_ route: Route) -> [UIViewController] {
    guard let parent = route.parent else { return [] }
    if samePage(parent, "/channels"), let api = homeSession(route) { return [homeScreen(api)] }
    let parentRoute = Route(kind: "menu", key: "", address: parent, generation: route.generation, parent: nil)
    return [menuScreen(parentRoute)]
  }

  private func isAgentsTab(_ path: String) -> Bool {
    ["/admin/agents", "/admin/site-agents", "/admin/agent-store"].contains { samePage(path, $0) }
  }

  func samePage(_ left: String?, _ right: String) -> Bool {
    guard let left else { return false }
    return left.split(separator: "?").first == right.split(separator: "?").first
  }

  /// A page of the web app. While one is already on top, the page itself says which of its
  /// layers shows; a route alone moves nothing then.
  func reconcileWeb(_ route: Route) {
    clearPendingTabIfMatched(route.address)
    if takeTabSwitch() || navigation.viewControllers.isEmpty || screens.first is TabLoadingScreenController {
      let root = webScreen(layer: layer, title: nil)
      root.hold(until: .route(route.key))
      replaceRoot(root)
      settlePainted(root)
      return
    }
    if screens.last is WebScreenController {
      // Which screen this route belongs to is known once the page says where it stands.
      return
    }
    if let chat = screens.last as? ChatScreenController,
      samePage(chat.path, route.address),
      chat.ledgerKey == route.key
        || (!chat.homeOwned && (route.parent.map { !samePage(chat.path, $0) } ?? true)) {
      // The same conversation, handed from the app to the page: it changes in place.
      let web = webScreen(layer: layer, title: chat.navigationItem.title)
      web.hold(until: .route(route.key))
      show(Array(screens.dropLast()) + [web], animated: false, fade: true)
      settlePainted(web)
      return
    }
    if let index = screens.lastIndex(where: { ($0 as? WebScreenController)?.ledgerKey == route.key }),
      let web = screens[index] as? WebScreenController {
      show(Array(screens[...index]), animated: true)
      web.reveal()
      return
    }
    // A native screen is on top and the page's screen goes over it. The page names the layer
    // in the message that follows; a stack it has only just mounted reports where it stands.
    webPush?.cancel()
    let key = route.key
    let push = DispatchWorkItem { [weak self] in
      guard let self, self.route?.key == key else { return }
      self.pushWeb(layer: self.layer, wait: .route(key))
    }
    webPush = push
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.09, execute: push)
  }
}
