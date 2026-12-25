import NessieUI
import SwiftUI

/// For you: what waits on this person, and nothing else — unread alerts, the setup steps still
/// to do and, for a child, that parents set rules for helpers. With nothing waiting there is no card.
struct FamilyHomeForYou: View {
  let screen: FamilyScreen
  let account: ChatValue
  let chats: [FamilyChat]
  let limit: Int
  let revision: Int

  private struct Settings {
    var setupWaits = false
    var dismissed: [String] = []
    var read = false
  }

  @State private var alerts: NessieLoadPhase<[ChatValue]> = .loading
  @State private var settings = Settings()
  @State private var guided = false
  @State private var all = false
  @State private var refused = false

  private var api: ChatAPI { screen.api }
  private static let rulesNotice = "member-guidance"
  private static let dismissedKey = "person.dismissedNotices"
  private static let firstRunKey = "person.firstRun"

  private var rulesShown: Bool {
    guided && settings.read && !settings.dismissed.contains(Self.rulesNotice)
  }

  var body: some View {
    Group {
      switch alerts {
      case .loading:
        LoadStandIn()
      case .failed:
        FamilyHomeCard(title: familyHomeText("home.forYou.title")) {
          NessieErrorState(familyHomeText("home.card.failed"), layout: .inline) { Task { await loadAlerts() } }
        }
      case .loaded(let waiting):
        if !waiting.isEmpty || settings.setupWaits || rulesShown { card(waiting) } else { LoadStandIn() }
      }
    }
    .task(id: revision) {
      await loadAlerts()
      await loadSettings()
    }
    .task(id: chats.map(\.id)) { await loadGuidance() }
  }

  private func card(_ waiting: [ChatValue]) -> some View {
    let fixed = (settings.setupWaits ? 1 : 0) + (rulesShown ? 1 : 0)
    let room = max(1, limit - fixed)
    let shown = all ? waiting : Array(waiting.prefix(room))
    let count = waiting.count + fixed
    return FamilyHomeCard(title: familyHomeText("home.forYou.title")) {
      if count > 1 { NessiePill(String(count), tone: .accent) }
    } content: {
      if rulesShown {
        NessieListRow(familyHomeText("home.rules.line"), titleLines: 3)
        NessieLink(familyHomeText("home.rules.dismiss")) { dismissRules() }.nessiePageMargin()
      }
      if settings.setupWaits {
        NessieListRow(
          familyHomeText("home.forYou.setup"), accessory: .pill(familyHomeText("home.forYou.finish"), tone: .accent),
          titleLines: 3
        ) { screen.navigate(FamilyRoute.setup) }
      }
      ForEach(shown, id: \.id) { alert in
        NessieListRow(
          describe(alert), subtitle: when(alert), leading: .dot(.accent), accessory: .chevron, titleLines: 3
        ) { open(alert) }
      }
      if waiting.count > shown.count {
        NessieLink(familyHomeCount("home.forYou.more", waiting.count - shown.count)) { all = true }
          .nessiePageMargin()
      }
      if refused { FamilyRefusalLine(text: familyHomeText("home.forYou.readFailed")) }
    }
  }

  /// A family has jobs, not assigned work: its own words for the two alerts about them.
  private func describe(_ alert: ChatValue) -> String {
    let actor = alert["actorDisplayName"].text
    if alert["kind"].text == "task_assigned" {
      return actor.isEmpty
        ? familyHomeText("home.forYou.job") : familyHomeText("home.forYou.jobFrom", ["name": actor])
    }
    if alert["kind"].text == "task_due", !alert["taskId"].text.isEmpty {
      return familyHomeText("home.forYou.jobDue")
    }
    return ChatAlertsView.describe(alert)
  }

  private func when(_ alert: ChatValue) -> String? {
    FamilyDay.instant(alert["createdAt"].text)?.formatted(
      Date.RelativeFormatStyle(presentation: .named, locale: chatLocale()))
  }

  private func open(_ alert: ChatValue) {
    Task { @MainActor in
      do {
        try await api.get("/api/v1/messaging/alerts/read", "POST", ["ids": [alert.id]])
        refused = false
        await loadAlerts()
      } catch {
        refused = !Task.isCancelled && api.isActive
      }
    }
    if let destination = ChatAlertRoute.destination(alert) { screen.navigate(destination) }
  }

  @MainActor private func loadAlerts() async {
    do {
      let found = try await api.get("/api/v1/messaging/alerts?limit=20&unread=true", forceNetwork: true).items
      guard !Task.isCancelled, api.isActive else { return }
      alerts = .loaded(found.filter { $0["readAt"].text.isEmpty })
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = alerts, (error as? ChatFailure)?.refusedDefinitively != true { return }
      alerts = .failed(familyHomeText("home.card.failed"))
    }
  }

  /// Both are the person's own settings. While they are unread neither line is shown.
  @MainActor private func loadSettings() async {
    let path = "/api/v1/workflows/settings/scoped?keys=" + Self.dismissedKey + "," + Self.firstRunKey
      + "&scope=user"
    do {
      let rows = try await api.get(path)["settings"].items
      let value = { (key: String) in rows.first { $0["key"].text == key }?["value"] ?? .null }
      guard !Task.isCancelled, api.isActive else { return }
      settings = Settings(
        setupWaits: !FamilyHomeRules.setupFinished(account: account, progress: value(Self.firstRunKey)),
        dismissed: value(Self.dismissedKey)["notices"].items.map(\.text), read: true)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if (error as? ChatFailure)?.refusedDefinitively == true { settings = Settings() }
    }
  }

  /// Whether parents wrote rules for this person, learnt from their chats with helpers: only
  /// that they exist, never what they say.
  @MainActor private func loadGuidance() async {
    for chat in chats where chat.kind == .helper {
      do {
        let rule = try await api.get(
          "/api/v1/identity/channels/" + chat.id + "/supervision", forceNetwork: true)
        guard !Task.isCancelled, api.isActive else { return }
        if rule["guidanceForYou"].yes {
          guided = true
          return
        }
      } catch {
        if Task.isCancelled { return }
        continue
      }
    }
    guided = false
  }

  private func dismissRules() {
    let before = settings.dismissed
    settings.dismissed.append(Self.rulesNotice)
    let notices = Array(settings.dismissed.suffix(32))
    Task { @MainActor in
      do {
        try await api.get(
          "/api/v1/workflows/settings/scoped/" + Self.dismissedKey, "PUT",
          ["locked": false, "scope": "user", "value": ["notices": notices]])
      } catch {
        // Not remembered: the line comes back, so the person can dismiss it again.
        if api.isActive { settings.dismissed = before }
      }
    }
  }
}
