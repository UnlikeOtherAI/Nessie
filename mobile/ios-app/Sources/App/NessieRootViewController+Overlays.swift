import NessieChat
import SwiftUI
import UIKit

/// Tab bar, lazy SwiftUI overlays, and child native surface orchestration for `NessieRootViewController`.
extension NessieRootViewController {
  // MARK: - Tab Bar

  func syncTabBar(visible: Bool, presentation: ShellChrome.Presentation) {
    guard tabBar.superview != nil else { return }
    tabBar.isHidden = !visible
    guard visible else { return }

    let tabs = core.currentTabs
    let overflow = tabs.count > 5
    let visibleTabs = overflow ? Array(tabs.prefix(4)) : tabs
    let selectedKey = core.selectedTabKey
    let overList = core.stackTop.kind == "none" ? (core.nav.state.stack().count <= 1) : core.stackTop.isList
    let tints = NessieThemeBridge.tabBarTints(presentation: presentation, dockOverList: overList)
    tabBar.tintColor = tints.active
    tabBar.unselectedItemTintColor = tints.inactive

    var items: [UITabBarItem] = visibleTabs.enumerated().map { idx, tab in
      let item = UITabBarItem(
        title: tab.title, image: tabImage(for: tab, tints: tints, presentation: presentation), tag: idx
      )
      let badge = presentation.attentionBadges[tab.key] ?? 0
      item.badgeValue = badge > 0 ? (badge > 99 ? "99+" : String(badge)) : nil
      return item
    }
    if overflow {
      let moreItem = UITabBarItem(
        title: core.copy.native("tabs.more"),
        image: UIImage(systemName: "ellipsis"),
        tag: NavSections.nativeMoreTabIndex
      )
      let hiddenUnread = tabs.dropFirst(4).reduce(0) { $0 + (presentation.attentionBadges[$1.key] ?? 0) }
      moreItem.badgeValue = hiddenUnread > 0 ? (hiddenUnread > 99 ? "99+" : String(hiddenUnread)) : nil
      items.append(moreItem)
    }
    applyTabItems(items, visibleTabs: visibleTabs, overflow: overflow, selectedKey: selectedKey)
  }

  private func applyTabItems(
    _ items: [UITabBarItem], visibleTabs: [TabDef], overflow: Bool, selectedKey: String
  ) {
    let nextKeys = visibleTabs.map(\.key) + (overflow ? ["__more__"] : [])
    if nextKeys != displayedTabKeys || tabBar.items?.count != items.count {
      displayedTabKeys = nextKeys
      tabBar.setItems(items, animated: false)
    } else if let existing = tabBar.items {
      for (cur, fresh) in zip(existing, items) {
        cur.title = fresh.title
        cur.image = fresh.image
        cur.badgeValue = fresh.badgeValue
      }
    }
    let selectedIndex = visibleTabs.firstIndex(where: { $0.key == selectedKey })
      ?? (overflow ? NavSections.nativeMoreTabIndex : 0)
    if let list = tabBar.items, selectedIndex < list.count { tabBar.selectedItem = list[selectedIndex] }
  }

  private func tabImage(
    for tab: TabDef, tints: (active: UIColor, inactive: UIColor), presentation: ShellChrome.Presentation
  ) -> UIImage? {
    if tab.key.hasPrefix("project:"),
       let project = core.nav.sections?.shortcuts.first(where: { "project:\($0.id)" == tab.key }) {
      return iconRenderer.icon(
        for: project, ink: tints.active, muted: tints.inactive,
        surface: NessieThemeBridge.uiColor(presentation.background, fallback: .systemBackground),
        http: core.store.http, onLoaded: { [weak self] in self?.scheduleSync() }
      )
    }
    return UIImage(systemName: tab.sfSymbol)
  }

  public func tabBar(_ tabBar: UITabBar, didSelect item: UITabBarItem) {
    creationExpanded = false
    let tabs = core.currentTabs
    if item.tag == NavSections.nativeMoreTabIndex && tabs.count > 5 {
      core.openMoreSheet(palette: core.chrome.chatPalette(bottomClearance: 0, locale: core.copy.currentLocale))
      return
    }
    if item.tag >= 0 && item.tag < tabs.count {
      let chosen = tabs[item.tag]
      core.selectTab(key: chosen.key, path: chosen.path)
    }
  }

  // MARK: - Lazy SwiftUI Overlays

  func syncModalOverlay(showSignedOut: Bool) {
    let hasEntry = core.entrance.view != nil
    guard showSignedOut || hasEntry else {
      if let host = modalHost {
        detach(host)
        modalHost = nil
      }
      return
    }
    let root = ModalEntryOverlayView(core: core, showSignedOut: showSignedOut)
    if let host = modalHost {
      host.rootView = root
    } else {
      let host = UIHostingController(rootView: root)
      host.view.backgroundColor = .clear
      attach(host)
      modalHost = host
    }
  }

  func syncCreationOverlay(visible: Bool, bottomClearance: Double) {
    guard visible else {
      if let host = creationHost {
        detach(host)
        creationHost = nil
      }
      return
    }
    let root = CreationMenuOverlay(
      core: core,
      expanded: creationExpanded,
      bottomClearance: bottomClearance,
      onToggle: { [weak self] open in
        self?.creationExpanded = open
        self?.scheduleSync()
      },
      onSelect: { [weak self] action in
        self?.creationExpanded = false
        self?.core.create(action)
        self?.scheduleSync()
      }
    )
    if let host = creationHost {
      host.rootView = root
    } else {
      let host = UIHostingController(rootView: root)
      host.view.backgroundColor = .clear
      attach(host)
      creationHost = host
    }
  }

  func syncDuoRail(visible: Bool, duoLayout: [String: Double]?) {
    guard visible, duoLayout != nil else {
      if let host = duoRailHost {
        detach(host)
        duoRailHost = nil
      }
      return
    }
    let root = DuoTabRailView(core: core)
    if let host = duoRailHost {
      host.rootView = root
    } else {
      let host = UIHostingController(rootView: root)
      host.view.backgroundColor = .clear
      attach(host)
      duoRailHost = host
    }
  }

  func syncBannerToast(canAnnounce: Bool, bottomClearance: Double, extraAbove: CGFloat) {
    let hasBanner = canAnnounce && core.accessAnnouncements.banner != nil
    let hasToast = core.toast != nil
    guard hasBanner || hasToast else {
      if let host = bannerToastHost {
        detach(host)
        bannerToastHost = nil
      }
      return
    }
    let root = BannerToastOverlayView(core: core, showBanner: hasBanner, extraAbove: extraAbove)
    if let host = bannerToastHost {
      host.rootView = root
    } else {
      let host = UIHostingController(rootView: root)
      host.view.backgroundColor = .clear
      attach(host)
      bannerToastHost = host
    }
  }

  func syncDictationSheet() {
    if core.dictation.sheetPresented {
      guard dictationController == nil else { return }
      let sheet = UIHostingController(rootView: DictationSheetView(core: core))
      sheet.modalPresentationStyle = .pageSheet
      dictationController = sheet
      present(sheet, animated: true)
    } else if let sheet = dictationController {
      dictationController = nil
      if sheet.presentingViewController != nil { sheet.dismiss(animated: true) }
    }
  }

  // MARK: - Child Native Surfaces

  func syncFamilyChrome(visible: Bool, palette: [String: String]) {
    guard core.config.isFamily else { return }
    guard visible else { familyChromeView?.isHidden = true; return }
    let chromeView = familyChromeView ?? {
      let surface = NessieChatSurfaceView()
      surface.show("family-chrome")
      surface.onAction = { [weak self] event in
        guard let self, let value = event["value"] as? String else { return }
        if let tab = self.core.currentTabs.first(where: { $0.key == "family-\(value)" }) {
          self.core.selectTab(key: tab.key, path: tab.path)
        }
      }
      view.insertSubview(surface, aboveSubview: stackSurface)
      familyChromeView = surface
      return surface
    }()
    let wide = traitCollection.userInterfaceIdiom == .pad && view.bounds.width >= 900
    let model = NavSections.familyChromeJSON(
      tabs: core.currentTabs, barCount: core.nav.sections?.barCount ?? core.currentTabs.count,
      selected: core.selectedTabKey, place: wide ? "column" : "bar", floor: view.safeAreaInsets.bottom,
      shown: core.nav.state.stack().count <= 1, badges: core.chrome.state.attentionBadges,
      family: core.chrome.state.family, userID: core.chrome.state.userID ?? "",
      userName: core.chrome.state.userName ?? ""
    )
    chromeView.isHidden = false
    chromeView.updatePalette(palette)
    chromeView.updateFamilyChrome(model)
  }

  func syncTeamPicker(palette: [String: String]) {
    guard let snapshot = core.teamPickerSnapshot, core.teamPickerOpen, core.isSignedIn else {
      teamPickerView?.removeFromSuperview()
      teamPickerView = nil
      return
    }
    let picker = teamPickerView ?? {
      let surface = NessieChatSurfaceView()
      surface.show("team-picker")
      surface.onAction = { [weak self] event in
        self?.core.pressTeamPicker(id: event["id"] as? String ?? "", revision: event["revision"] as? Int)
      }
      view.addSubview(surface)
      teamPickerView = surface
      return surface
    }()
    picker.updatePalette(palette)
    picker.updateTeamPicker(snapshot)
  }

  func syncSheet(inFront: Bool, palette: [String: String]) {
    guard !inFront, let sheet = core.nav.state.sheet, let owner = core.stack.owner(for: sheet.key) else {
      sheetAnchorView?.removeFromSuperview()
      sheetAnchorView = nil
      displayedSheetKey = nil
      return
    }
    let path = ScreenBarRoutes.normalizePathname(sheet.address)
    if Self.creationForms.contains(path) {
      sheetAnchorView?.removeFromSuperview()
      sheetAnchorView = nil
      displayedSheetKey = sheet.key
      NessieChatHost.presentCreation(owner: owner, palette: palette, from: self) { [weak self] id, value in
        self?.core.receive(event: ["owner": owner, "id": id, "value": value])
      }
      return
    }
    if displayedSheetKey != sheet.key || sheetAnchorView == nil {
      sheetAnchorView?.removeFromSuperview()
      let anchor = NessieChatSurfaceView(frame: CGRect(x: 0, y: 0, width: 1, height: 1))
      anchor.onAction = { [weak self] event in
        if (event["owner"] as? String) == owner { self?.core.receive(event: event) }
      }
      anchor.show(owner)
      view.addSubview(anchor)
      sheetAnchorView = anchor
      displayedSheetKey = sheet.key
    }
    sheetAnchorView?.updatePalette(palette)
  }

  func syncHold(showing: Bool, palette: [String: String]) {
    guard showing, let hold = core.nav.hold else {
      holdSurfaceView?.removeFromSuperview()
      holdSurfaceView = nil
      displayedHoldOwner = nil
      return
    }
    if displayedHoldOwner != hold.owner || holdSurfaceView == nil {
      holdSurfaceView?.removeFromSuperview()
      let holdView = NessieChatSurfaceView()
      holdView.onAction = { [weak self] event in self?.core.receive(event: event) }
      holdView.show(hold.owner)
      view.insertSubview(holdView, aboveSubview: stackSurface)
      holdSurfaceView = holdView
      displayedHoldOwner = hold.owner
    }
    holdSurfaceView?.updatePalette(palette)
  }

  func syncStatusBar(overHeader: Bool, presentation: ShellChrome.Presentation) {
    let backdrop = overHeader ? presentation.phoneHeaderSurface : presentation.background
    let style: UIStatusBarStyle = ThemeColorMath.isLightColor(backdrop) ? .darkContent : .lightContent
    if style != currentBarStyle {
      currentBarStyle = style
      setNeedsStatusBarAppearanceUpdate()
    }
  }

  func dismissSplashIfReady(pending: Bool) {
    guard !pending, !splashDismissed, let cover = splashView else { return }
    splashDismissed = true
    UIView.animate(withDuration: 0.22, animations: { cover.alpha = 0 }, completion: { _ in
      cover.removeFromSuperview()
      self.splashView = nil
    })
  }

  private func attach(_ child: UIViewController) {
    addChild(child)
    view.addSubview(child.view)
    child.didMove(toParent: self)
  }

  private func detach(_ child: UIViewController) {
    child.willMove(toParent: nil)
    child.view.removeFromSuperview()
    child.removeFromParent()
  }
}
