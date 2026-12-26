import Combine
import os
import SwiftUI
import UIKit

/// The app's navigation stack: a system navigation controller that every screen is pushed
/// on. The app core decides where a route leads (`PhoneStackCore.swift`); this decides what that
/// looks like, with the system's own bar, push, pop and edge swipe. On an iPhone it is the
/// whole screen. On an iPad it is the detail beside the list column (`PadColumns`).
/// Rulebook: docs/navigation/native-stack.md.
@MainActor
final class PhoneStackHost: NSObject, UINavigationControllerDelegate, UIGestureRecognizerDelegate {
  /// The screen the core says is open, and the address beneath it.
  struct Route {
    let key, generation: String
    let parent: String?
  }
  struct Menu { let owner, generation: String; let revision: Int; let model: MenuColumn }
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
  /// Nessie Family's stack: a section's first screen draws its own title under no bar, and an iPad
  /// keeps the whole stack beside the family's own column.
  let family: Bool
  /// The iPad's sections and list column; nil on an iPhone, where the stack is the whole screen.
  var pad: PadColumns?
  var phoneClientsColumn: UINavigationController?
  /// What the surface holds: the stack itself, or the two columns it is one of.
  var container: UIViewController { pad?.split ?? navigation }
  private var appliedBarAppearance: BarAppearanceKey?

  let core = CoreStack()
  var screens: [UIViewController] = []
  var pending: Pending?
  var route: Route?
  var homeOwner: String?
  /// The bar over a list column.
  var columnBar: StackBar?
  var reported = ""
  private var sessionObservation: AnyCancellable?
  private var memoryWarningObserver: NSObjectProtocol?

  init(
    surface: UIView, palette: ChatPalette, family: Bool = false,
    send: @escaping (_ owner: String, _ id: String, _ value: String, _ revision: Int?) -> Void
  ) {
    self.surface = surface
    self.palette = palette
    self.family = family
    self.send = send
    super.init()
    navigation.delegate = self
    navigation.view.backgroundColor = .clear
    if !family, UIDevice.current.userInterfaceIdiom == .pad {
      let columns = PadColumns(
        detail: navigation, palette: palette,
        shell: { [weak self] id, value in self?.send("stack", id, value, nil) },
        command: { [weak self] owner, revision, id, value in self?.send("menu/" + owner, id, value, revision) })
      columns.onSupplementaryAvailabilityChanged = { [weak self] _ in
        guard let self, self.route != nil else { return }
        self.placeCore(moved: false)
      }
      pad = columns
    }
    surface.addSubview(container.view)
    if let pad {
      surface.addSubview(pad.splitter)
      pad.attachGestures(to: surface)
      pad.onColumnResize = { [weak self] in
        guard let self, let surface = self.surface else { return }
        self.pad?.layoutSplitter(in: surface)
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
      Task { @MainActor in self?.trimForMemory(background: false) }
    }
    applyPalette(force: true)
    idle()
  }

  /// Releases off-screen view controllers, hidden iPad columns, and inactive menus under memory pressure
  /// or when backgrounded, keeping the visible top screen untouched for the App Switcher snapshot.
  func trimForMemory(background: Bool) {
    let keepKeys: Set<String>
    if background {
      keepKeys = core.entries.last.map { Set([$0.key]) } ?? []
    } else {
      keepKeys = Set(core.entries.suffix(2).map(\.key))
    }
    core.trim(keeping: keepKeys)
    // Drop cached menu models that are not currently visible on screen.
    let activeMenuOwners = Set(screens.compactMap { ($0 as? MenuScreenController)?.menuOwner })
    core.menus = core.menus.filter { activeMenuOwners.contains($0.key) }
    // Replace buried navigation stack controllers with lightweight stubs so their SwiftUI graphs free immediately.
    if background, screens.count > 1, core.placed.count == screens.count, let top = screens.last {
      let entryByKey = Dictionary(uniqueKeysWithValues: core.entries.map { ($0.key, $0) })
      let stubbed: [CoreStack.Placed] = core.placed.map { placed in
        if placed.screen === top || placed.screen is DeferredStackScreenController { return placed }
        if placed.screen !== core.home { CoreStack.dispose(placed.screen) }
        let address = entryByKey[placed.key]?.address ?? ""
        let stub = core.keep(
          DeferredStackScreenController(
            key: placed.key, address: address, title: placed.screen.navigationItem.title, palette: palette
          ),
          for: placed.key
        )
        return (placed.key, stub)
      }
      core.placed = stubbed
      screens = stubbed.map(\.screen)
      if navigation.transitionCoordinator == nil {
        navigation.setViewControllers(screens, animated: false)
      }
    }
    if let home = core.home {
      if !screens.contains(where: { $0 === home }) && pad?.homeController !== home {
        home.dispose()
        core.home = nil
      } else if background {
        home.store.pauseForBackground()
      }
    }
    pad?.trimForMemory(background: background)
  }

  func resumeFromBackground() {
    syncPadHome()
    core.home?.store.resumeFromBackground()
    pad?.homeController?.store.resumeFromBackground()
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
  }

  func detach() {
    if let memoryWarningObserver {
      NotificationCenter.default.removeObserver(memoryWarningObserver)
      self.memoryWarningObserver = nil
    }
    if Self.current === self { Self.current = nil }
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
    for screen in screens + core.kept { colour(screen, list: list, surface: surface, rail: rail) }
  }

  /// A list stands on the navigation colour; every other screen on the work surface.
  private func colour(_ screen: UIViewController, list: UIColor, surface: UIColor, rail: UIColor) {
    switch screen {
    case let home as HomeScreenController: home.updateSurface(list, rail: rail)
    case let menu as MenuScreenController: menu.updateSurface(list, rail: rail)
    case let page as CoreListController: page.updateSurface(list, rail: rail)
    case let chat as ChatScreenController: chat.updateSurface(surface, rail: rail)
    case let inbox as InboxScreenController: inbox.updateSurface(surface, rail: rail)
    case let empty as ChannelsEmptyFloorController: empty.updateSurface(surface, rail: rail)
    case let placeholder as PadInboxPlaceholderController: placeholder.updateSurface(surface, rail: rail)
    case let missing as CoreMissingScreenController: missing.updateSurface(surface, rail: rail)
    case let deferred as DeferredStackScreenController: deferred.updateSurface(surface)
    default: break
    }
  }

  // MARK: - Messages

  func receive(_ json: String) {
    guard let message = try? JSONDecoder().decode(StackMessage.self, from: Data(json.utf8)) else {
      Self.log.error("a message could not be read")
      return
    }
    Self.log.debug("told \(message.t, privacy: .public), \(message.entries?.count ?? 0) entries")
    switch message.t {
    case "stack": coreStack(message)
    case "reset": idle(clearCached: message.clearCached == true)
    case "cachedHome": showCachedHome(endpoint: message.endpoint)
    case "home":
      homeOwner = message.owner
      syncPadHome()
    case "menu":
      guard let owner = message.owner, let generation = message.generation,
        let revision = message.revision, let model = message.model else { return }
      coreMenu(Menu(owner: owner, generation: generation, revision: revision, model: model), own: message.own == true)
    case "list": coreList(message)
    case "sections":
      let next = PadColumns.Sections(
        items: message.items ?? [], selected: message.selected,
        creation: message.creation ?? [], creationLabel: message.creationLabel ?? "")
      PadColumns.remembered = next
      pad?.show(next)
    case "bar":
      columnBar = message.bar
      pad?.setBar(message.bar)
      refreshPhoneClientsBar()
    case "history": pad?.setHistory(message.history)
    default: Self.log.error("a message of an unknown kind")
    }
  }

  /// The Channels list of the last run is up at once on a cold launch, before anybody is signed in.
  private func showCachedHome(endpoint: String?) {
    guard route == nil, let endpoint, !endpoint.isEmpty else { return }
    guard let cached = ChannelsHomeCache.shared.loadLastActive(endpoint: endpoint) else { return }
    guard pad == nil ? !(screens.first is HomeScreenController) : pad?.homeController == nil else { return }
    let home = HomeScreenController(cached: cached, palette: palette, inSplitColumn: pad != nil)
    connect(home)
    pad?.showCachedHome(home)
    navigation.setNavigationBarHidden(false, animated: false)
    applyPalette(force: true)
    show([pad == nil ? home : ChannelsEmptyFloorController(palette: palette)], animated: false)
  }

  /// Signed out or starting: an empty stack without a bar, unless the list of the last run is up.
  func idle(clearCached: Bool = false) {
    let cached = !clearCached && route == nil
      && ((screens.first as? HomeScreenController)?.isCachedOnly == true || pad?.homeController?.isCachedOnly == true)
    dismissCompose()
    route = nil
    setPhoneClientsSplit(false)
    homeOwner = nil
    columnBar = nil
    core.clear()
    guard !cached else { return }
    pad?.reset()
    navigation.setNavigationBarHidden(true, animated: false)
    let blank = UIViewController()
    blank.view.backgroundColor = UIColor(palette.surface)
    show([blank], animated: false)
  }
}
