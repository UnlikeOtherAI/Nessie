import Network
import SwiftUI

/// The Channels tab's data, live: one read of everything the menu shows, refreshed
/// over the home's own event stream and whenever the app comes back.
@MainActor
final class ChannelsHomeStore: ObservableObject {
  @Published private(set) var data: ChannelsHomeData?
  @Published private(set) var menu: ChannelsHomeMenu?
  @Published private(set) var problem: String?
  @Published private(set) var recents: [RecentChannel] = []
  @Published var collapsed: Set<String> = [] {
    didSet {
      saveCollapsed()
      compose()
    }
  }
  let session: NativeSession
  /// What the menu column draws; each composition is a new revision.
  let column = MenuColumnState()
  private(set) var api: ChatAPI?
  private var pages: [String: ChatAPI] = [:]
  private var events: Task<Void, Never>?
  private var lastEventID = ""
  private var retryDelay: Duration = .seconds(1)
  private var pending: Task<Void, Never>?
  private var drafts: ChatDrafts?

  init(session: NativeSession) { self.session = session }

  private var scope: String {
    guard let identity = session.identity else { return "" }
    return [identity.userID, identity.organizationID, identity.teamID].joined(separator: ":")
  }

  /// A chat API for this session; each page keeps its own so leaving it ends its requests.
  private func makeAPI(path: String) -> ChatAPI? {
    guard let identity = session.identity else { return nil }
    let token = session.currentToken
    guard !token.isEmpty else { return nil }
    let grant = [
      "owner": UUID().uuidString, "path": path, "userId": identity.userID, "teamId": identity.teamID,
      "organizationId": identity.organizationID, "generation": "native:" + scope, "token": token,
    ]
    guard let api = ChatAPI(grant, session.endpoint.absoluteString, drafts: drafts) else { return nil }
    drafts = api.drafts
    api.authorizationFailed = { [weak self, weak api] in
      Task { @MainActor in
        guard let self, let api, let token = try? await self.session.renew() else { return }
        api.replaceToken(token)
      }
    }
    return api
  }

  func page(_ path: String) -> ChatAPI? {
    if let page = pages[path], page.isActive { return page }
    let page = makeAPI(path: path)
    pages[path] = page
    return page
  }

  func released(keeping paths: [String]) {
    for (key, page) in pages where !paths.contains(key) {
      page.retire()
      pages.removeValue(forKey: key)
    }
  }

  func start() async {
    guard session.phase == .signedIn else { return }
    if api == nil || api?.isActive != true {
      api = makeAPI(path: "/channels")
      collapsed = Set(UserDefaults.standard.stringArray(forKey: "nessie.channels.collapsed." + scope) ?? [])
      recents = readRecents()
    }
    await reload()
    listen()
  }

  /// A quiet conversation can stay open past the access token's lifetime.
  func keepSessionCurrent() async {
    while !Task.isCancelled && session.phase == .signedIn {
      let expiry = NativeSession.expiry(of: session.currentToken)
      let delay = max(1, (expiry?.timeIntervalSinceNow ?? 60) - 60)
      do {
        try await Task.sleep(for: .seconds(delay))
        let token = try await session.token()
        api?.replaceToken(token)
        for page in pages.values { page.replaceToken(token) }
      } catch {
        guard !Task.isCancelled, session.phase == .signedIn else { return }
        try? await Task.sleep(for: .seconds(30))
      }
    }
  }

  func stop() {
    events?.cancel()
    events = nil
    pending?.cancel()
    api?.retire()
    api = nil
    for page in pages.values { page.retire() }
    pages = [:]
    // Nothing from the last sign-in or team stays on screen.
    data = nil
    menu = nil
    problem = nil
    column.snapshot = nil
    lastEventID = ""
  }

  func reload() async {
    guard let api else { return }
    do {
      if let token = try? await session.token() { api.replaceToken(token) }
      let fresh = try await ChannelsHomeData.read(api)
      guard self.api === api, !Task.isCancelled else { return }
      data = fresh
      problem = nil
      compose()
    } catch is CancellationError {
    } catch {
      guard self.api === api, !Task.isCancelled else { return }
      problem = error.localizedDescription
    }
  }

  private func compose() {
    guard let data else { return }
    var next = data.menu(collapsed: collapsed)
    if data.bar.focus {
      // Focus mode mutes attention cues, as the web menu does.
      next.column = MenuColumn(id: next.column.id, label: next.column.label, entries: next.column.entries.map {
        MenuEntry(id: $0.id, kind: $0.kind, depth: $0.depth, title: $0.title, hint: $0.hint, count: $0.count,
          countLabel: $0.countLabel, unread: nil, unreadLabel: nil, badge: $0.badge, badgeLabel: $0.badgeLabel,
          icon: $0.icon, avatar: $0.avatar, glyph: $0.glyph, expanded: $0.expanded, selected: $0.selected,
          ancestor: $0.ancestor, emphasized: $0.emphasized, starred: $0.starred, accessories: $0.accessories,
          commands: $0.commands, reorder: $0.reorder, reorderGroup: $0.reorderGroup)
      })
    }
    menu = next
    column.snapshot = MenuColumnSnapshot(revision: (column.snapshot?.revision ?? 0) + 1, model: next.column)
  }

  /// Coalesce bursts of events into one read.
  func scheduleReload(after delay: Duration = .milliseconds(400)) {
    pending?.cancel()
    pending = Task { [weak self] in
      try? await Task.sleep(for: delay)
      guard !Task.isCancelled else { return }
      await self?.reload()
    }
  }

  private static let refreshing: Set<String> = [
    "message.new", "message.reply", "message.deleted", "thread.read", "directory.updated", "agent.updated",
    "agent.spawned", "alert.created", "alert.read", "channel.updated", "channel.created",
  ]

  private func listen() {
    guard events == nil else { return }
    events = Task { [weak self] in
      while !Task.isCancelled {
        guard let self, let api = self.api else { return }
        do {
          // The delay resets only once events flow, so a stream that closes at once backs off.
          try await api.channelEvents(after: lastEventID, connected: {}, receive: { [weak self] name, id, value in
            guard let self else { return }
            self.retryDelay = .seconds(1)
            if !id.isEmpty { self.lastEventID = id }
            let event = name.isEmpty ? value["type"].text : name
            if Self.refreshing.contains(event) { self.scheduleReload() }
          })
        } catch is CancellationError {
          return
        } catch {
          if let token = try? await self.session.token() { api.replaceToken(token) }
        }
        try? await Task.sleep(for: retryDelay)
        retryDelay = min(retryDelay * 2, .seconds(30))
      }
    }
  }

  func toggle(_ id: String) {
    if collapsed.contains(id) { collapsed.remove(id) } else { collapsed.insert(id) }
  }

  private func saveCollapsed() {
    guard !scope.isEmpty else { return }
    UserDefaults.standard.set(Array(collapsed), forKey: "nessie.channels.collapsed." + scope)
  }

  // History: the eight channels opened most recently on this device, newest first.
  func visited(_ path: String) {
    let parts = path.split(separator: "/").map(String.init)
    guard parts.count >= 2, parts[0] == "channels", let data else { return }
    let room = data.channels.first { $0.id == parts[1] }
    guard let room, room["type"].text != "dm" else { return }
    recents = Array(([RecentChannel(id: room.id, title: room["label"].text)] + recents.filter { $0.id != room.id })
      .prefix(8))
    UserDefaults.standard.set(recents.map { [$0.id, $0.title] }, forKey: "nessie.channels.recent." + scope)
  }

  private func readRecents() -> [RecentChannel] {
    (UserDefaults.standard.array(forKey: "nessie.channels.recent." + scope) as? [[String]] ?? []).compactMap {
      $0.count == 2 ? RecentChannel(id: $0[0], title: $0[1]) : nil
    }
  }

  func setFocus(_ enabled: Bool) async {
    guard let api else { return }
    _ = try? await api.get("/api/auth/me/preferences", "PATCH", ["focusModeEnabled": enabled])
    await reload()
  }

  /// Open a person's conversation, creating the DM the first time.
  func directMessage(with user: String) async -> String? {
    guard let api else { return nil }
    guard let room = try? await api.get("/api/dm/" + user, "POST", [:]) else { return nil }
    scheduleReload(after: .zero)
    return room.id.isEmpty ? nil : "/channels/" + room.id
  }

  func assistantRoom() async -> String? {
    guard let api else { return nil }
    let state = try? await api.get("/api/personal-assistant/bootstrap", "POST", [:])
    let room = state?["channel"]["id"].text ?? ""
    scheduleReload(after: .zero)
    return room.isEmpty ? nil : "/channels/" + room
  }
}

struct RecentChannel: Hashable {
  let id: String
  let title: String
}

/// The bar's own glass capsule, so a picture can be its round end.
private struct BarCapsule: ViewModifier {
  func body(content: Content) -> some View {
    if #available(iOS 26.0, *) {
      content.glassEffect(.regular.interactive(), in: .capsule)
    } else {
      content.background(.ultraThinMaterial, in: Capsule())
    }
  }
}

/// A screen the home pushes: a conversation path the chat page understands.
struct ChannelsRoute: Hashable {
  let path: String
}

/// The Channels tab: the team bar, the menu and every conversation opened from it,
/// all in one navigation stack with one system navigation bar.
struct ChannelsHomeView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var session: NativeSession
  @StateObject private var store: ChannelsHomeStore
  @State private var path: [ChannelsRoute] = []
  @State private var teams = false
  @State private var switching = false
  @State private var account = false
  @State private var teamProblem: String?
  @State private var width: CGFloat = 0
  @State private var offline = false
  @State private var foreground = UIApplication.shared.applicationState == .active
  let action: (String, String) -> Void

  init(session: NativeSession, action: @escaping (String, String) -> Void) {
    self.session = session
    self.action = action
    _store = StateObject(wrappedValue: ChannelsHomeStore(session: session))
  }

  private var bar: ChannelsHomeData.Bar { store.data?.bar ?? .init() }

  var body: some View {
    NavigationStack(path: $path) {
      home
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(palette.rail, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(palette.railScheme, for: .navigationBar)
        .toolbar { if session.phase == .signedIn && store.menu != nil { homeBar } }
        .navigationDestination(for: ChannelsRoute.self) { route in
          if let api = store.page(route.path) {
            let send: ChatAction = { id, value in handle(id, value) }
            NativeChatPage(api: api, path: route.path, action: send)
              .environment(\.channelSectionAction, { send("channel-section", $0) })
              .environment(\.openMessagePresenter, { send("present-message", $0) })
              .safeAreaInset(edge: .bottom, spacing: 0) { Color.clear.frame(height: palette.clearance) }
              .onAppear { store.visited(route.path) }
          }
        }
    }
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    .tint(palette.railInk)
    .accessibilityIdentifier("nessie.channels.home")
    .sheet(isPresented: $teams, onDismiss: { action("status-ink", "") }) { teamPicker.presentationDetents([.medium, .large]) }
    .sheet(isPresented: $account, onDismiss: { action("status-ink", "") }) {
      if let api = store.api {
        ChatAccountMenu(api: api, action: { id, value in
          // The menu asks for other accounts when it opens; only leaving it closes it.
          if id != "accounts" && id != "switch-account" { account = false }
          handle(id, value)
        }, close: { account = false })
      }
    }
    .task(id: session.phase) {
      switch session.phase {
      case .signedIn: break
      case .restoring: await session.restore()
      case .webLogin, .chooseAccount:
        store.stop()
        action("recover-login", session.phase == .chooseAccount ? "choose-account" : "")
      default: store.stop()
      }
    }
    .task(id: session.phase == .signedOut && foreground) {
      if session.phase == .signedOut && foreground {
        // Presentation outlives this view task when it changes phase.
        Task { await session.signInInteractively() }
      }
    }
    .task(id: session.phase == .signedIn && foreground) {
      if foreground { await store.keepSessionCurrent() }
    }
    .task(id: foreground && session.needsRestoreRetry) {
      guard foreground else { return }
      var delay = Duration.seconds(2)
      while session.needsRestoreRetry {
        do { try await Task.sleep(for: delay) } catch { return }
        await session.restore()
        delay = min(delay * 2, .seconds(30))
      }
    }
    .task(id: session.phase == .signedIn ? session.identity : nil) {
      guard session.phase == .signedIn else { return }
      store.stop()
      path = []
      await store.start()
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
        if reconnected {
          if session.needsRestoreRetry { await session.restore() }
          else if session.phase == .signedIn { store.scheduleReload(after: .zero) }
        }
      }
    }
    .onChange(of: path) { old, next in
      store.released(keeping: next.map(\.path))
      // UIKit resets the status bar ink when the stack pushes or pops.
      action("status-ink", "")
      // A conversation may have been starred or read; the home shows it on return.
      if next.count < old.count { store.scheduleReload(after: .zero) }
    }
    .onReceive(NativeHome.shared.$requestedPath) { requested in
      guard let requested, ChannelsRoute.isNative(requested) else { return }
      NativeHome.shared.requestedPath = nil
      path = [ChannelsRoute(path: requested)]
      store.scheduleReload(after: .zero)
    }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
      foreground = true
      store.scheduleReload(after: .zero)
    }
    .onReceive(NotificationCenter.default.publisher(for: UIApplication.willResignActiveNotification)) { _ in
      foreground = false
    }
    .onAppear { foreground = UIApplication.shared.applicationState == .active }
  }

  @ViewBuilder private var home: some View {
    if offline && store.menu == nil {
      ContentUnavailableView(L("Offline"), systemImage: "wifi.slash")
        .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.list)
    } else {
      sessionContent
    }
  }

  @ViewBuilder private var sessionContent: some View {
    switch session.phase {
    case .signedIn:
      if let menu = store.menu {
        MenuColumnView(state: store.column) { _, id, _ in press(id, in: menu) }
          .environment(\.menuDisclosureInline, true)
          .tint(palette.accent)
          .frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.list)
          .refreshable { await store.reload() }
      } else if let problem = store.problem {
        ContentUnavailableView {
          Label(L("Channels could not load"), systemImage: "wifi.exclamationmark")
        } description: { Text(problem) } actions: {
          Button(L("Try again")) { Task { await store.reload() } }.buttonStyle(.borderedProminent)
        }.frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.list)
      } else {
        ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.list)
      }
    case .restoring, .signedOut, .signingIn, .webLogin, .chooseAccount:
      ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.list)
    case .unavailable(let message):
      ContentUnavailableView {
        Label(L("Channels could not load"), systemImage: "wifi.exclamationmark")
      } description: { Text(message) } actions: {
        Button(L("Try again")) { Task { await session.restore() } }
        Button(L("Sign in")) { action("recover-login", "") }
      }.frame(maxWidth: .infinity, maxHeight: .infinity).background(palette.list)
    }
  }

  // Layout B, today's bar: the team switcher leads; History, ··· (Alerts), Focus and the account trail.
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
        Menu {
          if store.recents.isEmpty {
            Text(L("No recent channels"))
          } else {
            ForEach(store.recents, id: \.id) { recent in
              Button(recent.title, systemImage: "number") { path = [ChannelsRoute(path: "/channels/" + recent.id)] }
            }
          }
        } label: {
          barGlyph("clock.arrow.circlepath")
        }
        .accessibilityLabel(L("Recent channels"))
        Menu {
          let alerts = store.data?.attention["unreadCount"].count ?? 0
          Button(alerts > 0 ? L("Alerts") + " (" + String(alerts) + ")" : L("Alerts"), systemImage: "bell") {
            action("present-web", "/alerts")
          }
        } label: {
          barGlyph("ellipsis")
        }
        .accessibilityLabel(L("More actions"))
        Button { Task { await store.setFocus(!bar.focus) } } label: {
          barGlyph(bar.focus ? "moon.fill" : "moon")
        }
        .accessibilityLabel(L("Focus mode"))
        .accessibilityValue(L(bar.focus ? "On" : "Off"))
      }
      .padding(.horizontal, 4)
      .modifier(BarCapsule())
      accountButton
    }
    .buttonStyle(.plain)
    .fixedSize()
  }

  private func barGlyph(_ symbol: String) -> some View {
    Image(systemName: symbol).font(.system(size: 19, weight: .medium)).foregroundStyle(palette.railInk)
      .frame(width: 40, height: 44).contentShape(Rectangle())
  }

  /// The team's picture is the round end of the pill: a full circle as tall as the bar control.
  private var teamSwitcher: some View {
    Button { teams = true } label: {
      HStack(spacing: 10) {
        ChatAvatar(name: bar.teamName, photo: bar.teamPhoto, size: 44, background: palette.accent,
          foreground: palette.onAccent, round: true)
        // Reserve space for the trailing actions, avatar and system margins.
        if width > 352 {
          Text(bar.teamName).font(.headline).lineLimit(1).foregroundStyle(palette.railInk)
            .frame(maxWidth: min(140, width - 328), alignment: .leading)
        }
        Image(systemName: "chevron.down").font(.caption.weight(.bold)).foregroundStyle(palette.railInk.opacity(0.62))
      }
      .padding(.trailing, 14)
      .fixedSize(horizontal: true, vertical: false)
      .frame(height: 44)
      .modifier(BarCapsule())
      .contentShape(Capsule())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(L("Switch team"))
    .accessibilityValue(bar.teamName)
    .accessibilityIdentifier("nessie.channels.team")
  }

  /// The account picture fills its whole round control.
  private var accountButton: some View {
    Button { account = true } label: {
      ChatAvatar(name: bar.userName, photo: bar.userPhoto, size: 44, background: palette.accent,
        foreground: palette.onAccent, border: palette.rail, presence: bar.presence, round: true)
    }
    .buttonStyle(.plain)
    .accessibilityLabel(bar.userName)
    .accessibilityIdentifier("nessie.channels.account")
  }

  private var teamPicker: some View {
    NavigationStack {
      List {
        ForEach(store.data?.teams ?? [], id: \.self) { team in
          let active = team["active"].yes || team["teamId"].text == session.identity?.teamID
          Button {
            guard !active else { teams = false; return }
            switching = true
            teamProblem = nil
            Task {
              teamProblem = await session.switchTeam(
                organizationID: team["organizationId"].text, teamID: team["teamId"].text)
              switching = false
              if teamProblem == nil { teams = false }
            }
          } label: {
            HStack(spacing: 12) {
              ChatAvatar(name: team["name"].text, photo: team["avatarImageUrl"].text, size: 32,
                background: palette.accent, foreground: palette.onAccent)
              VStack(alignment: .leading, spacing: 2) {
                Text(team["name"].text).foregroundStyle(.primary)
                Text(team["organizationName"].text).font(.caption).foregroundStyle(.secondary)
              }
              Spacer()
              if active { Image(systemName: "checkmark").foregroundStyle(.tint) }
            }
          }.disabled(switching)
        }
      }
      .overlay { if switching { ProgressView() } }
      .safeAreaInset(edge: .bottom) {
        if let teamProblem {
          Text(teamProblem).font(.footnote).foregroundStyle(.red).padding()
        }
      }
      .navigationTitle(L("Switch team")).navigationBarTitleDisplayMode(.inline)
    }
  }

  private func press(_ id: String, in menu: ChannelsHomeMenu) {
    switch menu.actions[id] {
    case .open(let destination): open(destination)
    case .toggle(let target): store.toggle(target)
    case .create(let kind): action("create", kind)
    case nil: break
    }
  }

  private func open(_ destination: ChannelsHomeData.Destination) {
    switch destination {
    case .path(let target):
      path = [ChannelsRoute(path: target)]
    case .person(let user):
      Task { if let target = await store.directMessage(with: user) { path = [ChannelsRoute(path: target)] } }
    case .assistant:
      Task { if let target = await store.assistantRoom() { path = [ChannelsRoute(path: target)] } }
    }
  }

  /// What a conversation asks of its host. Anything not native yet opens in the web tab.
  private func handle(_ id: String, _ value: String) {
    switch id {
    case "navigate":
      guard value.hasPrefix("/") else { return }
      if ChannelsRoute.isNative(value) {
        if let last = path.last, value.hasPrefix(last.path + "/") { path.append(ChannelsRoute(path: value)) }
        else { path = [ChannelsRoute(path: value)] }
      } else {
        action("present-web", value)
      }
    case "back", "close":
      if !path.isEmpty { path.removeLast() }
    case "renew":
      Task { _ = try? await session.renew() }
    case "logout":
      store.stop()
      Task { await session.signOut() }
    case "present-web":
      action(id, value.isEmpty ? (path.last?.path ?? "/channels") : value)
    case "present-message":
      // channel/thread/root/message: open that conversation natively.
      let parts = value.split(separator: "/").map(String.init)
      guard parts.count == 4, parts.allSatisfy({ UUID(uuidString: $0) != nil }) else { return }
      let room = "/channels/" + parts[0] + "/threads/" + parts[1]
      path.append(ChannelsRoute(path: parts[2] == parts[3] ? room : room + "/replies/" + parts[2]))
    case "accounts", "switch-account":
      // One account per device in the native session; adding another is a web flow for now.
      break
    default:
      // Sections, sheets and anything else that is still a web screen.
      action(id, value)
    }
  }
}

extension ChannelsRoute {
  /// The paths the native chat page draws (`ChatWorkspace.swift`).
  static func isNative(_ path: String) -> Bool {
    if ["/threads", "/unread-messages"].contains(path) { return true }
    let parts = path.split(separator: "/")
    guard parts.count >= 2, parts[0] == "channels", UUID(uuidString: String(parts[1])) != nil else { return false }
    return parts.count == 2 || (parts.count >= 4 && parts[2] == "threads") || (parts.count == 3 && parts[2] == "info")
  }
}
