import SwiftUI
import UIKit

/// The first screens of the tabs, which the app shows by itself. A tab the person chooses is drawn at
/// once from what it last had, or from the app's own data; the page is told, and brings the newer rows.
struct StackSections {
  /// The tab the person chose, until the page says it stands there.
  struct Intent {
    let path: String
    /// The history entry the page stood on when the tab was chosen.
    let leaving: String?
    let expiry: DispatchWorkItem
  }

  /// Whose screens these are. Another person's or team's are never shown under it.
  var scope: CachedHomeScope?
  /// The first screens that stay up between visits, by address.
  var screens: [String: UIViewController] = [:]
  /// The page's own help, as its last tab offered it: the next one has it from the start.
  var help: [StackBar.Item] = []
  /// A control of the header, pressed before the session was there.
  var held: (id: String, at: Date)?
  var intent: Intent?
  /// Tabs whose first screen the page draws itself for this person.
  var hosted: Set<String> = []
  struct NextTeam {
    let scope: CachedHomeScope
    let name: TabHeader.Team
    let chosen: Date
  }

  /// The team the person chose in the switcher, shown as soon as the page leaves the present one.
  var nextTeam: NextTeam?
  /// The team on screen while nothing of it is here yet.
  var team: TabHeader.Team?
  /// Ends a screen that waits for the page to come back after a change of team.
  var arrival: DispatchWorkItem?
  /// A dialog of the page's that waits for the change of team to end.
  var card: DispatchWorkItem?

  func holds(_ screen: UIViewController) -> Bool { screens.values.contains { $0 === screen } }

  /// The chosen team while it is still likely to be the one that comes next.
  var expected: CachedHomeScope? { nextTeam.flatMap { Date().timeIntervalSince($0.chosen) < 60 ? $0.scope : nil } }
}

extension PhoneStackHost {
  /// How long a chosen tab is shown while the page still reports where it was.
  private static let intentPatience: TimeInterval = 3
  /// The same while the page itself is still starting.
  private static let startPatience: TimeInterval = 20
  /// How long the next team's home stands without its page.
  private static let arrivalPatience: TimeInterval = 30

  // MARK: - Choosing a tab

  /// Show a tab's first screen now. False where the page's own route decides instead.
  func openSection(_ address: String, endpoint: String?) -> Bool {
    guard pad == nil, phoneClientsColumn == nil, address.hasPrefix("/") else { return false }
    let path = SectionAddress.path(address)
    if sections.scope == nil, let endpoint { sections.scope = lastScope(endpoint: endpoint) }
    // Nobody is known to be signed in: the page alone can say what comes next.
    guard route != nil || sections.scope != nil else { return false }
    endEditing()
    let hurried = sections.intent != nil
    let standsThere = route.map { SectionAddress.contains($0.address, in: path) } == true
    webPush?.cancel()
    webPush = nil
    for waiter in barWaiters.values { waiter.cancel() }
    barWaiters = [:]
    poppedToWeb = nil
    tabSwitchAt = nil
    dismissRoutedMailCompose()
    expect(path)
    let root = sectionRoot(path) ?? waitingRoot()
    // The page is on another of its layers each time it comes here.
    if !standsThere { (root as? MenuScreenController)?.layerKey = nil }
    if navigation.isNavigationBarHidden {
      navigation.setNavigationBarHidden(false, animated: false)
      applyPalette(force: true)
    }
    if screens.count == 1, screens.first === root { settle() } else { show([root], animated: false) }
    // The page is there already, unless the person is choosing faster than it moves.
    if standsThere, !hurried { reconcile() }
    return true
  }

  private func expect(_ path: String) {
    endIntent()
    let expiry = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.sections.intent = nil
      self.reconcile()
    }
    sections.intent = StackSections.Intent(path: path, leaving: route?.key, expiry: expiry)
    let patience = route == nil ? Self.startPatience : Self.intentPatience
    DispatchQueue.main.asyncAfter(deadline: .now() + patience, execute: expiry)
  }

  func endIntent() {
    sections.intent?.expiry.cancel()
    sections.intent = nil
  }

  /// True while the page is still on its way to the chosen tab: it reports the screen it is leaving,
  /// or a tab the person passed through. Any other place it goes to is where it belongs now.
  func passesThrough(_ route: Route) -> Bool {
    guard let intent = sections.intent else { return false }
    let arrived = SectionAddress.contains(route.address, in: intent.path)
    let passing = route.key == intent.leaving || SectionAddress.isRoot(route.address)
      || sections.screens[SectionAddress.path(route.address)] != nil
    if !arrived, passing { return true }
    endIntent()
    return false
  }

  // MARK: - The first screens

  /// The first screen of a tab the app can draw by itself; nil for one the page draws.
  func sectionRoot(_ address: String) -> UIViewController? {
    let path = SectionAddress.path(address)
    guard !sections.hosted.contains(path) else { return nil }
    if path == "/channels" { return channelsRoot() }
    // The header says what the home knows, also on a tab that comes first.
    if pad == nil, sections.screens["/channels"] == nil { _ = channelsRoot() }
    if let kept = sections.screens[path] {
      dress(kept)
      return kept
    }
    let root: UIViewController
    if SectionRootController.addresses.contains(path) {
      let own = SectionRootController(path, scope: sections.scope, palette: palette) { [weak self] in
        self?.openAddress($0)
      }
      own.session.api = homeAPI?.childPage(path)
      root = own
    } else {
      let cached = sections.scope.flatMap { SectionMenuCache.shared.section(path, scope: $0) }
      guard cached != nil || SectionAddress.lists.contains(path) else { return nil }
      let menu = menuScreen(
        Route(kind: "menu", key: "", address: path, generation: route?.generation ?? "", parent: nil))
      menu.layerKey = nil
      if let cached { menu.restore(cached.menu) }
      menu.bar = cached?.bar
      root = menu
    }
    sections.screens[path] = root
    dress(root)
    return root
  }

  /// The Channels home: the one that is up, brought to the present session, or the rows it last had.
  func channelsRoot() -> HomeScreenController? {
    let kept = sections.screens["/channels"] as? HomeScreenController ?? shownHome
    if let api = homeAPI {
      if let kept, kept.api === api { return keepHome(kept) }
      // The same person and team in a new session: the same home, with its rows and its place in them.
      if let kept, kept.isHome(of: api) {
        if !kept.isCachedOnly { kept.detach(action: actionsWithoutSession) }
        kept.attach(api: api) { [weak self] id, value in self?.send(api.owner, id, value, nil) }
        return keepHome(kept)
      }
      return keepHome(homeScreen(api))
    }
    if let kept, kept.isCachedOnly || kept.api?.isActive == true { return keepHome(kept) }
    guard let scope = sections.scope, let cached = ChannelsHomeCache.shared.load(
      endpoint: scope.endpoint, userID: scope.userID, organizationID: scope.organizationID, teamID: scope.teamID)
    else { return nil }
    return keepHome(cachedHomeScreen(cached))
  }

  /// The home on screen, unless it is one the person is leaving.
  var shownHome: HomeScreenController? {
    guard let home = screens.first as? HomeScreenController else { return nil }
    return sections.scope == nil || sections.scope == home.scope ? home : nil
  }

  private func keepHome(_ home: HomeScreenController) -> HomeScreenController {
    if let previous = sections.screens["/channels"] as? HomeScreenController, previous !== home,
      !screens.contains(where: { $0 === previous }) { previous.dispose() }
    sections.screens["/channels"] = home
    dress(home)
    return home
  }

  func cachedHomeScreen(_ cached: CachedChannelsHome) -> HomeScreenController {
    let home = HomeScreenController(cached: cached, palette: palette, action: actionsWithoutSession)
    home.homeNavigation.open = { [weak self] path in self?.openFromHome(path) }
    return home
  }

  /// What a home without a session can still ask for: the page, the team switcher and something new.
  private var actionsWithoutSession: (String, String) -> Void {
    { [weak self] id, value in
      switch id {
      case "wake-web", "team-picker": self?.send("stack", id, "", nil)
      // The shell keeps what is created here until the page can take it.
      case "create", "creation-available": self?.send("stack", id, value, nil)
      default: break
      }
    }
  }

  /// A tab the page draws: its header now, and the page when it has arrived.
  private func waitingRoot() -> UIViewController {
    let root = webScreen(layer: nil, title: nil)
    root.ledgerKey = nil
    root.address = nil
    root.awaitsRoute = true
    root.hold(until: .route(""), timeout: Self.startPatience)
    dress(root)
    return root
  }

  /// A first screen the page drew or published: the next visit starts from it.
  func keepSection(_ menu: MenuScreenController, for route: Route) {
    let path = SectionAddress.path(route.address)
    for (known, screen) in sections.screens where screen === menu && known != path { sections.screens[known] = nil }
    sections.screens[path] = menu
  }

  /// What the page published is written down only under the person and team it was published for.
  func remember(_ menu: MenuScreenController) {
    guard let route, route.kind == "menu", samePage(menu.address, route.address), let api = homeSession(route),
      let shown = menu.state.snapshot, shown.owner != nil, shown.owner == menu.menuOwner, shown.model.isSettled
    else { return }
    SectionMenuCache.shared.save(
      SectionAddress.path(route.address), scope: Self.scope(of: api), menu: shown.model, bar: menu.bar)
  }

  /// The iPad's column keeps the list of each section the same way.
  func padRows(_ section: String) -> MenuColumn? {
    let known = (pad?.homeController?.store.cachedScope).map {
      CachedHomeScope(endpoint: $0.endpoint, userID: $0.userID, organizationID: $0.organizationID, teamID: $0.teamID)
    }
    return known.flatMap { SectionMenuCache.shared.section("list:" + section, scope: $0)?.menu }
  }

  func keepPadRows(_ section: String, _ menu: Menu) {
    guard let api = homeAPI, api.generation == menu.generation else { return }
    SectionMenuCache.shared.save("list:" + section, scope: Self.scope(of: api), menu: menu.model)
  }

  // MARK: - Whose screens these are

  /// The signed-in home's session, whatever screen the page stands on.
  var homeAPI: ChatAPI? {
    homeOwner.flatMap { sessions[$0] }.flatMap { $0.isActive && $0.path == "/channels-home" ? $0 : nil }
  }

  static func scope(of api: ChatAPI) -> CachedHomeScope {
    CachedHomeScope(
      endpoint: api.endpoint.absoluteString, userID: api.userID, organizationID: api.organizationID, teamID: api.teamID)
  }

  private func lastScope(endpoint: String) -> CachedHomeScope? {
    ChannelsHomeCache.shared.loadLastActive(endpoint: endpoint).map {
      CachedHomeScope(
        endpoint: $0.endpoint, userID: $0.userID, organizationID: $0.organizationID, teamID: $0.teamID)
    }
  }

  /// The home's session arrived or changed: the kept screens are its own, or they leave.
  func syncSections() {
    guard pad == nil, let api = homeAPI else { return }
    let live = Self.scope(of: api)
    // The chosen team keeps the name it was chosen by until its own data is here.
    if let next = sections.nextTeam, next.scope == live {
      sections.team = next.name
    } else if sections.scope != live {
      sections.team = nil
    }
    if let known = sections.scope, known != live {
      let shown = sections.screens.first { $0.value === screens.first }?.key
      sections.scope = live
      dropSections()
      if let shown { show([sectionRoot(shown) ?? waitingRoot()], animated: false) }
    }
    sections.scope = live
    // The chosen team is here. The page takes its own cover off a moment later.
    if sections.card != nil, !opensTeam { holdOverlay(for: 1) }
    // The home reads on for the header, whichever tab is up.
    _ = channelsRoot()
    pressHeld()
    for case let own as SectionRootController in sections.screens.values where own.session.api?.isActive != true {
      own.session.api = api.childPage(own.address)
    }
  }

  /// Let the kept screens go. One that is still up leaves with the next change of the stack.
  func dropSections() {
    let kept = sections.screens.values
    sections.screens = [:]
    sections.hosted = []
    sections.help = []
    followHeader()
    for case let home as HomeScreenController in kept where !screens.contains(where: { $0 === home }) { home.dispose() }
  }

  // MARK: - Without the page

  /// The page is loading again, or its process was ended while the app was away. The tab the person is
  /// on stays, with the rows it has; nil when there is none to keep.
  func detachedRoot() -> UIViewController? {
    guard pad == nil, let root = screens.first else { return nil }
    if (root as? WebScreenController)?.awaitsRoute == true { return root }
    // The next team's place, until its page is there.
    if root is ChannelsEmptyFloorController { return root }
    guard sections.holds(root) else { return nil }
    for case let menu as MenuScreenController in sections.screens.values {
      menu.retire()
      menu.layerKey = nil
    }
    // The home's session ends with the page that granted it.
    if let home = sections.screens["/channels"] as? HomeScreenController, !home.isCachedOnly {
      home.detach(action: actionsWithoutSession)
    }
    return root
  }

  /// The page starts over. Another team can open in a document of its own.
  func reset(clearCached: Bool) {
    if !clearCached, let next = sections.expected, next != sections.scope {
      leaveTeam()
    } else {
      idle(clearCached: clearCached)
    }
  }

  func retireMenus(owner: String) {
    for case let menu as MenuScreenController in screens + Array(sections.screens.values) { menu.retire(owner: owner) }
  }

  /// The person chose another team: its Channels home follows the present team's last screen. Without
  /// a team, the page did not open the one it was asked for.
  func expectTeam(_ message: StackMessage) {
    sections.nextTeam = nil
    guard pad == nil, let scope = sections.scope, let team = message.team, let organization = message.organization,
      !team.isEmpty else {
      if sections.card != nil { holdOverlay(for: 0) }
      return
    }
    let next = CachedHomeScope(
      endpoint: scope.endpoint, userID: message.user ?? scope.userID, organizationID: organization, teamID: team)
    sections.nextTeam = StackSections.NextTeam(
      scope: next, name: TabHeader.Team(name: message.name ?? "", photo: message.photo ?? ""), chosen: Date())
  }

  /// The page is on its way to the team the person chose.
  var opensTeam: Bool {
    let live = homeAPI.map { Self.scope(of: $0) }
    if let next = sections.expected { return next != live }
    return sections.arrival != nil && sections.scope != live
  }

  /// The present team's grants ended, or its document did. When the person chose the next one, its home
  /// takes the present one's place, or its name over a home that is loading: nothing blank between them.
  func leaveTeam() {
    guard let next = sections.expected else {
      idle(clearCached: true)
      return
    }
    let team = sections.nextTeam?.name
    forget(clearCached: true, waiting: false)
    sections.scope = next
    sections.team = team
    let root = channelsRoot() ?? ChannelsEmptyFloorController(palette: palette, loading: true, list: true)
    dress(root)
    navigation.setNavigationBarHidden(false, animated: false)
    applyPalette(force: true)
    show([root], animated: false)
    let arrival = DispatchWorkItem { [weak self] in
      // The page did not come back with that team: it says why itself.
      guard let self, self.route == nil else { return }
      self.idle(clearCached: true)
    }
    sections.arrival = arrival
    DispatchQueue.main.asyncAfter(deadline: .now() + Self.arrivalPatience, execute: arrival)
  }

  /// Ask the page to open an address. The shell keeps it until the page can.
  func openAddress(_ address: String) {
    guard SectionAddress.isSafe(address) else { return }
    send("stack", "open", address, nil)
  }
}
