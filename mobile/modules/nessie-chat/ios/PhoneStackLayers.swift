import SwiftUI
import UIKit

/// The page's own layers inside the phone's navigation stack, and the conversations the
/// Channels home opens there.
extension PhoneStackHost {
  // MARK: - The page's layers

  /// The page is about to show another of its layers and is holding the present one on screen.
  func change(id: Int, forward: Bool, to: String) {
    if (screens.last as? WebScreenController)?.awaitsRoute == true {
      // The page is still on its way to the tab the person chose; nothing of it shows yet.
      keeper.call("__nessieStackCommit", [id])
      layer = to
      return
    }
    let scheduled = webPush != nil
    webPush?.cancel()
    webPush = nil
    let top = screens.last as? WebScreenController
    let arrived = top?.layerKey == to
    // Its picture first: the commit is what lets the page draw the next layer.
    if let top, keeper.host === top, !arrived, top.layerKey != nil { top.freeze(keeper.picture()) }
    keeper.call("__nessieStackCommit", [id])
    layer = to
    if forward {
      poppedToWeb = nil
      if let top, top.layerKey == nil || arrived {
        // The screen its route pushed a moment ago, or one the person already stands on.
        top.layerKey = to
        top.hold(until: .change(id))
        settlePainted(top)
      } else if top != nil || scheduled {
        whenBarKnown(to) { [weak self] in self?.pushWeb(layer: to, wait: .change(id)) }
      }
    } else if let index = screens.lastIndex(where: { ($0 as? WebScreenController)?.layerKey == to }),
      let target = screens[index] as? WebScreenController {
      // Back to a screen this stack still holds, with the picture it kept.
      poppedToWeb = nil
      target.hold(until: .change(id))
      show(Array(screens[...index]), animated: true)
      settlePainted(target)
    } else if let top, poppedToWeb === top {
      // UIKit just interactively popped onto this web screen; adopt its layer without a second pop.
      poppedToWeb = nil
      top.layerKey = to
      top.hold(until: .change(id))
      settlePainted(top)
    } else if let top, route?.kind == "web" {
      // Back to a layer this stack never showed: the page landed above it. It goes beneath, then the pop.
      poppedToWeb = nil
      let target = webScreen(layer: to, title: bars[to]?.title)
      target.hold(until: .change(id))
      popOnto(Array(screens.dropLast()) + [target], from: top)
      settlePainted(target)
    } else if let menu = screens.last as? MenuScreenController, standsOn(menu) {
      // Back onto a section's list, which its route already returned to.
      poppedToWeb = nil
      menu.layerKey = to
    }
    refreshBars()
  }

  /// Where the page stands, without having moved: its first report, or a screen swapped in place.
  func stands(on key: String) {
    layer = key
    if let push = webPush, route?.kind == "web" {
      push.cancel()
      webPush = nil
      if let route { whenBarKnown(key) { [weak self] in self?.pushWeb(layer: key, wait: .route(route.key)) } }
      return
    }
    guard barWaiters[key] == nil else { return }
    if let web = screens.last as? WebScreenController, let route, route.kind == "web", !web.awaitsRoute {
      if web.layerKey != key {
        web.layerKey = key
        // Another page took this screen's place. Its bar follows when the page publishes it;
        // until then the screen shows no other page's title or controls.
        // The header every tab shares is the app's, and stays.
        if bars[key] == nil, web.bar != nil {
          web.bar = nil
          if !StackBarBuilder.isTab(web) {
            StackBarBuilder.apply(nil, to: web, root: screens.count == 1, palette: palette, actions: actions(key))
          }
        }
      }
      // The screen the page stands on is the one its current history entry belongs to.
      web.ledgerKey = route.key
      web.address = route.address
    } else if let menu = screens.last as? MenuScreenController, standsOn(menu) {
      menu.layerKey = key
    }
    refreshBars()
  }

  /// True when the list on screen is the one the page stands on, not a tab it is still on its way to.
  func standsOn(_ menu: MenuScreenController) -> Bool {
    guard let route, route.kind == "menu" else { return false }
    return samePage(menu.address, route.address)
  }

  /// A page that predates the stack's messages still draws its own motion inside one web
  /// screen. The bar it publishes names the layer that screen shows.
  func adoptWithoutReport(_ key: String) {
    layer = key
    if let web = screens.last as? WebScreenController, route?.kind == "web", !web.awaitsRoute {
      web.layerKey = key
    } else if let menu = screens.last as? MenuScreenController, standsOn(menu) {
      menu.layerKey = key
    }
  }

  /// A bar's title and controls are part of the screen: wait a moment for them before the push.
  func whenBarKnown(_ key: String, _ run: @escaping () -> Void) {
    for waiter in barWaiters.values { waiter.cancel() }
    barWaiters = [:]
    if bars[key] != nil { run(); return }
    let routeKey = route?.key
    let work = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.barWaiters[key] = nil
      guard self.layer == key, self.route?.key == routeKey else { return }
      run()
    }
    barWaiters[key] = work
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.07, execute: work)
  }

  func pushWeb(layer key: String?, wait: WebScreenWait) {
    guard route?.kind == "web" else { return }
    if let top = screens.last as? WebScreenController, top.layerKey == key || top.layerKey == nil {
      top.layerKey = key
      refreshBars()
      return
    }
    let hint = key.flatMap { bars[$0]?.title } ?? (screens.last as? MenuScreenController)?.pressedTitle
    let screen = webScreen(layer: key, title: hint)
    screen.hold(until: wait)
    show(screens + [screen], animated: true)
    settlePainted(screen)
    refreshBars()
  }

  func webScreen(layer key: String?, title: String?) -> WebScreenController {
    let screen = WebScreenController()
    screen.layerKey = key
    if route?.kind == "web" {
      screen.ledgerKey = route?.key
      screen.address = route?.address
    }
    screen.surface = UIColor(palette.surface)
    screen.rail = UIColor(palette.rail)
    screen.navigationItem.title = title
    screen.navigationItem.backButtonDisplayMode = .minimal
    screen.leaving = { [weak self] web in
      // The system is taking this screen away (an edge swipe): it keeps its picture as it goes.
      guard let self, self.keeper.host === web, !web.frozen else { return }
      web.freeze(self.keeper.picture())
    }
    screen.returned = { [weak self] web in
      guard let self, self.keeper.host === web, web.wait == nil, self.screens.last === web else { return }
      web.reveal()
    }
    return screen
  }

  func painted(id: Int?, key: String?) {
    if let id { paintedChanges = Array((paintedChanges + [id]).suffix(8)) }
    if let key { paintedRoutes = Array((paintedRoutes + [key]).suffix(8)) }
    for case let web as WebScreenController in screens where web.settles(id: id, key: key) { web.reveal() }
  }

  /// The page may have drawn before the screen that waits for it existed.
  func settlePainted(_ web: WebScreenController) {
    switch web.wait {
    case .change(let id): if paintedChanges.contains(id) { web.reveal() }
    case .route(let key): if paintedRoutes.contains(key) { web.reveal() }
    default: break
    }
  }

  // MARK: - Beside a list column

  /// Beside a pinned menu the first detail is the floor of the stack: choosing another row of the list
  /// replaces it, and only a screen that sits deeper in the page is pushed over it.
  func reconcileDetail(_ route: Route) {
    webPush?.cancel()
    webPush = nil
    _ = takeTabSwitch()
    pad?.homeController?.store.selectedPath = route.address
    let differentChannelFloor: Bool = {
      guard let firstChat = screens.first as? ChatScreenController else { return false }
      let oldParts = ChatPath.parts(firstChat.path)
      let newParts = ChatPath.parts(route.address)
      return oldParts.count >= 2 && newParts.count >= 2 && oldParts[0] == "channels"
        && newParts[0] == "channels" && oldParts[1] != newParts[1]
    }()
    let floor = route.depth <= PadColumns.floorDepth
      || differentChannelFloor
      || (screens.first is ChannelsEmptyFloorController)
      || (screens.first is PadInboxPlaceholderController)
    // A move from a hosted tab can land on another hosted surface (partial
    // move) or a native conversation. Both retain the tab as Back's target.
    let hostedThreadPush: Bool = {
      guard let web = screens.last as? WebScreenController, web.ledgerKey != route.key,
        let from = web.address else { return false }
      return ConversationRules.pushesThread(from: from, to: route.address)
    }()
    if route.kind == "chat" {
      guard let owner = admissions.first(where: {
        $0.value.routeKey == route.key && $0.value.generation == route.generation
      })?.key, let api = sessions[owner], api.isActive, api.generation == route.generation, api.path == route.address
      else { return }
      if let index = screens.lastIndex(where: {
        guard let chat = $0 as? ChatScreenController else { return false }
        return chat.api.drafts === api.drafts && samePage(chat.path, route.address)
      }), let chat = screens[index] as? ChatScreenController {
        chat.bind(api, ledgerKey: route.key)
        if phoneClientsColumn != nil, floor { show([chat], animated: false) }
        else { show(Array(screens[...index]), animated: true) }
        return
      }
      let chat = ChatScreenController(
        api: api, path: api.path, ledgerKey: route.key, titleHint: pad?.pressedTitle, palette: palette
      ) { [weak self] screen, id, value in self?.conversation(screen, id, value) }
      let pushesThread = (screens.last as? ChatScreenController).map { source in
        source.ledgerKey != route.key && source.api.drafts.scope == api.drafts.scope
          && ConversationRules.pushesThread(from: source.path, to: route.address)
      } ?? false
      if let top = screens.last as? WebScreenController,
        samePage(top.address, route.address),
        top.ledgerKey == route.key || (route.parent.map { !samePage(top.address, $0) } ?? true) {
        // The same conversation, handed from the page to the app: it changes in place.
        show(Array(screens.dropLast()) + [chat], animated: false, fade: true)
      } else if (floor && !pushesThread && !hostedThreadPush) || screens.isEmpty {
        show([chat], animated: false, fade: true)
      } else {
        show(screens + [chat], animated: true)
      }
      return
    }
    if samePage(route.address, "/channels") {
      if let defaultPath = pad?.homeController?.store.defaultDetailPath {
        openFromHome(defaultPath)
      } else {
        let loading = pad?.homeController?.store.menu == nil
        if !(screens.count == 1 && screens.first is ChannelsEmptyFloorController) {
          show([ChannelsEmptyFloorController(palette: palette, loading: loading)], animated: false, fade: !screens.isEmpty)
        }
      }
      return
    }
    if let index = screens.lastIndex(where: { ($0 as? WebScreenController)?.ledgerKey == route.key }),
      let retained = screens[index] as? WebScreenController, samePage(retained.address, route.address) {
      if index != screens.count - 1 || retained.wait != nil {
        retained.hold(until: .route(route.key))
        if index != screens.count - 1 { show(Array(screens[...index]), animated: true) }
        settlePainted(retained)
      }
      return
    }
    // A notice dismissal replaces the history key, and a tab can replace
    // the query. The hosted layer still owns this conversation.
    if let top = screens.last as? WebScreenController, samePage(top.address, route.address),
      ChatPath.parts(route.address).count == 4, ChatPath.parts(route.address)[2] == "threads" {
      top.ledgerKey = route.key
      top.address = route.address
      return
    }
    // A partial result stays hosted. It needs its own controller before a
    // replace (dismiss) can hand that entry to the native conversation.
    if hostedThreadPush, let previous = screens.last as? WebScreenController {
      if let key = previous.ledgerKey { paintedRoutes.removeAll { $0 == key } }
      if keeper.host === previous { previous.freeze(keeper.picture()) }
      let next = webScreen(layer: nil, title: nil)
      next.hold(until: .route(route.key))
      show(screens + [next], animated: true)
      settlePainted(next)
      return
    }
    // A tab opened in the hosted presenter is a new history entry even at iPad floor depth.
    let pushedSection = ChatPath.query(route.address, "tab") != nil && screens.contains { screen in
      guard let chat = screen as? ChatScreenController, chat.api.generation == route.generation else { return false }
      return chat.ledgerKey != route.key && samePage(chat.path, route.address)
    }
    guard floor && !pushedSection else {
      // A page that sits deeper goes over what is there, as on an iPhone.
      reconcileWeb(route)
      return
    }
    if let first = screens.first as? WebScreenController {
      // The page itself says which of its layers the floor shows. Screens above it leave:
      // by the pop they were pushed with when this is the way back, at once for another row.
      guard screens.count > 1 else { return }
      if first.ledgerKey == route.key {
        show([first], animated: true)
      } else {
        first.hold(until: .route(route.key))
        show([first], animated: false, fade: true)
        settlePainted(first)
      }
      return
    }
    let first = webScreen(layer: layer, title: pad?.pressedTitle ?? phoneClientsMenu?.pressedTitle)
    first.hold(until: .route(route.key))
    show([first], animated: false, fade: !navigation.viewControllers.isEmpty)
    settlePainted(first)
  }

  /// How deep a layer sits in the page's stack, read from its key (`section:depth:key`).
  func layerDepth(_ key: String) -> Int? {
    let parts = key.split(separator: ":", maxSplits: 2, omittingEmptySubsequences: false)
    return parts.count > 1 ? Int(parts[1]) : nil
  }

  // MARK: - The Channels home

  var home: HomeScreenController? { (screens.first as? HomeScreenController) ?? pad?.homeController }

  func openFromHome(_ path: String) {
    guard let home, let homeAPI = home.api, path.hasPrefix("/") else { return }
    if let inboxRoute = ChatPath.inboxRoute(path), case .mailCompose(let target) = inboxRoute {
      MailComposeSheetPresenter.present(api: homeAPI, target: target, palette: palette, from: container)
      return
    }
    let nativeDestination = ChatPath.canOpenFromChannels(path)
      || ClientsRoute(path: path) != nil || DevRoute(path: path) != nil
      || ProjectsRoute(path: path) != nil || FinanceRoute(path) != nil
    if pad != nil {
      home.store.selectedPath = path
      home.store.visited(path)
      let eventID = nativeDestination ? "navigate" : "present-web"
      send(homeAPI.owner, eventID, path, nil)
      return
    }
    if let inboxRoute = ChatPath.inboxRoute(path) {
      guard let api = home.store.page(path) else { return }
      if (screens.last as? InboxScreenController)?.path == path { return }
      let screen = inboxScreen(api: api, path: path, inboxRoute: inboxRoute, ledgerKey: nil)
      show(screens + [screen], animated: true)
      return
    }
    guard ChatPath.canOpenFromChannels(path) else {
      send(homeAPI.owner, nativeDestination ? "navigate" : "present-web", path, nil)
      return
    }
    if let index = screens.lastIndex(where: {
      ($0 as? ChatScreenController).map { $0.homeOwned && ChatPath.retainedKey($0.path) == ChatPath.retainedKey(path) } == true
    }), let existing = screens[index] as? ChatScreenController {
      if existing.path != path { existing.navigateInPlace(path) }
      if index != screens.count - 1 { show(Array(screens[...index]), animated: true) }
      return
    }
    guard let api = home.store.page(path) else { return }
    let chat = ChatScreenController(
      api: api, path: path, ledgerKey: nil, titleHint: nil, palette: palette
    ) { [weak self] screen, id, value in self?.conversation(screen, id, value) }
    home.store.visited(path)
    show(screens + [chat], animated: true)
  }

  /// What a conversation asks of its host. One the page admitted is the page's to answer;
  /// one the home opened stays native until it needs a screen that is not.
  func conversation(_ screen: ChatScreenController?, _ id: String, _ value: String) {
    if let screen, !screen.api.isActive { return }
    if let screen, !screen.homeOwned {
      send(screen.api.owner, id, value, nil)
      return
    }
    guard let home, let homeAPI = home.api else { return }
    switch id {
    case "navigate":
      openFromHome(value)
    case "back", "close":
      if let screen, screens.last === screen { show(Array(screens.dropLast()), animated: true) }
    case "present-web":
      send(homeAPI.owner, id, value.isEmpty ? (screen?.path ?? "/channels") : value, nil)
    default:
      // The web presenter validates present-message and opens that exact card, including replies.
      send(homeAPI.owner, id, value, nil)
    }
  }
}
