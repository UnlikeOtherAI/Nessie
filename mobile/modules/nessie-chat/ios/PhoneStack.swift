import Combine
import os
import SwiftUI
import UIKit

/// One message from the shell, in the order things happened (`mobile/src/lib/native-stack.ts`).
struct StackMessage: Decodable {
  let t: String
  let kind, key, address, parent, generation, owner, path, routeKey, layerKey, direction, from, to: String?
  let section, selected, current, creationLabel, endpoint: String?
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
  var paletteObservation: AnyCancellable?
  var adoption: Timer?

  var screens: [UIViewController] = []
  var pending: Pending?
  var route: Route?
  var homeOwner: String?
  var admissions: [String: Admission] = [:]
  var sessionObservation: AnyCancellable?
  var menus: [String: Menu] = [:]
  var bars: [String: StackBar] = [:]
  var regions: [String: StackRegion] = [:]
  var swipeBack: [String: Bool] = [:]
  var layer: String?
  /// False for a page older than the stack's own messages: it names its layer only with its bar.
  var pageReports = false
  var pendingBackKey: String?
  var tabSwitchAt: Date?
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
    paletteObservation = palette.$values.sink { [weak self] _ in
      DispatchQueue.main.async { self?.applyPalette() }
    }
    if pad != nil {
      sessionObservation = ChatSessions.shared.$sessions.sink { [weak self] _ in
        DispatchQueue.main.async { self?.syncPadHome() }
      }
    }
    applyPalette()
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

  func applyPalette() {
    let rail = UIColor(palette.rail)
    let ink = UIColor(palette.railInk)
    let appearance = UINavigationBarAppearance()
    appearance.configureWithOpaqueBackground()
    appearance.backgroundColor = rail
    appearance.shadowColor = .clear
    appearance.titleTextAttributes = [.foregroundColor: ink]
    let bars = [navigation.navigationBar, phoneClientsColumn?.navigationBar,
      pad?.list.navigationBar, pad?.supplementary.navigationBar]
    for bar in bars.compactMap({ $0 }) {
      bar.standardAppearance = appearance
      bar.scrollEdgeAppearance = appearance
      bar.compactAppearance = appearance
      bar.tintColor = ink
      // One appearance for every screen: a control never arrives in one colour and settles in another.
      bar.overrideUserInterfaceStyle = palette.railScheme == .dark ? .dark : .light
    }
    pad?.paletteChanged()
    let surface = UIColor(palette.surface)
    let list = UIColor(palette.list)
    for case let home as HomeScreenController in screens { home.updateSurface(list) }
    for case let menu as MenuScreenController in screens { menu.updateSurface(list) }
    for case let web as WebScreenController in screens {
      web.surface = surface
      web.rail = rail
    }
    for case let chat as ChatScreenController in screens { chat.updateSurface(surface, rail: rail) }
    for case let inbox as InboxScreenController in screens { inbox.updateSurface(surface) }
    for case let empty as ChannelsEmptyFloorController in screens { empty.updateSurface(surface, rail: rail) }
    for case let placeholder as PadInboxPlaceholderController in screens { placeholder.updateSurface(surface) }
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
      if let generation = message.generation, route?.generation == generation { idle(clearCached: true) }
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
    case "tab": tab(reselect: message.reselect == true)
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
      show([ChannelsEmptyFloorController(palette: palette, loading: false)], animated: false)
      return
    }
    guard !(screens.first is HomeScreenController) else { return }
    let home = HomeScreenController(cached: cached, palette: palette, action: cachedAction)
    home.homeNavigation.open = { [weak self] path in self?.openFromHome(path) }
    home.homeNavigation.conversation = { [weak self] id, value in self?.conversation(nil, id, value) }
    navigation.setNavigationBarHidden(false, animated: false)
    show([home], animated: false)
  }

  /// Signed out, loading or between documents: the page alone, with no bar.
  func idle(clearCached: Bool = false) {
    let keepCachedHome = !clearCached && route == nil
      && ((screens.first as? HomeScreenController)?.isCachedOnly == true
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
    tabSwitchAt = nil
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

  func destination(_ message: StackMessage) {
    guard let kind = message.kind, let key = message.key, let address = message.address,
      let generation = message.generation else { return }
    if message.clientsSplit == true, let previous = route, previous.generation != generation { idle() }
    if route?.key != key {
      phoneClientsMenu?.menuOwner = nil
      // Which of its layers the page stands on follows in its own message.
      if kind != "chat" { layer = nil }
      if pendingBackKey != key { pendingBackKey = nil }
    }
    route = Route(
      kind: kind, key: key, address: address, generation: generation, parent: message.parent,
      depth: max(0, message.depth ?? 0))
    setPhoneClientsSplit(message.clientsSplit == true && pad == nil)
    if navigation.isNavigationBarHidden { navigation.setNavigationBarHidden(false, animated: false) }
    pad?.routed()
    reconcile()
  }

  func reconcile() {
    guard let route, pendingBackKey != route.key else { return }
    if routedMailCompose?.key != route.key || route.kind != "chat" { dismissRoutedMailCompose() }
    if route.kind == "chat", let mail = ChatPath.connectedMailRoute(route.address) {
      if let api = admittedRouteSession(route) { reconcileInbox(route, inboxRoute: mail, api: api) }
      return
    }
    if route.kind == "chat", let inboxRoute = ChatPath.inboxRoute(route.address), let api = activeInboxSession(route) {
      reconcileInbox(route, inboxRoute: inboxRoute, api: api)
      return
    }
    if let pad, pad.supplementaryController != nil {
      let keepSupplementary = route.kind == "chat" && (route.parent.flatMap(ChatPath.inboxRoute) != nil)
      if !keepSupplementary {
        pad.setSupplementary(nil)
      }
    }
    if (pad != nil || phoneClientsColumn != nil), route.kind != "menu" {
      reconcileDetail(route)
      return
    }
    switch route.kind {
    case "menu": reconcileMenu(route)
    case "chat": reconcileChat(route)
    default: reconcileWeb(route)
    }
  }

  func admittedRouteSession(_ route: Route) -> ChatAPI? {
    guard let owner = admissions.first(where: {
      $0.value.routeKey == route.key && $0.value.generation == route.generation && $0.value.path == route.address
    })?.key, let api = sessions[owner], api.isActive,
      api.generation == route.generation, api.path == route.address else { return nil }
    return api
  }

  func activeInboxSession(_ route: Route) -> ChatAPI? {
    if let owner = admissions.first(where: {
      $0.value.routeKey == route.key && $0.value.generation == route.generation
    })?.key, let api = sessions[owner], api.isActive, api.generation == route.generation,
       samePage(api.path, route.address) {
      return api.path == route.address ? api : (api.childPage(route.address) ?? api)
    }
    if let homeAPI = homeSession(route) {
      return home?.store.page(route.address) ?? homeAPI.childPage(route.address) ?? homeAPI
    }
    if let fallback = sessions.values.first(where: { $0.isActive && $0.generation == route.generation }) {
      return fallback.path == route.address ? fallback : (fallback.childPage(route.address) ?? fallback)
    }
    return nil
  }

  /// The person chose another tab a moment ago: what arrives next replaces the stack.
  func takeTabSwitch() -> Bool {
    defer { tabSwitchAt = nil }
    return tabSwitchAt.map { Date().timeIntervalSince($0) < 1.5 } ?? false
  }

  var sessions: [String: ChatAPI] { ChatSessions.shared.sessions }

  func homeSession(_ route: Route) -> ChatAPI? {
    guard let owner = homeOwner, let api = sessions[owner], api.isActive, api.generation == route.generation,
      api.path == "/channels-home" else { return nil }
    return api
  }

  // MARK: - Routes

  /// A section's list is the bottom of the stack. Returning to it pops whatever the page pushed.
  func reconcileMenu(_ route: Route) {
    webPush?.cancel()
    webPush = nil
    let switching = takeTabSwitch()
    if route.address == "/channels", let api = homeSession(route) {
      if let home = screens.first as? HomeScreenController, home.api === api {
        // The conversations and inbox views the home opened are its own; only the page's screens leave.
        let kept = screens.prefix {
          $0 is HomeScreenController
            || ($0 as? ChatScreenController)?.homeOwned == true
            || ($0 as? InboxScreenController)?.homeOwned == true
        }
        show(Array(kept), animated: true)
      } else if let home = screens.first as? HomeScreenController, home.matchesCachedScope(of: api) {
        home.attach(api: api) { [weak self] id, value in
          self?.send(api.owner, id, value, nil)
        }
        settle()
      } else {
        replaceRoot(homeScreen(api))
      }
      return
    }
    if route.address == "/channels", (screens.first as? HomeScreenController)?.isCachedOnly == true {
      return
    }
    // The list is published a moment after its route. Returning to a list this stack still
    // holds does not wait for that: it is there already, and takes the newer rows when they come.
    let published = menus[route.key].flatMap { $0.generation == route.generation ? $0 : nil }
    let idleRoot = screens.count == 1
      && (screens.first as? WebScreenController).map { $0.ledgerKey == nil && $0.layerKey == nil } == true
    if !switching && !screens.isEmpty && !idleRoot && samePage(route.address, "/settings") {
      if let index = screens.lastIndex(where: {
        ($0 as? MenuScreenController).map {
          samePage($0.address, "/settings") || ($0.menuID != nil && $0.menuID == published?.model.id)
        } == true
      }), let target = screens[index] as? MenuScreenController {
        if let published {
          target.update(owner: published.owner, routeKey: published.routeKey, revision: published.revision, model: published.model)
        }
        target.routeKey = route.key
        target.address = route.address
        if target.layerKey == nil { target.layerKey = layer }
        show(Array(screens[...index]), animated: index != screens.count - 1)
      } else {
        let pushed = menuScreen(route)
        if let published {
          pushed.update(owner: published.owner, routeKey: published.routeKey, revision: published.revision, model: published.model)
        }
        show(screens + [pushed], animated: true)
      }
      refreshBars()
      return
    }
    if !switching, let root = screens.first as? MenuScreenController,
      samePage(root.address, route.address) || (root.menuID != nil && root.menuID == published?.model.id) {
      if let published {
        root.update(owner: published.owner, routeKey: published.routeKey, revision: published.revision, model: published.model)
      }
      root.routeKey = route.key
      root.address = route.address
      if root.layerKey == nil { root.layerKey = layer }
      show([root], animated: true)
    } else if let published {
      let root = menuScreen(route)
      root.update(owner: published.owner, routeKey: published.routeKey, revision: published.revision, model: published.model)
      replaceRoot(root)
    } else if switching || !(screens.first is MenuScreenController) || !samePage((screens.first as? MenuScreenController)?.address, route.address) {
      // A tab the person just chose shows its own empty surface rather than the previous tab.
      replaceRoot(menuScreen(route))
    }
    refreshBars()
  }

  func homeScreen(_ api: ChatAPI, inSplitColumn: Bool = false) -> HomeScreenController {
    let home = HomeScreenController(api: api, palette: palette, inSplitColumn: inSplitColumn) { [weak self] id, value in
      self?.send(api.owner, id, value, nil)
    }
    home.homeNavigation.open = { [weak self] path in self?.openFromHome(path) }
    home.homeNavigation.conversation = { [weak self] id, value in self?.conversation(nil, id, value) }
    return home
  }

  func syncPadHome() {
    guard let pad else { return }
    let activeAPI: ChatAPI? = homeOwner.flatMap { owner in
      guard let api = sessions[owner], api.isActive, api.path == "/channels-home" else { return nil }
      return api
    }
    if let activeAPI {
      if let cachedHome = pad.homeController, cachedHome.matchesCachedScope(of: activeAPI) {
        cachedHome.attach(api: activeAPI) { [weak self] id, value in
          self?.send(activeAPI.owner, id, value, nil)
        }
      } else if pad.homeController?.api !== activeAPI {
        pad.setHome(homeScreen(activeAPI, inSplitColumn: true))
      }
    } else if pad.homeController != nil, pad.homeController?.isCachedOnly != true {
      pad.setHome(nil)
    }
  }

  func menuScreen(_ route: Route) -> MenuScreenController {
    let screen = MenuScreenController(routeKey: route.key, address: route.address, palette: palette) {
      [weak self] owner, revision, id, value in
      self?.send("menu/" + owner, id, value, revision)
    }
    screen.layerKey = layer
    return screen
  }

  /// A conversation the page's ledger admitted. It goes over whatever is on screen, or back
  /// to where it already is.
  func reconcileChat(_ route: Route) {
    webPush?.cancel()
    webPush = nil
    guard let owner = admissions.first(where: {
      $0.value.routeKey == route.key && $0.value.generation == route.generation
    })?.key, let api = sessions[owner], api.isActive, api.generation == route.generation, api.path == route.address
    else { return }
    if let index = screens.lastIndex(where: {
      guard let chat = $0 as? ChatScreenController, !chat.homeOwned else { return false }
      return chat.ledgerKey == route.key || samePage(chat.path, route.address)
    }), let chat = screens[index] as? ChatScreenController {
      _ = takeTabSwitch()
      chat.bind(api, ledgerKey: route.key)
      show(Array(screens[...index]), animated: true)
      return
    }
    let chat = ChatScreenController(
      api: api, path: api.path, ledgerKey: route.key,
      titleHint: (screens.last as? MenuScreenController)?.pressedTitle, palette: palette
    ) { [weak self] screen, id, value in self?.conversation(screen, id, value) }
    if takeTabSwitch() || screens.isEmpty || navigation.isNavigationBarHidden {
      show(rootBeneath(route) + [chat], animated: false, fade: true)
    } else if let top = screens.last as? WebScreenController, samePage(top.address, route.address) {
      // The same conversation, handed from the page to the app: it changes in place.
      show(Array(screens.dropLast()) + [chat], animated: false, fade: true)
    } else if screens.count == 1, let idle = screens.first as? WebScreenController, idle.ledgerKey == nil,
      route.parent != nil {
      // The app opened on this conversation: its list is beneath it, as Back expects.
      show(rootBeneath(route) + [chat], animated: false, fade: true)
    } else {
      show(screens + [chat], animated: true)
    }
  }

  /// What a conversation opened cold rests on: the Channels home when it leads back there.
  func rootBeneath(_ route: Route) -> [UIViewController] {
    guard let parent = route.parent else { return [] }
    if samePage(parent, "/channels"), let api = homeSession(route) { return [homeScreen(api)] }
    let parentRoute = Route(kind: "menu", key: "", address: parent, generation: route.generation, parent: nil)
    return [menuScreen(parentRoute)]
  }

  func samePage(_ left: String?, _ right: String) -> Bool {
    guard let left else { return false }
    return left.split(separator: "?").first == right.split(separator: "?").first
  }

  /// A page of the web app. While one is already on top, the page itself says which of its
  /// layers shows; a route alone moves nothing then.
  func reconcileWeb(_ route: Route) {
    if takeTabSwitch() || navigation.viewControllers.isEmpty {
      let root = webScreen(layer: layer, title: nil)
      root.hold(until: .route(route.key))
      replaceRoot(root)
      settlePainted(root)
      return
    }
    if screens.last is WebScreenController {
      // Which screen this route belongs to is known once the page says where it stands.
      return
    }
    if let chat = screens.last as? ChatScreenController, samePage(chat.path, route.address) {
      // The same conversation, handed from the app to the page: it changes in place.
      let web = webScreen(layer: layer, title: chat.navigationItem.title)
      web.hold(until: .route(route.key))
      show(Array(screens.dropLast()) + [web], animated: false, fade: true)
      settlePainted(web)
      return
    }
    if let index = screens.lastIndex(where: { ($0 as? WebScreenController)?.ledgerKey == route.key }),
      let web = screens[index] as? WebScreenController {
      show(Array(screens[...index]), animated: true)
      web.reveal()
      return
    }
    // A native screen is on top and the page's screen goes over it. The page names the layer
    // in the message that follows; a stack it has only just mounted reports where it stands.
    webPush?.cancel()
    let key = route.key
    let push = DispatchWorkItem { [weak self] in
      guard let self, self.route?.key == key else { return }
      self.pushWeb(layer: self.layer, wait: .route(key))
    }
    webPush = push
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.09, execute: push)
  }
}
