import Foundation
import NessieChat

/// Session lifecycle, wiring, and native surface event handlers for `AppCore`.
extension AppCore {
  func bootstrapNativeHost() {
    NessieChatHost.bootstrap(callbacks: NessieChatHost.Callbacks(
      onStatusInk: { [weak self] in self?.bumpStatusInk() },
      onDictation: { [weak self] cmd in self?.dictation.handleChatCommand(cmd) },
      onShake: { [weak self] in self?.handleShake() },
      onMore: { [weak self] event in self?.handleMoreEvent(event) }
    ))
  }

  func wireCallbacks() {
    nav.heldAccessProvider = { [weak accessAnnouncements] in accessAnnouncements?.heldAccessJSON }
    nav.onEnterAddress = { [weak self] addr in self?.entrance.enterAddress(addr) ?? false }
    nav.onRefused = { [weak self] in
      guard let self else { return }
      self.say(self.copy.nav("sections.denied"))
    }
    nav.onRequestManagesPeople = { [weak self] in await self?.checkManagesPeople() }
    nav.onChange = { [weak self] in self?.handleNavigationChanged() }
    menus.onChange = { [weak self] in self?.present() }
    menus.onOpenAddress = { [weak self] addr in self?.nav.open(addr) }
    chrome.onChange = { [weak self] in
      guard let self else { return }
      self.themeWatch.onChromeChanged()
      self.persistStartupThemeIfNeeded()
      self.present()
    }
    attention.onFeedsChanged = { [weak self] in self?.push.onNavigationOrFeedsChanged() }
    accessAnnouncements.onNotice = { [weak self] notice in self?.setToast(notice) }
    accessAnnouncements.onHeldChanged = { [weak self] in self?.present() }
    accessAnnouncements.onLocaleChanged = { [weak self] _ in
      self?.nav.refreshLocale()
      self?.present()
    }
    kelpie.onClientIDChanged = { [weak self] in self?.present() }
    kelpie.onShowAccounts = { [weak self] in self?.nav.open("/account-menu") }
    kelpie.onSignOutRequested = { [weak self] in await self?.signOut() }
    kelpie.onOpenAddress = { [weak self] addr in self?.nav.open(addr) }
    kelpie.onNotice = { [weak self] notice in self?.setToast(notice) }
    assistant.onBack = { [weak self] in self?.nav.back() ?? false }
    assistant.onOpenAddress = { [weak self] addr in self?.nav.open(addr) }
    assistant.ownerForKey = { [weak self] key in self?.stack.owner(for: key) }
    entrance.flow.chosenLanguageProvider = { [weak self] in self?.accessAnnouncements.pendingLanguage }
    entrance.flow.signInThemeProvider = { [weak self] in self?.themeWatch.signInTheme ?? "nessie" }
    entrance.onOpenLink = { [weak self] addr in self?.nav.link(addr) }
    entrance.onNotice = { [weak self] title in self?.say(title) }
    entrance.onSwitchTeam = { [weak self] choice, addr in
      guard let self else { return .unavailable(status: nil, retryAfterSeconds: nil) }
      return await self.switchTeam(choice, address: addr)
    }
    teamList.onSnapshotChange = { [weak self] snap in self?.setTeamPickerSnapshot(snap) }
    wireLinks()
  }

  private func wireLinks() {
    links.isSignedIn = { [weak self] in self?.store.session != nil }
    links.activeTeam = { [weak self] in
      guard let me = self?.store.session?.me else { return nil }
      return (me.organizationID, me.teamID)
    }
    links.onOpenAddress = { [weak self] addr in self?.nav.link(addr) }
    links.onSignInCallback = { [weak self] url in
      Task { await self?.entrance.flow.finish(callbackURL: url) }
    }
    links.onOpenDictation = { [weak self] in self?.dictation.openSheet() }
    links.onOpenOutside = { [weak self] url in self?.openOutside(url) }
    links.onRefused = { [weak self] in
      guard let self else { return }
      self.say(self.copy.nav("missing.title"))
    }
    links.onSwitchTeam = { [weak self] choice, addr in
      guard let self else { return false }
      if case .signedIn = await self.switchTeam(choice, address: addr) { return true }
      return false
    }
    links.onFetchHostTeam = { [weak self] host, slug in
      guard let self else { return nil }
      let encHost = host.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? host
      let encSlug = slug.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? slug
      guard let data = try? await self.store.http.readData(
        "/api/v1/identity/teams/resolve?host=\(encHost)&slug=\(encSlug)"
      ) else { return nil }
      let orgID = data["organizationId"].text, teamID = data["teamId"].text
      return (!orgID.isEmpty && !teamID.isEmpty) ? (orgID, teamID) : nil
    }
  }

  private func handleNavigationChanged() {
    bumpNavigationTick()
    themeWatch.onNavigationChanged()
    attention.onNavigationChanged()
    push.onNavigationOrFeedsChanged()
    accessAnnouncements.onNavigationChanged()
    kelpie.onNavigationChanged()
    assistant.onNavigationChanged()
    persistStartupTabsIfNeeded()
    present()
  }

  func sessionChanged(_ change: SessionStore.Change) {
    if case .restoring = change.next {} else { setHasBooted() }
    entrance.handleSessionChange(change)
    attention.onSessionChanged()
    accessAnnouncements.onSessionChange(change, silencePush: { [weak self] in self?.push.giveUpToken() })
    if case .signedIn(let signed) = change.next {
      setChosenStartupTab(nil)
      if change.retired != nil {
        stopRunningServices(personLeft: false)
        NessieChatHost.clearCachedHome(keepsReads: true)
      }
      enter(signed)
      return
    }
    if change.retired != nil { links.forget() }
    let isRestoringOrOffline: Bool = switch change.next {
    case .restoring, .unavailable: true
    default: false
    }
    if change.retired != nil || !isRestoringOrOffline {
      leaveSession()
    }
  }

  private func enter(_ session: SignedInSession) {
    let saved = savedNav
    savedNav = nil
    chrome.learn(me: session.me, scope: config.teamInterface)
    nav.begin(session: session, saved: saved)
    let order = session.me.navigationSectionOrder(teamID: session.me.teamID).joined(separator: ",")
    if session.generation != runningGeneration {
      runningGeneration = session.generation
      setCreationOwner(nil)
      themeWatch.start()
      attention.start(foreground: foreground)
      push.start(foreground: foreground)
      accessAnnouncements.start(foreground: foreground)
      kelpie.start(foreground: foreground)
      assistant.start()
      learnFacts()
      links.resume()
    } else if order != lastSectionOrder {
      learnFacts()
    }
    lastSectionOrder = order
    themeWatch.onSessionUpdated()
    present()
  }

  private func leaveSession() {
    stopRunningServices(personLeft: true)
    savedNav = nil
    setCreationOwner(nil)
    closeTeamPicker()
    nav.end()
    menus.end()
    stack.leave(clearCached: true)
    persistence.clearNavigation()
    NessieChatHost.clearCachedHome(keepsReads: false)
    chrome.forget()
    savedThemeCache = ""
  }

  private func stopRunningServices(personLeft: Bool) {
    runningGeneration = ""
    editorOwner = nil
    links.hold(editing: false)
    themeWatch.stop()
    attention.stop()
    push.stop()
    accessAnnouncements.stop()
    kelpie.stop(personLeft: personLeft)
    assistant.stop()
    activityFeed.disconnect()
  }

  func wantedScreenKeys() -> Set<String> {
    guard store.session?.generation == nav.state.generation else { return [] }
    let screenKeys = stack.needed(for: nav.state).screens.map(\.key)
    let holdKeys = nav.holdNeeds().map(\.key)
    return Set(screenKeys + holdKeys)
  }

  func releaseClosedNow() {
    stack.scheduleRelease(keeping: { [weak self] in self?.wantedScreenKeys() ?? [] }, immediate: true)
  }

  func ringIncomingCallIfNeeded() {
    guard let top = nav.state.top, top.presenter == .chat,
          let intent = nav.takeIntent(of: top.key),
          let call = ScreenBarRoutes.callIn(intent) else { return }
    NessieChatHost.presentIncomingCall(callID: call.id, channelID: call.channel)
  }

  func learnFacts() {
    guard let session = store.session else { return }
    let gen = session.generation
    let me = session.me
    Task { [weak self] in
      guard let self else { return }
      if self.config.isFamily {
        guard NavSections.asksAboutSafe(me) else { return }
        async let chReq = try? self.store.http.readData("/api/v1/messaging/channels")
        async let prReq = try? self.store.http.readData("/api/v1/tasks/projects")
        let (channels, projects) = await (chReq, prReq)
        guard self.runningGeneration == gen, let channels, let projects else { return }
        let safe = NavSections.keepsSafeFrom(channels: channels, projects: projects)
        self.nav.learn(generation: gen) { $0.keepsSafe = safe }
        return
      }
      guard NavSections.sectionAllowed(me, section: "projects"),
            let rows = try? await self.store.http.readData("/api/v1/tasks/projects").arrayValue else { return }
      guard self.runningGeneration == gen else { return }
      let shortcuts: [ShortcutProject] = rows.compactMap { row in
        let id = row["id"].text, name = row["name"].text
        guard !id.isEmpty, !name.isEmpty else { return nil }
        return ShortcutProject(
          id: id, name: name, archivedAt: row["archivedAt"].stringValue,
          avatarAttachmentId: row["avatarAttachmentId"].stringValue,
          avatarEmoji: row["avatarEmoji"].stringValue
        )
      }
      self.nav.learn(generation: gen) { $0.projects = shortcuts }
      self.chrome.setOfferTicket(!shortcuts.isEmpty)
    }
  }

  private func checkManagesPeople() async -> Bool? {
    guard let res = try? await store.http.readData("/api/v1/identity/members/access") else { return nil }
    return res["allowed"].boolValue
  }

  // MARK: - Surface Events

  public func receive(event: [String: Any]) {
    let owner = event["owner"] as? String ?? ""
    let id = event["id"] as? String ?? ""
    let value = event["value"] as? String ?? ""
    let columnRevision = event["columnRevision"] as? Int
    if id == "creation-available" {
      setCreationOwner(value == "true" ? owner : (creationOwner == owner ? nil : creationOwner))
      return
    }
    if id == "status-ink" { bumpStatusInk(); return }
    if owner == "stack", id == "state" { updateStackTop(value); return }
    if id == "history" { handleHistory(value); return }
    if id == "assistant" { assistant.receive(owner: owner, value: value); return }
    if owner == "stack" { handleStackEvent(id: id, value: value, columnRevision: columnRevision); return }
    if owner.hasPrefix("menu/"), let slot = MenuSlot.of(String(owner.dropFirst(5))) {
      handleMenuEvent(slot: slot, id: id, value: value)
      return
    }
    handleScreenAction(owner: owner, id: id, value: value)
  }

  private func handleHistory(_ value: String) {
    if value == "back" { nav.travelHistory(step: -1) }
    else if value == "forward" { nav.travelHistory(step: 1) }
    else if value == "help" { nav.open("/feedback") }
    else if value == "alerts" { nav.open("/alerts") }
    else if value.hasPrefix("open:") {
      let channel = String(value.dropFirst(5))
      if nav.history.recent.contains(channel) { nav.link("/channels/\(channel)") }
    }
  }

  private func handleStackEvent(id: String, value: String, columnRevision: Int?) {
    if let rev = columnRevision { stack.answer(request: rev) }
    switch id {
    case "open": if store.session != nil { nav.open(value) } else { nav.link(value) }
    case "follow": links.follow(urlString: value)
    case "popped": nav.popped(value)
    case "back": _ = nav.back()
    case "section":
      if let tab = nav.state.tabs.first(where: { $0.key == value }) {
        let pad = StackCoordinator.padList(of: nav.state)
        if !(nav.state.selected == value && pad.section != "settings") {
          selectTab(key: value, path: tab.path)
        }
      }
    case "create": create(value)
    case "bar":
      if value == "account" { nav.open("/account-menu") }
      else if value == "team" { openTeamPicker() }
      else if value == "focus" && store.session != nil { changeSetting("focus", value: "") }
    default: break
    }
    if columnRevision != nil { present() }
  }

  private func handleMenuEvent(slot: MenuSlot, id: String, value: String) {
    if id == "back" { _ = nav.back() }
    else if id == "account" { nav.open("/account-menu") }
    else if id == "team-picker" { openTeamPicker() }
    else if id == "navigate" { nav.open(value) }
    else { menus.press(root: slot, command: id, value: value) }
  }

  private func handleScreenAction(owner: String, id: String, value: String) {
    if id == "browser-thread" { kelpie.showBrowser(screen: owner, thread: value); return }
    guard let key = stack.visitKey(forOwner: owner) else { return }
    if id == "renew" {
      if let slot = store.session?.slot { Task { _ = await store.restore(slot: slot) } }
      return
    }
    if id == "defer-push" {
      if value == "true" { editorOwner = owner } else if editorOwner == owner { editorOwner = nil }
      links.hold(editing: editorOwner != nil)
      return
    }
    guard isTouchable(key: key) else { return }
    dispatchTouchableAction(owner: owner, key: key, id: id, value: value)
  }

  private func dispatchTouchableAction(owner: String, key: String, id: String, value: String) {
    switch id {
    case "navigate": nav.open(value)
    case "replace": nav.open(value, intent: .replace)
    case "follow": links.follow(urlString: value)
    case "open-external": if let url = URL(string: value) { openOutside(url) } else { links.follow(urlString: value) }
    case "open-dictation": dictation.openSheet()
    case "back", "close":
      if nav.state.sheet?.key == key { nav.closeSheet(key) } else { _ = nav.back() }
    case "confirm": confirmScreen(key: key)
    case "open-or-missing":
      let entry = nav.state.activeVisit?.key == key ? nav.state.activeVisit : nil
      if !value.isEmpty && value != entry?.address { nav.open(value) } else { nav.markMissing(key) }
    case "missing": nav.markMissing(key)
    case "present-message": if let addr = ScreenBarRoutes.messageAddress(value) { nav.open(addr) }
    case "create": create(value)
    case "account": nav.open("/account-menu")
    case "team-picker": openTeamPicker()
    case "open-browser": Task { [weak self] in await self?.openBrowserWithNotice() }
    case "message-sent": kelpie.rememberSentMessage(value)
    case "picture-replaced": chrome.pictureReplaced(whose: "person")
    case "team-picture-replaced": chrome.pictureReplaced(whose: "team")
    case "check-access": accessAnnouncements.checkAccessAgain()
    case "dismiss-billing": accessAnnouncements.dismissBillingReminder()
    case "focus", "language", "text-size": changeSetting(id, value: value)
    case "accounts": Task { [weak self] in await self?.sendAccountsList(to: owner) }
    case "switch-account": Task { [weak self] in await self?.switchToAccount(userID: value) }
    case "switch-team": Task { [weak self] in await self?.switchToTeamID(value) }
    case "logout": Task { [weak self] in await self?.signOut() }
    default: break
    }
  }

  private func isTouchable(key: String) -> Bool {
    if key == NavController.holdScreenKey { return true }
    if let sheet = nav.state.sheet { return sheet.key == key }
    if key == StackCoordinator.homeScreenKey || key == StackCoordinator.listScreenKey || nav.state.top?.key == key {
      return true
    }
    return nav.state.layout.besideIn(tab: nav.state.selected)
      && nav.state.stack().contains(where: { $0.key == key })
  }

  private func confirmScreen(key: String) {
    let entry = nav.state.activeVisit?.key == key ? nav.state.activeVisit : nil
    let beneath = nav.state.top
    if nav.state.sheet?.key == key { nav.closeSheet(key) } else { _ = nav.back() }
    if let entry, let next = ScreenBarRoutes.confirmedAddress(sheet: entry.address, beneath: beneath?.address) {
      nav.open(next, intent: .replace)
    }
  }

  private func changeSetting(_ setting: String, value: String) {
    let provider = store.session?.me.providerType
    Task { [weak self] in
      guard let self else { return }
      do {
        if setting == "focus" {
          let next = !(self.store.session?.me.focusModeEnabled ?? false)
          try await self.store.savePreferences(["focusModeEnabled": next])
        } else if setting == "language" {
          try await self.accessAnnouncements.chooseLanguage(value)
        } else if ["small", "medium", "large"].contains(value) {
          try await self.store.savePreferences(["fontScale": value])
        }
      } catch {
        let key = (setting == "language" && provider == "uoa") ? "settings.languageFailed" : "settings.failed"
        self.say(self.copy.nav(key))
      }
    }
  }

  private func sendAccountsList(to owner: String) async {
    let ownID = store.session?.me.userID
    let others = (await store.accounts()).filter { $0.userID != ownID }
    let rows: [[String: Any]] = others.map { acc in
      var user: [String: Any] = ["id": acc.userID, "displayName": acc.displayName ?? acc.email, "email": acc.email]
      if let avatar = acc.avatarURL { user["avatarUrl"] = avatar }
      return ["user": user]
    }
    NessieChatHost.accounts(owner: owner, data: JSONStringify.array(rows))
  }

  private func switchToAccount(userID: String) async {
    guard let target = (await store.accounts()).first(where: { $0.userID == userID }) else { return }
    _ = settleOutcome(await store.switchAccount(slot: target.slot))
  }

  private func switchToTeamID(_ teamID: String) async {
    guard let me = store.session?.me,
          let team = TeamDirectory.reachableTeams(from: me, scope: config.teamInterface)
            .first(where: { $0.id == teamID }), !team.active else { return }
    _ = await switchTeam(team.choice)
  }

  private func openBrowserWithNotice() async {
    do { try await kelpie.openBrowser() } catch { say(copy.nav("browser.openFailed")) }
  }

  private func handleMoreEvent(_ event: [String: Any]) {
    let type = event["type"] as? String ?? ""
    if type == "select", let id = event["id"] as? String,
       let tab = currentTabs.first(where: { $0.key == id }) {
      selectTab(key: id, path: tab.path)
    } else if type == "order", let ids = event["ids"] as? [String] {
      Task { await reorderSections(ids) }
    } else if let visible = event["visible"] as? Bool {
      setMoreOpen(visible)
    }
  }

  private func handleShake() {
    guard !shakeBusy, isSignedIn, !moreOpen, !teamPickerOpen, nav.state.sheet == nil,
          nav.hold == nil, entrance.view == nil, let gen = store.session?.generation else { return }
    let path = ScreenBarRoutes.normalizePathname(nav.state.top?.address ?? "")
    guard path != "/feedback" else { return }
    shakeBusy = true
    if NessieChatHost.takeScreenshot(generation: gen), store.session?.generation == gen {
      nav.open("/feedback")
    }
    shakeBusy = false
  }

  private func updateStackTop(_ raw: String) {
    let json = JSONValue.decode(raw)
    let next = NativeStackTop(kind: json["kind"].text, depth: json["depth"].intValue, bar: json["bar"].yes)
    if next != stackTop { setStackTop(next) }
  }

  func persistStartupTabsIfNeeded() {
    guard let sections = nav.sections else { return }
    let encoded = JSONStringify.encode(sections.tabs)
    guard encoded != savedTabsCache else { return }
    savedTabsCache = encoded
    NessieChatHost.saveStartupTabs(encoded)
  }

  func persistStartupThemeIfNeeded() {
    if store.session == nil { savedThemeCache = ""; return }
    guard chrome.state.themed else { return }
    let json = chrome.startupThemeJSON()
    guard json != savedThemeCache else { return }
    savedThemeCache = json
    NessieChatHost.saveStartupTheme(json)
  }

  func settleOutcome(_ outcome: SessionOutcome) -> SessionOutcome {
    switch outcome {
    case .unavailable: sayUnavailable()
    case .refused: say(copy.nav("session.refused"))
    case .reauthorise, .signedOut: say(copy.nav("session.reauthorise"))
    case .signedIn: break
    }
    return outcome
  }

  func say(_ title: String) {
    setToast(ShellNotice(title: title, body: "", actionLabel: nil, onAction: nil))
  }

  func sayUnavailable() {
    say(copy.nav("session.unavailable", ["app": config.appName]))
  }
}
