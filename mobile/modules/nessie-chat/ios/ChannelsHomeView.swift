import Combine
import Network
import SwiftUI

extension ChannelsHomeStore {
  /// The conversation with a person, when the list already holds its room.
  func knownDirectMessage(with user: String) -> String? {
    data?.channels.first {
      $0["type"].text == "dm" && $0["dmUserId"].text == user && $0["systemChannelType"].text.isEmpty
        && !$0["isGroupDm"].yes
    }.map { "/channels/" + $0.id }
  }

  var knownAssistantRoom: String? {
    let room = data?.assistant["channel"].id ?? ""
    return room.isEmpty ? nil : "/channels/" + room
  }

  /// Open a person's conversation, creating the DM the first time.
  func directMessage(with user: String) async -> String? {
    guard let api, api.isActive else { return nil }
    guard let path = try? await api.directMessagePath(for: user) else { return nil }
    scheduleReload(after: .zero)
    return path
  }

  func assistantRoom() async -> String? {
    guard let api, api.isActive else { return nil }
    let state = try? await api.get("/api/v1/messaging/personal-assistant/bootstrap", "POST", [:])
    let room = state?["channel"]["id"].text ?? ""
    scheduleReload(after: .zero)
    return room.isEmpty ? nil : "/channels/" + room
  }

  func knownAgentRoom(for agentID: String) -> String? {
    guard let data else { return nil }
    return data.channels.first {
      ConversationRules.agent(in: $0, roster: data.agents, assistant: data.assistant)?.id == agentID
    }.map { "/channels/" + $0.id }
  }

  func agentRoom(for agentID: String) async -> String? {
    guard let api, api.isActive else { return nil }
    guard let path = try? await api.agentConversationPath(for: agentID) else { return nil }
    scheduleReload(after: .zero)
    return path
  }

  /// Resolves an agent DM entry to its latest conversation when "Start with the latest conversation" is active.
  func preferredEntry(for path: String) -> String? {
    let parts = ChatPath.parts(path)
    guard parts.count == 2, parts[0] == "channels", let data,
      let room = data.channels.first(where: { $0.id == parts[1] }),
      room["type"].text == "dm", room["startWithLatestConversation"].yes
    else { return path }
    return ConversationRules.agent(in: room, roster: data.agents, assistant: data.assistant) == nil ? path : nil
  }

  func latestEntry(for path: String) async -> String {
    let parts = ChatPath.parts(path)
    guard parts.count == 2, parts[0] == "channels", let api, let data else { return path }
    let roomID = parts[1]
    // The unfiltered read orders Ongoing and Chats together by last activity.
    guard let room = data.channels.first(where: { $0.id == roomID }),
      let agent = ConversationRules.agent(in: room, roster: data.agents, assistant: data.assistant),
      let page = try? await api.page(
        "/api/v1/agents/" + agent.id + "/conversation-summaries?channelId=" + roomID + "&limit=15"),
      api.isActive, self.api === api,
      let latest = page["data"].items.first(where: {
        $0["channel"].id == roomID && $0["agentId"].text == agent.id && $0["id"].isUUID
      })
    else { return path }
    return "/channels/" + roomID + "/threads/" + latest.id
  }

  // History: the eight channels opened most recently on this device, newest first.
  func visited(_ path: String) {
    let parts = ChatPath.parts(path)
    guard parts.count >= 2, parts[0] == "channels", let data else { return }
    let room = data.channels.first { $0.id == parts[1] }
    guard let room, room["type"].text != "dm" else { return }
    let next = Array(([RecentChannel(id: room.id, title: room["label"].text)] + recents.filter { $0.id != room.id })
      .prefix(8))
    setRecents(next)
    UserDefaults.standard.set(next.map { [$0.id, $0.title] }, forKey: "nessie.channels.recent." + scope)
  }

  func readRecents() -> [RecentChannel] {
    (UserDefaults.standard.array(forKey: "nessie.channels.recent." + scope) as? [[String]] ?? []).compactMap {
      $0.count == 2 ? RecentChannel(id: $0[0], title: $0[1]) : nil
    }
  }
}

struct RecentChannel: Hashable {
  let id: String
  let title: String
}

/// What the Channels home asks of the navigation stack that hosts it. The stack owns
/// every screen above the home, so the home only says which conversation to open.
final class ChannelsHomeNavigation: ObservableObject {
  /// False while a conversation or a page covers the home.
  @Published var isTop = true
  var open: (String) -> Void = { _ in }
  /// What a sheet opened from the home asks for, in a conversation's own vocabulary.
  var conversation: (String, String) -> Void = { _, _ in }
}

/// The Channels tab's root: the team bar and the menu. The phone's navigation stack
/// hosts it and pushes every conversation opened from it.
struct ChannelsHomeView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var store: ChannelsHomeStore
  @ObservedObject var navigation: ChannelsHomeNavigation
  @State private var account = false
  @State private var pendingAccountAction: (String, String)?
  @Environment(\.displayScale) private var displayScale
  @State private var width: CGFloat = 0
  @State private var trailingWidth: CGFloat = 0
  @State private var offline = false
  var inSplitColumn = false
  let action: (String, String) -> Void

  private var bar: ChannelsHomeData.Bar { store.data?.bar ?? store.cachedBar ?? ChannelsHomeData.Bar() }

  private var teamName: String {
    if !bar.teamName.isEmpty { return bar.teamName }
    guard let api = store.api else { return "" }
    return api.teams.first(where: { $0["id"].text == api.teamID })?["label"].text ?? ""
  }
  private var teamPhoto: String {
    if palette.values["teamContextId"] == store.cachedScope.teamID, let photo = palette.values["teamPhoto"], !photo.isEmpty {
      return photo
    }
    return bar.teamPhoto
  }
  private var userPhoto: String {
    if palette.values["photoUserId"] == store.cachedScope.userID, let photo = palette.values["userPhoto"], !photo.isEmpty {
      return photo
    }
    return bar.userPhoto
  }
  private var creationAvailable: Bool { store.api?.isActive == true && store.menu != nil && navigation.isTop && !account }

  var body: some View {
    home
      .modifier(InstalledReleasePrompt(user: navigation.isTop && !account ? store.api?.userID : nil))
      .environment(\.chatAPI, store.api)
      .background(NativeChatStatusInkObserver())
      .navigationTitle("")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { if (store.api?.isActive == true || store.menu != nil) && !inSplitColumn { homeBar } }
      .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
      .tint(palette.railInk)
      .accessibilityIdentifier("nessie.channels.home")
      .sheet(isPresented: $account, onDismiss: {
        action("status-ink", "")
        if let pending = pendingAccountAction {
          pendingAccountAction = nil
          navigation.conversation(pending.0, pending.1)
        }
      }) {
        if let api = store.api {
          ChatAccountMenu(api: api, action: { id, value in
              // The menu asks for other accounts when it opens; only leaving it closes it.
              if id == "accounts" || id == "switch-account" {
                navigation.conversation(id, value)
              } else {
                pendingAccountAction = (id, value)
                account = false
              }
            }, close: { account = false })
            .background(NativeChatStatusInkObserver())
        }
      }
      .onChange(of: palette.focused, initial: true) { _, enabled in store.focused = enabled }
      .onChange(of: store.api?.owner) { _, owner in
        guard owner != nil else { return }
        if let queued = store.pendingDestination {
          store.pendingDestination = nil
          open(queued)
        } else if let webPath = store.pendingWebPath {
          store.pendingWebPath = nil
          action("present-web", webPath)
        }
      }
      .onChange(of: creationAvailable, initial: true) { _, available in
        action("creation-available", available ? "true" : "false")
      }
      .task {
        let monitor = NWPathMonitor()
        let (updates, continuation) = AsyncStream<Bool>.makeStream(bufferingPolicy: .bufferingNewest(1))
        monitor.pathUpdateHandler = { continuation.yield($0.status == .unsatisfied) }
        monitor.start(queue: DispatchQueue(label: "works.nessie.channels.connectivity"))
        defer {
          monitor.cancel()
          continuation.finish()
        }
        for await disconnected in updates {
          let reconnected = offline && !disconnected
          offline = disconnected
          if reconnected { store.scheduleReload(after: .zero) }
        }
      }
      .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
        store.scheduleReload(after: .zero)
        Task { await store.readLive() }
      }
      .onReceive(NotificationCenter.default.publisher(for: Notification.Name("NessieChannelsShouldReload"))) { _ in
        store.scheduleReload(after: .zero)
      }
  }

  @ViewBuilder private var home: some View {
    if offline && store.menu == nil {
      ContentUnavailableView(L("Offline"), systemImage: "wifi.slash")
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(palette.list.ignoresSafeArea(edges: .bottom))
    } else {
      sessionContent
    }
  }

  @ViewBuilder private var sessionContent: some View {
      if let menu = store.menu {
        let creationClearance = CGFloat(Double(palette.values["creationClearance"] ?? "") ?? 0)
        MenuColumnView(state: store.column, additionalBottomClearance: creationClearance,
          context: menu.context) { _, id, value in press(id, value: value, in: menu) }
          .environment(\.menuDisclosureInline, true)
          .tint(palette.accent)
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(palette.list.ignoresSafeArea(edges: .bottom))
          .refreshable {
            await store.reload()
            await store.readLive()
          }
      } else if let problem = store.problem {
        ContentUnavailableView {
          Label(L("Channels could not load"), systemImage: "wifi.exclamationmark")
        } description: { Text(problem) } actions: {
          Button(L("Try again")) { Task { await store.reload() } }.buttonStyle(.borderedProminent)
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(palette.list.ignoresSafeArea(edges: .bottom))
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(palette.list.ignoresSafeArea(edges: .bottom))
      }
  }

  // Empty history leaves one direct Alerts button. History and Alerts otherwise share the menu.
  @ToolbarContentBuilder private var homeBar: some ToolbarContent {
    if #available(iOS 26.0, *) {
      ToolbarItem(placement: .topBarLeading) { teamSwitcher }.sharedBackgroundVisibility(.hidden)
      ToolbarItem(placement: .topBarTrailing) { trailingControls }.sharedBackgroundVisibility(.hidden)
    } else {
      ToolbarItem(placement: .topBarLeading) { teamSwitcher }
      ToolbarItem(placement: .topBarTrailing) { trailingControls }
    }
  }

  private var trailingControls: some View {
    HStack(spacing: 8) {
      HStack(spacing: 0) {
        if store.recents.isEmpty {
          Button { navigation.open("/alerts") } label: { attentionGlyph("bell") }
            .accessibilityLabel(L("Alerts")).accessibilityValue(alertCount > 0 ? String(alertCount) : "")
        } else {
          Menu {
            Menu {
              ForEach(store.recents, id: \.id) { recent in
                Button(recent.title, systemImage: "number") { navigation.open("/channels/" + recent.id) }
              }
            } label: { Label(L("Recent channels"), systemImage: "clock.arrow.circlepath") }
            Button { navigation.open("/alerts") } label: {
              Label {
                Text(L("Alerts"))
              } icon: {
                if alertCount > 0 { Image(uiImage: menuAlertBadge).renderingMode(.original) }
                else { Image(systemName: "bell") }
              }
            }.accessibilityValue(alertCount > 0 ? String(alertCount) : "")
          } label: { attentionGlyph("ellipsis") }
          .accessibilityLabel(L("More actions")).accessibilityValue(alertCount > 0 ? L("Alerts") + ", " + String(alertCount) : "")
        }
        Button { action("focus", "") } label: {
          barGlyph(palette.focused ? "moon.fill" : "moon")
        }
        .accessibilityLabel(L("Focus mode"))
        .accessibilityValue(L(palette.focused ? "On" : "Off"))
      }
      .padding(.horizontal, 4)
      accountButton
    }
    .buttonStyle(.plain)
    .fixedSize()
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { trailingWidth = $0 }
  }

  private func barGlyph(_ symbol: String) -> some View {
    Image(systemName: symbol).font(.system(size: 19, weight: .medium)).foregroundStyle(palette.railInk)
      .frame(width: 40, height: 44).contentShape(Rectangle())
  }

  private var alertCount: Int { store.data?.attention["unreadCount"].count ?? 0 }

  private var alertBadge: some View {
    Text(verbatim: alertCount > 99 ? "99+" : String(alertCount))
      .font(.caption2.bold()).monospacedDigit()
      .foregroundStyle(ChatPalette.readableInk(on: palette.danger))
      .padding(.horizontal, 4).frame(minWidth: 16, minHeight: 16)
      .background(palette.danger, in: Capsule())
  }

  // A system menu row displays a title and an image. Draw the same badge as its image.
  private var menuAlertBadge: UIImage {
    let renderer = ImageRenderer(content: alertBadge)
    renderer.scale = displayScale
    return renderer.uiImage ?? UIImage()
  }

  private func attentionGlyph(_ symbol: String) -> some View {
    barGlyph(symbol).overlay(alignment: .topTrailing) {
      if alertCount > 0 { alertBadge.accessibilityHidden(true) }
    }
  }

  private var teamSwitcher: some View {
    let barWidth = width - 56
    let maximumWidth = max(44, min(barWidth / 2, barWidth - trailingWidth))
    return ChannelsToolbarTeamButton(
      name: teamName, photo: teamPhoto, maximumWidth: maximumWidth
    ) { action("team-picker", "") }
  }

  /// The account picture fills its whole round control.
  private var accountButton: some View {
    Button {
      if store.api != nil { account = true }
      else { action("wake-web", "") }
    } label: {
      ChatAvatar(name: bar.userName, photo: userPhoto, size: 44, background: palette.accent,
        foreground: palette.onAccent, border: palette.rail, presence: bar.presence, round: true)
        // A toolbar otherwise applies vibrancy separately to the fill and initials.
        .drawingGroup()
    }
    .buttonStyle(.plain)
    .accessibilityLabel(bar.userName)
    .accessibilityIdentifier("nessie.channels.account")
  }

  private func press(_ id: String, value: String, in menu: ChannelsHomeMenu) {
    if !value.isEmpty, id.hasPrefix("inbox:mail:"), value.hasPrefix("inbox:mail:") {
      store.reorderMail(source: id, target: value)
      return
    }
    switch menu.actions[id] {
    case .open(let destination): open(destination)
    case .toggle(let target): store.toggle(target)
    case .toggleInbox(let target): store.toggleInbox(target)
    case .create(let kind):
      if kind == "mail-compose" {
        navigation.open("/channels/inbox/mail/compose")
      } else if kind == "mail-connect" {
        action("present-web", "/settings/accounts")
      } else {
        action("create", kind)
      }
    case .refreshMail: Task { await store.refreshMail() }
    case .reorderMail(let source, let target): store.reorderMail(source: source, target: target)
    case .markRead(let scope): Task { await store.markRead(scope) }
    case .star(let type, let id, let room, let on): Task { await store.setStar(type: type, id: id, room: room, on: on) }
    case .web(let path):
      if store.api != nil { action("present-web", path) }
      else {
        store.pendingWebPath = path
        action("wake-web", "")
      }
    case nil: break
    }
  }

  /// A room the home already lists opens at once; only a first conversation or latest-redirect waits.
  private func open(_ destination: ChannelsHomeData.Destination) {
    guard store.api != nil else {
      store.pendingDestination = destination
      action("wake-web", "")
      return
    }
    switch destination {
    case .path(let target):
      if let immediate = store.preferredEntry(for: target) {
        navigation.open(immediate)
      } else {
        Task { navigation.open(await store.latestEntry(for: target)) }
      }
    case .person(let user):
      if let known = store.knownDirectMessage(with: user) { navigation.open(known) }
      else { Task { if let target = await store.directMessage(with: user) { navigation.open(target) } } }
    case .agent(let agentID):
      if let known = store.knownAgentRoom(for: agentID) {
        if let immediate = store.preferredEntry(for: known) { navigation.open(immediate) }
        else { Task { navigation.open(await store.latestEntry(for: known)) } }
      } else {
        Task { if let target = await store.agentRoom(for: agentID) { navigation.open(target) } }
      }
    case .assistant:
      if let known = store.knownAssistantRoom {
        if let immediate = store.preferredEntry(for: known) { navigation.open(immediate) }
        else { Task { navigation.open(await store.latestEntry(for: known)) } }
      } else {
        Task { if let target = await store.assistantRoom() { navigation.open(target) } }
      }
    }
  }
}

struct ChannelsTeamButton: View {
  let name: String
  let photo: String
  let availableWidth: CGFloat
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      ChannelsTeamLabel(name: name, photo: photo)
        .frame(width: availableWidth, alignment: .leading)
        .frame(minWidth: 44, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(L("Switch team")).accessibilityValue(name)
    .accessibilityIdentifier("nessie.channels.team")
  }
}

/// Fit the SwiftUI glyphs at the current Dynamic Type size.
struct ChannelsTeamLabel: View {
  @EnvironmentObject private var palette: ChatPalette
  let name: String
  let photo: String

  var body: some View {
    ViewThatFits(in: .horizontal) {
      if !name.isEmpty { content(label: name, chevron: true) }
      if name.count > 5 { content(label: String(name.prefix(5)) + "…", chevron: true) }
      content(label: nil, chevron: true)
      content(label: nil, chevron: false)
    }
  }

  private func content(label: String?, chevron: Bool) -> some View {
    HStack(spacing: 5) {
      ChatAvatar(name: name, photo: photo, teamMark: true, size: 30,
        background: palette.railInk.opacity(0.10), foreground: palette.railInk)
      if let label { Text(verbatim: label).font(.headline).lineLimit(1) }
      if chevron { Image(systemName: "chevron.down").font(.caption.weight(.bold)) }
    }
    .fixedSize()
    .foregroundStyle(palette.railInk)
  }
}
