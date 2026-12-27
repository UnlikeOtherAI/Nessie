import NessieUI
import SwiftUI

/// What a conversation page is called and what its bar offers, from whatever is known so far.
/// The page uses it while it draws; the stack uses it before the page exists.
struct ChatPageIdentity {
  let path: String
  let directory: ChatDirectory?
  var highlightMessageID: String? = nil
  /// The page shows the replies of a post that asks for confirmation.
  var announcement = false

  var parts: [String] { ChatPath.parts(path) }
  /// The message a link asks the conversation to open at.
  var targetMessage: String? { ChatPath.message(path) ?? highlightMessageID }
  var researchRunID: String? {
    guard let id = ChatPath.research(path), UUID(uuidString: id) != nil else { return nil }
    return id
  }
  var isConversationsTool: Bool { parts.count == 4 && parts[2] == "tools" && parts[3] == "conversations" }
  var isBrowserTool: Bool { parts.count == 4 && parts[2] == "tools" && parts[3] == "browser" }
  var isInfoRoute: Bool {
    (parts.count >= 3 && parts[2] == "info")
      || (parts.count >= 5 && parts[2] == "threads" && parts[4] == "info")
  }
  var isAddPeopleRoute: Bool {
    isInfoRoute && parts.last == "add" && parts.dropLast().last == "members"
  }
  var initialInfoSection: String {
    if isInfoRoute && parts.contains("members") { return "people" }
    return ChatPath.infoSection(path) ?? "general"
  }
  var channel: ChatValue? { parts.count >= 2 ? directory?.channels.first { $0.id == parts[1] } : nil }
  var roomAgent: ChatValue? { channel.flatMap { directory?.agent(for: $0) } }
  var thread: String { parts.count > 3 && parts[2] == "threads" ? parts[3] : channel?["defaultThreadId"].text ?? "" }
  var root: String? { parts.count > 5 && parts[2] == "threads" && parts[4] == "replies" ? parts[5] : nil }

  var title: String {
    if let inbox = ChatPath.inboxRoute(path) {
      switch inbox {
      case .threads: return L("Threads")
      case .unread(let scope):
        switch scope {
        case .all: return L("Unread messages")
        case .project: return L("Project")
        case .direct: return L("Direct")
        case .shared: return L("Shared")
        }
      case .mailAccounts: return mailText("mail.mail")
      case .mailInbox(let account, let folder, _):
        if let folder, !folder.isEmpty, folder.uppercased() != "INBOX" { return folder }
        return account == nil ? L("All Inboxes") : L("Mail")
      case .mailThread: return L("Mail")
      case .mailCompose: return L("New email")
      }
    }
    if let clients = ClientsRoute(path: path) { return clients.defaultTitle }
    if let finance = FinanceRoute(path) { return finance.title }
    if let dev = DevRoute(path: path) { return dev.defaultTitle }
    if let projects = ProjectsRoute(path: path) { return projects.defaultTitle }
    if let family = FamilyRoute(path: path) { return family.defaultTitle }
    if parts == ["threads"] { return L("Threads") }
    if parts == ["unread-messages"] || ChatPath.channelUnread(path) != nil { return L("Unread messages") }
    if parts == ["alerts"] { return L("Alerts") }
    if isAddPeopleRoute { return L("Add people") }
    if isInfoRoute { return L("Details") }
    if isConversationsTool { return L("Conversations") }
    if isBrowserTool { return L("Browser") }
    if root != nil { return L(announcement ? "Announcement" : "Thread") }
    if parts.count == 3 {
      return L(
        parts[2] == "files"
          ? "Files" : (parts[2] == "info" ? "Details" : "Search messages"))
    }
    guard let directory, let channel else { return L("Messages") }
    return directory.roomLabel(for: channel)
  }

  /// What starring this conversation stars, as the Channels menu lists it: the person of a DM,
  /// the agent of an agent's room, otherwise the room itself.
  var starTarget: (type: String, id: String)? {
    guard let channel else { return nil }
    let person = channel["dmUserId"].text
    if channel["type"].text == "dm", !person.isEmpty, channel["systemChannelType"].text.isEmpty {
      return ("user", person)
    }
    if let agent = roomAgent, !agent.id.isEmpty, channel["type"].text == "dm" { return ("agent", agent.id) }
    return ("channel", channel.id)
  }

  func isStarred(_ target: (type: String, id: String), me: ChatValue, favorites: [ChatValue]) -> Bool {
    let starred = me["user"]["preferences"]["starred"].items
    return starred.contains { $0["type"].text == target.type && $0.id == target.id }
      || favorites.contains { $0["targetType"].text == target.type && $0["targetId"].text == target.id }
      || (target.type != "channel" && channel.map { room in starred.contains { $0.id == room.id } } == true)
  }

  var searchPath: String? { channel.map { "/channels/" + $0.id + "/search" } }

  var infoPath: String? {
    guard let channel, directory?.assistant["channel"].id != channel.id, channel["scope"].text != "clients"
    else { return nil }
    let room = "/channels/" + channel.id
    return room + (parts.count >= 4 && parts[2] == "threads" ? "/threads/" + thread : "") + "/info"
  }
}

struct ChatPageBarState: Equatable {
  var title: String
  /// What the bar offers, in the web header's order of priority; `ConversationBarLayout` fits it.
  var items: [ConversationBarItem] = []
}

/// A page hosted by the phone's navigation stack tells that stack's bar what to show,
/// and the bar tells the page what was pressed. The stack sets the bar before the push,
/// so nothing in it arrives late.
final class ChatPageBar: ObservableObject {
  @Published var state: ChatPageBarState
  var perform: (ConversationCommand) -> Void = { _ in }
  init(_ state: ChatPageBarState) { self.state = state }
}

struct NativeChatPage: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.scenePhase) private var scenePhase
  @ObservedObject var api: ChatAPI
  let path: String
  let homeOwned: Bool
  @State private var directoryRevision = 0
  @State private var loadedRevision = 0
  let action: ChatAction
  /// The stack that hosts this page draws its bar; standing alone, the page draws its own.
  let bar: ChatPageBar?
  @State private var directory: ChatDirectory?
  @State private var updatedMe: ChatValue?
  private var me: ChatValue { updatedMe ?? directory?.me ?? .null }
  private var channels: [ChatValue] { directory?.channels ?? [] }
  private var agents: [ChatValue] { directory?.agents ?? [] }
  @State private var account = false
  @State private var accountExit: (id: String, value: String)?
  @State private var presentedResearchID: String?
  @State private var pendingSheetNavigation: String?
  @State private var problem: String?
  @State private var loadedOwner: String?
  @State private var favorites: [ChatValue]
  @State private var announcement = false
  @State private var composeTarget: ChatPath.MailComposeRouteTarget?
  @StateObject private var conversation: ConversationController
  private let ownsConversation: Bool
  init(
    api: ChatAPI, path: String, action: @escaping ChatAction, bar: ChatPageBar? = nil,
    homeOwned: Bool = false, controller: ConversationController? = nil
  ) {
    self.api = api
    self.homeOwned = homeOwned
    self.ownsConversation = controller == nil
    _conversation = StateObject(wrappedValue: controller ?? ConversationController(api: api))
    self.path = path
    self.action = action
    self.bar = bar
    // What the list this page was opened from already read is enough to draw it at once.
    _directory = State(initialValue: api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation))
    _favorites = State(initialValue: ChatSeeds.shared.favorites(api.generation))
    _problem = State(initialValue: api.preparationProblem)
    _loadedOwner = State(initialValue: api.preparedDirectory != nil || api.preparationProblem != nil ? api.owner : nil)
  }
  private var identity: ChatPageIdentity {
    ChatPageIdentity(
      path: path, directory: directory, highlightMessageID: api.highlightMessageID, announcement: announcement)
  }
  private var parts: [String] { identity.parts }
  private var channel: ChatValue? { identity.channel }
  private var roomAgent: ChatValue? { identity.roomAgent }
  private var thread: String { identity.thread }
  private var root: String? { identity.root }
  private func go(_ path: String) { action("navigate", path) }
  @MainActor private func load(revalidate: Bool = false) async {
    do {
      // A page drawn from what was already known has its conversation loading its own messages.
      let fresh: ChatDirectory
      if revalidate { fresh = try await ChatDirectory.read(api) }
      else { fresh = try await api.preparePage() }
      guard !Task.isCancelled, api.isActive, api.path == path else { return }
      directory = fresh
      ChatSeeds.shared.remember(fresh, generation: api.generation)
      updatedMe = nil
      loadedOwner = api.owner
      loadedRevision = directoryRevision
      problem = nil
      if let latest = (try? await api.get("/api/v1/messaging/favorites"))?.items {
        guard !Task.isCancelled, api.isActive, api.path == path else { return }
        favorites = latest
        ChatSeeds.shared.remember(favorites: latest, generation: api.generation)
      }
    } catch where !Task.isCancelled && api.isActive && api.path == path {
      if directory == nil || (error as? ChatFailure)?.refusedDefinitively == true {
        directory = nil
        problem = error.localizedDescription
      }
    } catch {}
  }
  private var starred: [ChatValue] { me["user"]["preferences"]["starred"].items }
  private var barState: ChatPageBarState {
    identity.bar(me: me, favorites: favorites, extras: conversation.extras)
  }
  private func updateChannel(_ fresh: ChatValue) {
    guard let current = directory else { return }
    let updated = current.replacing(channel: fresh)
    directory = updated
    ChatSeeds.shared.remember(updated, generation: api.generation)
    NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
  }

  /// What the header's controls need from the page: its identity, where to go and what a change means.
  private func wireConversation() {
    conversation.bind(api, path: path)
    conversation.identity = { identity }
    conversation.refreshDirectory = { directoryRevision += 1 }
    conversation.navigate = go
    conversation.toggleStar = toggleStar
    conversation.channelChanged = updateChannel
  }
  private var hasConversation: Bool { (roomAgent != nil && parts.count == 2) || !thread.isEmpty }
  @ViewBuilder private func transcript(_ channel: ChatValue, _ directory: ChatDirectory) -> some View {
    ChatConversation(
      api: api, channel: channel, thread: thread, root: root, agents: agents,
      mentions: directory.mentions, navigate: go, targetMessage: identity.targetMessage,
      directAgentID: roomAgent?.id, conversationChanged: { [weak conversation] directoryChanged in
        conversation?.changed(directory: directoryChanged)
      }
    )
    .id(thread + "/" + (root ?? ""))
  }
  /// Favourites, as the web stars them; an older preference entry for the same item is cleared on unstar.
  private func toggleStar() {
    guard let target = identity.starTarget else { return }
    let on = !identity.isStarred(target, me: me, favorites: favorites)
    Task {
      do {
        let roomID = channel?.id ?? ""
        let inPreferences = starred.contains { ($0["type"].text == target.type && $0.id == target.id) || $0.id == roomID }
        if !on && inPreferences {
          let kept = starred.filter { !(($0["type"].text == target.type && $0.id == target.id) || $0.id == roomID) }
            .map { ["type": $0["type"].text, "id": $0.id] }
          updatedMe = try await api.get("/api/auth/me/preferences", "PATCH", ["starred": kept])
        }
        _ = try? await api.page("/api/v1/messaging/favorites/" + target.type + "/" + target.id, on ? "PUT" : "DELETE")
        favorites = (try? await api.get("/api/v1/messaging/favorites"))?.items ?? favorites
        ChatSeeds.shared.remember(favorites: favorites, generation: api.generation)
      } catch { problem = error.localizedDescription }
    }
  }
  @ViewBuilder private var content: some View {
    if let inboxRoute = ChatPath.inboxRoute(path) {
      switch inboxRoute {
      case .threads:
        NativeThreadsInboxView(api: api, navigate: go, bar: bar)
      case .unread(let scope):
        NativeUnreadTriageView(api: api, scope: scope, navigate: go, bar: bar)
      case .mailAccounts:
        NativeMailAccountsView(api: api, navigate: go)
      case .mailInbox(let account, let folder, let filter):
        NativeMailInboxView(
          api: api, account: account, folder: folder,
          filter: filter.flatMap(MailFilterTab.init(rawValue:)) ?? .all,
          usesExternalNavigation: false, bar: bar, navigate: go, openCompose: { composeTarget = $0 }
        )
      case .mailThread(let account, let threadID, let folder):
        NativeMailThreadView(
          api: api, accountRef: account, threadID: threadID, folder: folder, bar: bar, navigate: go,
          openCompose: { composeTarget = $0 }
        )
      case .mailCompose(let target):
        NativeMailInboxView(
          api: api,
          account: target.account,
          folder: target.folder,
          usesExternalNavigation: false,
          bar: bar,
          navigate: go,
          openCompose: { composeTarget = $0 }
        )
        .onAppear { composeTarget = target }
      }
    } else if let problem {
      VStack {
        Text(problem)
        Button(L("Try again")) { Task { await load(revalidate: directoryRevision > 0) } }
      }
    } else if parts == ["alerts"] {
      ChatAlertsView(api: api, action: action)
    } else if let directory, parts == ["threads"] || parts == ["unread-messages"]
      || ChatPath.channelUnread(path) != nil {
      ChatInbox(
        api: api, channels: channels, agents: agents, mentions: directory.mentions,
        unreadMessages: parts != ["threads"], channelID: ChatPath.channelFilter(path), navigate: go)
    } else if identity.isInfoRoute, let directory {
      ChannelInfoView(
        api: api,
        channelID: parts[1],
        initialChannel: channel,
        threadID: thread,
        directory: directory,
        initialSection: identity.initialInfoSection,
        startAddingPeople: identity.isAddPeopleRoute,
        navigate: go,
        onChannelUpdated: updateChannel)
    } else if identity.isBrowserTool, let directory, let channel {
      ChannelBrowserTool.of(api: api, channel: channel, directory: directory, path: path, navigate: go)
    } else if identity.isConversationsTool, let directory, let channel {
      RoomConversationsToolView(
        api: api,
        channel: channel,
        boundAgents: agents.filter { $0.servesChannel(channel.id) },
        agents: agents,
        mentions: directory.mentions,
        navigate: go,
        onChannelUpdated: updateChannel,
        readsExchanges: ConversationContext(channel: channel, directory: directory, thread: "").readsExchanges)
    } else if let channel, parts.count == 3 {
      ChannelDetails(
        api: api, channel: channel, section: parts[2], navigate: go,
        agent: channel["isGroupDm"].yes ? nil : directory?.agent(for: channel))
    } else if root != nil, let context = identity.transcriptContext, context.directAgent != nil,
      !context.thread.isEmpty, context.thread != context.channel["defaultThreadId"].text,
      context.direct(conversation.extras) == nil {
      if conversation.recordResolved {
        NessieErrorState(L("Conversation unavailable")) { Task { await conversation.load() } }
      } else {
        NessieSpinner(L("Loading…"))
      }
    } else if let directory, let context = identity.conversationContext, hasConversation {
      // The section strip and the panels it opens stand around the conversation itself.
      ConversationChrome(
        api: api, controller: conversation, context: context, path: path, action: action
      ) {
        if let agent = roomAgent, parts.count == 2, identity.targetMessage == nil {
          AgentChatHome(
            api: api, channel: context.channel, agent: agent, agents: agents,
            mentions: directory.mentions, navigate: go, onChannelUpdated: updateChannel,
            split: true, readsExchanges: context.readsExchanges,
            directoryChanged: { conversation.changed(directory: true) })
            .id(agent.id)
        } else {
          transcript(context.channel, directory)
        }
      }
    } else if let directory, let channel, !thread.isEmpty {
      transcript(channel, directory)
    } else if directory == nil {
      ProgressView()
    } else if parts.count > 1, parts[0] == "channels" {
      ChannelAccessDoor(api: api, channel: parts[1])
    } else {
      Text(L("Conversation unavailable"))
    }
  }
  var body: some View {
    Group {
      if path == "/account-menu" {
        Color.clear.onAppear { account = true }
      } else {
        VStack(spacing: 0) {
          ChatActiveVoiceCallBanner()
          if hasConversation, let channel, !identity.isInfoRoute, !identity.isBrowserTool,
            !identity.isConversationsTool, parts.count != 3 {
            ChatSupervisionNotice(
              api: api, channelID: channel.id, family: me["context"]["teamInterface"].text == "family")
            if identity.root == nil { ChatAnnouncementNote(channel: channel) }
            if let call = conversation.extras.call { ChatCallBanner(call: call) }
          }
          content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .foregroundStyle(palette.text)
          .tint(palette.link)
          .background { palette.surface.ignoresSafeArea(edges: .bottom) }
          .modifier(ConversationBarToolbar(
            enabled: bar == nil && ChatPath.inboxRoute(path) == nil, state: barState, perform: { conversation.perform($0) }))
          .onPreferenceChange(ChatAnnouncementRoot.self) { announcement = $0 }
          .modifier(ConversationPresentations(controller: conversation, api: api, identity: identity))
          .environment(\.colorScheme, palette.contentScheme)
          .accessibilityIdentifier("nessie.native.chat")
          .task(id: [api.owner, path, String(directoryRevision)]) {
            guard ChatPath.inboxRoute(path) == nil else { return }
            if loadedOwner != api.owner || directoryRevision != loadedRevision {
              await load(revalidate: directoryRevision != loadedRevision)
            }
          }
          .onAppear {
            wireConversation()
            if bar == nil { conversation.visible = true }
            conversation.active = scenePhase == .active
          }
          .onDisappear {
            if api.nativeBrowserClientID != nil { action("browser-thread", "") }
            if bar == nil { conversation.visible = false }
            if ownsConversation { conversation.dispose() }
          }
          .onChange(of: scenePhase) { _, phase in conversation.active = phase == .active }
          .task(id: [api.owner, path, channel?.id ?? "", thread, roomAgent?.id ?? ""]) {
            guard ChatPath.inboxRoute(path) == nil else { return }
            if api.nativeBrowserClientID != nil { action("browser-thread", thread) }
            wireConversation()
            await conversation.load()
          }
          .sheet(item: Binding(
            get: { composeTarget.map { MailComposeSheetToken(target: $0) } },
            set: { if $0 == nil { composeTarget = nil } }
          )) { token in
            NativeMailComposeSheet(api: api, target: token.target, navigate: { path in
              composeTarget = nil
              go(path)
            })
              .environmentObject(palette)
          }
          .onChange(of: barState, initial: true) { _, state in
            guard let bar else { return }
            bar.perform = { conversation.perform($0) }
            if bar.state != state { bar.state = state }
          }
      }
    }
    .background(NativeChatStatusInkObserver())
    .environment(\.chatAPI, api)
    .environment(\.openDeviceBrowser, { action("open-browser", "") })
    .environment(\.chatMessageSent, { action("message-sent", $0) })
    .nessieTheme(palette.conversationTheme)
    .environment(\.nessieStrings, palette.conversationStrings)
    .sheet(
      isPresented: $account,
      onDismiss: {
        NativeChatStatusInk.refresh?()
        if let exit = accountExit {
          accountExit = nil
          action(exit.id, exit.value)
        } else if path == "/account-menu" {
          action("close", "")
        }
      }
    ) {
      ChatAccountMenu(
        api: api,
        action: { id, value in
          // Finish UIKit's sheet dismissal before replacing its presenting screen.
          if id == "navigate" {
            accountExit = (id, value)
          } else {
            action(id, value)
          }
        },
        close: { account = false })
        .environment(\.colorScheme, palette.contentScheme)
        .background(NativeChatStatusInkObserver())
    }
    .tint(palette.link)
    .environment(\.researchSignOut, { action("logout", "") })
    .modifier(ChatRepositorySetup(api: api, path: path, directory: directory, channel: channel, navigate: go))
    .onChange(of: identity.researchRunID, initial: true) { _, next in
      if let next { presentedResearchID = next }
    }
    .sheet(
      isPresented: Binding(get: { presentedResearchID != nil }, set: { if !$0 { presentedResearchID = nil } }),
      onDismiss: {
        NativeChatStatusInk.refresh?()
        if let next = pendingSheetNavigation {
          pendingSheetNavigation = nil
          go(next)
        } else if identity.researchRunID != nil {
          let cleaned = strippingResearchQuery(path)
          if cleaned != path { go(cleaned) }
        }
      }
    ) {
      if let runID = presentedResearchID {
        ChatResearchBriefView(
          api: api, runID: runID,
          navigate: { pendingSheetNavigation = $0; presentedResearchID = nil },
          close: { presentedResearchID = nil }
        )
        .environment(\.colorScheme, palette.contentScheme)
        .background(NativeChatStatusInkObserver())
        .presentationBackground(palette.surface)
      }
    }
  }

  private func strippingResearchQuery(_ raw: String) -> String {
    guard var components = URLComponents(string: raw), let items = components.queryItems else {
      return ChatPath.pathname(raw)
    }
    let remaining = items.filter { $0.name != "research" }
    components.queryItems = remaining.isEmpty ? nil : remaining
    return components.string ?? ChatPath.pathname(raw)
  }
}
