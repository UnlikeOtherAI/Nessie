import SwiftUI

typealias ChatAction = (String, String) -> Void

struct ChatWorkspace: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let action: ChatAction

  // The accepted web route is the only presented destination. UIKit supplies the
  // Back button and edge swipe; the shared ledger decides which route follows.
  private var presentation: Binding<[String]> {
    Binding(
      get: { [ChatPath.retainedKey(api.path)] },
      set: { if $0.isEmpty { action("back", "") } })
  }

  var body: some View {
    Group {
      if ChatNewItem(path: api.path) == .website {
        // Its sheet is the Documents one, so it needs no sheet of its own around it.
        DocsWebsiteCreate(api: api, action: action)
      } else if let kind = ChatNewItem(path: api.path) {
        ChatCreationSheet(api: api, kind: kind, action: action)
      } else if api.path == "/account-menu" {
        NativeChatPage(api: api, path: api.path, action: action)
      } else if api.path == "/required-apps" {
        RequiredAppsPage(api: api, action: action)
      } else if api.path == "/billing-hold" {
        BillingHoldPage(api: api, action: action)
      } else {
        GeometryReader { geometry in
          NavigationStack(path: presentation) {
            palette.list.navigationDestination(for: String.self) { path in
              if ClientsRoute(path: path) != nil {
                ClientsPage(api: api, path: path, action: action)
              } else if let route = FinanceRoute(path) {
                FinancePage(api: api, route: route, action: action)
              } else if DevRoute(path: path) != nil {
                DevPage(api: api, path: path, action: action)
              } else if ProjectsRoute(path: path) != nil {
                ProjectsPage(api: api, path: path, action: action)
              } else if FamilyRoute(path: path) != nil {
                FamilyPage(api: api, path: path, action: action)
              } else {
                NativeChatPage(api: api, path: api.path, action: action)
              }
            }
          }
          .frame(height: max(0, geometry.size.height - palette.clearance))
          .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
          .background { palette.surface.ignoresSafeArea(edges: .bottom) }
        }
      }
    }
    .environment(\.chatAPI, api)
  }
}
struct ChatDirectory {
  let me: ChatValue
  let channels, agents: [ChatValue]
  let assistant: ChatValue
  let mentions: ChatMentions

  func agent(for channel: ChatValue) -> ChatValue? {
    ConversationRules.agent(in: channel, roster: agents, assistant: assistant)
  }

  func roomLabel(for channel: ChatValue) -> String {
    if channel["systemChannelType"].text.isEmpty, !channel["slug"].text.isEmpty { return channel.label }
    return agent(for: channel)?.label ?? channel.label
  }

  func transcript(at path: String) -> (thread: String, root: String?)? {
    let parts = ChatPath.parts(path)
    guard parts.count >= 2, parts[0] == "channels", let room = channels.first(where: { $0.id == parts[1] })
    else { return nil }
    if parts.count == 2, agent(for: room) == nil, !room["defaultThreadId"].text.isEmpty {
      return (room["defaultThreadId"].text, nil)
    }
    guard parts.count >= 4, parts[2] == "threads" else { return nil }
    // Only the directory's own default thread is verified at this point.
    guard parts[3] == room["defaultThreadId"].text else { return nil }
    return (parts[3], parts.count == 6 ? parts[5] : nil)
  }

  static func read(_ api: ChatAPI) async throws -> Self {
    async let identity = api.get("/api/auth/me")
    async let rooms = api.get("/api/v1/messaging/channels")
    async let roster = api.get("/api/v1/agents?scope=all")
    async let personal = api.get("/api/v1/messaging/personal-assistant")
    async let directory = try? api.get("/api/v1/identity/users")
    let (me, channels, agents, assistant) = try await (identity, rooms, roster, personal)
    let people = await directory?.items ?? []
    try Task.checkCancellation()
    guard me["user"].id == api.userID, me["context"]["teamId"].text == api.teamID else {
      throw ChatFailure(message: L("Your team changed. Reopen Channels."))
    }
    return make(me: me, channels: channels.items, roster: agents.items, assistant: assistant, people: people)
  }

  /// The directory with its assistant's own record in the roster, and called what its team calls it in a
  /// conversation: a family says Nessie (`AgentDisplayName.inConversation`), so every author, run and mention does.
  private static func make(
    me: ChatValue, channels: [ChatValue], roster: [ChatValue], assistant: ChatValue, people: [ChatValue]
  ) -> Self {
    var available = roster
    let own = assistant["agent"]
    if !own.id.isEmpty && !available.contains(where: { $0.id == own.id }) { available.append(own) }
    let family = me["context"]["teamInterface"].text == "family"
    let agents = available.map { AgentDisplayName.inConversation($0, family: family) }
    return Self(me: me, channels: channels, agents: agents, assistant: assistant,
      mentions: ChatMentions(people: people, agents: agents, ownAssistant: family ? L("Nessie") : "Personal Assistant",
        family: family))
  }
}

/// Bound agents' conversation list opened from `/channels/:id/tools/conversations`, reusing `AgentChatHome`.
struct RoomConversationsToolView: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let channel: ChatValue
  let boundAgents: [ChatValue]
  let agents: [ChatValue]
  let mentions: ChatMentions
  let navigate: (String) -> Void
  let onChannelUpdated: (ChatValue) -> Void
  var readsExchanges = false
  @State private var selectedAgentID = ""

  private var selectedAgent: ChatValue? {
    boundAgents.first { $0.id == selectedAgentID } ?? boundAgents.first
  }

  var body: some View {
    VStack(spacing: 0) {
      if boundAgents.count > 1 {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 8) {
            ForEach(boundAgents, id: \.id) { agent in
              let active = selectedAgent?.id == agent.id
              Button {
                selectedAgentID = agent.id
              } label: {
                HStack(spacing: 6) {
                  ChatAuthorAvatar(
                    api: api, identity: .agent(agent, name: agent.label, viewerID: api.userID), size: 22)
                  Text(agent.label).font(.subheadline.weight(active ? .semibold : .regular))
                }
                .padding(.horizontal, 10).padding(.vertical, 6)
                .background(active ? palette.selection : palette.surface, in: Capsule())
              }
              .buttonStyle(.plain)
              .foregroundStyle(active ? palette.text : palette.textMuted)
            }
          }.padding(.horizontal, 12).padding(.vertical, 8)
        }
        .background(palette.controlSurface)
        Divider().overlay(palette.divider)
      }
      if let agent = selectedAgent {
        AgentChatHome(
          api: api,
          channel: channel,
          agent: agent,
          agents: agents,
          mentions: mentions,
          navigate: navigate,
          onChannelUpdated: onChannelUpdated,
          readsExchanges: readsExchanges
        )
        .id(agent.id)
      } else {
        ContentUnavailableView(
          L("No agents are bound to this channel yet."),
          systemImage: "bubble.left.and.bubble.right"
        )
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(palette.surface)
      }
    }
    .onAppear {
      if selectedAgentID.isEmpty, let first = boundAgents.first { selectedAgentID = first.id }
    }
  }
}

enum ChatChannelSlug {
  /// Typing-safe channel name filter matching `@nessie/schemas` `toChannelNameInput`.
  static func editing(_ value: String) -> String {
    let lower = value.lowercased()
    var out = ""
    var prevWasSpace = false
    for scalar in lower.unicodeScalars {
      if (scalar.value >= 97 && scalar.value <= 122) || (scalar.value >= 48 && scalar.value <= 57) || scalar == "-" {
        if prevWasSpace {
          if !out.isEmpty { out.append("-") }
          prevWasSpace = false
        }
        if scalar == "-" && out.isEmpty { continue }
        out.unicodeScalars.append(scalar)
      } else if CharacterSet.whitespacesAndNewlines.contains(scalar) {
        if !out.isEmpty { prevWasSpace = true }
      }
    }
    if prevWasSpace { out.append("-") }
    return out
  }

  /// Canonical channel slug matching `@nessie/schemas` `toChannelSlug`.
  static func normalize(_ value: String) -> String {
    let trimmed = value.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
    var collapsed = ""
    var inWhitespaceOrHyphen = false
    for scalar in trimmed.unicodeScalars {
      if (scalar.value >= 97 && scalar.value <= 122) || (scalar.value >= 48 && scalar.value <= 57) {
        if inWhitespaceOrHyphen && !collapsed.isEmpty { collapsed.append("-") }
        inWhitespaceOrHyphen = false
        collapsed.unicodeScalars.append(scalar)
      } else if scalar == "-" || CharacterSet.whitespacesAndNewlines.contains(scalar) {
        if !collapsed.isEmpty { inWhitespaceOrHyphen = true }
      }
    }
    return collapsed
  }
}

enum ChatNewItem: String, Identifiable {
  case project, channel, message, ticket, website, clients
  var id: String { rawValue }
  var cancelAction: String { self == .message ? "back" : "close" }
  init?(path: String) {
    switch ChatPath.pathname(path) {
    case "/channels/new": self = .message
    case "/compose/channel": self = .channel
    case "/compose/project": self = .project
    case "/compose/ticket": self = .ticket
    case "/compose/website": self = .website
    case "/compose/clients-contacts", "/compose/clients-list", "/compose/clients-channel", "/compose/clients-intro":
      self = .clients
    default: return nil
    }
  }
}

private struct ChatCreationSheet: View {
  let api: ChatAPI
  let kind: ChatNewItem
  let action: ChatAction
  @State private var presented = false
  @State private var destination: String?
  @State private var confirmed = false
  var body: some View {
    Color.clear.onAppear { presented = true }.sheet(
      isPresented: $presented,
      onDismiss: {
        NativeChatStatusInk.refresh?()
        if let destination {
          NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
          action("navigate", destination)
        } else if confirmed {
          action("confirm", "")
        } else {
          action(kind.cancelAction, "")
        }
      }
    ) {
      ChatCreate(
        api: api, kind: kind, cancel: { presented = false },
        confirm: {
          confirmed = true
          presented = false
        }
      ) { path in
        destination = path
        presented = false
      }
      .background(NativeChatStatusInkObserver())
    }
  }
}

struct ChatCreate: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let kind: ChatNewItem
  @State private var projects: [ChatValue] = []
  /// A guest's rooms are all in their projects, so a new one starts in the first of them.
  @State private var guest = false
  let cancel: () -> Void
  let confirm: (() -> Void)?
  let open: (String) -> Void
  @State private var name = ""
  @State private var project = ""
  @State private var visibility = "public"
  @State private var busy = false
  @State private var problem: String?
  init(
    api: ChatAPI, kind: ChatNewItem, cancel: @escaping () -> Void,
    confirm: (() -> Void)? = nil, open: @escaping (String) -> Void
  ) {
    self.api = api
    self.kind = kind
    self.cancel = cancel
    self.confirm = confirm
    self.open = open
    let initialProject = ChatPath.query(api.path, "projectId").flatMap { UUID(uuidString: $0) != nil ? $0 : nil } ?? ""
    _project = State(initialValue: initialProject)
  }
  private var title: String {
    L(kind == .project ? "New project" : "New channel")
  }
  private var trimmedChannelName: String { ChatChannelSlug.normalize(name) }
  private func create() {
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      do {
        if kind == .channel {
          let label = trimmedChannelName
          guard !label.isEmpty else { return }
          var body: [String: Any] = ["label": label, "teamId": api.teamID, "visibility": visibility]
          if project.isEmpty { body["scope"] = "standalone" } else { body["projectId"] = project }
          let c = try await api.get("/api/v1/messaging/channels", "POST", body)
          open("/channels/" + c.id)
        } else {
          let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
          guard !trimmed.isEmpty else { return }
          let p = try await api.get(
            "/api/v1/tasks/projects", "POST", ["name": trimmed, "teamId": api.teamID, "visibility": visibility])
          open("/projects/" + p.id)
        }
      } catch {
        problem =
          kind == .project
          ? L("Unable to create the project.")
          : (error as? ChatFailure)?.code == "CHANNEL_SLUG_CONFLICT"
            ? L("A channel with that name already exists.") : L("Unable to create channel.")
      }
    }
  }
  /// What the chosen visibility means for people outside the project or the channel.
  private var visibilityHelp: String {
    switch (kind == .project, visibility == "public") {
    case (true, true): L("Anyone in this team can find this project and open it.")
    case (true, false):
      L("Shown with a lock. People outside it see only its name and members; a member can add them.")
    case (false, true): L("Anyone in the team can find this channel, read it and join.")
    case (false, false): L("Shown with a lock. People outside it see only its name and can request access.")
    }
  }
  var body: some View {
    if kind == .message {
      ChatNewMessageView(api: api, cancel: cancel, open: open)
    } else if kind == .ticket {
      ChatTicketCreateView(api: api, cancel: cancel, open: open)
    } else if kind == .clients {
      NavigationStack {
        ClientsPage(api: api, path: api.path, action: { id, value in
          if id == "navigate" { open(value) }
          else if id == "confirm" { (confirm ?? cancel)() }
          else if id == "back" || id == "close" { cancel() }
        })
      }
      .environment(\.colorScheme, palette.contentScheme)
      .tint(palette.link)
      .presentationBackground { palette.groupedSurface }
    } else {
      NavigationStack {
        Form {
          if kind == .channel {
            Section {
              TextField(L("Name"), text: $name)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .onChange(of: name) { _, next in
                  let filtered = ChatChannelSlug.editing(next)
                  if filtered != next { name = filtered }
                }
                .listRowBackground(palette.surface)
            } footer: {
              Text(L("Lowercase letters, numbers and hyphens. Spaces become hyphens."))
                .foregroundStyle(palette.textMuted)
            }
            Picker(L("Project"), selection: $project) {
              if !guest { Text(L("Shared Channels")).tag("") }
              ForEach(projects, id: \.id) { Text($0.label).tag($0.id) }
            }.listRowBackground(palette.surface)
          } else {
            TextField(L("Name"), text: $name).listRowBackground(palette.surface)
          }
          Section {
            Picker(L("Visibility"), selection: $visibility) {
              Text(L("Public")).tag("public")
              Text(L("Protected")).tag("protected")
            }.listRowBackground(palette.surface)
          } footer: {
            Text(visibilityHelp).foregroundStyle(palette.textMuted)
          }
          if let problem {
            Text(problem).foregroundStyle(palette.danger).listRowBackground(palette.surface)
          }
        }
        .scrollContentBackground(.hidden)
        .background { palette.groupedSurface }
        .foregroundStyle(palette.text)
        .listRowSeparatorTint(palette.divider)
        .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(palette.surface, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(palette.contentScheme, for: .navigationBar)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(L("Cancel"), action: cancel) }
          ToolbarItem(placement: .confirmationAction) {
            Button(L("Create"), action: create)
              .disabled(
                busy
                  || (kind == .channel
                    ? trimmedChannelName.isEmpty
                    : name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
              )
          }
        }.task {
          if kind == .channel {
            do {
              async let me = api.get("/api/auth/me")
              projects = try await api.get("/api/v1/tasks/projects").items
              guest = try await me["context"]["standing"].text == "guest"
              if guest, project.isEmpty { project = projects.first?.id ?? "" }
            } catch {
              problem = error.localizedDescription
            }
          }
        }
      }
      .environment(\.colorScheme, palette.contentScheme)
      .tint(palette.link)
      .presentationBackground { palette.groupedSurface }
    }
  }
}

extension ChatDirectory {
  /// The Channels home has already read what a conversation's page starts from.
  init(home: ChannelsHomeData) {
    self = Self.make(me: home.me, channels: home.channels, roster: home.agents, assistant: home.assistant,
      people: home.users)
  }
}
