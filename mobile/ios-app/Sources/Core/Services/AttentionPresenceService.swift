import Foundation
import UserNotifications

/// Polls unread counts for tabs & app icon badge, maintains channel -> defaultThreadId map,
/// heartbeats presence, refreshes `/api/auth/me`, and keeps device time zone synced.
@MainActor
public final class AttentionPresenceService {
  private struct Counts {
    let channels: Int
    let projects: Int
    let knowledge: Int
    let familyHome: Int?
    let familyChat: Int?
  }

  private let store: SessionStore
  private let chrome: ShellChrome
  private let nav: NavController

  private var attentionPulse: ServicePulse?
  private var presencePulse: ServicePulse?
  private var recordPulse: ServicePulse?
  private var counts: Counts?
  private var feeds: [String: String] = [:]
  private var lastBadgesJSON = ""
  private var lastTopKey: String?
  private var lastStatusAddress: String?
  private var settledTimeZone: String?
  private var foreground = true

  public var onFeedsChanged: (() -> Void)?

  public init(store: SessionStore, chrome: ShellChrome, nav: NavController) {
    self.store = store
    self.chrome = chrome
    self.nav = nav
  }

  public func defaultThread(forChannel channelID: String) -> String? {
    feeds[channelID]
  }

  public func start(foreground isFront: Bool) {
    stop()
    foreground = isFront
    lastTopKey = nav.state.top?.key
    lastStatusAddress = activeAddress()
    settledTimeZone = nil

    attentionPulse = ServicePulse(interval: 15, foreground: isFront, run: { [weak self] wanted in
      try await self?.pollAttention(wanted: wanted)
    })
    presencePulse = ServicePulse(interval: 25, foreground: isFront, run: { [weak self] wanted in
      try await self?.pollPresence(wanted: wanted)
    }, onLeave: { [weak self] in
      await self?.sendPresence(active: false)
    })
    recordPulse = ServicePulse(interval: 15, foreground: isFront, run: { [weak self] _ in
      await self?.store.refreshMe()
    })

    attentionPulse?.start()
    presencePulse?.start()
    recordPulse?.start()
    syncTimeZoneIfNeeded()
  }

  public func stop() {
    attentionPulse?.stop()
    presencePulse?.stop()
    recordPulse?.stop()
    attentionPulse = nil
    presencePulse = nil
    recordPulse = nil
    counts = nil
    feeds.removeAll()
    lastBadgesJSON = ""
    setAppIconBadge(0)
  }

  public func setForeground(_ isFront: Bool) {
    foreground = isFront
    attentionPulse?.setForeground(isFront)
    presencePulse?.setForeground(isFront)
    recordPulse?.setForeground(isFront)
    if isFront { syncTimeZoneIfNeeded() }
  }

  public func onSessionChanged() {
    if store.session == nil {
      setAppIconBadge(0)
    } else {
      drawBadges()
    }
  }

  public func onNavigationChanged() {
    let topKey = nav.state.top?.key
    if topKey != lastTopKey {
      lastTopKey = topKey
      attentionPulse?.triggerNow()
    }
    let addr = activeAddress()
    if addr != lastStatusAddress {
      if isStatusScreen(lastStatusAddress) { presencePulse?.triggerNow() }
      lastStatusAddress = addr
    }
  }

  private func activeAddress() -> String? {
    nav.state.sheet?.address ?? nav.state.top?.address
  }

  private func isStatusScreen(_ address: String?) -> Bool {
    guard let address else { return false }
    let path = ScreenBarRoutes.normalizePathname(address)
    return path == "/account-menu" || path == "/settings/status"
  }

  private func pollAttention(wanted: () -> Bool) async throws {
    async let channelsReq = store.http.readData("/api/v1/messaging/channels")
    async let summaryReq = store.http.readData("/api/v1/messaging/alerts/summary")
    let (channelsVal, summaryVal) = try await (channelsReq, summaryReq)
    guard wanted(), let me = store.session?.me else { return }
    let rows = channelsVal.arrayValue
    learnFeeds(rows)
    let alerts = max(0, summaryVal["unreadCount"].intValue)
    let channelsUnread = rows.reduce(0) { $0 + max(0, $1["unreadCount"].intValue) }
    let projectsUnread = max(0, summaryVal["assignedWork"]["total"].intValue)
    let knowledgeUnread = max(0, summaryVal["knowledge"]["total"].intValue)
    var famHome: Int?
    var famChat: Int?
    if me.teamInterface == "family" {
      famHome = NavSections.familyPresentation(for: me) == "young" ? 0 : alerts
      famChat = rows.filter(isFamilyChat).reduce(0) { $0 + max(0, $1["unreadCount"].intValue) }
    }
    counts = Counts(
      channels: channelsUnread, projects: projectsUnread, knowledge: knowledgeUnread,
      familyHome: famHome, familyChat: famChat
    )
    chrome.setUnreadAlerts(alerts)
    drawBadges()
  }

  private func isFamilyChat(_ row: JSONValue) -> Bool {
    if !row["archivedAt"].text.isEmpty || !row["dashboardId"].text.isEmpty { return false }
    if row["scope"].text == "clients" { return false }
    let sys = row["systemChannelType"].text
    if !sys.isEmpty && sys != "personal_assistant" { return false }
    return row["type"].text == "dm" || row["viewerIsMember"].boolValue == true
  }

  private func learnFeeds(_ rows: [JSONValue]) {
    var next: [String: String] = [:]
    for row in rows {
      let id = row["id"].text
      let thread = row["defaultThreadId"].text
      if !id.isEmpty, !thread.isEmpty { next[id] = thread }
    }
    if next != feeds {
      feeds = next
      onFeedsChanged?()
    }
  }

  private func drawBadges() {
    guard let counts, let me = store.session?.me else { return }
    let focus = me.focusModeEnabled
    let ch = focus ? 0 : counts.channels
    let pr = focus ? 0 : counts.projects
    let kn = focus ? 0 : counts.knowledge
    setAppIconBadge(ch + pr + kn)
    var badges: [String: Int] = ["channels": ch, "projects": pr, "knowledge": kn]
    if let fh = counts.familyHome { badges["family-home"] = fh }
    if let fc = counts.familyChat { badges["family-chat"] = fc }
    let encoded = JSONStringify.encode(badges)
    guard encoded != lastBadgesJSON else { return }
    lastBadgesJSON = encoded
    chrome.setAttentionBadges(badges)
  }

  private func setAppIconBadge(_ count: Int) {
    let value = max(0, count)
    Task { try? await UNUserNotificationCenter.current().setBadgeCount(value) }
  }

  private func pollPresence(wanted: () -> Bool) async throws {
    do {
      _ = try await store.http.readData("/api/v1/identity/presence/heartbeat", method: "POST", body: ["active": true])
      let data = try await store.http.readData("/api/v1/identity/presence")
      guard wanted(), let uid = store.session?.me.userID else { return }
      let own = data["users"].arrayValue.first(where: { $0["userId"].text == uid })
      let state = own?["manualState"].text == "away" ? "away" : "online"
      let emoji = own?["statusEmoji"].text ?? ""
      chrome.setPresence(state, statusEmoji: emoji.isEmpty ? nil : emoji)
    } catch {
      if wanted() && !(error is APIFailure) {
        chrome.setPresence("offline", statusEmoji: chrome.state.statusEmoji)
      }
      throw error
    }
  }

  private func sendPresence(active: Bool) async {
    _ = try? await store.http.readData("/api/v1/identity/presence/heartbeat", method: "POST", body: ["active": active])
  }

  private func syncTimeZoneIfNeeded() {
    guard let teamID = store.session?.me.teamID, !teamID.isEmpty else { return }
    let zone = TimeZone.current.identifier
    guard !zone.isEmpty, zone != settledTimeZone else { return }
    settledTimeZone = zone
    Task { [weak self] in
      guard let self else { return }
      let key = "timeZone"
      let path = "/api/v1/workflows/settings/scoped?keys=\(key)&scope=user&teamId=\(teamID)"
      do {
        let data = try await self.store.http.readData(path)
        guard let setting = data["settings"].arrayValue.first(where: { $0["key"].text == key }) else { return }
        let scope = setting["setAtScope"].text
        let val = setting["value"]
        let follows = val["followsDevice"].boolValue == true
        let currentZone = val["timeZone"].text
        guard scope != "user" || (follows && currentZone != zone) else { return }
        _ = try await self.store.http.readData(
          "/api/v1/workflows/settings/scoped/\(key)", method: "PUT",
          body: ["scope": "user", "locked": false, "value": ["timeZone": zone, "followsDevice": true]]
        )
      } catch {
        if let apiErr = error as? APIFailure, apiErr.status < 500 { return }
        self.settledTimeZone = nil
      }
    }
  }
}
