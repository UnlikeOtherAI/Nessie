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

  /// Replaces the top screen with a lightweight stub once iOS has captured the App Switcher snapshot.
  /// Skips suspension whenever an active call, modal sheet, transition, or unsaved edit is present.
  func suspendTopForBackground() {
    guard !suspendedTopForBackground,
          route != nil,
          core.compose == nil,
          container.presentedViewController == nil,
          navigation.transitionCoordinator == nil,
          CallRingCenter.shared.call == nil,
          !hasActiveVoiceCall,
          let top = screens.last,
          !(top is DeferredStackScreenController),
          top.viewIfLoaded?.leaveHold == nil,
          let topPlaced = core.placed.last,
          topPlaced.screen === top
    else { return }

    let address = core.entries.last?.address ?? ""
    let stub = DeferredStackScreenController(
      key: topPlaced.key, address: address, title: top.navigationItem.title, palette: palette
    )
    if top === core.home {
      core.home?.dispose()
      core.home = nil
    } else {
      CoreStack.dispose(top)
    }
    _ = core.keep(stub, for: topPlaced.key)
    core.placed[core.placed.count - 1] = (topPlaced.key, stub)
    screens[screens.count - 1] = stub
    navigation.setViewControllers(screens, animated: false)
    pad?.suspendForBackground()
    suspendedTopForBackground = true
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
    let visibleList = Set(list.viewControllers.map(ObjectIdentifier.init))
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
    wanted = [root]
    if list.viewControllers.count > 1 { list.setViewControllers([root], animated: false) }
    if !supplementary.viewControllers.isEmpty { supplementary.setViewControllers([], animated: false) }
  }

  func resumeFromBackground() {
    settle()
  }
}
