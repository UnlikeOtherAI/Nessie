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
      if let kind = ChatNewItem(path: api.path) {
        ChatCreationSheet(api: api, kind: kind, action: action)
      } else if api.path == "/account-menu" {
        NativeChatPage(api: api, path: api.path, action: action)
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
    var availableAgents = agents.items
    let agent = assistant["agent"]
    if !agent.id.isEmpty && !availableAgents.contains(where: { $0.id == agent.id }) { availableAgents.append(agent) }
    return Self(me: me, channels: channels.items, agents: availableAgents, assistant: assistant,
      mentions: ChatMentions(people: people, agents: availableAgents))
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
          onChannelUpdated: onChannelUpdated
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
  case project, channel, message, ticket, clients
  var id: String { rawValue }
  var cancelAction: String { self == .message ? "back" : "close" }
  init?(path: String) {
    switch ChatPath.pathname(path) {
    case "/channels/new": self = .message
    case "/compose/channel": self = .channel
    case "/compose/project": self = .project
    case "/compose/ticket": self = .ticket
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
      } catch { problem = error.localizedDescription }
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
            TextField(L("Name"), text: $name)
              .textInputAutocapitalization(.never)
              .autocorrectionDisabled()
              .onChange(of: name) { _, next in
                let filtered = ChatChannelSlug.editing(next)
                if filtered != next { name = filtered }
              }
              .listRowBackground(palette.surface)
            Picker(L("Project"), selection: $project) {
              if !guest { Text(L("Shared Channels")).tag("") }
              ForEach(projects, id: \.id) { Text($0.label).tag($0.id) }
            }.listRowBackground(palette.surface)
          } else {
            TextField(L("Name"), text: $name).listRowBackground(palette.surface)
          }
          Picker(L("Visibility"), selection: $visibility) {
            Text(L("Public")).tag("public")
            Text(L("Protected")).tag("protected")
          }.listRowBackground(palette.surface)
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
    var agents = home.agents
    let assistant = home.assistant["agent"]
    if !assistant.id.isEmpty && !agents.contains(where: { $0.id == assistant.id }) { agents.append(assistant) }
    self.init(me: home.me, channels: home.channels, agents: agents, assistant: home.assistant,
      mentions: ChatMentions(people: home.users, agents: agents))
  }
}
