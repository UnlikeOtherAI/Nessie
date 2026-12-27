import UIKit
#if canImport(NessieVoiceCall)
import NessieVoiceCall
#endif

/// Suspends and restores the visible top SwiftUI hosting controller across background transitions
/// so iOS reclaims AttributeGraph, UICollectionView, and screen view-model memory while suspended.
extension PhoneStackHost {
  private var hasActiveVoiceCall: Bool {
    #if canImport(NessieVoiceCall)
    return ["connecting", "live", "held", "ending"].contains(VoiceCallController.shared.snapshot().phase)
    #else
    return false
    #endif
  }

  /// Replaces buried and top screens with lightweight stubs in one navigation pass once iOS has
  /// captured the App Switcher snapshot. Skips top suspension whenever an active call, modal sheet,
  /// transition, or unsaved edit is present.
  func suspendTopForBackground() {
    guard !suspendedTopForBackground,
          route != nil,
          navigation.transitionCoordinator == nil,
          core.placed.count == screens.count,
          let top = screens.last
    else { return }

    let canSuspendTop = core.compose == nil
      && container.presentedViewController == nil
      && CallRingCenter.shared.call == nil
      && !hasActiveVoiceCall
      && !(top is DeferredStackScreenController)
      && top.viewIfLoaded?.leaveHold == nil
      && core.placed.last?.screen === top

    let entryByKey = Dictionary(uniqueKeysWithValues: core.entries.map { ($0.key, $0) })
    var replacedAny = false
    let stubbed: [CoreStack.Placed] = core.placed.map { placed in
      let isTop = placed.screen === top
      if (isTop && !canSuspendTop) || placed.screen is DeferredStackScreenController { return placed }
      replacedAny = true
      if placed.screen === core.home {
        core.home?.dispose()
        core.home = nil
      } else {
        CoreStack.dispose(placed.screen)
      }
      let address = entryByKey[placed.key]?.address ?? ""
      let stub = core.keep(
        DeferredStackScreenController(
          key: placed.key, address: address, title: placed.screen.navigationItem.title, palette: palette
        ),
        for: placed.key
      )
      return (placed.key, stub)
    }

    if replacedAny {
      core.placed = stubbed
      screens = stubbed.map(\.screen)
      navigation.setViewControllers(screens, animated: false)
    }
    if canSuspendTop {
      pad?.suspendForBackground()
      suspendedTopForBackground = true
    }
  }

  func resumeFromBackground() {
    let wasSuspended = suspendedTopForBackground
    suspendedTopForBackground = false
    if wasSuspended {
      pad?.resumeFromBackground()
      syncPadHome()
      if route != nil { placeCore(moved: false) }
    } else {
      syncPadHome()
    }
    core.home?.store.resumeFromBackground()
    pad?.homeController?.store.resumeFromBackground()
  }
}

extension PadColumns {
  /// Evicts off-screen column controllers and pauses home SSE/timers when backgrounded or under memory pressure.
  func trimForMemory(background: Bool) {
    let visibleList = Set(list.viewControllers.map { ObjectIdentifier(($0 as? PadListFrame)?.content ?? $0) })
    if let currentScreen = screen, !visibleList.contains(ObjectIdentifier(currentScreen)) {
      currentScreen.dispose()
      screen = nil
    }
    if let currentList = listPage, !visibleList.contains(ObjectIdentifier(currentList)) {
      listPage = nil
    }
    if let currentHome = homeController {
      if !visibleList.contains(ObjectIdentifier(currentHome)) {
        currentHome.dispose()
        homeController = nil
      } else if background {
        currentHome.store.pauseForBackground()
      }
    }
    if !secondaryContainer.showsSupplementary, let extra = supplementaryController {
      extra.dispose()
      supplementaryController = nil
      if !supplementary.viewControllers.isEmpty {
        supplementary.setViewControllers([], animated: false)
      }
    }
  }

  /// Releases mounted iPad list and supplementary hosting controllers after the App Switcher snapshot.
  func suspendForBackground() {
    settling?.cancel()
    settling = nil
    if let currentScreen = screen {
      currentScreen.dispose()
      screen = nil
    }
    if let currentHome = homeController {
      currentHome.dispose()
      homeController = nil
    }
    if let extra = supplementaryController {
      extra.dispose()
      supplementaryController = nil
    }
    listBar = nil
    listFrame = nil
    wanted = [rootFrame]
    if list.viewControllers.count > 1 { list.setViewControllers([rootFrame], animated: false) }
    if !supplementary.viewControllers.isEmpty { supplementary.setViewControllers([], animated: false) }
  }

  func resumeFromBackground() {
    settle()
  }
}
