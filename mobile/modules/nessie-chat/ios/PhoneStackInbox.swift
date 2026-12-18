import UIKit

extension PhoneStackHost {
  // MARK: - Inbox & Mail (native iPhone stack & iPad 3-column split)

  struct RoutedMailCompose {
    let key: String
    let owner: String
    weak var controller: UIViewController?
  }

  func dismissRoutedMailCompose() {
    let controller = routedMailCompose?.controller
    routedMailCompose = nil
    controller?.dismiss(animated: false)
  }

  func reconcileInbox(_ route: Route, inboxRoute: ChatPath.InboxRoute, api: ChatAPI) {
    webPush?.cancel()
    webPush = nil

    let canonicalMail = ChatPath.connectedMailRoute(route.address) != nil
    if case .mailCompose(let target) = inboxRoute {
      if canonicalMail && routedMailCompose?.key == route.key { return }
      let idleRoot = screens.count == 1 && (screens.first as? WebScreenController)?.ledgerKey == nil
        && screens.first is WebScreenController
      if screens.isEmpty || (canonicalMail && idleRoot) {
        let baseRoute = ChatPath.InboxRoute.mailInbox(account: target.account, folder: target.folder, filter: nil)
        let basePath = ChatPath.canonicalPath(for: baseRoute)
        let baseScreen = inboxScreen(api: api, path: basePath, inboxRoute: baseRoute, ledgerKey: route.key)
        show(rootBeneath(route) + [baseScreen], animated: false, fade: true)
      }
      if canonicalMail {
        // The compose grant belongs to this sheet. Its inbox underneath has a
        // different grant and may have already been retired by the page.
        api.authorizationFailed = { [weak self, weak api] in
          guard let self, let api, self.route?.key == route.key,
            self.routedMailCompose?.owner == api.owner else { return }
          self.send(api.owner, "renew", "", nil)
        }
        let controller = MailComposeSheetPresenter.present(
          api: api, target: target, palette: palette, from: container, onDismiss: { [weak self] in
            guard let self, self.routedMailCompose?.key == route.key,
              self.routedMailCompose?.owner == api.owner else { return }
            self.routedMailCompose = nil
            self.pendingBackKey = route.key
            self.send(api.owner, "back", "", nil)
          }
        )
        if let controller { routedMailCompose = RoutedMailCompose(key: route.key, owner: api.owner, controller: controller) }
      } else {
        MailComposeSheetPresenter.present(api: api, target: target, palette: palette, from: container)
      }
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
        || (canonicalMail && samePage(inbox.path, route.address))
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
        let listAPI = sup.api.isActive && sup.api.owner == api.owner && sup.path == listPath
          ? sup.api : api.childPage(listPath) ?? api
        sup.bind(listAPI, path: listPath, route: listRoute, ledgerKey: route.key, selectedThreadID: threadID)
      } else {
        let sup = inboxScreen(
          api: api.childPage(listPath) ?? api, path: listPath, inboxRoute: listRoute, ledgerKey: route.key, selectedThreadID: threadID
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
      if !keepsCurrentMailThread || ChatPath.connectedMailRoute(route.address) != nil {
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
      if let screen, !screen.homeOwned, ChatPath.connectedMailRoute(screen.path) != nil {
        send(screen.api.owner, id, value, nil)
        return
      }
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
      if let screen, let key = screen.ledgerKey, ChatPath.connectedMailRoute(screen.path) != nil {
        pendingBackKey = key
        send(screen.api.owner, "back", "", nil)
      } else if let pad, pad.supplementaryController != nil {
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
      if let owner = home?.api?.owner ?? screen?.api.owner {
        send(owner, id, value.isEmpty ? (screen?.path ?? "/channels") : value, nil)
      }
    case "renew":
      if let owner = screen?.api.owner ?? home?.api?.owner {
        send(owner, id, value, nil)
      }
    default:
      if let owner = home?.api?.owner ?? screen?.api.owner {
        send(owner, id, value, nil)
      }
    }
  }
}
