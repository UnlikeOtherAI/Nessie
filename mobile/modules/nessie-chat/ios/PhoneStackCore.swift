import Combine
import UIKit

/// The screens built for what the core says is open.
@MainActor
final class CoreStack {
  typealias Placed = (key: String, screen: UIViewController)

  var generation = ""
  var tab = ""
  var entries: [StackEntry] = []
  /// Requests that move the stack, counted. The core answers each one with the whole stack and the
  /// number of the last request it had seen, so an answer to an older one never undoes a newer.
  var sent = 0
  var placed: [Placed] = []
  var menus: [String: PhoneStackHost.Menu] = [:]
  var home: HomeScreenController?
  var list: CoreListController?
  /// The screen a tap on the Channels home pushed before the core answered.
  var tapped: UIViewController?
  var compose: (key: String, controller: UIViewController)?
  var floorWatch: AnyCancellable?
  /// Every screen of a recent tab by its visit, so the tab returns as it was left.
  private(set) var shelf: [String: UIViewController] = [:]

  func keep<Screen: UIViewController>(_ screen: Screen, for key: String) -> Screen {
    shelf[key] = screen
    return screen
  }

  func remove(for key: String) -> UIViewController? {
    shelf.removeValue(forKey: key)
  }

  func keeps(_ screen: UIViewController) -> Bool { shelf.values.contains { $0 === screen } }

  /// Every screen that may come back, whether it is in the stack now or not.
  var kept: [UIViewController] { Array(shelf.values) + [home as UIViewController?, list].compactMap { $0 } }

  func trim(keeping keys: Set<String>) {
    for (key, screen) in shelf where !keys.contains(key) {
      shelf[key] = nil
      Self.dispose(screen)
    }
  }

  func drop(_ screens: [UIViewController]) {
    shelf = shelf.filter { entry in !screens.contains { $0 === entry.value } }
    placed.removeAll { entry in screens.contains { $0 === entry.screen } }
    for screen in screens { Self.dispose(screen) }
  }

  /// Another person, organisation or team, or nobody: nothing that was drawn stays.
  func clear() {
    trim(keeping: [])
    home?.dispose()
    home = nil
    list = nil
    tapped = nil
    floorWatch = nil
    menus = [:]
    entries = []
    placed = []
    generation = ""
    tab = ""
  }

  static func dispose(_ screen: UIViewController) {
    switch screen {
    case let chat as ChatScreenController: chat.dispose()
    case let inbox as InboxScreenController: inbox.dispose()
    case let home as HomeScreenController: home.dispose()
    case let menu as MenuScreenController: menu.dispose()
    default: break
    }
  }
}

/// What the app core says is open, drawn. The core sends the whole history of the selected tab; this
/// turns it into screens and moves between them with UIKit's own push and pop. A tap on the Channels
/// home pushes at once and the core's answer adopts that screen.
/// Rulebook: docs/navigation/native-stack.md, "The app core".
extension PhoneStackHost {
  /// Every request that moves the stack is counted, so its answer can be told from an older one.
  func ask(_ id: String, _ value: String) {
    core.sent += 1
    send("stack", id, value, core.sent)
  }

  func coreStack(_ message: StackMessage) {
    guard let entries = message.entries, let top = entries.last, let generation = message.generation,
      (message.answered ?? 0) >= core.sent else { return }
    let staySuspended = suspendedTopForBackground && UIApplication.shared.applicationState == .background
    if !staySuspended { suspendedTopForBackground = false }
    let fresh = core.generation != generation
    let moved = fresh || core.tab != (message.tab ?? "")
    if fresh {
      // Lists are told before the history that shows them: those of the new session stay.
      let told = core.menus.filter { $0.value.generation == generation }
      core.clear()
      core.menus = told
    }
    core.generation = generation
    core.tab = message.tab ?? ""
    core.entries = entries
    route = Route(key: top.key, generation: generation, parent: entries.dropLast().last?.address)
    if !family { dressBar(over: nil, animated: false) }
    pad?.routed()
    pad?.homeController?.store.selectedPath = top.address
    setPhoneClientsSplit(message.clientsSplit == true && pad == nil)
    showPhoneClientsMenu()
    if !staySuspended {
      placeCore(moved: moved)
    }
    core.trim(keeping: Set(entries.map(\.key)).union(message.live ?? []))
  }

  /// Draws `core.entries`: again when an iPad gains or loses room for the mail list's own column.
  func placeCore(moved: Bool) {
    guard let top = core.entries.last else { return }
    let compose = composing(top)
    if core.compose?.key != top.key || compose == nil { dismissCompose() }
    var placed: [CoreStack.Placed] = (compose == nil ? core.entries : core.entries.dropLast()).map {
      ($0.key, coreScreen($0))
    }
    if placed.isEmpty, let compose {
      // A link straight to a new message rests on the inbox it is written from.
      let target = compose.target
      let route = ChatPath.InboxRoute.mailInbox(account: target.account, folder: target.folder, filter: nil)
      placed = [(top.key, coreInbox(compose.api, ChatPath.canonicalPath(for: route), route, key: top.key))]
    }
    placed = besideMailList(placed)
    core.placed = placed
    show(placed.map(\.screen), animated: !moved, fade: moved && !screens.isEmpty)
    core.tapped = nil
    if let compose, core.compose == nil { present(compose, key: top.key) }
    if top.kind == "floor" { openFloor() } else { core.floorWatch = nil }
  }

  // MARK: - Screens

  private func coreScreen(_ entry: StackEntry) -> UIViewController {
    switch entry.kind {
    case "home":
      if let home = coreHome() { return home }
    case "menu":
      let screen = core.shelf[entry.key] as? MenuScreenController
        ?? core.keep(menuScreen(entry.address), for: entry.key)
      if let menu = entry.owner.flatMap({ core.menus[$0] }) { screen.update(menu) }
      screen.bar = entry.bar
      return screen
    case "floor":
      return core.shelf[entry.key] as? ChannelsEmptyFloorController ?? core.keep(
        ChannelsEmptyFloorController(palette: palette), for: entry.key)
    case "deferred":
      if let stub = core.shelf[entry.key] as? DeferredStackScreenController { return stub }
      let priorTitle = core.shelf[entry.key]?.navigationItem.title
      if let prior = core.remove(for: entry.key) { CoreStack.dispose(prior) }
      return core.keep(
        DeferredStackScreenController(key: entry.key, address: entry.address, title: priorTitle, palette: palette),
        for: entry.key)
    case "page":
      if let api = coreSession(entry) { return corePage(entry, api: api) }
    default: break
    }
    return core.shelf[entry.key] as? CoreMissingScreenController ?? core.keep(
      CoreMissingScreenController(title: entry.title ?? "", message: entry.message, palette: palette), for: entry.key)
  }

  private func coreSession(_ entry: StackEntry) -> ChatAPI? {
    entry.owner.flatMap { sessions[$0] }.flatMap { $0.isActive ? $0 : nil }
  }

  private func coreHome() -> HomeScreenController? {
    guard let owner = homeOwner, let api = sessions[owner], api.isActive, api.path == "/channels-home"
    else { return nil }
    if let home = core.home, home.api === api { return home }
    if let cached = screens.first as? HomeScreenController, cached.matchesCachedScope(of: api) {
      cached.attach(api: api) { [weak self] id, value in self?.send(api.owner, id, value, nil) }
      core.home = cached
      return cached
    }
    core.home?.dispose()
    let home = homeScreen(api)
    core.home = home
    return home
  }

  private func corePage(_ entry: StackEntry, api: ChatAPI) -> UIViewController {
    if let route = ChatPath.connectedMailRoute(entry.address) ?? ChatPath.inboxRoute(entry.address) {
      return coreInbox(api, entry.address, route, key: entry.key)
    }
    let tapped = core.tapped as? ChatScreenController
    let adopted = tapped.flatMap { ChatPath.retainedKey($0.path) == ChatPath.retainedKey(entry.address) ? $0 : nil }
    let isFamilyRoot = family && core.entries.first?.key == entry.key && FamilyRoute(path: entry.address) != nil
    if let chat = core.shelf[entry.key] as? ChatScreenController ?? adopted {
      chat.bind(api, ledgerKey: entry.key)
      chat.isFamilyRoot = isFamilyRoot
      return core.keep(chat, for: entry.key)
    }
    let chat = ChatScreenController(
      api: api, path: entry.address, ledgerKey: entry.key,
      titleHint: (screens.last as? MenuScreenController)?.pressedTitle ?? pad?.pressedTitle, palette: palette
    ) { [weak self] screen, id, value in self?.conversation(screen, id, value) }
    chat.isFamilyRoot = isFamilyRoot
    return core.keep(chat, for: entry.key)
  }

  private func coreInbox(
    _ api: ChatAPI, _ path: String, _ route: ChatPath.InboxRoute, key: String
  ) -> InboxScreenController {
    let tapped = core.tapped as? InboxScreenController
    let adopted = tapped.flatMap { samePage($0.path, path) ? $0 : nil }
    if let inbox = core.shelf[key] as? InboxScreenController ?? adopted {
      inbox.bind(api, path: path, route: route, ledgerKey: key, selectedThreadID: inbox.selectedThreadID)
      return core.keep(inbox, for: key)
    }
    return core.keep(inboxScreen(api: api, path: path, inboxRoute: route, ledgerKey: key), for: key)
  }

  /// Newer rows for a list that is open.
  func coreMenu(_ menu: Menu, own: Bool) {
    if own, let pad {
      pad.show(menu)
      return
    }
    core.menus[menu.owner] = menu
    showPhoneClientsMenu()
    for case let screen as MenuScreenController in core.shelf.values where screen.menuOwner == menu.owner {
      screen.update(menu)
    }
  }

  /// The section's list for the iPad's column. Projects and Finance draw their own from their session.
  func coreList(_ message: StackMessage) {
    guard let pad else { return }
    if let section = message.section, let owner = message.owner, let api = sessions[owner], api.isActive {
      if core.list?.owner != owner {
        core.list = CoreListController(section: section, api: api, palette: palette) { [weak self] id, value in
          self?.send(owner, id, value, nil)
        }
      }
    } else {
      core.list = nil
    }
    pad.setList(section: message.section, page: core.list)
  }

  // MARK: - Mail

  private typealias Compose = (api: ChatAPI, target: ChatPath.MailComposeRouteTarget)

  /// A new message is written in a sheet over the screen it was started from.
  private func composing(_ entry: StackEntry) -> Compose? {
    guard entry.kind == "page", let api = coreSession(entry),
      case .mailCompose(let target)? = ChatPath.connectedMailRoute(entry.address) ?? ChatPath.inboxRoute(entry.address)
    else { return nil }
    return (api, target)
  }

  private func present(_ compose: Compose, key: String) {
    let owner = compose.api.owner
    compose.api.authorizationFailed = { [weak self] in self?.send(owner, "renew", "", nil) }
    let controller = MailComposeSheetPresenter.present(
      api: compose.api, target: compose.target, palette: palette, from: container, onDismiss: { [weak self] in
        guard let self, self.core.compose?.key == key else { return }
        self.core.compose = nil
        self.ask("back", "")
      },
      navigate: { [weak self] in self?.openFromHome($0) })
    if let controller { core.compose = (key, controller) }
  }

  func dismissCompose() {
    let controller = core.compose?.controller
    core.compose = nil
    controller?.dismiss(animated: true)
  }

  /// On an iPad with room for it, a mail list stands in a column of its own beside the thread it opened.
  private func besideMailList(_ placed: [CoreStack.Placed]) -> [CoreStack.Placed] {
    guard let pad else { return placed }
    guard pad.canShowSupplementary, let top = placed.last?.screen as? InboxScreenController else {
      pad.setSupplementary(nil)
      return placed
    }
    guard case .mailThread(let account, let threadID, let folder) = top.inboxRoute else {
      top.bind(top.api, path: top.path, route: top.inboxRoute, ledgerKey: top.ledgerKey)
      pad.setSupplementary(top)
      return [(placed[placed.count - 1].key, PadInboxPlaceholderController(palette: palette))]
    }
    let beneath = placed.dropLast().last?.screen as? InboxScreenController
    let list: InboxScreenController
    if let beneath {
      list = beneath
    } else {
      let route = ChatPath.InboxRoute.mailInbox(account: account, folder: folder, filter: nil)
      let path = ChatPath.canonicalPath(for: route)
      if let shown = pad.supplementaryController, shown.api.isActive, shown.path == path {
        list = shown
      } else {
        list = inboxScreen(
          api: top.api.childPage(path) ?? top.api, path: path, inboxRoute: route, ledgerKey: top.ledgerKey)
      }
    }
    list.bind(
      list.api, path: list.path, route: list.inboxRoute, ledgerKey: list.ledgerKey, selectedThreadID: threadID)
    pad.setSupplementary(list)
    return [placed[placed.count - 1]]
  }

  // MARK: - What a person does

  /// A row of the Channels home. On an iPhone the screen is pushed now; the core's answer adopts it.
  func openFromHome(_ path: String) {
    guard let home, path.hasPrefix("/") else { return }
    guard home.api != nil else {
      // The cached list is up and nobody is signed in yet. The core opens this when somebody is.
      ask("open", path)
      return
    }
    home.store.visited(path)
    if pad != nil { home.store.selectedPath = path }
    guard pad == nil, screens.last === home, let api = home.store.page(path) else {
      ask("open", path)
      return
    }
    if case .mailCompose? = ChatPath.inboxRoute(path) {
      // Written in a sheet, which the core's answer brings.
    } else if let route = ChatPath.inboxRoute(path) {
      core.tapped = inboxScreen(api: api, path: path, inboxRoute: route, ledgerKey: nil)
    } else if ChatPath.canOpenFromChannels(path) {
      core.tapped = ChatScreenController(
        api: api, path: path, ledgerKey: nil, titleHint: nil, palette: palette
      ) { [weak self] screen, id, value in self?.conversation(screen, id, value) }
    }
    if let tapped = core.tapped { show(screens + [tapped], animated: true) }
    ask("open", path)
  }

  /// What a screen asks for. One the core has answered for speaks with its own session; the home and
  /// a screen that was only just tapped speak with the home's.
  func coreAction(owner: String?, _ id: String, _ value: String) {
    let request = id == "close-thread" ? "back" : id
    if let owner {
      send(owner, request, value, nil)
      return
    }
    switch request {
    case "navigate": ask("open", value)
    case "back", "close": ask("back", "")
    default: if let owner = home?.api?.owner { send(owner, request, value, nil) }
    }
  }

  /// The system's own Back finished before the core heard of it.
  func corePopped(removed: [UIViewController]) {
    let returnsHome = screens.last === core.home
    core.drop(removed)
    core.tapped = nil
    if let key = core.placed.last?.key { ask("popped", key) }
    // A conversation may have starred or read something the home shows.
    if returnsHome { core.home?.store.scheduleReload(after: .zero) }
  }

  func coreLeaving(previous: [UIViewController], next: [UIViewController]) {
    // On an iPad a mail list can move from the detail into its own column: it is still on the screen.
    if let top = previous.last as? StackPageController, top !== next.last, top !== pad?.supplementaryController {
      top.closePresented()
    }
    for case let chat as ChatScreenController in previous where chat !== next.last {
      chat.setUncovered(false)
      if !core.keeps(chat), !next.contains(where: { $0 === chat }) { chat.dispose() }
    }
    for case let home as HomeScreenController in previous
    where home !== core.home && !next.contains(where: { $0 === home }) { home.dispose() }
  }

  /// Beside the Channels list nothing is chosen yet: the first conversation opens, as soon as it is known.
  private func openFloor() {
    guard core.entries.last?.kind == "floor", let store = pad?.homeController?.store else { return }
    if let path = store.defaultDetailPath {
      core.floorWatch = nil
      ask("open", path)
    } else if core.floorWatch == nil {
      core.floorWatch = store.objectWillChange.receive(on: DispatchQueue.main).sink { [weak self] _ in
        self?.openFloor()
      }
    }
  }
}
