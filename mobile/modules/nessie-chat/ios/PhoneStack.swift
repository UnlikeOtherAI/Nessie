import Combine
import os
import SwiftUI
import UIKit

/// One message from the shell, in the order things happened (`mobile/src/lib/native-stack.ts`).
struct StackMessage: Decodable {
  let t: String
  let kind, key, address, parent, generation, owner, path, routeKey, layerKey, direction, from, to: String?
  let section, selected, current, creationLabel, endpoint, title: String?
  let id, revision, depth: Int?
  let swipeBack, open, reselect, own, clearCached: Bool?
  let clientsSplit: Bool?
  let items: [StackSection]?
  let creation: [StackCreation]?
  let model: MenuColumn?
  let panel: ChannelPanel?
  let bounds: StackBounds?
  let bar: StackBar?
}

struct StackBounds: Decodable {
  let left, top, width, height: Double
  var frame: CGRect { CGRect(x: left, y: top, width: width, height: height) }
}

/// The app's navigation stack: a system navigation controller that every screen is pushed
/// on, native or web. The page still decides where a route leads; this decides what that
/// looks like, with the system's own bar, push, pop and edge swipe. On an iPhone it is the
/// whole screen. On an iPad it is the detail beside the list column (`PadColumns`).
///
/// A web screen is a screen like any other. The one live document shows inside the web
/// screen on top; a web screen beneath keeps a picture of itself. Before the page changes
/// what it draws it says so and waits (`navigation/native-stack.ts` in the admin), which is
/// when the picture is taken. Rulebook: docs/navigation/native-shell.md, "Native stack".
@MainActor
final class PhoneStackHost: NSObject, UINavigationControllerDelegate, UIGestureRecognizerDelegate {
  struct Route {
    let kind, key, address, generation: String
    let parent: String?
    /// How deep the screen sits in the page's own stack: 0 is the floor beside a list column.
    var depth = 0
  }
  struct Admission { let path, generation: String; let routeKey: String? }
  struct Menu { let owner, generation, routeKey: String; let revision: Int; let model: MenuColumn }
  struct Pending { let screens: [UIViewController]; let animated, fade: Bool }
  private struct BarAppearanceKey: Equatable {
    let rail, railInk, list, surface, ink, text: String
    let style: UIUserInterfaceStyle
    let count: Int
  }

  static weak var current: PhoneStackHost?
  static var backlog: [String] = []
  /// What the stack was told and what it showed, at debug level: `log stream --level debug
  /// --predicate 'category == "stack"'`. Kinds and counts only, never an address or a name.
  static let log = Logger(subsystem: "com.unlikeotherai.nessie", category: "stack")
  /// The layer the page publishes the shell's own controls under (`SHELL_LAYER_KEY`).
  static let shellLayer = "shell"

  /// Messages can arrive before React has mounted the stack's view.
  static func receive(_ json: String) {
    if let current { current.receive(json) } else {
      backlog.append(json)
      if backlog.count > 64 { backlog.removeFirst() }
    }
  }

  let navigation = UINavigationController()
  weak var surface: UIView?
  let palette: ChatPalette
  let send: (_ owner: String, _ id: String, _ value: String, _ revision: Int?) -> Void
  let keeper = WebViewKeeper()
  let overlay = WebContainerView()
  /// The iPad's sections and list column; nil on an iPhone, where the stack is the whole screen.
  var pad: PadColumns?
  var phoneClientsColumn: UINavigationController?
  /// What the surface holds: the stack itself, or the two columns it is one of.
  var container: UIViewController { pad?.split ?? navigation }
  private var appliedBarAppearance: BarAppearanceKey?
  var adoption: Timer?

  var screens: [UIViewController] = []
  var pending: Pending?
  var route: Route?
  var homeOwner: String?
  var admissions: [String: Admission] = [:]
  var sessionObservation: AnyCancellable?
  var menus: [String: Menu] = [:]
  var menusByAddress: [String: Menu] = [:]
  var bars: [String: StackBar] = [:]
  var barsByAddress: [String: StackBar] = [:]
  var regions: [String: StackRegion] = [:]
  var swipeBack: [String: Bool] = [:]
  var layer: String?
  /// False for a page older than the stack's own messages: it names its layer only with its bar.
  var pageReports = false
  var pendingBackKey: String?
  /// The web screen UIKit just interactively popped onto; avoids a duplicate pop when `change` catches up.
  weak var poppedToWeb: WebScreenController?
  /// Tracks which layer key each controller's `navigationItem.backAction` is currently bound to.
  var backActionKeys: [ObjectIdentifier: String] = [:]
  var tabSwitchAt: Date?
  var pendingTab: PendingTabSwitch?
  var retainedHome: (generation: String, controller: HomeScreenController)?
  var retainedCachedHome: HomeScreenController?
  var retainedTabRoots: [String: (generation: String, controller: ChatScreenController)] = [:]
  var memoryWarningObserver: NSObjectProtocol?
  var overlayOpen = false
  var webPush: DispatchWorkItem?
  var routedMailCompose: RoutedMailCompose?
  var barWaiters: [String: DispatchWorkItem] = [:]
  var paintedChanges: [Int] = []
  var paintedRoutes: [String] = []
  var reported = ""

  init(
    surface: UIView, palette: ChatPalette,
    send: @escaping (_ owner: String, _ id: String, _ value: String, _ revision: Int?) -> Void
  ) {
    self.surface = surface
    self.palette = palette
    self.send = send
    super.init()
    keeper.parking.isUserInteractionEnabled = false
    keeper.parking.accessibilityElementsHidden = true
    navigation.delegate = self
    navigation.view.backgroundColor = .clear
    if UIDevice.current.userInterfaceIdiom == .pad {
      let columns = PadColumns(
        detail: navigation, palette: palette,
        shell: { [weak self] id, value in self?.send("stack", id, value, nil) },
        command: { [weak self] owner, revision, id, value in self?.send("menu/" + owner, id, value, revision) })
      columns.shellActions = actions(Self.shellLayer)
      columns.onSupplementaryAvailabilityChanged = { [weak self] _ in
        guard let self, let route = self.route, ChatPath.inboxRoute(route.address) != nil else { return }
        self.reconcile()
      }
      pad = columns
      // Out of sight the document keeps the detail column's size, so nothing in it is laid out twice.
      keeper.parking.frame = navigation.view.bounds
      keeper.parking.autoresizingMask = [.flexibleWidth, .flexibleHeight]
      navigation.view.insertSubview(keeper.parking, at: 0)
    } else {
      surface.addSubview(keeper.parking)
    }
    surface.addSubview(container.view)
    overlay.isHidden = true
    overlay.clipsToBounds = true
    surface.addSubview(overlay)
    if let pad {
      surface.insertSubview(pad.splitter, belowSubview: overlay)
      pad.attachGestures(to: surface)
      pad.onColumnResize = { [weak self] in
        guard let self, let surface = self.surface else { return }
        self.pad?.layoutSplitter(in: surface)
        self.layoutOverlay()
      }
    }
    navigation.interactivePopGestureRecognizer?.delegate = self
    if pad != nil {
      sessionObservation = ChatSessions.shared.$sessions.sink { [weak self] _ in
        DispatchQueue.main.async { self?.syncPadHome() }
      }
    }
    memoryWarningObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
    ) { [weak self] _ in
      Task { @MainActor in self?.clearRetainedScreens(keepCachedHome: true) }
    }
    applyPalette(force: true)
    idle()
  }

  private func receiveWaitingMessages() {
    Self.current = self
    let waiting = Self.backlog
    Self.backlog = []
    for json in waiting { receive(json) }
  }

  // MARK: - Hosting

  func attach(to parent: UIViewController?) {
    guard container.parent == nil, let parent else { return }
    parent.addChild(container)
    container.didMove(toParent: parent)
    pad?.attached(to: parent)
    attachPhoneClientsColumn()
    receiveWaitingMessages()
    adoptWeb()
    // React creates the WebView in its own time, and again after a reload of the shell:
    // the sign-in page has no message of its own that would prompt a look for it.
    adoption?.invalidate()
    adoption = Timer.scheduledTimer(withTimeInterval: 0.2, repeats: true) { [weak self] _ in
      Task { @MainActor in
        guard let self, self.keeper.webView == nil else { return }
        self.adoptWeb()
      }
    }
  }

  func detach() {
    dismissRoutedMailCompose()
    if let memoryWarningObserver {
      NotificationCenter.default.removeObserver(memoryWarningObserver)
      self.memoryWarningObserver = nil
    }
    clearRetainedScreens()
    if Self.current === self { Self.current = nil }
    adoption?.invalidate()
    adoption = nil
    keeper.release()
    detachPhoneClientsColumn()
    container.willMove(toParent: nil)
    container.removeFromParent()
  }

  func layout(_ bounds: CGRect) {
    if let pad {
      pad.layout(bounds)
      if let surface { pad.layoutSplitter(in: surface) }
    } else {
      layoutPhoneColumns(bounds)
    }
    layoutOverlay()
    adoptWeb()
  }

  /// A dialog the page opened covers the stack's own column, beneath its bar.
  func layoutOverlay() {
    guard let surface else { return }
    let column = navigation.view.convert(navigation.view.bounds, to: surface)
    let top = navigation.isNavigationBarHidden
      ? surface.safeAreaInsets.top : navigation.navigationBar.convert(navigation.navigationBar.bounds, to: surface).maxY
    let frame = CGRect(x: column.minX, y: top, width: column.width, height: max(0, surface.bounds.height - top))
    if overlay.frame != frame { overlay.frame = frame }
  }

  func adoptWeb() {
    let had = keeper.webView
    guard keeper.adopt(in: surface?.window), keeper.webView !== had else { return }
    settleLive()
  }

  func applyPalette(force: Bool = false) {
    let rail = UIColor(palette.rail)
    let ink = UIColor(palette.railInk)
    let barStyle: UIUserInterfaceStyle = palette.railScheme == .dark ? .dark : .light
    let bars = [navigation.navigationBar, phoneClientsColumn?.navigationBar,
      pad?.list.navigationBar, pad?.supplementary.navigationBar].compactMap { $0 }
    let key = BarAppearanceKey(
      rail: palette.values["rail"] ?? "", railInk: palette.values["railInk"] ?? "",
      list: palette.values["list"] ?? "", surface: palette.values["surface"] ?? "",
      ink: palette.values["ink"] ?? "", text: palette.values["text"] ?? "",
      style: barStyle, count: bars.count
    )
    if force || appliedBarAppearance != key {
      appliedBarAppearance = key
      let appearance = UINavigationBarAppearance()
      appearance.configureWithOpaqueBackground()
      appearance.backgroundColor = rail
      appearance.shadowColor = .clear
      appearance.titleTextAttributes = [.foregroundColor: ink]
      appearance.largeTitleTextAttributes = [.foregroundColor: ink]
      for bar in bars {
        bar.standardAppearance = appearance
        bar.scrollEdgeAppearance = appearance
        bar.compactAppearance = appearance
        bar.compactScrollEdgeAppearance = appearance
        bar.barTintColor = rail
        bar.tintColor = ink
        // One appearance for every screen: a control never arrives in one colour and settles in another.
        bar.overrideUserInterfaceStyle = barStyle
      }
    }
    pad?.paletteChanged()
    let surface = UIColor(palette.surface)
    let list = UIColor(palette.list)
    for case let home as HomeScreenController in screens { home.updateSurface(list, rail: rail) }
    retainedHome?.controller.updateSurface(list, rail: rail)
    retainedCachedHome?.updateSurface(list, rail: rail)
    for case let menu as MenuScreenController in screens { menu.updateSurface(list, rail: rail) }
    for case let loading as TabLoadingScreenController in screens { loading.updateSurface(list, rail: rail) }
    for case let web as WebScreenController in screens {
      web.surface = surface
      web.rail = rail
    }
    for case let chat as ChatScreenController in screens { chat.updateSurface(surface, rail: rail) }
    for entry in retainedTabRoots.values { entry.controller.updateSurface(surface, rail: rail) }
    for case let inbox as InboxScreenController in screens { inbox.updateSurface(surface, rail: rail) }
    for case let empty as ChannelsEmptyFloorController in screens { empty.updateSurface(surface, rail: rail) }
    for case let placeholder as PadInboxPlaceholderController in screens {
      placeholder.updateSurface(surface, rail: rail)
    }
    overlay.backgroundColor = surface
  }

  // MARK: - Messages

  func receive(_ json: String) {
    guard let message = try? JSONDecoder().decode(StackMessage.self, from: Data(json.utf8)) else {
      Self.log.error("a message could not be read")
      return
    }
    Self.log.debug(
      "told \(message.t, privacy: .public) \(message.kind ?? "", privacy: .public) depth \(message.depth ?? -1)")
    adoptWeb()
    switch message.t {
    case "reset": idle(clearCached: message.clearCached == true)
    case "cachedHome": showCachedHome(endpoint: message.endpoint)
    case "destination": destination(message)
    case "retireScope":
      if let generation = message.generation {
        clearRetainedScreens(generation: generation)
        if route?.generation == generation { idle(clearCached: true) }
      }
    case "admit":
      guard let owner = message.owner, let path = message.path, let generation = message.generation else { return }
      admissions[owner] = Admission(path: path, generation: generation, routeKey: message.routeKey)
      reconcile()
    case "home":
      homeOwner = message.owner
      syncPadHome()
      reconcile()
    case "retire":
      guard let owner = message.owner else { return }
      admissions[owner] = nil
      if routedMailCompose?.owner == owner { dismissRoutedMailCompose() }
      if homeOwner == owner {
        homeOwner = nil
        syncPadHome()
      }
    case "menu":
      guard let owner = message.owner, let generation = message.generation, let key = message.routeKey,
        let revision = message.revision, let model = message.model else { return }
      let menu = Menu(owner: owner, generation: generation, routeKey: key, revision: revision, model: model)
      if let pad, message.own == true {
        // The section's own list: the iPad draws it in the list column, not inside the page.
        pad.show(menu)
        return
      }
      if message.own == true {
        showPhoneClientsMenu(menu)
        return
      }
      menus[key] = menu
      if let route, route.key == key, let clean = Self.normalizedAddress(route.address) {
        menusByAddress[clean] = menu
      }
      if let bounds = message.bounds {
        regions[owner] = StackRegion(
          frame: bounds.frame, content: .menu(MenuColumnSnapshot(revision: revision, model: model)), routeKey: key)
      }
      reconcile()
      showRegions()
    case "column":
      // A list inside a page, not a section's own list.
      guard let owner = message.owner, let revision = message.revision, let model = message.model,
        let bounds = message.bounds else { return }
      regions[owner] = StackRegion(
        frame: bounds.frame, content: .menu(MenuColumnSnapshot(revision: revision, model: model)), routeKey: nil)
      showRegions()
    case "panel":
      guard let owner = message.owner, let revision = message.revision, let panel = message.panel,
        let bounds = message.bounds else { return }
      regions[owner] = StackRegion(
        frame: bounds.frame, content: .panel(ChannelPanelSnapshot(revision: revision, model: panel)), routeKey: nil)
      showRegions()
    case "regionGone":
      guard let owner = message.owner else { return }
      retirePhoneClientsMenu(owner: owner)
      menus = menus.filter { $0.value.owner != owner }
      regions[owner] = nil
      showRegions()
    case "bar":
      guard let key = message.layerKey else { return }
      bars[key] = message.bar
      if let bar = message.bar, let route, route.kind == "menu",
        let clean = Self.normalizedAddress(route.address) {
        barsByAddress[clean] = bar
      }
      if bars.count > 24 { trimBars(keeping: key) }
      if !pageReports, message.bar != nil { adoptWithoutReport(key) }
      if let waiter = barWaiters.removeValue(forKey: key) {
        waiter.perform()
        waiter.cancel()
      }
      if key == Self.shellLayer {
        pad?.setShell(bar: message.bar)
        refreshPhoneClientsBar()
      }
      refreshBars()
    case "change":
      guard let id = message.id, let direction = message.direction, let to = message.to else { return }
      change(id: id, forward: direction == "forward", to: to)
    case "painted": painted(id: message.id, key: message.key)
    case "state":
      guard let key = message.layerKey else { return }
      pageReports = true
      swipeBack[key] = message.swipeBack == true
      stands(on: key)
    case "overlay": setOverlay(message.open == true)
    case "tab": tab(key: message.key, title: message.title, path: message.path, reselect: message.reselect == true)
    case "list": pad?.setList(section: message.section)
    case "sections":
      let next = PadColumns.Sections(
        items: message.items ?? [], selected: message.selected, current: message.current,
        creation: message.creation ?? [], creationLabel: message.creationLabel ?? "")
      PadColumns.remembered = next
      pad?.show(next)
    default: break
    }
  }

  /// Show the cached native Channels menu immediately on cold launch while the live document connects.
  func showCachedHome(endpoint: String?) {
    guard route == nil, let endpoint, !endpoint.isEmpty else { return }
    guard let cached = ChannelsHomeCache.shared.loadLastActive(endpoint: endpoint) else { return }
    let cachedAction: (String, String) -> Void = { [weak self] id, _ in
      if id == "wake-web" || id == "team-picker" { self?.send("stack", "wake-web", "", nil) }
    }
    if let pad {
      guard pad.homeController == nil else { return }
      let home = HomeScreenController(cached: cached, palette: palette, inSplitColumn: true, action: cachedAction)
      home.homeNavigation.open = { [weak self] path in self?.openFromHome(path) }
      home.homeNavigation.conversation = { [weak self] id, value in self?.conversation(nil, id, value) }
      pad.showCachedHome(home)
      navigation.setNavigationBarHidden(false, animated: false)
      applyPalette(force: true)
      show([ChannelsEmptyFloorController(palette: palette, loading: false)], animated: false)
      return
    }
    guard !(screens.first is HomeScreenController) else { return }
    let home = HomeScreenController(cached: cached, palette: palette, action: cachedAction)
    home.homeNavigation.open = { [weak self] path in self?.openFromHome(path) }
    home.homeNavigation.conversation = { [weak self] id, value in self?.conversation(nil, id, value) }
    navigation.setNavigationBarHidden(false, animated: false)
    applyPalette(force: true)
    show([home], animated: false)
  }

  /// Signed out, loading or between documents: the page alone, with no bar.
  func idle(clearCached: Bool = false) {
    let keepCachedHome = !clearCached && route == nil
      && ((screens.first as? HomeScreenController)?.isCachedOnly == true
        || (screens.first is TabLoadingScreenController && pendingTab != nil)
        || retainedCachedHome != nil
        || pad?.homeController?.isCachedOnly == true)
    route = nil
    dismissRoutedMailCompose()
    setPhoneClientsSplit(false)
    homeOwner = nil
    admissions = [:]
    menus = [:]
    bars = [:]
    regions = [:]
    swipeBack = [:]
    layer = nil
    pageReports = false
    pendingBackKey = nil
    poppedToWeb = nil
    backActionKeys = [:]
    if !keepCachedHome {
      tabSwitchAt = nil
      pendingTab = nil
    }
    clearRetainedScreens(keepCachedHome: keepCachedHome)
    webPush?.cancel()
    webPush = nil
    for waiter in barWaiters.values { waiter.cancel() }
    barWaiters = [:]
    if keepCachedHome { return }
    pad?.reset()
    navigation.setNavigationBarHidden(true, animated: false)
    let root = (screens.count == 1 ? screens.first as? WebScreenController : nil) ?? webScreen(layer: nil, title: nil)
    root.layerKey = nil
    root.ledgerKey = nil
    root.bar = nil
    show([root], animated: false)
    root.reveal()
  }

  func trimBars(keeping key: String) {
    let shown = Set(screens.compactMap { ($0 as? WebScreenController)?.layerKey ?? ($0 as? MenuScreenController)?.layerKey })
    for candidate in bars.keys where candidate != key && candidate != layer
      && candidate != Self.shellLayer && !shown.contains(candidate) {
      bars.removeValue(forKey: candidate)
      if bars.count <= 16 { break }
    }
  }
}
