import Foundation
import NessieChat
import NessieSession

/// Announcement banner payload displayed above root screens.
public struct AnnouncementBanner: Equatable, Sendable {
  public let text: String
  public let link: String?
  public let revision: String
}

/// Manages UOA billing access & holds, required apps sheet, platform announcements & news,
/// per-person cleanup, language syncing, and family member colours.
@MainActor
public final class AccessAnnouncementsService: ObservableObject {
  @Published public private(set) var banner: AnnouncementBanner?
  @Published public private(set) var heldAccessJSON: String?

  public var onNotice: ((ShellNotice) -> Void)?
  public var onHeldChanged: (() -> Void)?
  public var onLocaleChanged: ((String) -> Void)?

  let config: AppConfig
  let copy: CopyStore
  let persistence: AppPersistence
  let store: SessionStore
  let chrome: ShellChrome
  let nav: NavController

  private var accessPulse: ServicePulse?
  private var requiredPulse: ServicePulse?
  private var bannerPulse: ServicePulse?
  private var newsPulse: ServicePulse?
  private var familyPulse: ServicePulse?

  private var accessState: JSONValue?
  private var accessUserID: String?
  private var dismissedBillingKey: String?
  private var currentBanner: AnnouncementBanner?
  private var lastPublication: (person: String, key: String)?

  private var requiredOutstanding = false
  private var requiredDismissed = false
  private var requiredSheet: (key: String, over: String?)?
  private var requiredVisit: String?
  private var wasReadingNews = false

  var stagedLanguage: String?
  var choosingLanguage: String?
  var languageTurn = 0
  var openedSessionOnce = false

  public init(
    config: AppConfig, copy: CopyStore, persistence: AppPersistence,
    store: SessionStore, chrome: ShellChrome, nav: NavController
  ) {
    self.config = config
    self.copy = copy
    self.persistence = persistence
    self.store = store
    self.chrome = chrome
    self.nav = nav
    self.stagedLanguage = persistence.savedLanguage
  }

  public func start(foreground: Bool) {
    stop()
    guard let me = store.session?.me else { return }
    accessUserID = me.userID
    dismissedBillingKey = persistence.billingDismissedKey(userID: me.userID)
    requiredOutstanding = false
    requiredDismissed = false
    requiredSheet = nil
    requiredVisit = nil
    wasReadingNews = isReadingNews()

    if me.providerType == "uoa" {
      accessPulse = ServicePulse(interval: 30, foreground: foreground, run: { [weak self] wanted in
        try await self?.pollBillingAccess(wanted: wanted)
      })
      accessPulse?.start()
    }
    if me.standing != "guest" {
      requiredPulse = ServicePulse(interval: 600, foreground: foreground, run: { [weak self] wanted in
        try await self?.pollRequiredApps(wanted: wanted)
      })
      requiredPulse?.start()
    }
    bannerPulse = ServicePulse(interval: 60, foreground: foreground, run: { [weak self] wanted in
      try await self?.pollBanner(wanted: wanted)
    })
    newsPulse = ServicePulse(interval: 30, foreground: foreground, run: { [weak self] wanted in
      try await self?.pollNews(wanted: wanted)
    })
    bannerPulse?.start()
    newsPulse?.start()

    if config.isFamily {
      drawFamilyLook(people: [])
      familyPulse = ServicePulse(interval: 60, foreground: foreground, run: { [weak self] wanted in
        try await self?.pollFamilyPeople(wanted: wanted)
      })
      familyPulse?.start()
    }
    applyUserLanguagePreference()
    settleStagedLanguage()
  }

  public func stop() {
    accessPulse?.stop()
    requiredPulse?.stop()
    bannerPulse?.stop()
    newsPulse?.stop()
    familyPulse?.stop()
    accessPulse = nil
    requiredPulse = nil
    bannerPulse = nil
    newsPulse = nil
    familyPulse = nil
    accessState = nil
    accessUserID = nil
    currentBanner = nil
    banner = nil
    setHeldAccess(nil)
    chrome.setBilling(reminder: "", hold: "")
  }

  public func setForeground(_ isFront: Bool) {
    accessPulse?.setForeground(isFront)
    requiredPulse?.setForeground(isFront)
    bannerPulse?.setForeground(isFront)
    newsPulse?.setForeground(isFront)
    familyPulse?.setForeground(isFront)
    if isFront { settleStagedLanguage() }
  }

  public func checkAccessAgain() { accessPulse?.triggerNow() }

  public func dismissBillingReminder() {
    guard let state = accessState, let uid = accessUserID,
          let news = BillingAccessRules.billingNews(from: state), news.dismissible else { return }
    dismissedBillingKey = news.dismissKey
    persistence.setBillingDismissedKey(news.dismissKey, userID: uid)
    drawBilling()
  }

  public func dismissAnnouncement() {
    guard let current = currentBanner else { return }
    persistence.dismissedAnnouncementRevision = current.revision
    banner = nil
  }

  public func onNavigationChanged() {
    let nowNews = isReadingNews()
    if wasReadingNews && !nowNews { newsPulse?.triggerNow() }
    wasReadingNews = nowNews
    reconcileRequiredApps()
    if config.isFamily { familyPulse?.triggerNow() }
  }

  // MARK: - Billing Access

  private func pollBillingAccess(wanted: () -> Bool) async throws {
    let data = try await store.http.readData("/api/v1/billing-platform/billing/access")
    guard wanted(), data["access"]["allowed"].boolValue != nil else { return }
    accessState = data
    drawBilling()
  }

  private func drawBilling() {
    guard let state = accessState, let uid = accessUserID else {
      chrome.setBilling(reminder: "", hold: "")
      setHeldAccess(nil)
      return
    }
    let news = BillingAccessRules.billingNews(from: state)
    if let dismissed = dismissedBillingKey, dismissed != news?.dismissKey {
      dismissedBillingKey = nil
      persistence.setBillingDismissedKey(nil, userID: uid)
    }
    let noticeJSON = news.map { BillingAccessRules.encodeAccessNotice($0, appStore: true) } ?? ""
    let paused = news?.kind == "paused"
    let closed = news?.dismissible == true && dismissedBillingKey == news?.dismissKey
    chrome.setBilling(reminder: (paused || closed) ? "" : noticeJSON, hold: paused ? noticeJSON : "")
    setHeldAccess(paused ? noticeJSON : nil)
  }

  private func setHeldAccess(_ value: String?) {
    guard value != heldAccessJSON else { return }
    heldAccessJSON = value
    onHeldChanged?()
  }

  // MARK: - Required Apps, Announcements & Family

  private func pollRequiredApps(wanted: () -> Bool) async throws {
    let rows = try await store.http.readData("/api/v1/integrations/mandatory-actions").arrayValue
    guard wanted() else { return }
    requiredOutstanding = rows.contains(where: {
      $0["kind"].text == "connect_app" && !$0["targetId"].text.isEmpty && !$0["title"].text.isEmpty
    })
    askRequiredAppsIfNeeded()
  }

  private func askRequiredAppsIfNeeded() {
    let state = nav.state
    guard requiredOutstanding, !requiredDismissed, requiredSheet == nil,
          requiredVisit == nil, state.sheet == nil, heldAccessJSON == nil else { return }
    nav.open(ScreenBarRoutes.requiredApps)
    if let opened = nav.state.sheet { requiredSheet = (opened.key, state.top?.key) }
  }

  private func reconcileRequiredApps() {
    let state = nav.state
    if let sheet = requiredSheet, state.sheet?.key != sheet.key {
      let top = state.top?.key
      if let top, top != sheet.over { requiredVisit = top }
      else if state.sheet == nil { requiredDismissed = true }
      requiredSheet = nil
    } else if let visit = requiredVisit {
      let stillOpen = state.stacks.values.contains { stack in stack.contains { $0.key == visit } }
      if !stillOpen {
        requiredVisit = nil
        requiredOutstanding = false
        requiredPulse?.triggerNow()
      }
    } else {
      askRequiredAppsIfNeeded()
    }
  }

  private func pollBanner(wanted: () -> Bool) async throws {
    let data = try await store.http.readData("/api/v1/billing-platform/announcements/banner")
    guard wanted() else { return }
    let text = data["text"].text
    let rev = data["revision"].text
    if !text.isEmpty, !rev.isEmpty {
      let link = data["linkUrl"].text
      let next = AnnouncementBanner(text: text, link: link.isEmpty ? nil : link, revision: rev)
      currentBanner = next
      banner = (persistence.dismissedAnnouncementRevision == rev) ? nil : next
    } else {
      currentBanner = nil
      banner = nil
    }
  }

  private func isReadingNews() -> Bool {
    ScreenBarRoutes.normalizePathname(nav.state.top?.address ?? "/") == "/news"
  }

  private func pollNews(wanted: () -> Bool) async throws {
    let data = try await store.http.readData("/api/v1/billing-platform/news")
    guard wanted(), let uid = store.session?.me.userID else { return }
    let unread = max(0, data["unreadCount"].intValue)
    chrome.setUnreadNews(unread)
    let newest = data["articles"].arrayValue.first
    let pubKey = newest.map { "\($0["id"].text):\($0["publicationVersion"].intValue)" } ?? ""
    let before = lastPublication
    lastPublication = (uid, pubKey)
    guard before?.person == uid, before?.key != pubKey,
          !isReadingNews(), data["notificationsMuted"].boolValue != true, unread > 0 else { return }
    let titleText = newest?["title"].text ?? ""
    onNotice?(ShellNotice(
      title: copy.nav("news.title"),
      body: titleText.isEmpty ? copy.nav("news.fallback") : titleText,
      actionLabel: copy.nav("news.open"),
      onAction: { [weak self] in self?.nav.open("/news?tab=news") }
    ))
  }

  private func pollFamilyPeople(wanted: () -> Bool) async throws {
    let rows = try await store.http.readData("/api/v1/tasks/assignees").arrayValue
    guard wanted() else { return }
    let palette = ["orange", "blue", "green", "violet", "pink", "sun"]
    let validSet = Set(palette)
    let sorted = rows.compactMap { row -> (id: String, name: String, chosen: String?)? in
      let id = row["id"].text
      guard !id.isEmpty else { return nil }
      let colour = row["colour"].text
      return (id, row["displayName"].text, validSet.contains(colour) ? colour : nil)
    }.sorted { $0.id < $1.id }
    var used = Set(sorted.compactMap(\.chosen))
    var assigned: [FamilyLook.Person] = []
    var cursor = 0
    for item in sorted {
      let colour: String
      if let chosen = item.chosen {
        colour = chosen
      } else {
        let unused = palette.first(where: { !used.contains($0) })
        colour = unused ?? palette[cursor % palette.count]
        used.insert(colour)
        cursor += 1
      }
      assigned.append(FamilyLook.Person(id: item.id, name: item.name, colour: colour))
    }
    drawFamilyLook(people: assigned)
  }

  private func drawFamilyLook(people: [FamilyLook.Person]) {
    guard let me = store.session?.me else { return }
    let view = NavSections.familyPresentation(for: me)
    chrome.setFamilyLook(FamilyLook(view: view, people: people))
  }
}
