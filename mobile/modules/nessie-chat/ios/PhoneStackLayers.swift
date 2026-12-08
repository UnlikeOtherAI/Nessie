import SwiftUI
import UIKit

/// The page's own layers inside the phone's navigation stack, and the conversations the
/// Channels home opens there.
extension PhoneStackHost {
  // MARK: - The page's layers

  /// The page is about to show another of its layers and is holding the present one on screen.
  func change(id: Int, forward: Bool, to: String) {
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
      target.hold(until: .change(id))
      show(Array(screens[...index]), animated: true)
      settlePainted(target)
    } else if let top, route?.kind == "web" {
      // Back to a layer this stack never showed: the page landed above it. It goes beneath, then the pop.
      let target = webScreen(layer: to, title: bars[to]?.title)
      target.hold(until: .change(id))
      popOnto(Array(screens.dropLast()) + [target], from: top)
      settlePainted(target)
    } else if let menu = screens.last as? MenuScreenController {
      // Back onto a section's list, which its route already returned to.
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
    guard barWaiters.isEmpty else { return }
    if let web = screens.last as? WebScreenController, let route, route.kind == "web" {
      if web.layerKey != key {
        web.layerKey = key
        // Another page took this screen's place. Its bar follows when the page publishes it;
        // until then the screen shows no other page's title or controls.
        if bars[key] == nil, web.bar != nil {
          web.bar = nil
          StackBarBuilder.apply(nil, to: web, root: screens.count == 1, palette: palette, actions: actions(key))
        }
      }
      // The screen the page stands on is the one its current history entry belongs to.
      web.ledgerKey = route.key
      web.address = route.address
    } else if let menu = screens.last as? MenuScreenController, route?.kind == "menu" {
      menu.layerKey = key
    }
    refreshBars()
  }

  /// A page that predates the stack's messages still draws its own motion inside one web
  /// screen. The bar it publishes names the layer that screen shows.
  func adoptWithoutReport(_ key: String) {
    layer = key
    if let web = screens.last as? WebScreenController, route?.kind == "web" {
      web.layerKey = key
    } else if let menu = screens.last as? MenuScreenController, route?.kind == "menu" {
      menu.layerKey = key
    }
  }

  /// A bar's title and controls are part of the screen: wait a moment for them before the push.
  func whenBarKnown(_ key: String, _ run: @escaping () -> Void) {
    if bars[key] != nil { run(); return }
    barWaiters[key]?.cancel()
    let work = DispatchWorkItem { [weak self] in
      self?.barWaiters[key] = nil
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
      guard let self, self.keeper.host === web, web.wait == nil else { return }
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
    if route.kind == "chat" {
      guard let owner = admissions.first(where: {
        $0.value.routeKey == route.key && $0.value.generation == route.generation
      })?.key, let api = sessions[owner], api.isActive, api.generation == route.generation, api.path == route.address
      else { return }
      if let index = screens.lastIndex(where: {
        guard let chat = $0 as? ChatScreenController else { return false }
        return chat.ledgerKey == route.key || samePage(chat.path, route.address)
      }), let chat = screens[index] as? ChatScreenController {
        chat.bind(api, ledgerKey: route.key)
        if phoneClientsColumn != nil, floor { show([chat], animated: false) }
        else { show(Array(screens[...index]), animated: true) }
        return
      }
      let chat = ChatScreenController(
        api: api, path: api.path, ledgerKey: route.key, titleHint: pad?.pressedTitle, palette: palette
      ) { [weak self] screen, id, value in self?.conversation(screen, id, value) }
      if floor || screens.isEmpty {
        show([chat], animated: false, fade: true)
      } else if let top = screens.last as? WebScreenController, samePage(top.address, route.address) {
        // The same conversation, handed from the page to the app: it changes in place.
        show(Array(screens.dropLast()) + [chat], animated: false, fade: true)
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
    guard floor else {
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

  // MARK: - Inbox & Mail (native iPhone stack & iPad 3-column split)

  func reconcileInbox(_ route: Route, inboxRoute: ChatPath.InboxRoute, api: ChatAPI) {
    webPush?.cancel()
    webPush = nil

    if case .mailCompose(let target) = inboxRoute {
      if screens.isEmpty {
        let baseRoute = ChatPath.InboxRoute.mailInbox(account: target.account, folder: target.folder, filter: nil)
        let basePath = ChatPath.canonicalPath(for: baseRoute)
        let baseScreen = inboxScreen(api: api, path: basePath, inboxRoute: baseRoute, ledgerKey: route.key)
        show(rootBeneath(route) + [baseScreen], animated: false, fade: true)
      }
      MailComposeSheetPresenter.present(api: api, target: target, palette: palette, from: container)
      return
    }

    if let pad, pad.canShowSupplementary {
      reconcilePadInbox(route, inboxRoute: inboxRoute, api: api, pad: pad)
      return
    }
    pad?.setSupplementary(nil)

    if let index = screens.lastIndex(where: {
      guard let inbox = $0 as? InboxScreenController, !inbox.homeOwned else { return false }
      return inbox.ledgerKey == route.key || inbox.path == route.address
    }), let existing = screens[index] as? InboxScreenController {
      _ = takeTabSwitch()
      existing.bind(api, path: route.address, route: inboxRoute, ledgerKey: route.key)
      show(Array(screens[...index]), animated: true)
      return
    }

    let screen = inboxScreen(api: api, path: route.address, inboxRoute: inboxRoute, ledgerKey: route.key)
    if takeTabSwitch() || screens.isEmpty || navigation.isNavigationBarHidden {
      show(rootBeneath(route) + [screen], animated: false, fade: true)
    } else if let top = screens.last as? WebScreenController, samePage(top.address, route.address) {
      show(Array(screens.dropLast()) + [screen], animated: false, fade: true)
    } else if screens.count == 1, let idle = screens.first as? WebScreenController, idle.ledgerKey == nil,
              route.parent != nil {
      show(rootBeneath(route) + [screen], animated: false, fade: true)
    } else {
      show(screens + [screen], animated: true)
    }
  }

  private func reconcilePadInbox(
    _ route: Route,
    inboxRoute: ChatPath.InboxRoute,
    api: ChatAPI,
    pad: PadColumns
  ) {
    _ = takeTabSwitch()
    pad.homeController?.store.selectedPath = route.address
    switch inboxRoute {
    case .mailThread(let account, let threadID, let folder):
      let listRoute = ChatPath.InboxRoute.mailInbox(account: account, folder: folder, filter: nil)
      let listPath = ChatPath.canonicalPath(for: listRoute)
      if let sup = pad.supplementaryController, case .mailInbox = sup.inboxRoute {
        sup.bind(sup.api, path: sup.path, route: sup.inboxRoute, ledgerKey: sup.ledgerKey, selectedThreadID: threadID)
      } else {
        let supAPI = api.childPage(listPath) ?? api
        let sup = inboxScreen(
          api: supAPI, path: listPath, inboxRoute: listRoute, ledgerKey: nil, selectedThreadID: threadID
        )
        pad.setSupplementary(sup)
      }
      if let current = screens.first as? InboxScreenController,
         case .mailThread(let curAcc, let curThread, let curFolder) = current.inboxRoute,
         curAcc == account && curThread == threadID && curFolder == folder {
        current.bind(api, path: route.address, route: inboxRoute, ledgerKey: route.key)
        show([current], animated: false)
      } else {
        let detail = inboxScreen(api: api, path: route.address, inboxRoute: inboxRoute, ledgerKey: route.key)
        show([detail], animated: false, fade: !screens.isEmpty)
      }
    case .mailInbox, .threads, .unread:
      let selectedThread: String? = (screens.first as? InboxScreenController).flatMap {
        if case .mailThread(_, let threadID, _) = $0.inboxRoute { return threadID }
        return nil
      }
      if let existing = pad.supplementaryController {
        existing.bind(api, path: route.address, route: inboxRoute, ledgerKey: route.key, selectedThreadID: selectedThread)
        pad.setSupplementary(existing)
      } else {
        let sup = inboxScreen(
          api: api, path: route.address, inboxRoute: inboxRoute, ledgerKey: route.key, selectedThreadID: selectedThread
        )
        pad.setSupplementary(sup)
      }
      let keepsCurrentMailThread: Bool = {
        guard case .mailInbox(let account, _, _) = inboxRoute,
              let first = screens.first as? InboxScreenController,
              case .mailThread(let threadAccount, _, _) = first.inboxRoute
        else { return false }
        return account == nil || account == threadAccount
      }()
      if !keepsCurrentMailThread {
        show([PadInboxPlaceholderController(palette: palette)], animated: false, fade: !screens.isEmpty)
      }
    case .mailCompose:
      break
    }
  }

  func inboxScreen(
    api: ChatAPI,
    path: String,
    inboxRoute: ChatPath.InboxRoute,
    ledgerKey: String?,
    selectedThreadID: String? = nil
  ) -> InboxScreenController {
    InboxScreenController(
      api: api,
      path: path,
      route: inboxRoute,
      ledgerKey: ledgerKey,
      selectedThreadID: selectedThreadID,
      palette: palette
    ) { [weak self] screen, id, value in
      self?.inboxAction(screen, id, value)
    }
  }

  func inboxAction(_ screen: InboxScreenController?, _ id: String, _ value: String) {
    switch id {
    case "navigate":
      if let pad, pad.supplementaryController != nil, let nextInbox = ChatPath.inboxRoute(value) {
        switch nextInbox {
        case .mailCompose(let target):
          let api = screen?.api ?? home?.api
          if let api {
            MailComposeSheetPresenter.present(api: api, target: target, palette: palette, from: container)
          }
        case .mailThread(let account, let threadID, _):
          let api = screen?.api.childPage(value) ?? home?.store.page(value) ?? screen?.api
          if let api {
            if let sup = pad.supplementaryController {
              sup.bind(sup.api, path: sup.path, route: sup.inboxRoute, ledgerKey: sup.ledgerKey, selectedThreadID: threadID)
            }
            let detail = inboxScreen(api: api, path: value, inboxRoute: nextInbox, ledgerKey: nil)
            show([detail], animated: false, fade: true)
            _ = account
          }
        case .mailInbox, .threads, .unread:
          let api = screen?.api.childPage(value) ?? home?.store.page(value) ?? screen?.api
          if let api {
            let sup = inboxScreen(api: api, path: value, inboxRoute: nextInbox, ledgerKey: nil)
            pad.setSupplementary(sup)
            show([PadInboxPlaceholderController(palette: palette)], animated: false, fade: true)
          }
        }
        return
      }
      if let pad, pad.supplementaryController != nil, ChatPath.canOpenFromChannels(value),
         let baseAPI = screen?.api ?? home?.api,
         let chatAPI = baseAPI.childPage(value) {
        let chat = ChatScreenController(
          api: chatAPI, path: value, ledgerKey: nil, titleHint: nil, palette: palette
        ) { [weak self] chatScreen, chatID, chatValue in
          self?.conversation(chatScreen, chatID, chatValue)
        }
        show([chat], animated: false, fade: true)
        return
      }
      if home != nil {
        openFromHome(value)
      } else if let screen {
        send(screen.api.owner, "navigate", value, nil)
      }
    case "close-thread":
      if let pad, pad.supplementaryController != nil {
        if let sup = pad.supplementaryController {
          sup.bind(sup.api, path: sup.path, route: sup.inboxRoute, ledgerKey: sup.ledgerKey, selectedThreadID: nil)
        }
        show([PadInboxPlaceholderController(palette: palette)], animated: false, fade: true)
      } else if let screen, screens.last === screen {
        show(Array(screens.dropLast()), animated: true)
      }
    case "back", "close":
      if let screen, !screen.homeOwned {
        pendingBackKey = screen.ledgerKey
        send(screen.api.owner, "back", "", nil)
      } else if let screen, screens.last === screen {
        show(Array(screens.dropLast()), animated: true)
      }
    case "present-web":
      if let owner = home?.api.owner ?? screen?.api.owner {
        send(owner, id, value.isEmpty ? (screen?.path ?? "/channels") : value, nil)
      }
    case "renew":
      if let owner = screen?.api.owner ?? home?.api.owner {
        send(owner, id, value, nil)
      }
    default:
      if let owner = home?.api.owner ?? screen?.api.owner {
        send(owner, id, value, nil)
      }
    }
  }

  // MARK: - The Channels home

  var home: HomeScreenController? { (screens.first as? HomeScreenController) ?? pad?.homeController }

  func openFromHome(_ path: String) {
    guard let home, path.hasPrefix("/") else { return }
    if let inboxRoute = ChatPath.inboxRoute(path), case .mailCompose(let target) = inboxRoute {
      MailComposeSheetPresenter.present(api: home.api, target: target, palette: palette, from: container)
      return
    }
    if pad != nil {
      home.store.selectedPath = path
      home.store.visited(path)
      let eventID = ChatPath.canOpenFromChannels(path) ? "navigate" : "present-web"
      send(home.api.owner, eventID, path, nil)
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
      send(home.api.owner, "present-web", path, nil)
      return
    }
    if let index = screens.lastIndex(where: {
      ($0 as? ChatScreenController).map { $0.homeOwned && ChatPath.parts($0.path) == ChatPath.parts(path) } == true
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
    if let screen, !screen.homeOwned {
      send(screen.api.owner, id, value, nil)
      return
    }
    guard let home else { return }
    switch id {
    case "navigate":
      openFromHome(value)
    case "back", "close":
      if let screen, screens.last === screen { show(Array(screens.dropLast()), animated: true) }
    case "present-web":
      send(home.api.owner, id, value.isEmpty ? (screen?.path ?? "/channels") : value, nil)
    default:
      // The web presenter validates present-message and opens that exact card, including replies.
      send(home.api.owner, id, value, nil)
    }
  }
}
