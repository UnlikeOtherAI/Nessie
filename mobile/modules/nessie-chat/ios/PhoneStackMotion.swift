import SwiftUI
import UIKit

/// How the navigation stack moves: UIKit's push, pop and edge swipe, and what the shell's
/// chrome is told afterwards.
extension PhoneStackHost {
  // MARK: - The stack

  /// Make `next` the stack. The motion is UIKit's: a push when it grows by one, a pop when
  /// it shrinks, a dissolve when a tab replaces another.
  func show(_ next: [UIViewController], animated: Bool, fade: Bool = false) {
    guard !next.isEmpty else { return }
    coreLeaving(previous: screens, next: next)
    screens = next
    let top = String(describing: type(of: next[next.count - 1]))
    Self.log.debug("shows \(next.count) screens, top \(top, privacy: .public)")
    if navigation.viewControllers.elementsEqual(next, by: { $0 === $1 }) {
      pending = nil
      settle()
      return
    }
    if navigation.transitionCoordinator != nil {
      pending = Pending(screens: next, animated: animated, fade: fade)
      afterTransition()
      return
    }
    apply(next, animated: animated, fade: fade)
  }

  /// What was decided while UIKit was still moving waits for that motion to end. A push or a
  /// pop ends in `didShow`; a sheet closing over the stack (More, the team picker, the account)
  /// is a transition too and ends without it, so the wait is on the transition itself.
  private func afterTransition() {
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

  private func applyPending() {
    guard let pending else { return }
    self.pending = nil
    if navigation.viewControllers.elementsEqual(pending.screens, by: { $0 === $1 }) {
      settle()
    } else {
      apply(pending.screens, animated: pending.animated, fade: pending.fade)
    }
  }

  private func apply(_ next: [UIViewController], animated: Bool, fade: Bool) {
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
    } else if current.last === next.last {
      navigation.setViewControllers(next, animated: false)
    } else {
      navigation.setViewControllers(next, animated: visible)
    }
    settle()
  }

  /// After the stack changed: the bars, and what the shell's chrome is told.
  private func settle() {
    refreshBars()
    let top = screens.last
    if family, route != nil, navigation.transitionCoordinator == nil { dressBar(over: top, animated: false) }
    for case let chat as ChatScreenController in screens { chat.setUncovered(chat === top) }
    if let home {
      let onTop = top === home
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
      // A swipe from anywhere leaves a screen, unless it asks first.
      let anywhere: UIGestureRecognizer? = navigation.interactiveContentPopGestureRecognizer
      anywhere?.isEnabled = top?.viewIfLoaded?.leaveHold == nil
    }
    let cachedHome = (top as? HomeScreenController)?.isCachedOnly == true || pad?.homeController?.isCachedOnly == true
    let barVisible = route != nil || cachedHome
    let kind = !barVisible ? "none" : top is HomeScreenController ? "home"
      : top is MenuScreenController ? "menu" : "chat"
    let state = "{\"kind\":\"" + kind + "\",\"depth\":" + String(max(0, screens.count - 1))
      + ",\"bar\":" + (barVisible ? "true" : "false") + "}"
    if state != reported {
      reported = state
      send("stack", "state", state, nil)
    }
    NativeChatStatusInk.refresh?()
  }

  /// The bars the stack draws itself: those over a section's list. Every other screen brings its own.
  func refreshBars() {
    for case let menu as MenuScreenController in screens {
      menu.drawBar(attention: attention(in: menu.section)) { [weak self] id in self?.send("stack", "bar", id, nil) }
    }
  }

  /// Where Alerts and a recent channel open from a section's list. Settings has neither on the web.
  func attention(in section: String) -> ((String) -> Void)? {
    guard section != "/settings" else { return nil }
    return { [weak self] target in self?.send("stack", "open", target, nil) }
  }

  /// True while UIKit is mid-transition, so one-time modals like release notes wait instead of
  /// interrupting navigation.
  var isBusyForPrompt: Bool { navigation.transitionCoordinator != nil }

  // MARK: - UIKit

  func navigationController(_ controller: UINavigationController, willShow shown: UIViewController, animated: Bool) {
    tintBar(over: shown)
    navigation.transitionCoordinator?.notifyWhenInteractionChanges { [weak self] context in
      if context.isCancelled { self?.tintBar(over: context.viewController(forKey: .from)) }
    }
    guard family, route != nil else { return }
    dressBar(over: shown, animated: animated)
    // A swipe back that the person takes back leaves the screen it came from, with that screen's bar.
    navigation.transitionCoordinator?.notifyWhenInteractionChanges { [weak self] context in
      guard context.isCancelled else { return }
      self?.dressBar(over: context.viewController(forKey: .from), animated: true)
    }
  }

  /// A coding session's bar shows the page through it, so its controls follow the page, not the app's bar.
  func tintBar(over shown: UIViewController?) {
    let own = (shown as? T3Dressed)?.wearsT3 == true
    let scheme = own ? palette.contentScheme : palette.railScheme
    let bar = navigation.navigationBar
    bar.tintColor = own ? UIColor(T3Chrome.look(palette)[.foreground]) : UIColor(palette.railInk)
    bar.overrideUserInterfaceStyle = scheme == .dark ? .dark : .light
  }

  /// A family section's first screen draws its own title; everything else stands under the bar.
  func dressBar(over shown: UIViewController?, animated: Bool) {
    let hidden = (shown as? ChatScreenController)?.isFamilyRoot == true
    if navigation.isNavigationBarHidden != hidden { navigation.setNavigationBarHidden(hidden, animated: animated) }
  }

  func navigationController(_ controller: UINavigationController, didShow shown: UIViewController, animated: Bool) {
    let actual = controller.viewControllers
    if pending != nil {
      // What was decided while UIKit was still moving.
      applyPending()
      return
    } else if actual.count < screens.count, zip(actual, screens).allSatisfy({ $0 === $1 }) {
      // The person went back with the system's own gesture or Back control.
      let removed = Array(screens[actual.count...])
      screens = actual
      corePopped(removed: removed)
    }
    settle()
  }

  func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
    guard navigation.viewControllers.count > 1, navigation.transitionCoordinator == nil else { return false }
    if let hold = navigation.viewControllers.last?.viewIfLoaded?.leaveHold {
      hold.ask()
      return false
    }
    return true
  }
}
