import NessieUI
import SwiftUI
import UIKit

/// Shown immediately on a tab switch when no cached or retained root exists yet,
/// so the previous tab's content leaves right away even while the document or API loads.
final class TabLoadingScreenController: UIHostingController<AnyView> {
  let tabKey: String
  private let palette: ChatPalette
  private let topBackdrop = StackTopBackdrop()

  init(tabKey: String, title: String, palette: ChatPalette) {
    self.tabKey = tabKey
    self.palette = palette
    super.init(rootView: AnyView(EmptyView()))
    navigationItem.title = title
    navigationItem.backButtonDisplayMode = .minimal
    let content = ZStack {
      palette.list.ignoresSafeArea(edges: .bottom)
      NessieSpinner(L("Loading…"))
    }
    .safeAreaInset(edge: .bottom, spacing: 0) { StackBottomClearance() }
    rootView = AnyView(LocalizedChatRoot(palette: palette, content: content))
  }

  @MainActor required dynamic init?(coder aDecoder: NSCoder) { fatalError("init(coder:) is not supported") }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(palette.list)
    topBackdrop.attach(to: view, rail: UIColor(palette.rail))
  }

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    topBackdrop.sendToBack(in: view)
  }

  func updateSurface(_ color: UIColor, rail: UIColor) {
    viewIfLoaded?.backgroundColor = color
    topBackdrop.update(rail)
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    NativeChatStatusInk.refresh?()
  }
}

extension PhoneStackHost {
  struct PendingTabSwitch {
    let key: String
    let title: String
    let path: String
    let startedAt: Date
  }

  /// True while UIKit is mid-transition or a tab switch is still landing, so
  /// one-time modals like release notes wait instead of interrupting navigation.
  var isBusyForPrompt: Bool {
    if navigation.transitionCoordinator != nil { return true }
    if let pending = pendingTab, Date().timeIntervalSince(pending.startedAt) < 6.0 { return true }
    if let tabSwitchAt, Date().timeIntervalSince(tabSwitchAt) < 1.5 { return true }
    return false
  }

  static func normalizedAddress(_ address: String?) -> String? {
    guard let address, !address.isEmpty else { return nil }
    let base = String(address.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first ?? "")
      .split(separator: "#", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? ""
    if base.count > 1 && base.hasSuffix("/") { return String(base.dropLast()) }
    return base.isEmpty ? nil : base
  }

  static func tabKeyForRoot(_ address: String) -> String? {
    guard let clean = normalizedAddress(address) else { return nil }
    if clean == "/channels" { return "channels" }
    if clean == "/comms" || clean == "/comms/dashboard" { return "comms" }
    if clean == "/projects" || clean == "/projects/directory" { return "projects" }
    if clean == "/dev" || clean == "/dev/work" { return "dev" }
    if clean == "/knowledge-base" { return "knowledge" }
    if clean == "/search" { return "search" }
    if clean == "/admin" { return "admin" }
    return nil
  }

  static func routeMatchesTab(address: String, tabKey: String, tabPath: String) -> Bool {
    guard let clean = normalizedAddress(address) else { return false }
    if let cleanTab = normalizedAddress(tabPath), clean == cleanTab || clean.hasPrefix(cleanTab + "/") {
      return true
    }
    switch tabKey {
    case "channels":
      return clean == "/channels" || clean.hasPrefix("/channels/")
        || clean == "/threads" || clean == "/unread-messages" || clean == "/alerts"
    case "comms":
      return clean == "/comms" || clean.hasPrefix("/comms/")
        || clean == "/mail" || clean.hasPrefix("/mail/")
        || clean == "/calendar" || clean.hasPrefix("/calendar/")
    case "projects":
      return clean == "/projects" || clean.hasPrefix("/projects/")
    case "knowledge":
      return clean == "/knowledge-base" || clean.hasPrefix("/knowledge-base/")
    case "dev":
      return clean == "/dev" || clean.hasPrefix("/dev/")
    case "finance":
      return clean == "/finance" || clean.hasPrefix("/finance/") || clean == "/admin/finance"
    case "admin":
      return (clean == "/admin" || clean.hasPrefix("/admin/")) && clean != "/admin/finance"
    case "search":
      return clean == "/search"
    case "tables":
      return clean == "/tables" || clean.hasPrefix("/tables/")
    default:
      if tabKey.hasPrefix("project:") {
        let projectID = String(tabKey.dropFirst("project:".count))
        let prefix = "/projects/" + projectID
        return clean == prefix || clean.hasPrefix(prefix + "/")
      }
      return false
    }
  }

  /// Ignore stale destinations (such as cold-start `/channels`) while the stack
  /// is waiting for the tab the person already switched to.
  func shouldDeferForPendingTab(_ address: String) -> Bool {
    guard let pending = pendingTab else { return false }
    if Date().timeIntervalSince(pending.startedAt) >= 6.0 {
      pendingTab = nil
      return false
    }
    return !Self.routeMatchesTab(address: address, tabKey: pending.key, tabPath: pending.path)
  }

  func clearPendingTabIfMatched(_ address: String) {
    guard let pending = pendingTab else { return }
    if Self.routeMatchesTab(address: address, tabKey: pending.key, tabPath: pending.path) {
      pendingTab = nil
    }
  }

  func takeRetainedHome(for api: ChatAPI) -> HomeScreenController? {
    if let retained = retainedHome {
      if retained.controller.api === api {
        retainedHome = nil
        return retained.controller
      }
      if retained.generation == api.generation && retained.controller.matchesCachedScope(of: api) {
        retainedHome = nil
        retained.controller.attach(api: api) { [weak self] id, value in
          self?.send(api.owner, id, value, nil)
        }
        return retained.controller
      }
    }
    if let cached = retainedCachedHome, cached.matchesCachedScope(of: api) {
      retainedCachedHome = nil
      cached.attach(api: api) { [weak self] id, value in
        self?.send(api.owner, id, value, nil)
      }
      return cached
    }
    return nil
  }

  func takeRetainedTabRoot(for route: Route, api: ChatAPI) -> ChatScreenController? {
    guard let key = Self.tabKeyForRoot(route.address), key != "finance",
      let retained = retainedTabRoots[key],
      retained.generation == route.generation,
      retained.controller.api.drafts === api.drafts,
      samePage(retained.controller.path, route.address)
    else { return nil }
    retainedTabRoots.removeValue(forKey: key)
    retained.controller.bind(api, ledgerKey: route.key)
    return retained.controller
  }

  func retainLeavingControllers(previous: [UIViewController], next: [UIViewController]) {
    let activeGeneration = route?.generation
    for case let home as HomeScreenController in previous where !next.contains(where: { $0 === home }) {
      if home.isCachedOnly {
        if retainedCachedHome !== home { retainedCachedHome?.dispose() }
        retainedCachedHome = home
      } else if let api = home.api, api.isActive, activeGeneration == nil || api.generation == activeGeneration {
        if retainedHome?.controller !== home { retainedHome?.controller.dispose() }
        retainedHome = (api.generation, home)
      } else {
        home.dispose()
      }
    }
    for case let chat as ChatScreenController in previous where chat !== next.last {
      chat.setUncovered(false)
      if next.contains(where: { $0 === chat }) { continue }
      let isRoot = previous.first === chat && !chat.homeOwned
      if isRoot, FinanceRoute(chat.path) == nil, chat.api.isActive,
        let key = Self.tabKeyForRoot(chat.path),
        activeGeneration == nil || chat.api.generation == activeGeneration {
        if retainedTabRoots[key]?.controller !== chat { retainedTabRoots[key]?.controller.dispose() }
        retainedTabRoots[key] = (chat.api.generation, chat)
        trimRetainedTabRoots(keeping: key)
      } else {
        chat.dispose()
      }
    }
  }

  private func trimRetainedTabRoots(keeping keep: String) {
    guard retainedTabRoots.count > 4 else { return }
    for candidate in Array(retainedTabRoots.keys) where candidate != keep && retainedTabRoots.count > 4 {
      retainedTabRoots.removeValue(forKey: candidate)?.controller.dispose()
    }
  }

  func clearRetainedScreens(generation: String? = nil, keepCachedHome: Bool = false) {
    if let generation {
      if retainedHome?.generation == generation {
        retainedHome?.controller.dispose()
        retainedHome = nil
      }
      for (key, entry) in retainedTabRoots where entry.generation == generation {
        entry.controller.dispose()
        retainedTabRoots.removeValue(forKey: key)
      }
      menusByAddress = menusByAddress.filter { $0.value.generation != generation }
      barsByAddress = [:]
    } else {
      retainedHome?.controller.dispose()
      retainedHome = nil
      if !keepCachedHome {
        retainedCachedHome?.dispose()
        retainedCachedHome = nil
      }
      for entry in retainedTabRoots.values { entry.controller.dispose() }
      retainedTabRoots = [:]
      menusByAddress = [:]
      barsByAddress = [:]
    }
  }

  /// Switch visible content immediately on a phone tab tap, using retained or
  /// cached surfaces first and a titled loading surface otherwise.
  func presentImmediateTabSwitch(key: String, title: String?, path: String?) {
    guard pad == nil else { return }
    if navigation.isNavigationBarHidden { navigation.setNavigationBarHidden(false, animated: false) }
    if key == "channels" {
      if screens.first is HomeScreenController, screens.count == 1 { return }
      if let retained = retainedHome, route == nil || retained.generation == route?.generation {
        retainedHome = nil
        show([retained.controller], animated: false, fade: true)
        return
      }
      if let cached = retainedCachedHome {
        retainedCachedHome = nil
        show([cached], animated: false, fade: true)
        return
      }
    }
    if key != "finance", let generation = route?.generation,
      let retained = retainedTabRoots[key], retained.generation == generation {
      retainedTabRoots.removeValue(forKey: key)
      show([retained.controller], animated: false, fade: true)
      return
    }
    if let cleanPath = Self.normalizedAddress(path), let cachedMenu = menusByAddress[cleanPath],
      route == nil || cachedMenu.generation == route?.generation {
      let screen = MenuScreenController(routeKey: cachedMenu.routeKey, address: cleanPath, palette: palette) {
        [weak self] owner, revision, id, value in
        self?.send("menu/" + owner, id, value, revision)
      }
      screen.update(
        owner: cachedMenu.owner, routeKey: cachedMenu.routeKey, revision: cachedMenu.revision, model: cachedMenu.model)
      if let bar = barsByAddress[cleanPath] {
        screen.bar = bar
        screen.barIsRoot = true
        StackBarBuilder.apply(bar, to: screen, root: true, pushedBack: true, palette: palette, actions: actions(""))
      } else if let title, !title.isEmpty {
        screen.navigationItem.title = title
      }
      show([screen], animated: false, fade: true)
      return
    }
    if let loading = screens.first as? TabLoadingScreenController, screens.count == 1, loading.tabKey == key {
      if let title, !title.isEmpty { loading.navigationItem.title = title }
      return
    }
    let resolvedTitle = (title?.isEmpty == false ? title : nil) ?? ""
    show([TabLoadingScreenController(tabKey: key, title: resolvedTitle, palette: palette)], animated: false, fade: true)
  }
}
