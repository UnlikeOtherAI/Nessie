import Combine
import NessieFamilyUI
import NessieUI
import SwiftUI
import UIKit

/// The signed-in app: one stack of native screens for each section, under a tab bar on a phone
/// and beside a side column on a tablet. Every screen is `ChatScreenController` drawing a family
/// address, so a row, an alert or a link opens a screen the same way wherever it stands.
@MainActor
final class FamilyShellController: UIViewController, UINavigationControllerDelegate {
  private let session: FamilySession
  private let api: ChatAPI
  private let viewer: FamilyViewer
  private let palette: ChatPalette
  private let chrome: FamilyChrome
  private var stacks: [FamilyTab: UINavigationController] = [:]
  private var shown: UINavigationController?
  private let bar: UIHostingController<AnyView>
  private let column: UIHostingController<AnyView>
  private var barFloor: CGFloat = 0
  private var columnNarrow = false
  private var wide = false
  private var barHidden = false
  private var waiting: Task<Void, Never>?
  private var watching: AnyCancellable?
  /// Everybody's colour, by the name they are shown under, once it has been read.
  private let coloured: ([String: FamPersonColour]) -> Void
  /// Under this much room the column keeps its icons alone, so a week still has seven columns.
  private static let narrowBelow: CGFloat = 1000
  private static let narrowColumn: CGFloat = 76

  init(
    session: FamilySession, api: ChatAPI, viewer: FamilyViewer, palette: ChatPalette,
    coloured: @escaping ([String: FamPersonColour]) -> Void
  ) {
    self.session = session
    self.api = api
    self.viewer = viewer
    self.palette = palette
    self.coloured = coloured
    let chrome = FamilyChrome(menu: FamilyMenu.of(viewer, keepsSafe: false))
    chrome.reader = FamPerson(id: viewer.userID, name: session.account["user"]["displayName"].text, colour: .family)
    self.chrome = chrome
    bar = UIHostingController(rootView: Self.barView(chrome, palette, floor: 0))
    column = UIHostingController(rootView: Self.columnView(chrome, palette, isNarrow: false))
    super.init(nibName: nil, bundle: nil)
    chrome.select = { [weak self] tab in self?.select(tab, userAsked: true) }
  }

  @MainActor required dynamic init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

  private static func barView(_ chrome: FamilyChrome, _ palette: ChatPalette, floor: CGFloat) -> AnyView {
    AnyView(LocalizedChatRoot(palette: palette, content: FamilyTabBar(chrome: chrome, floor: floor)))
  }

  private static func columnView(_ chrome: FamilyChrome, _ palette: ChatPalette, isNarrow: Bool) -> AnyView {
    AnyView(LocalizedChatRoot(palette: palette, content: FamilySideColumn(chrome: chrome, isNarrow: isNarrow)))
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = UIColor(palette.surface)
    for chromeHost in [bar, column] {
      addChild(chromeHost)
      chromeHost.view.backgroundColor = .clear
      view.addSubview(chromeHost.view)
      chromeHost.didMove(toParent: self)
    }
    // The bar is placed by hand, below the screen's edge while a screen covers it: its drawing
    // stays in its own frame there, where the safe area would otherwise push it back into view.
    bar.safeAreaRegions = []
    watching = palette.$values.receive(on: DispatchQueue.main).sink { [weak self] _ in self?.repaint() }
    select(.home, userAsked: false)
    waiting = Task { [weak self] in await self?.watch() }
  }

  deinit { waiting?.cancel() }

  // MARK: Layout

  override func viewDidLayoutSubviews() {
    super.viewDidLayoutSubviews()
    let nowWide = traitCollection.userInterfaceIdiom == .pad && view.bounds.width >= 700
    if nowWide != wide {
      wide = nowWide
      reshape()
    }
    let bounds = view.bounds
    let floor = view.safeAreaInsets.bottom
    // The bar draws its own ground under the home indicator, so the screen shows through it whole.
    if barFloor != floor {
      barFloor = floor
      bar.rootView = Self.barView(chrome, palette, floor: floor)
    }
    let narrow = bounds.width < Self.narrowBelow
    if columnNarrow != narrow {
      columnNarrow = narrow
      column.rootView = Self.columnView(chrome, palette, isNarrow: narrow)
    }
    column.view.isHidden = !wide
    bar.view.isHidden = wide
    if wide {
      // A child's column is wider, as everything written in it is larger.
      let columnWidth = narrow ? Self.narrowColumn : FamSize.sidebar + (palette.famView.scale - 1) * 100
      column.view.frame = CGRect(x: 0, y: 0, width: columnWidth, height: bounds.height)
      shown?.view.frame = CGRect(x: columnWidth, y: 0, width: bounds.width - columnWidth, height: bounds.height)
      shown?.additionalSafeAreaInsets = .zero
    } else {
      let height = bar.sizeThatFits(in: CGSize(width: bounds.width, height: 200)).height
      bar.view.frame = CGRect(
        x: 0, y: bounds.height - (barHidden ? 0 : height), width: bounds.width, height: height)
      shown?.view.frame = bounds
      shown?.additionalSafeAreaInsets = UIEdgeInsets(
        top: 0, left: 0, bottom: barHidden ? 0 : height - floor, right: 0)
    }
  }

  /// Between a phone's shape and a tablet's, the sections keep their stacks where both have them.
  private func reshape() {
    let kept = wide ? chrome.menu.tabs + chrome.menu.more : chrome.menu.tabs + [.more]
    for (tab, stack) in stacks where !kept.contains(tab) {
      remove(stack)
      stacks[tab] = nil
    }
    if !kept.contains(chrome.selection) || shown == nil { select(.home, userAsked: false) }
  }

  private func repaint() {
    view.backgroundColor = UIColor(palette.surface)
    for stack in stacks.values {
      FamilyAppearance.dress(stack.navigationBar, palette: palette)
      stack.overrideUserInterfaceStyle = palette.contentScheme == .dark ? .dark : .light
      for case let screen as ChatScreenController in stack.viewControllers {
        screen.updateSurface(UIColor(palette.surface), rail: UIColor(palette.rail))
      }
    }
  }

  // MARK: Moving about

  /// The stack a section lives in: its own, or the one behind More on a phone.
  private func home(of tab: FamilyTab) -> FamilyTab {
    wide || tab == .more || chrome.menu.tabs.contains(tab) ? tab : .more
  }

  private func select(_ tab: FamilyTab, userAsked: Bool) {
    let key = home(of: tab)
    let stack = stacks[key] ?? makeStack(key)
    stacks[key] = stack
    if shown === stack {
      // The tab already showing goes back to its first screen, as every tab bar does.
      if userAsked || key != tab { stack.popToRootViewController(animated: userAsked) }
    } else {
      if let shown { remove(shown) }
      addChild(stack)
      view.insertSubview(stack.view, at: 0)
      stack.didMove(toParent: self)
      shown = stack
    }
    if key != tab { stack.pushViewController(screen(tab.path), animated: false) }
    chrome.selection = tab
    barHidden = coversBar(stack)
    view.setNeedsLayout()
    refreshWaiting()
  }

  /// Whether the screen on top of a stack covers the tab bar. A section keeps the bar on its
  /// first screen, also when a phone reaches it through More; what is opened from there covers it.
  private func coversBar(_ stack: UINavigationController) -> Bool {
    let screens = stack.viewControllers
    guard screens.count > 1 else { return false }
    guard screens.count == 2, stack === stacks[.more], let top = screens[1] as? ChatScreenController
    else { return true }
    let section = ChatPath.pathname(top.path)
    return !chrome.menu.more.contains { $0.path == section }
  }

  private func remove(_ stack: UINavigationController) {
    stack.willMove(toParent: nil)
    stack.view.removeFromSuperview()
    stack.removeFromParent()
    if shown === stack { shown = nil }
  }

  private func makeStack(_ tab: FamilyTab) -> UINavigationController {
    let root = screen(tab.path)
    (root as? ChatScreenController)?.isFamilyRoot = true
    let stack = UINavigationController(rootViewController: root)
    stack.delegate = self
    stack.setNavigationBarHidden(true, animated: false)
    FamilyAppearance.dress(stack.navigationBar, palette: palette)
    stack.overrideUserInterfaceStyle = palette.contentScheme == .dark ? .dark : .light
    return stack
  }

  private func screen(_ path: String) -> UIViewController {
    guard let page = api.childPage(path) else { return UIViewController() }
    let screen = ChatScreenController(
      api: page, path: path, ledgerKey: nil, titleHint: nil, palette: palette,
      action: { [weak self] screen, action, target in self?.perform(action, target, from: screen) })
    screen.setUncovered(true)
    return screen
  }

  /// Opens a family address from anywhere: a section's own address shows that section, and
  /// anything else is pushed over the screen that asked.
  func open(_ address: String) {
    guard let path = FamilyAddresses.family(address), let route = FamilyRoute(path: path) else { return }
    // A screen that is not this person's lands on Home, as it does on the web.
    guard viewer.mayOpen(route.section) else { return select(.home, userAsked: false) }
    let tab = FamilyTab.allCases.first { $0 != .more && $0.path == ChatPath.pathname(path) }
    if let tab, route.section != .more, chrome.menu.tabs.contains(tab) || (wide && chrome.menu.more.contains(tab)) {
      select(tab, userAsked: false)
      shown?.popToRootViewController(animated: false)
      if path != tab.path { (shown?.viewControllers.first as? ChatScreenController)?.navigateInPlace(path) }
      return
    }
    if let top = shown?.topViewController as? ChatScreenController,
      ChatPath.pathname(top.path) == ChatPath.pathname(path) {
      return top.navigateInPlace(path)
    }
    shown?.pushViewController(screen(path), animated: true)
  }

  private func perform(_ action: String, _ target: String, from screen: ChatScreenController) {
    switch action {
    case "navigate": open(target)
    case "back": shown?.popViewController(animated: true)
    case "replace":
      // The screen that asked makes way for the one it made: a new chat for its conversation.
      guard let stack = shown, let path = FamilyAddresses.family(target), let route = FamilyRoute(path: path),
        viewer.mayOpen(route.section)
      else { return }
      var screens = stack.viewControllers
      if screens.count > 1, screens.last === screen { screens.removeLast() }
      stack.setViewControllers(screens + [self.screen(path)], animated: true)
    case "renew": session.refused()
    case "logout": Task { await session.signOut() }
    // Something the whole app draws from changed (the language): the account is read again.
    case "account": Task { await session.renew() }
    case "family":
      if let family = session.families.first(where: { $0["teamId"].text == target }) {
        Task { await session.choose(family) }
      }
    case "changed": refreshWaiting()
    default: break
    }
  }

  func navigationController(
    _ navigationController: UINavigationController, willShow viewController: UIViewController, animated: Bool
  ) {
    // A section's first screen draws its own title; what is opened from it has the bar and Back.
    navigationController.setNavigationBarHidden(
      viewController === navigationController.viewControllers.first, animated: animated)
    guard navigationController === shown else { return }
    let hidden = coversBar(navigationController)
    guard hidden != barHidden else { return }
    barHidden = hidden
    view.setNeedsLayout()
    if animated {
      UIView.animate(withDuration: NessieMotion.base) { self.view.layoutIfNeeded() }
    }
  }

  // MARK: What is waiting

  /// The counts on Home and Chat, read again every half minute and whenever the person moves.
  private func watch() async {
    await readPeople()
    let keepsSafe = await FamilySafeAccess.keeps(api, viewer: viewer)
    let menu = FamilyMenu.of(viewer, keepsSafe: keepsSafe)
    if menu != chrome.menu { chrome.menu = menu }
    while !Task.isCancelled {
      await readWaiting()
      try? await Task.sleep(for: .seconds(30))
    }
  }

  /// Everybody's colour, for every screen, and the person's own at the foot of the column.
  private func readPeople() async {
    guard let users = try? await api.get("/api/v1/tasks/assignees").items, api.isActive else { return }
    coloured(FamilyColours.byName(users))
    if let reader = chrome.reader, let colour = FamilyColours.of(users)[viewer.userID] {
      chrome.reader = FamPerson(id: reader.id, name: reader.name, colour: colour, picture: reader.picture)
    }
  }

  private func refreshWaiting() { Task { await readWaiting() } }

  private func readWaiting() async {
    guard api.isActive else { return }
    async let alerts = try? api.get("/api/v1/messaging/alerts/summary")
    async let channels = try? api.get("/api/v1/messaging/channels")
    var next: [FamilyTab: Int] = [:]
    // A young child's Home carries no count: nothing there is theirs to clear.
    if viewer.presentation != .young, let alerts = await alerts { next[.home] = alerts["unreadCount"].count }
    if let rooms = await channels?.items {
      next[.chat] = FamilyChats.build(channels: rooms, users: [], agents: [], viewer: api.userID, assistantChannel: "")
        .reduce(0) { $0 + $1.unread }
    }
    guard !Task.isCancelled, api.isActive, next != chrome.waiting else { return }
    chrome.waiting = next
  }
}
