import Foundation
import NessieChat
import UIKit

/// Top-level coordinator for the pure-native iOS app. Owns session, navigation, menus, stack
/// publishing, links, entrance/sign-in, theme, background services, and on-device dictation.
@MainActor
public final class AppCore: ObservableObject {
  @Published public private(set) var hasBooted = false
  @Published public private(set) var stackTop = NativeStackTop.idle
  @Published public private(set) var creationOwner: String?
  @Published public private(set) var moreOpen = false
  @Published public private(set) var teamPickerOpen = false
  @Published public private(set) var teamPickerSnapshot: String?
  @Published public private(set) var chosenStartupTab: String?
  @Published public private(set) var toast: ShellNotice?
  @Published public private(set) var statusInkRevision = 0
  @Published public private(set) var navigationTick = 0

  public let config: AppConfig
  public let copy: CopyStore
  public let persistence: AppPersistence
  public let store: SessionStore
  public let chrome: ShellChrome
  public let nav: NavController
  public let stack: StackCoordinator
  public let menus: MenuController
  public let links: LinkRouter
  public let entrance: EntranceCoordinator
  public let teamList: TeamListController
  public let themeWatch: ThemeWatchService
  public let activityFeed: ActivityFeed
  public let attention: AttentionPresenceService
  public let push: PushService
  public let accessAnnouncements: AccessAnnouncementsService
  public let kelpie: KelpieSessionService
  public let assistant: AssistantService
  public let dictation: DictationController

  public var signInFlow: SignInFlow { entrance.flow }
  public let hasCachedHome: Bool
  public let startupTabs: [TabDef]?

  var started = false
  var savedNav: SavedNavigation?
  var runningGeneration = ""
  var lastSectionOrder = ""
  var editorOwner: String?
  var foreground = true
  var shakeBusy = false
  var savedTabsCache = ""
  var savedThemeCache = ""

  public init(config: AppConfig = .current, initialLayout: CoreLayout) {
    self.config = config
    self.persistence = AppPersistence.shared
    self.copy = CopyStore.shared
    if let saved = persistence.savedLanguage { copy.setLocale(saved) }
    self.store = SessionStore(config: config)
    self.chrome = ShellChrome(config: config)
    self.nav = NavController(variant: config.variant, layout: initialLayout, copy: copy, persistence: persistence)
    self.stack = StackCoordinator(config: config, copy: copy)
    self.menus = MenuController(
      config: config, copy: copy, persistence: persistence, http: store.http,
      sources: [ClientsMenuSource(), DevMenuSource(), AdminMenuSource(), SettingsMenuSource()]
    )
    self.links = LinkRouter(config: config)
    self.entrance = EntranceCoordinator(config: config, store: store, copy: copy)
    let chromeRef = self.chrome
    self.teamList = TeamListController(
      config: config, store: store, entrance: entrance, copy: copy,
      teamPicture: { team, active in active ? chromeRef.state.teamAvatarURL : chromeRef.teamPicture(for: team) }
    )
    self.themeWatch = ThemeWatchService(config: config, chrome: chrome, store: store, nav: nav)
    self.activityFeed = ActivityFeed(config: config, store: store)
    self.attention = AttentionPresenceService(store: store, chrome: chrome, nav: nav)
    let attentionRef = self.attention
    self.push = PushService(
      config: config, store: store, nav: nav,
      defaultThreadProvider: { [weak attentionRef] id in attentionRef?.defaultThread(forChannel: id) }
    )
    self.accessAnnouncements = AccessAnnouncementsService(
      config: config, copy: copy, persistence: persistence, store: store, chrome: chrome, nav: nav
    )
    self.kelpie = KelpieSessionService(copy: copy, store: store, nav: nav, feed: activityFeed)
    self.assistant = AssistantService(copy: copy, store: store, nav: nav)
    self.dictation = DictationController()
    self.hasCachedHome = NessieChatHost.hasCachedHome(origin: config.apiOrigin)
    self.startupTabs = Self.decodeStartupTabs()
    wireCallbacks()
    bootstrapNativeHost()
  }

  public func start() {
    guard !started else { return }
    started = true
    PushService.registerNotificationCategories()
    store.configure()
    persistence.loadFolds()
    savedNav = persistence.loadNavigation()
    if hasCachedHome { stack.showCachedHome() }
    _ = store.subscribe { [weak self] change in self?.sessionChanged(change) }
    Task { [weak self] in _ = await self?.store.restore() }
  }

  public var isSignedIn: Bool { store.session != nil && nav.sections != nil }

  public var currentTabs: [TabDef] {
    nav.sections?.tabs ?? startupTabs ?? NavSections.defaultTabs(variant: config.variant, copy: copy)
  }

  public var selectedTabKey: String {
    if isSignedIn { return nav.state.selected }
    return chosenStartupTab ?? currentTabs.first?.key ?? "channels"
  }

  public func setLayout(_ layout: CoreLayout) { nav.setLayout(layout) }
  public func setSystemDark(_ dark: Bool) { themeWatch.setSystemDark(dark) }
  public func dismissToast() { toast = nil }
  public func openOutside(_ url: URL) { UIApplication.shared.open(url) }
  public func receiveURL(_ url: URL) { links.receive(url: url) }

  public func openTeamPicker() {
    teamPickerOpen = true
    teamList.open()
  }

  public func closeTeamPicker() {
    teamPickerOpen = false
    teamList.close()
  }

  public func setForeground(_ isFront: Bool) {
    guard isFront != foreground else { return }
    foreground = isFront
    stack.setForeground(isFront)
    menus.setForeground(isFront)
    attention.setForeground(isFront)
    push.setForeground(isFront)
    accessAnnouncements.setForeground(isFront)
    kelpie.setForeground(isFront)
    assistant.setForeground(isFront)
    dictation.setForeground(isFront)
    if isFront {
      store.retryNow()
      themeWatch.onForeground()
      learnFacts()
      present()
    } else {
      persistence.flushNavigation()
      trimMemory(background: true)
    }
  }

  public func trimMemory(background: Bool) {
    stack.trimMemory(background: background, activeTab: nav.state.selected)
    menus.trimMemory(background: background)
    copy.trimUnused()
    assistant.trimHelpCache()
    dictation.trimMemory(background: background)
    present()
    releaseClosedNow()
    NessieChatHost.reclaimMemory(background: background)
  }

  public func selectTab(key: String, path: String) {
    if store.session != nil {
      nav.select(key)
    } else {
      chosenStartupTab = key
      nav.link(path)
    }
  }

  public func create(_ kind: String) {
    if let address = ScreenBarRoutes.creationAddress(kind) { nav.open(address) }
  }

  public func openMoreSheet(palette: [String: String]) {
    let tabs = currentTabs
    guard tabs.count > 4 else { return }
    let selectedIdx = max(0, tabs.firstIndex(where: { $0.key == selectedTabKey }) ?? 0)
    let items: [[String: Any]] = tabs.map { tab in
      ["id": tab.key, "title": tab.title, "symbol": tab.sfSymbol, "pinned": tab.key == "channels"]
    }
    let payload: [String: Any] = [
      "items": items, "selectedIndex": selectedIdx, "moreIndex": 4,
      "title": copy.native("more.title"), "edit": copy.native("more.edit"), "done": copy.native("more.done"),
    ]
    NessieChatHost.presentMore(JSONStringify.object(payload), palette: palette)
  }

  public func switchTeam(_ choice: TeamChoice, address: String? = nil) async -> SessionOutcome {
    let outcome = await store.switchTeam(choice)
    if case .refused(let code) = outcome {
      say(copy.nav(code == "TEAM_SWITCH_CONFLICT" ? "session.teamConflict" : "session.teamRefused"))
      return outcome
    }
    if case .reauthorise = outcome {
      return await entrance.reauthorise(choice: choice, address: address) ?? outcome
    }
    return settleOutcome(outcome)
  }

  public func signOut() async {
    guard let open = store.session else { return }
    await push.removeBeforeSignOut()
    await store.signOut(slot: open.slot)
    accessAnnouncements.forgetPerson(open.me.userID)
  }

  public func reorderSections(_ order: [String]) async {
    do {
      try await store.saveSectionOrder(order)
    } catch {
      sayUnavailable()
    }
  }

  public func receivePush(userInfo: [AnyHashable: Any]) {
    let callID = userInfo["callId"] as? String
    let channelID = userInfo["channelId"] as? String
    let address = (userInfo["url"] as? String) ?? (userInfo["path"] as? String)
    receivePush(callID: callID, channelID: channelID, address: address)
  }

  public func receivePush(callID: String?, channelID: String?, address: String?) {
    if let callID, let channelID, !callID.isEmpty, !channelID.isEmpty {
      NessieChatHost.presentIncomingCall(callID: callID, channelID: channelID)
      return
    }
    if let address, !address.isEmpty {
      links.receivePush(address: address)
    }
  }

  public func pressTeamPicker(id: String, revision: Int?) {
    teamList.press(id: id, revision: revision) { [weak self] choice in
      guard let self else { return .unavailable(status: nil, retryAfterSeconds: nil) }
      return await self.switchTeam(choice)
    }
  }

  public func present() {
    guard let session = store.session, let sections = nav.sections,
          nav.state.generation == session.generation else { return }
    let state = nav.state
    let needs = stack.needed(for: state)
    let holdReqs = nav.holdNeeds().map { StackCoordinator.Admittance(key: $0.key, path: $0.path, intent: nil) }
    let screens = needs.screens.map { req in
      StackCoordinator.Admittance(key: req.key, path: req.path, intent: nav.intent(of: req.key))
    }
    stack.admit(session: session, wanted: screens + holdReqs, browserClientID: kelpie.browserClientID)
    menus.show(
      scene: MenuController.Scene(
        session: session,
        besideList: state.layout.besideIn(tab: state.selected),
        current: state.activeVisit?.address
      ),
      visible: needs.menus
    )
    stack.present(
      state: state,
      sections: sections,
      teamName: chrome.state.teamName,
      badges: chrome.state.attentionBadges,
      offers: chrome.state.creationOffers,
      history: nav.history,
      menuForSlot: { [weak menus] slot in menus?.drawn(slot) },
      fetchChannels: { [weak store] in try? await store?.http.readData("/api/v1/messaging/channels") },
      onRecentNamesLoaded: { [weak self] in self?.present() }
    )
    nav.updateHold(ownerForKey: { [weak stack] key in stack?.owner(for: key) })
    stack.scheduleRelease(keeping: { [weak self] in self?.wantedScreenKeys() ?? [] })
    ringIncomingCallIfNeeded()
  }

  func setStackTop(_ next: NativeStackTop) { stackTop = next }
  func setCreationOwner(_ next: String?) { creationOwner = next }
  func bumpStatusInk() { statusInkRevision += 1 }
  func bumpNavigationTick() { navigationTick += 1 }
  func setMoreOpen(_ open: Bool) { moreOpen = open }
  func setTeamPickerSnapshot(_ snap: String?) {
    teamPickerSnapshot = snap
    if snap == nil { teamPickerOpen = false }
  }
  func setHasBooted() { hasBooted = true }
  func setChosenStartupTab(_ key: String?) { chosenStartupTab = key }
  func setToast(_ notice: ShellNotice?) { toast = notice }

  private static func decodeStartupTabs() -> [TabDef]? {
    guard let raw = NessieChatHost.readStartupTabs(),
          let data = raw.data(using: .utf8) else { return nil }
    return try? JSONDecoder().decode([TabDef].self, from: data)
  }
}
