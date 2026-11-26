import SwiftUI

typealias ChatAction = (String, String) -> Void

enum ChatDestination {
  // The native router accepts precisely the channel views it owns. Settings,
  // tools and installation flows are handed to the existing application shell.
  static func owns(_ path: String) -> Bool {
    if ["/channels", "/threads", "/unread-messages"].contains(path) { return true }
    let parts = path.split(separator: "/")
    guard parts.count >= 2, parts[0] == "channels", UUID(uuidString: String(parts[1])) != nil else {
      return false
    }
    if parts.count == 2 { return true }
    if parts.count == 3 { return ["files", "info", "search"].contains(String(parts[2])) }
    guard parts.count >= 4, parts[2] == "threads", UUID(uuidString: String(parts[3])) != nil else {
      return false
    }
    return parts.count == 4
      || (parts.count == 6 && parts[4] == "replies" && UUID(uuidString: String(parts[5])) != nil)
  }
  static func ancestry(_ path: String) -> [String] {
    let p = path.split(separator: "/")
    if path == "/channels" { return [] }
    if p.count == 3 { return ["/" + p.prefix(2).joined(separator: "/"), path] }
    if p.count == 6 { return ["/" + p.prefix(4).joined(separator: "/"), path] }
    return [path]
  }
}
struct ChatWorkspace: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let action: ChatAction
  @State private var stack: [String]
  init(api: ChatAPI, action: @escaping ChatAction) {
    self.api = api
    self.action = action
    _stack = State(initialValue: ChatDestination.ancestry(api.path))
  }
  private func navigate(_ path: String) {
    if path == "/channels" {
      stack.removeAll()
    } else if ChatDestination.owns(path) {
      if stack.last != path {
        stack.append(path)
        if path.hasPrefix("/channels/"),
          let id = path.split(separator: "/").dropFirst().first.map(String.init)
        {
          api.recent = Array(([id] + api.recent.filter { $0 != id }).prefix(15))
        }
      }
    } else {
      action("navigate", path)
    }
  }
  private func screen(_ path: String) -> some View {
    NativeChatPage(
      api: api, path: path,
      action: { id, value in
        if id == "navigate" { navigate(value) } else { action(id, value) }
      })
  }
  var body: some View {
    if api.path == "/account-menu" {
      screen(api.path)
    } else {
      GeometryReader { geometry in
        NavigationStack(path: $stack) {
          screen("/channels").navigationDestination(for: String.self) { path in screen(path) }
        }
        .frame(height: max(0, geometry.size.height - palette.clearance))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(
          (stack.isEmpty ? palette.list : Color(uiColor: .systemBackground)).ignoresSafeArea(
            edges: .bottom)
        )
        .onReceive(NotificationCenter.default.publisher(for: .chatChannelsSelected)) { _ in
          stack.removeAll()
        }
      }
    }
  }
}
private struct NativeChatPage: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let path: String
  let action: ChatAction
  @State private var me: ChatValue = .null
  @State private var channels: [ChatValue] = []
  @State private var unreadThreads = 0
  @State private var projects: [ChatValue] = []
  @State private var agents: [ChatValue] = []
  @State private var assistant: ChatValue = .null
  @State private var account = false
  @State private var accountDestination: String?
  @State private var creation: ChatNewItem?
  @State private var showCreateMenu = false
  @State private var loaded = false
  @State private var problem: String?
  @State private var collapsed: Set<String> = []
  private var parts: [String] { path.split(separator: "/").map(String.init) }
  private var channel: ChatValue? { parts.count >= 2 ? channels.first { $0.id == parts[1] } : nil }
  private var roomAgent: ChatValue? {
    guard let channel else { return nil }
    if assistant["channel"].id == channel.id { return assistant["agent"] }
    return agents.first { $0["dmChannelId"].text == channel.id }
  }
  private var menu: Bool { path == "/channels" }
  private var thread: String { parts.count > 3 ? parts[3] : channel?["defaultThreadId"].text ?? "" }
  private var root: String? { parts.count > 5 ? parts[5] : nil }
  private func go(_ path: String) { action("navigate", path) }
  private var title: String {
    if menu { return api.teams.first { $0.id == api.teamID }?.label ?? L("Channels") }
    if path == "/threads" { return L("Threads") }
    if path == "/unread-messages" { return L("Unread messages") }
    if root != nil { return L("Thread") }
    if parts.count == 3 {
      return L(
        parts[2] == "files"
          ? "Files" : (parts[2] == "info" ? "Channel information" : "Search messages"))
    }
    return roomAgent?.label ?? channel?.label ?? L("Messages")
  }
  @MainActor private func load() async {
    do {
      async let identity = api.get("/api/auth/me")
      async let rooms = api.get("/api/channels")
      async let groups = api.get("/api/projects/directory")
      async let roster = api.get("/api/agents")
      async let personal = api.get("/api/personal-assistant")
      let results = try await (identity, rooms, groups, roster, personal)
      guard results.0["user"].id == api.userID, results.0["context"]["teamId"].text == api.teamID
      else {
        throw ChatFailure(message: L("Your team changed. Reopen Channels."))
      }
      me = results.0
      channels = results.1.items
      projects = results.2.items
      agents = results.3.items
      assistant = results.4
      let personalAgent = assistant["agent"]
      if !personalAgent.id.isEmpty && !agents.contains(where: { $0.id == personalAgent.id }) {
        agents.append(personalAgent)
      }
      loaded = true
      problem = nil
      if menu, let activity = try? await api.get("/api/threads/activity?limit=1") {
        unreadThreads = activity["unreadTotal"].count
      }
    } catch  where !Task.isCancelled { problem = error.localizedDescription } catch {}
  }
  private var starred: [ChatValue] { me["user"]["preferences"]["starred"].items }
  private func isStarred(_ id: String) -> Bool { starred.contains { $0.id == id } }
  private func star(_ id: String, type: String) {
    Task {
      var values = starred.map { ["type": $0["type"].text, "id": $0.id] }
      if isStarred(id) {
        values.removeAll { $0["id"] == id }
      } else {
        values.append(["id": id, "type": type])
      }
      do { me = try await api.get("/api/auth/me/preferences", "PATCH", ["starred": values]) } catch
      { problem = error.localizedDescription }
    }
  }
  private func toggle(_ id: String) {
    if collapsed.contains(id) { collapsed.remove(id) } else { collapsed.insert(id) }
  }
  @ViewBuilder private func group<Rows: View>(
    _ title: String, _ symbol: String, create kind: ChatNewItem? = nil, @ViewBuilder rows: () -> Rows
  ) -> some View {
    Section {
      if !collapsed.contains(title) {
        rows().listRowInsets(EdgeInsets(top: 1, leading: 30, bottom: 1, trailing: 16))
      }
    } header: {
      HStack(spacing: 4) {
        Button {
          toggle(title)
        } label: {
          HStack(spacing: 10) {
            Image(systemName: symbol).frame(width: 24)
            Text(title).textCase(.uppercase).font(.subheadline.weight(.semibold))
            Spacer()
            disclosureChevron(collapsed.contains(title))
          }.contentShape(Rectangle())
        }
        if let kind {
          Button {
            creation = kind
          } label: {
            Image(systemName: "plus").frame(width: 44, height: 44)
          }
          .accessibilityLabel(
            L(kind == .project ? "New project" : (kind == .channel ? "New channel" : "New message"))
          )
        }
      }.buttonStyle(.plain).foregroundStyle(palette.ink).textCase(nil)
        .listRowInsets(EdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 8))
        .background(palette.list)
    }.listRowBackground(palette.list).listRowSeparator(.hidden).listSectionSeparatorTint(
        palette.muted.opacity(0.25))
  }

  private func disclosureChevron(_ collapsed: Bool) -> some View {
    Image(systemName: collapsed ? "chevron.forward" : "chevron.down")
      .font(.caption.weight(.semibold)).foregroundStyle(palette.ink)
      .accessibilityHidden(true)
  }

  @ViewBuilder private func unreadBadge(_ count: Int) -> some View {
    if count > 0 {
      Text(count > 99 ? "99+" : String(count)).font(.caption2.bold()).monospacedDigit()
        .foregroundStyle(palette.onAccent).padding(.horizontal, 5).frame(
          minWidth: 18, minHeight: 18
        )
        .background(palette.accent, in: Capsule())
    }
  }
  private func roomRow(_ room: ChatValue, _ name: String? = nil) -> some View {
    Button {
      go("/channels/" + room.id)
    } label: {
      HStack(spacing: 10) {
        if room["type"].text == "dm" {
          let agent = agents.first { $0["dmChannelId"].text == room.id }
          ChatAvatar(
            name: name ?? room.label, photo: agent?["avatarUrl"].text ?? "",
            glyph: room.id == assistant["channel"].id ? "⚡" : (agent?["avatarEmoji"].text ?? ""),
            size: 25,
            background: room.id == assistant["channel"].id ? .yellow.opacity(0.8) : palette.accent)
        } else {
          Image(systemName: "number").frame(width: 25).foregroundStyle(palette.muted)
        }
        Text(name ?? room.label).fontWeight(room["unreadCount"].count > 0 ? .semibold : .regular)
        Spacer()
        unreadBadge(room["unreadCount"].count)
      }
    }.foregroundStyle(palette.ink).contextMenu {
      Button(L(isStarred(room.id) ? "Remove from Starred" : "Add to Starred")) {
        star(room.id, type: "channel")
      }
    }
  }
  private var header: some View {
    HStack(spacing: 0) {
      Menu {
        ForEach(api.teams, id: \.id) { team in
          Button {
            if team.id != api.teamID { action("switch-team", team.id) }
          } label: {
            if team.id == api.teamID {
              Label(team.label, systemImage: "checkmark")
            } else {
              Text(team.label)
            }
          }
        }
      } label: {
        HStack(spacing: 7) {
          ChatAvatar(
            name: title, photo: palette.values["teamPhoto"] ?? "", size: 28,
            background: palette.accent)
          Text(title).font(.headline).lineLimit(1)
          Image(systemName: "chevron.down").font(.caption.weight(.bold))
        }.frame(minHeight: 44)
      }.accessibilityLabel(L("Switch team")).accessibilityValue(title)
      Spacer(minLength: 2)
      Menu {
        if api.recent.isEmpty { Text(L("No recent channels")) }
        ForEach(api.recent, id: \.self) { id in
          if let room = channels.first(where: { $0.id == id }) {
            Button(room.label) { go("/channels/" + id) }
          }
        }
      } label: {
        Image(systemName: "clock.arrow.circlepath").frame(width: 44, height: 44)
      }.accessibilityLabel(L("Recent channels"))
      Menu {
        Button(L("Search")) { go("/search") }
        Button(L("Help and feedback")) { go("/feedback") }
      } label: {
        Image(systemName: "ellipsis.circle").frame(width: 44, height: 44)
      }.accessibilityLabel(L("More actions"))
      Button {
        action("focus", "")
      } label: {
        Image(systemName: palette.values["focus"] == "true" ? "moon.fill" : "moon")
          .frame(width: 44, height: 44)
      }
      .accessibilityLabel(L("Focus mode"))
      Button {
        account = true
      } label: {
        ChatAvatar(
          name: me["user"].label, photo: palette.values["userPhoto"] ?? "", size: 30,
          background: palette.accent,
          presence: palette.values["presence"]
        ).frame(width: 44, height: 44)
      }.accessibilityLabel(L("Account menu"))
    }.buttonStyle(.plain).font(.body.weight(.medium)).foregroundStyle(palette.railInk)
      .padding(.leading, 12).padding(.trailing, 5).padding(.vertical, 6).background(palette.rail)
  }
  private var directory: some View {
    VStack(spacing: 0) {
      header
      List {
        Section {
          Button {
            go("/threads")
          } label: {
            HStack {
              Label(L("Threads"), systemImage: "bubble.left.and.bubble.right").fontWeight(
                unreadThreads > 0 ? .semibold : .regular)
              Spacer()
              unreadBadge(unreadThreads)
            }
          }
          Button {
            go("/unread-messages")
          } label: {
            let count = channels.reduce(0) { $0 + $1["unreadCount"].count }
            HStack {
              Label(L("Unread messages"), systemImage: "tray").fontWeight(
                count > 0 ? .semibold : .regular)
              Spacer()
              unreadBadge(count)
            }
          }
        }.listRowInsets(EdgeInsets(top: 1, leading: 16, bottom: 1, trailing: 16))
          .listRowBackground(palette.list).listRowSeparator(.hidden)
        if !starred.isEmpty {
          group(L("Starred"), "star") {
            ForEach(starred, id: \.self) { item in
              if let room = channels.first(where: { $0.id == item.id }) {
                roomRow(room)
              } else if let agent = agents.first(where: { $0.id == item.id }),
                let room = channels.first(where: { $0.id == agent["dmChannelId"].text })
              {
                roomRow(room, agent.label)
              } else if let project = projects.first(where: { $0.id == item.id }) {
                Button(project.label) { go("/projects/" + project.id) }
              }
            }
          }
        }
        group(L("Projects"), "folder", create: .project) {
          ForEach(projects.filter { !isStarred($0.id) }, id: \.id) { project in
            let isCollapsed = collapsed.contains(project.id)
            Button {
              toggle(project.id)
            } label: {
              HStack(spacing: 10) {
                Image(systemName: "folder").frame(width: 25)
                Text(project.label)
                Spacer()
                disclosureChevron(isCollapsed)
              }.frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityValue(L(isCollapsed ? "Collapsed" : "Expanded"))
            .contextMenu { Button(L("Open project")) { go("/projects/" + project.id) } }
            if !isCollapsed {
              ForEach(
                channels.filter {
                  $0["projectId"].text == project.id && $0["scope"].text == "project"
                    && $0["type"].text == "standard" && !isStarred($0.id)
                }, id: \.id
              ) { room in roomRow(room).padding(.leading, 14) }
            }
          }
        }
        group(L("Shared Channels"), "number", create: .channel) {
          ForEach(
            channels.filter {
              $0["scope"].text == "standalone" && $0["type"].text == "standard" && !isStarred($0.id)
            }, id: \.id
          ) { room in roomRow(room) }
        }
        group(L("Direct Messages"), "person.2", create: .message) {
          let personal = assistant["channel"]
          if !personal.id.isEmpty && !isStarred(personal.id) && !isStarred(assistant["agent"].id) {
            roomRow(personal, L("Personal Assistant"))
          }
          Button {
            Task {
              do {
                let room = try await api.get(
                  "/api/channels/conversations", "POST", ["userIds": [api.userID], "agentIds": []])
                go("/channels/" + room.id)
              } catch { problem = error.localizedDescription }
            }
          } label: {
            HStack(spacing: 10) {
              ChatAvatar(
                name: me["user"].label, photo: palette.values["userPhoto"] ?? "", size: 25,
                background: palette.accent)
              Text(me["user"].label + " " + L("(you)"))
            }
          }
          ForEach(
            channels.filter {
              $0["type"].text == "dm" && $0.id != personal.id && $0["dmUserId"].text != api.userID
                && !isStarred($0.id) && !$0["lastMessageAt"].text.isEmpty
            }, id: \.id
          ) { room in
            let agent = agents.first { $0["dmChannelId"].text == room.id }
            roomRow(room, room["dmUserId"].text == api.userID ? me["user"].label : agent?.label)
          }
        }
      }.listStyle(.plain).scrollContentBackground(.hidden)
        .environment(\.defaultMinListRowHeight, 44).foregroundStyle(palette.ink).tint(palette.ink)
        .background(palette.list).refreshable { await load() }
        .overlay(alignment: .bottomTrailing) {
          Button {
            showCreateMenu = true
          } label: {
            Image(systemName: "plus").font(.title2.weight(.medium)).frame(width: 52, height: 52)
              .foregroundStyle(palette.onAccent).background(palette.accent, in: Circle()).shadow(
                color: .black.opacity(0.18), radius: 4, y: 2)
          }.accessibilityLabel(L("Create")).padding()
        }
    }
    .background(palette.list).toolbar(.hidden, for: .navigationBar)
    .confirmationDialog(L("Create"), isPresented: $showCreateMenu) {
      Button(L("Project")) { creation = .project }
      Button(L("Channel")) { creation = .channel }
      Button(L("Agent")) { go("/admin/agents/new") }
      Button(L("Message")) { creation = .message }
    }
    .sheet(item: $creation) { item in
      ChatCreate(api: api, kind: item, agents: agents, projects: projects) { path in
        creation = nil
        go(path)
      }
    }
  }
  var body: some View {
    Group {
      if path == "/account-menu" {
        Color.clear.onAppear { account = true }
      } else {
        Group {
          Group {
            if let problem {
              VStack {
                Text(problem)
                Button(L("Try again")) { Task { await load() } }
              }
            } else if !loaded {
              ProgressView()
            } else if menu {
              directory
            } else if path == "/threads" || path == "/unread-messages" {
              ChatInbox(
                api: api, channels: channels, agents: agents,
                unreadMessages: path == "/unread-messages", navigate: go)
            } else if let channel, parts.count == 3 {
              ChannelDetails(api: api, channel: channel, section: parts[2], navigate: go)
            } else if let channel, let agent = roomAgent, parts.count == 2 {
              AgentChatHome(api: api, channel: channel, agent: agent, navigate: go)
            } else if let channel, !thread.isEmpty {
              ChatConversation(
                api: api, channel: channel, thread: thread, root: root, agents: agents, navigate: go
              )
            } else {
              Text(L("Conversation unavailable"))
            }
          }
          .navigationTitle(menu ? "" : title).navigationBarTitleDisplayMode(.inline)
          .toolbarBackground(palette.rail, for: .navigationBar)
          .toolbarBackground(.visible, for: .navigationBar)
          .toolbarColorScheme(palette.railScheme, for: .navigationBar)
          .toolbar {
            ToolbarItem(placement: .navigationBarTrailing) {
              if !menu, let channel {
                Menu {
                  Button(L(isStarred(channel.id) ? "Remove from Starred" : "Add to Starred")) {
                    star(channel.id, type: "channel")
                  }
                  Button(L("Search messages")) { go("/channels/" + channel.id + "/search") }
                  Button(L("Channel information")) { go("/channels/" + channel.id + "/info") }
                } label: {
                  Image(systemName: "ellipsis.circle")
                }
              }
            }
          }
        }
        .accessibilityIdentifier("nessie.native.chat")
        .task { await load() }
      }
    }
    .sheet(isPresented: $account, onDismiss: {
      if let destination = accountDestination {
        accountDestination = nil
        action("navigate", destination)
      } else if path == "/account-menu" {
        action("close", "")
      }
    }) {
      ChatAccountMenu(
        api: api,
        action: { id, value in
          // Finish UIKit's sheet dismissal before replacing its presenting screen.
          if id == "navigate" { accountDestination = value } else { action(id, value) }
        },
        close: { account = false })
    }
  }
}

struct ChatInbox: View {
  let api: ChatAPI
  let channels: [ChatValue]
  let agents: [ChatValue]
  let unreadMessages: Bool
  let navigate: (String) -> Void
  @State private var items: [ChatValue] = []
  @State private var unread = false
  @State private var problem: String?
  @State private var cursor: String?
  @State private var loaded = false
  @MainActor private func load(_ append: Bool = false) async {
    do {
      var p =
        unreadMessages
        ? "/api/channels/unread" : "/api/threads/activity" + (unread ? "?unread=true" : "")
      if append, let cursor {
        p +=
          (p.contains("?") ? "&cursor=" : "?cursor=") + cursor.addingPercentEncoding(
            withAllowedCharacters: .alphanumerics)!
      }
      let result = try await api.get(p)
      try Task.checkCancellation()
      items = (append ? items : []) + result["items"].items
      cursor = result["hasMore"].yes ? result["nextCursor"].text : nil
      problem = nil
      loaded = true
    } catch  where !Task.isCancelled { problem = error.localizedDescription } catch {}
  }
  var body: some View {
    List {
      if !unreadMessages { Toggle(L("Only unread replies"), isOn: $unread) }
      if let problem {
        Button(problem + " · " + L("Try again")) { Task { await load() } }
      } else if loaded && items.isEmpty {
        Text(L(unreadMessages ? "No unread messages" : "No thread activity yet")).foregroundStyle(
          .secondary)
      }
      ForEach(items, id: \.self) { item in
        if unreadMessages {
          Button {
            navigate(item["href"].text)
          } label: {
            VStack(alignment: .leading) {
              Text(item["channelLabel"].text).font(.headline)
              Text(item["latestMessage"]["content"].text).lineLimit(3)
            }
          }
        } else {
          let path =
            "/channels/" + item["channelId"].text + "/threads/" + item["threadId"].text
            + "/replies/" + item["rootMessageId"].text
          VStack(alignment: .leading, spacing: 8) {
            Button {
              navigate(path)
            } label: {
              Text("#" + item["channelLabel"].text).font(.headline)
            }

            HStack {
              Button(repliesLabel(item["replyCount"].count)) { navigate(path) }
              Spacer()
              if item["unread"].yes {
                Button(L("Mark read")) {
                  Task {
                    do {
                      try await api.get(
                        "/api/threads/" + item["threadId"].text + "/read", "POST",
                        ["rootMessageId": item["rootMessageId"].text])
                      await load()
                    } catch { problem = error.localizedDescription }
                  }
                }
              }
            }.font(.footnote)
            if let channel = channels.first(where: { $0.id == item["channelId"].text }) {
              ChatConversation(
                api: api, channel: channel, thread: item["threadId"].text,
                root: item["rootMessageId"].text,
                agents: agents, navigate: navigate, inline: true)
            } else {
              Text(item["root"]["content"].text)
            }
          }.buttonStyle(.borderless)
        }
      }
      if cursor != nil { Button(L("Load more")) { Task { await load(true) } } }
    }.task(id: unread) { await load() }.refreshable { await load() }
  }
}

struct AgentChatHome: View {
  let api: ChatAPI
  let channel: ChatValue
  let agent: ChatValue
  let navigate: (String) -> Void
  @State private var rows: [ChatValue] = []
  @State private var error: String?
  @State private var draft = ""
  @State private var busy = false
  @State private var attempt = UUID()
  private func open(_ id: String) { navigate("/channels/" + channel.id + "/threads/" + id) }
  var body: some View {
    List {
      Section(L("Conversations")) {
        ForEach(rows, id: \.id) { row in Button(row.label) { open(row.id) } }
      }
      if let error { Text(error).foregroundStyle(.red) }
    }.safeAreaInset(edge: .bottom) {
      HStack {
        TextField(L("Start a conversation"), text: $draft, axis: .vertical).textFieldStyle(
          .roundedBorder)
        Button {
          Task {
            busy = true
            defer { busy = false }
            do {
              let r = try await api.get(
                "/api/agents/" + agent.id + "/conversations", "POST",
                ["channelId": channel.id, "message": draft, "clientMessageId": attempt.uuidString])
              open(r["conversation"].id)
            } catch { self.error = error.localizedDescription }
          }
        } label: {
          Image(systemName: "arrow.up.circle.fill").font(.title)
        }.disabled(busy || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
          .accessibilityLabel(L("Send message"))
      }.padding(.horizontal).padding(.vertical, 8).background(.bar)
    }.task {
      do {
        rows = try await api.get(
          "/api/agents/" + agent.id + "/conversations?channelId=" + channel.id
        ).items
      } catch { self.error = error.localizedDescription }
    }
    .onChange(of: draft) { _ in attempt = UUID() }
  }
}
enum ChatNewItem: String, Identifiable {
  case project, channel, message
  var id: String { rawValue }
}
struct ChatCreate: View {
  let api: ChatAPI
  let kind: ChatNewItem
  let agents: [ChatValue]
  let projects: [ChatValue]
  let open: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var people: [ChatValue] = []
  @State private var selectedPeople: Set<String> = []
  @State private var selectedAgents: Set<String> = []
  @State private var name = ""
  @State private var query = ""
  @State private var project = ""
  @State private var visibility = "public"
  @State private var busy = false
  @State private var problem: String?
  private var title: String {
    L(kind == .message ? "New message" : (kind == .project ? "New project" : "New channel"))
  }
  private func choose(_ row: ChatValue, _ set: Binding<Set<String>>) -> some View {
    Button {
      if set.wrappedValue.contains(row.id) {
        set.wrappedValue.remove(row.id)
      } else {
        set.wrappedValue.insert(row.id)
      }
    } label: {
      HStack {
        Text(row.label)
        Spacer()
        if set.wrappedValue.contains(row.id) { Image(systemName: "checkmark") }
      }
    }
  }
  private func create() {
    busy = true
    Task {
      defer { busy = false }
      do {
        if kind == .message {
          let c = try await api.get(
            "/api/channels/conversations", "POST",
            ["agentIds": Array(selectedAgents), "userIds": Array(selectedPeople)])
          open("/channels/" + c.id)
        } else if kind == .channel {
          var body = ["label": name, "teamId": api.teamID, "visibility": visibility]
          if project.isEmpty { body["scope"] = "standalone" } else { body["projectId"] = project }
          let c = try await api.get("/api/channels", "POST", body)
          open("/channels/" + c.id)
        } else {
          let p = try await api.get(
            "/api/projects", "POST", ["name": name, "teamId": api.teamID, "visibility": visibility])
          open("/projects/" + p.id)
        }
      } catch { problem = error.localizedDescription }
    }
  }
  var body: some View {
    NavigationStack {
      Form {
        if kind == .message {
          TextField(L("Search people and agents"), text: $query)
          Section(L("People")) {
            ForEach(
              people.filter { query.isEmpty || $0.label.localizedCaseInsensitiveContains(query) },
              id: \.id
            ) { choose($0, $selectedPeople) }
          }
          Section(L("Agents")) {
            ForEach(
              agents.filter { query.isEmpty || $0.label.localizedCaseInsensitiveContains(query) },
              id: \.id
            ) { choose($0, $selectedAgents) }
          }
        } else {
          TextField(L("Name"), text: $name)
          if kind == .channel {
            Picker(L("Project"), selection: $project) {
              Text(L("Shared Channels")).tag("")
              ForEach(projects, id: \.id) { Text($0.label).tag($0.id) }
            }
          }
          Picker(L("Visibility"), selection: $visibility) {
            Text(L("Public")).tag("public")
            Text(L("Protected")).tag("protected")
            if kind == .channel { Text(L("Private")).tag("private") }
          }
        }
        if let problem { Text(problem).foregroundStyle(.red) }
      }.navigationTitle(title).navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .cancellationAction) { Button(L("Cancel")) { dismiss() } }
          ToolbarItem(placement: .confirmationAction) {
            Button(L(kind == .message ? "Open" : "Create"), action: create)
              .disabled(
                busy
                  || (kind == .message
                    ? selectedPeople.isEmpty && selectedAgents.isEmpty
                    : name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
              )
          }
        }.task {
          if kind == .message {
            do { people = try await api.get("/api/users").items } catch {
              problem = error.localizedDescription
            }
          }
        }
    }
  }
}
