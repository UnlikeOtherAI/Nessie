import SwiftUI
import UIKit

/// What the shell's own chrome, the tab bar and "+", was told about the screen on top.
struct StackReport {
  var sent = ""
  /// The screen UIKit is going back to. The stack counts it as the top once it is there.
  weak var returning: UIViewController?
}

/// How the phone's navigation stack moves: UIKit's push, pop and edge swipe, the live
/// document following the screen on top, and the tab and overlay cases around them.
extension PhoneStackHost {
  // MARK: - The stack

  /// One tab in another's place. It is there at once, as in a system tab bar: a dissolve would take
  /// the header, which stays the same, through half-transparent copies of itself.
  func replaceRoot(_ root: UIViewController) {
    show([root], animated: false)
  }

  /// Make `next` the stack. The motion is UIKit's: a push when it grows by one, a pop when
  /// it shrinks, a dissolve when one screen changes in place.
  func show(_ next: [UIViewController], animated: Bool, fade: Bool = false) {
    guard !next.isEmpty else { return }
    let previous = screens
    for case let chat as ChatScreenController in previous where chat !== next.last {
      chat.setUncovered(false)
      if !next.contains(where: { $0 === chat }) { chat.dispose() }
    }
    screens = next
    let top = String(describing: type(of: next[next.count - 1]))
    Self.log.debug("shows \(next.count) screens, top \(top, privacy: .public)")
    for case let home as HomeScreenController in previous where !next.contains(where: { $0 === home }) {
      if sections.holds(home) {
        // It waits for the next visit. What it opened over itself gives up its session.
        home.store.released(keeping: [])
      } else {
        home.dispose()
      }
    }
    if navigation.viewControllers.elementsEqual(next, by: { $0 === $1 }) {
      pending = nil
      settle()
      return
    }
    // These screens are on their way already, in the way they were first decided. The page reports the
    // tab a person chose a moment later, and that is no reason to slide it in.
    if let pending, pending.screens.elementsEqual(next, by: { $0 === $1 }) {
      if navigation.transitionCoordinator == nil { applyPending() }
      return
    }
    // The document is leaving the screen it shows on: that screen keeps its picture.
    if let live = keeper.host, live === navigation.viewControllers.last, next.last !== live, !live.frozen {
      live.freeze(keeper.picture())
    }
    let still = !animated && !fade
    if navigation.transitionCoordinator != nil, !still || isMoving {
      pending = Pending(screens: next, animated: animated, fade: fade)
      afterTransition()
      return
    }
    pending = nil
    apply(next, animated: animated, fade: fade)
  }

  /// UIKit is moving the stack's own screens. A sheet that closes over them is a transition too, but what
  /// changes beneath it without motion does not have to wait: a tab chosen in More is there at once.
  private var isMoving: Bool {
    guard let coordinator = navigation.transitionCoordinator else { return false }
    return [UITransitionContextViewControllerKey.from, .to].contains { key in
      guard let end = coordinator.viewController(forKey: key) else { return false }
      return navigation.viewControllers.contains { $0 === end }
    }
  }

  /// What was decided while UIKit was still moving waits for that motion to end. A push or a
  /// pop ends in `didShow`; a sheet closing over the stack (More, the team picker, the account)
  /// is a transition too and ends without it, so the wait is on the transition itself.
  func afterTransition() {
    guard pending != nil else { return }
    guard let coordinator = navigation.transitionCoordinator else {
      applyPending()
      return
    }
    let waiting = coordinator.animate(alongsideTransition: nil) { [weak self] _ in
      DispatchQueue.main.async { self?.afterTransition() }
    }
    // A transition that takes no completion is looked at again shortly.
    if !waiting {
      let again = DispatchWorkItem { [weak self] in self?.afterTransition() }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.1, execute: again)
    }
  }

  func applyPending() {
    guard let pending else { return }
    self.pending = nil
    if navigation.viewControllers.elementsEqual(pending.screens, by: { $0 === $1 }) {
      settle()
    } else {
      apply(pending.screens, animated: pending.animated, fade: pending.fade)
    }
  }

  func apply(_ next: [UIViewController], animated: Bool, fade: Bool) {
    // Before the screens are made ready, so that what the shell shows changes with them.
    tellTop()
    let current = navigation.viewControllers
    let visible = animated && surface?.window != nil
    if fade, surface?.window != nil, !UIAccessibility.isReduceMotionEnabled {
      UIView.transition(
        with: navigation.view, duration: 0.2, options: [.transitionCrossDissolve, .allowUserInteraction],
        animations: { self.navigation.setViewControllers(next, animated: false) }, completion: nil)
    } else if next.count == current.count + 1, zip(current, next).allSatisfy({ $0 === $1 }), let top = next.last {
      navigation.pushViewController(top, animated: visible)
    } else if next.count < current.count, zip(next, current).allSatisfy({ $0 === $1 }), let top = next.last {
      navigation.popToViewController(top, animated: visible)
    } else if visible, next.count > 1 || current.first === next.first {
      navigation.setViewControllers(next, animated: true)
    } else {
      // Another tab's first screen takes this one's place. The header is the same on both, so nothing moves.
      UIView.performWithoutAnimation {
        navigation.setViewControllers(next, animated: false)
        navigation.navigationBar.layoutIfNeeded()
      }
    }
    settle()
  }

  /// Pop from `top` to a stack whose last screen was not beneath it yet.
  func popOnto(_ next: [UIViewController], from top: UIViewController) {
    guard navigation.transitionCoordinator == nil, surface?.window != nil else {
      show(next, animated: false)
      return
    }
    if keeper.host === top, let web = top as? WebScreenController, !web.frozen { web.freeze(keeper.picture()) }
    screens = next
    navigation.setViewControllers(next + [top], animated: false)
    navigation.popToViewController(next[next.count - 1], animated: true)
    settle()
  }

  /// After the stack changed: the document, the bars, and what the shell's chrome is told.
  func settle() {
    settleLive()
    refreshBars()
    showRegions()
    let top = screens.last
    for case let chat as ChatScreenController in screens {
      chat.setUncovered(chat === top && !overlayOpen)
    }
    if let home {
      let onTop = top === home && !overlayOpen
      if home.homeNavigation.isTop != onTop { home.homeNavigation.isTop = onTop }
      // A conversation or inbox screen that left the stack gives up its session.
      let keptChats = screens.compactMap { screen in
        (screen as? ChatScreenController).flatMap { $0.homeOwned ? $0.path : nil }
      }
      let keptInbox = screens.compactMap { screen in
        (screen as? InboxScreenController).flatMap { $0.homeOwned ? $0.path : nil }
      }
      home.store.released(keeping: keptChats + keptInbox)
    }
    if #available(iOS 26.0, *) {
      // A swipe from anywhere leaves a native screen. A page scrolls sideways itself, so only its edge does.
      let anywhere: UIGestureRecognizer? = navigation.interactiveContentPopGestureRecognizer
      anywhere?.isEnabled = !(top is WebScreenController) && !overlayOpen
    }
    tellTop()
    NativeChatStatusInk.refresh?()
  }

  /// Tell the shell which screen it stands over: the one on top, or the one that is coming back there.
  private func tellTop() {
    let returning = report.returning.flatMap { screen in screens.firstIndex { $0 === screen } }
    let depth = returning ?? max(0, screens.count - 1)
    let top = screens.indices.contains(depth) ? screens[depth] : nil
    // A tab's own first screen stands without the page, and so does the shell around it.
    let ownRoot = screens.first.map(sections.holds) == true || (top as? WebScreenController)?.awaitsRoute == true
      || top is ChannelsEmptyFloorController || pad?.homeController?.isCachedOnly == true
    let barVisible = route != nil || ownRoot
    let isHome = top is HomeScreenController || (top as? ChannelsEmptyFloorController)?.list == true
    let kind = !barVisible ? "none" : isHome ? "home" : top is MenuScreenController ? "menu"
      : (top is ChatScreenController || top is InboxScreenController || top is PadInboxPlaceholderController
        || top is SectionRootController) ? "chat" : "web"
    let state = "{\"kind\":\"" + kind + "\",\"depth\":" + String(depth)
      + ",\"bar\":" + (barVisible ? "true" : "false") + "}"
    guard state != report.sent else { return }
    report.sent = state
    send("stack", "state", state, nil)
  }

  /// The live document shows in the web screen on top. Beneath a native screen it stays where
  /// it was while that screen is still in the stack, and is otherwise kept out of sight.
  func settleLive() {
    guard keeper.webView != nil else { return }
    let actual = navigation.viewControllers
    if overlayOpen, !(actual.last is WebScreenController) {
      presentOverlay()
      return
    }
    dismissOverlay()
    if let top = actual.last as? WebScreenController {
      if keeper.host !== top || keeper.webView?.superview !== top.content {
        keeper.attach(to: top)
        if top.wait == nil { top.reveal() }
      }
    } else if let host = keeper.host, actual.contains(where: { $0 === host }) {
      if keeper.webView?.superview !== host.content { keeper.attach(to: host) }
    } else if keeper.webView?.superview !== keeper.parking {
      keeper.park()
    }
  }

  /// A control the page placed inside its screen shows in the web screen that carries the live page.
  func showRegions() {
    let live = (navigation.viewControllers.last as? WebScreenController).flatMap { keeper.host === $0 ? $0 : nil }
    let key = route?.key
    let wanted = route?.kind == "web" && !overlayOpen
      ? regions.filter { $0.value.routeKey == nil || $0.value.routeKey == key } : [:]
    for case let web as WebScreenController in screens {
      web.show(regions: web === live ? wanted : [:], palette: palette) { [weak self] owner, id, value, revision in
        self?.send(owner, id, value, revision)
      }
    }
  }

  func refreshBars() {
    for (index, screen) in screens.enumerated() {
      let root = index == 0
      if let web = screen as? WebScreenController {
        // A screen keeps the bar it had while the page has nothing newer for it.
        guard let key = web.layerKey, let bar = bars[key], bar != web.bar || web.barIsRoot != root else { continue }
        web.bar = bar
        web.barIsRoot = root
        if root, bar.leading == "team", pad == nil, phoneClientsColumn == nil {
          keepHelp(of: bar)
          dress(web)
          continue
        }
        // Beside a list column the floor has nowhere to go back to: the list is the way out.
        let leads = (pad == nil && phoneClientsColumn == nil) || (layerDepth(key) ?? 0) > PadColumns.floorDepth
        StackBarBuilder.apply(
          bar, to: web, root: root, rootBack: leads, palette: palette,
          actions: root ? rootActions { [weak web] in web?.layerKey } : actions(key))
      } else if let menu = screen as? MenuScreenController {
        guard let key = menu.layerKey, let bar = bars[key], bar != menu.bar || menu.barIsRoot != root else { continue }
        menu.bar = bar
        menu.barIsRoot = root
        if root, bar.leading == "team", pad == nil {
          keepHelp(of: bar)
          dress(menu)
        } else {
          // A list that stays up between visits is on another of the page's layers each time.
          StackBarBuilder.apply(
            bar, to: menu, root: root, pushedBack: true, palette: palette,
            actions: root ? rootActions { [weak menu] in menu?.layerKey } : actions(key))
        }
        if root { remember(menu) }
      }
    }
    syncBackActions()
  }

  /// UIKit reads `navigationItem.backAction` from the controller immediately beneath the top screen.
  /// Bind it only when the screen above is a web screen whose bar declares Back; native screens pop natively.
  func syncBackActions() {
    let alive = Set(screens.map(ObjectIdentifier.init))
    backActionKeys = backActionKeys.filter { alive.contains($0.key) }
    for index in screens.indices {
      let screen = screens[index]
      let screenID = ObjectIdentifier(screen)
      let next = index + 1 < screens.count ? screens[index + 1] : nil
      let wanted: String? = (next as? WebScreenController).flatMap { web in
        web.bar?.leading == "back" ? web.layerKey : nil
      }
      guard backActionKeys[screenID] != wanted else { continue }
      if let key = wanted {
        backActionKeys[screenID] = key
        screen.navigationItem.backAction = UIAction { [weak self] _ in
          self?.actions(key).back()
        }
      } else {
        backActionKeys[screenID] = nil
        screen.navigationItem.backAction = nil
      }
    }
  }

  func actions(_ key: String) -> StackBarActions {
    StackBarActions(
      perform: { [weak self] id, entry in
        self?.keeper.call("__nessieScreenBarAction", entry.map { [key, id, $0] } ?? [key, id])
      },
      back: { [weak self] in self?.keeper.call("__nessieScreenBarBack", [key]) })
  }

  // MARK: - UIKit

  /// The person goes back. What the shell shows over the screen beneath comes in with it, not after it; a
  /// swipe counts once it is let go.
  func navigationController(_ controller: UINavigationController, willShow shown: UIViewController, animated: Bool) {
    guard pad == nil, animated, let coordinator = controller.transitionCoordinator,
      let index = screens.firstIndex(where: { $0 === shown }), index < screens.count - 1 else { return }
    let returns: (Bool) -> Void = { [weak self, weak shown] goes in
      self?.report.returning = goes ? shown : nil
      self?.tellTop()
    }
    if coordinator.initiallyInteractive {
      coordinator.notifyWhenInteractionChanges { returns(!$0.isCancelled) }
    } else {
      returns(true)
    }
    coordinator.animate(alongsideTransition: nil) { if $0.isCancelled { returns(false) } }
  }

  func navigationController(_ controller: UINavigationController, didShow shown: UIViewController, animated: Bool) {
    report.returning = nil
    let actual = controller.viewControllers
    if pending != nil {
      // What was decided while UIKit was still moving.
      applyPending()
      return
    } else if actual.count < screens.count, zip(actual, screens).allSatisfy({ $0 === $1 }) {
      personPopped(from: actual)
    }
    settle()
  }

  /// The person went back with the system's own gesture or Back control.
  func personPopped(from actual: [UIViewController]) {
    let removed = Array(screens[actual.count...])
    for case let chat as ChatScreenController in removed { chat.dispose() }
    screens = actual
    let top = actual.last
    // A web screen the person returns to keeps its picture until the page has caught up.
    if let web = top as? WebScreenController,
      keeper.host !== web || removed.contains(where: { $0 is WebScreenController || $0 is MenuScreenController }) {
      if let key = web.ledgerKey { paintedRoutes.removeAll { $0 == key } }
      web.hold(until: .any)
      poppedToWeb = web
    } else {
      poppedToWeb = nil
    }
    syncPageAfterPop(removed: removed, top: top)
    // A conversation or inbox flow may have starred or marked items read; the home shows it on return.
    if let home, removed.contains(where: {
      ($0 as? ChatScreenController)?.homeOwned == true || ($0 as? InboxScreenController)?.homeOwned == true
    }) {
      home.store.scheduleReload(after: .zero)
    }
  }

  private func syncPageAfterPop(removed: [UIViewController], top: UIViewController?) {
    if removed.count == 1, removed[0] is MenuScreenController {
      if top is HomeScreenController
        || (top as? ChatScreenController)?.homeOwned == true
        || (top as? InboxScreenController)?.homeOwned == true {
        keeper.call("__nessieNavigate", ["/channels"])
      } else if let address = screenAddress(top) {
        keeper.call("__nessieNavigate", [address])
      } else {
        keeper.call("__nessieNativeBack", [])
      }
    } else if removed.count == 1, let web = removed[0] as? WebScreenController {
      if web.ledgerKey != (top as? WebScreenController)?.ledgerKey { pendingBackKey = web.ledgerKey }
      keeper.call("__nessieNativeBack", [])
    } else if removed.count == 1, let chat = removed[0] as? ChatScreenController, let key = chat.ledgerKey {
      pendingBackKey = key
      send(chat.api.owner, "back", "", nil)
    } else if removed.count == 1, let inbox = removed[0] as? InboxScreenController, let key = inbox.ledgerKey {
      pendingBackKey = key
      send(inbox.api.owner, "back", "", nil)
    } else if removed.contains(where: {
      $0 is WebScreenController || $0 is MenuScreenController
        || ($0 as? ChatScreenController)?.homeOwned == false
        || ($0 as? InboxScreenController)?.homeOwned == false
    }) {
      // Several screens at once: the page goes to where the person now stands.
      keeper.call("__nessieNavigate", [screenAddress(top) ?? "/channels"])
    }
  }

  private func screenAddress(_ screen: UIViewController?) -> String? {
    (screen as? WebScreenController)?.address
      ?? (screen as? ChatScreenController)?.path
      ?? (screen as? InboxScreenController)?.path
      ?? (screen as? MenuScreenController)?.address
      ?? (screen as? SectionRootController)?.address
  }

  func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
    guard navigation.viewControllers.count > 1, navigation.transitionCoordinator == nil, !overlayOpen else {
      return false
    }
    guard let web = navigation.viewControllers.last as? WebScreenController else { return true }
    // Only the edge leaves a page: its own content scrolls sideways, and its Back can refuse.
    guard recognizer === navigation.interactivePopGestureRecognizer, web.wait == nil else { return false }
    return web.layerKey.flatMap { swipeBack[$0] } == true
  }

  // MARK: - Tabs and overlays

  func tab(reselect: Bool) {
    guard reselect else {
      webPush?.cancel()
      webPush = nil
      for waiter in barWaiters.values { waiter.cancel() }
      barWaiters = [:]
      poppedToWeb = nil
      tabSwitchAt = Date()
      return
    }
    // The page returns its own screens to the section's list; the home's conversations and inbox screens are native.
    if let home, screens.count > 1, screens.allSatisfy({
      $0 === home || ($0 as? ChatScreenController)?.homeOwned == true || ($0 as? InboxScreenController)?.homeOwned == true
    }) {
      show([home], animated: true)
    }
  }

  /// A dialog or menu the page opened while a native screen is on top shows over that screen.
  func setOverlay(_ open: Bool) {
    sections.card?.cancel()
    sections.card = nil
    // The page covers itself while it opens the chosen team. The app shows that team already, so only a
    // dialog that outlasts the change of team is one to show.
    if open, !overlayOpen, opensTeam {
      holdOverlay(for: 10)
    } else {
      showOverlay(open)
    }
  }

  func holdOverlay(for delay: TimeInterval) {
    sections.card?.cancel()
    let card = DispatchWorkItem { [weak self] in
      self?.sections.card = nil
      self?.showOverlay(true)
    }
    sections.card = card
    DispatchQueue.main.asyncAfter(deadline: .now() + delay, execute: card)
  }

  private func showOverlay(_ open: Bool) {
    guard overlayOpen != open else { return }
    overlayOpen = open
    navigation.navigationBar.isUserInteractionEnabled = !open
    pad?.setEnabled(!open)
    setPhoneClientsMenuEnabled(!open)
    settle()
  }

  func presentOverlay() {
    guard let web = keeper.webView, web.superview !== overlay else { return }
    layoutOverlay()
    overlay.alpha = 0
    overlay.isHidden = false
    overlay.insertSubview(web, at: 0)
    overlay.hosted = web
    UIView.animate(withDuration: 0.15) { self.overlay.alpha = 1 }
  }

  func dismissOverlay() {
    guard !overlay.isHidden else { return }
    overlay.hosted = nil
    overlay.isHidden = true
  }
}
