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
}

struct RecentChannel: Hashable {
  let id: String
  let title: String
}

/// What the Channels home asks of the navigation stack that hosts it. The stack owns
/// every screen above the home, so the home only says which conversation to open.
final class ChannelsHomeNavigation: ObservableObject {
  /// True while the account sheet is over the home.
  @Published var covered = false
  /// True while no pushed screen or other tab stands over the home.
  @Published var isTop = true
  var open: (String) -> Void = { _ in }
}

/// The Channels tab's root: the menu. The phone's navigation stack hosts it beneath the header
/// every tab shares, and pushes every conversation opened from it.
struct ChannelsHomeView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var store: ChannelsHomeStore
  @ObservedObject var navigation: ChannelsHomeNavigation
  @State private var offline = false
  let action: (String, String) -> Void

  /// The session "+" creates under, while the home has its rows and no sheet covers them. It is empty while
  /// the page is still on its way: "+" is there all the same, and the shell keeps what is chosen in it.
  private var creationOwner: String? {
    guard store.menu != nil, !navigation.covered else { return nil }
    return store.api?.owner ?? ""
  }

  var body: some View {
    home
      .modifier(InstalledReleasePrompt(user: navigation.isTop && !navigation.covered ? store.api?.userID : nil))
      .environment(\.chatAPI, store.api)
      .background(NativeChatStatusInkObserver())
      .navigationTitle("")
      .navigationBarTitleDisplayMode(.inline)
      .tint(palette.railInk)
      .accessibilityIdentifier("nessie.channels.home")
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
      .onChange(of: creationOwner, initial: true) { _, owner in
        action("creation-available", owner == nil ? "false" : "true")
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
        LateLoadingMark().tint(palette.railInk).frame(maxWidth: .infinity, maxHeight: .infinity)
          .background(palette.list.ignoresSafeArea(edges: .bottom))
      }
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

/// The team's picture and name. A name wider than the room it has is cut at its end, and only a control too
/// narrow to say anything goes without one.
struct ChannelsTeamLabel: View {
  /// The least room in which a cut name still says something.
  private static let readable: CGFloat = 90

  @EnvironmentObject private var palette: ChatPalette
  let name: String
  let photo: String

  var body: some View {
    ViewThatFits(in: .horizontal) {
      if !name.isEmpty {
        content(label: name, chevron: true).fixedSize()
        content(label: name, chevron: true)
          .frame(minWidth: 0, idealWidth: Self.readable, maxWidth: .infinity, alignment: .leading)
      }
      content(label: nil, chevron: true).fixedSize()
      content(label: nil, chevron: false).fixedSize()
    }
  }

  private func content(label: String?, chevron: Bool) -> some View {
    HStack(spacing: 5) {
      ChatAvatar(name: name, photo: photo, teamMark: true, size: 30,
        background: palette.railInk.opacity(0.10), foreground: palette.railInk)
      if let label { Text(verbatim: label).font(.headline).lineLimit(1).truncationMode(.tail) }
      if chevron { Image(systemName: "chevron.down").font(.caption.weight(.bold)).fixedSize() }
    }
    .foregroundStyle(palette.railInk)
  }
}
