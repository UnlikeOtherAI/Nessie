import SwiftUI

/// People (`/info/members` + `/info/members/add`), Agents (`?section=agents`), and Personal
/// Assistant presences inside `ChannelInfoView`.
@MainActor struct ChannelInfoPeopleView: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channel: ChatValue
  let directory: ChatDirectory
  let boundAgents: [ChatValue]
  let isRoom: Bool
  let startAddingPeople: Bool
  let onChannelUpdated: (ChatValue) -> Void
  let onMembersChanged: (Int) -> Void

  @State private var members: [ChatValue] = []
  @State private var candidates: [ChatValue] = []
  @State private var query = ""
  @State private var adding = false
  @State private var loaded = false
  @State private var busy: Set<String> = []
  @State private var problem: String?

  private var canManage: Bool { isRoom && channel["viewerCanManage"].yes }

  private var userByID: [String: ChatValue] {
    Dictionary(candidates.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
  }

  private func matches(_ name: String, _ extra: String = "") -> Bool {
    let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return q.isEmpty || name.localizedCaseInsensitiveContains(q) || extra.localizedCaseInsensitiveContains(q)
  }

  private var filteredMembers: [ChatValue] {
    members.filter { row in
      let uid = row["userId"].text
      let email = userByID[uid]?["email"].text ?? ""
      return matches(row["displayName"].text, email)
    }
  }

  private var availableCandidates: [ChatValue] {
    let inRoom = Set(members.map { $0["userId"].text })
    return candidates.filter {
      $0["deactivatedAt"] == .null && !inRoom.contains($0.id) && $0.id != api.userID
        && matches($0["displayName"].text, $0["email"].text)
    }
  }

  @MainActor private func load() async {
    do {
      async let rosterTask = api.get("/api/v1/messaging/channels/" + channel.id + "/members")
      async let usersTask = try? api.get("/api/v1/identity/users")
      let roster = try await rosterTask
      members = roster.items
      onMembersChanged(roster.items.count)
      if let allUsers = await usersTask?.items { candidates = allUsers }
      loaded = true
      problem = nil
    } catch where !Task.isCancelled {
      problem = error.localizedDescription
      loaded = true
    } catch {}
  }

  @MainActor private func mutate(_ id: String, _ work: @escaping () async throws -> Void) {
    guard busy.insert(id).inserted else { return }
    Task {
      defer { busy.remove(id) }
      do {
        try await work()
        problem = nil
        await load()
      } catch {
        problem = error.localizedDescription
      }
    }
  }

  var body: some View {
    List {
      Section {
        TextField(
          L("Search people"), text: $query,
          prompt: Text(L("Search people")).foregroundColor(palette.textMuted))
          .accessibilityLabel(L("Search people"))
          .listRowBackground(palette.controlSurface)
      }

      if let problem {
        Section {
          Text(problem).font(.footnote).foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        }
      }

      if adding && canManage {
        Section {
          ForEach(availableCandidates, id: \.id) { person in
            HStack(spacing: 10) {
              ChatAuthorAvatar(
                api: api, identity: .person(person, fallbackName: person["displayName"].text), size: 32)
              VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 4) {
                  Text(person["displayName"].text).foregroundStyle(palette.text)
                  if person["guest"].yes { ChatBadge(text: L("guest")) }
                }
                if !person["email"].text.isEmpty {
                  Text(person["email"].text).font(.caption).foregroundStyle(palette.textMuted)
                }
              }
              Spacer()
              Button(L("Add")) {
                mutate(person.id) {
                  try await api.get("/api/v1/messaging/channels/" + channel.id + "/members", "POST", ["userId": person.id])
                }
              }
              .buttonStyle(.borderless)
              .disabled(busy.contains(person.id))
            }.listRowBackground(palette.surface)
          }
          if loaded && availableCandidates.isEmpty {
            Text(L("No people are available to add.")).foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          }
        } header: {
          HStack {
            Text(L("Add people"))
            Spacer()
            Button(L("Done")) { adding = false }
              .font(.caption.weight(.semibold))
          }
        }
      } else {
        Section {
          Text(L(isRoom
            ? "Agents are placed under Agents, by an organisation owner or admin."
            : "A direct message stays between the people in it. Start a channel to include more people."))
            .font(.footnote).foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        }
      }

      Section {
        ForEach(filteredMembers, id: \.self) { row in
          let uid = row["userId"].text
          let user = userByID[uid]
          HStack(spacing: 10) {
            ChatAuthorAvatar(
              api: api,
              identity: ChatIdentity(
                name: row["displayName"].text.isEmpty ? L("Member") : row["displayName"].text,
                userID: uid,
                uoaSub: row["uoaSub"].text.isEmpty ? (user?["uoaSub"].text ?? "") : row["uoaSub"].text,
                attachment: row["avatarAttachmentId"].text.isEmpty
                  ? (user?["avatarAttachmentId"].text ?? "") : row["avatarAttachmentId"].text,
                remote: {
                  let raw = row["avatarUrl"].text.isEmpty ? (user?["avatarUrl"].text ?? "") : row["avatarUrl"].text
                  return raw.hasPrefix("https://") ? raw : ""
                }()),
              size: 32)
            VStack(alignment: .leading, spacing: 2) {
              HStack(spacing: 4) {
                Text(row["displayName"].text.isEmpty ? L("Member") : row["displayName"].text)
                if uid == api.userID {
                  Text(L("(you)")).foregroundStyle(palette.textMuted)
                }
                if user?["guest"].yes == true { ChatBadge(text: L("guest")) }
              }
              if let email = user?["email"].text, !email.isEmpty {
                Text(email).font(.caption).foregroundStyle(palette.textMuted)
              }
            }
            Spacer()
            if canManage && uid != api.userID {
              Button(role: .destructive) {
                mutate(uid) {
                  try await api.get("/api/v1/messaging/channels/" + channel.id + "/members/" + uid, "DELETE")
                }
              } label: {
                Image(systemName: "minus.circle")
              }
              .buttonStyle(.borderless)
              .disabled(busy.contains(uid))
              .accessibilityLabel(L("Remove from channel"))
            }
          }.listRowBackground(palette.surface)
        }
        if loaded && filteredMembers.isEmpty {
          Text(L("Nobody here matches that search.")).foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        }
        if canManage && !adding {
          Button(L("Add people")) { adding = true }
            .listRowBackground(palette.surface)
        }
      } header: {
        Text(L("People"))
      }

      if !isRoom && boundAgents.count == 1 {
        PersonalAssistantPresencesSection(
          api: api, channel: channel, onChannelUpdated: onChannelUpdated)
      }
    }
    .listStyle(.insetGrouped)
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .listRowSeparatorTint(palette.divider)
    .onAppear {
      if startAddingPeople && canManage { adding = true }
    }
    .task(id: channel.id) { await load() }
    .refreshable { await load() }
  }
}

@MainActor struct ChannelInfoAgentsView: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channel: ChatValue
  let directory: ChatDirectory
  let boundAgents: [ChatValue]
  let navigate: (String) -> Void
  let onChannelUpdated: (ChatValue) -> Void

  @State private var allAgents: [ChatValue] = []
  @State private var localBound: [ChatValue]?
  @State private var query = ""
  @State private var loaded = false
  @State private var busy: Set<String> = []
  @State private var problem: String?

  private var canPlace: Bool { channel["viewerCanManageAgents"].yes }
  private var placedAgents: [ChatValue] {
    (localBound ?? allAgents).filter { $0.servesChannel(channel.id) }
  }

  private func isPlaceable(_ agent: ChatValue) -> Bool {
    if agent["agentKind"].text == "personal_assistant" { return false }
    if agent["systemManaged"].yes && agent["surfacePolicy"].text == "dm_only" { return false }
    return true
  }

  private var trimmedQuery: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func matches(_ agent: ChatValue) -> Bool {
    trimmedQuery.isEmpty
      || agent["name"].text.localizedCaseInsensitiveContains(trimmedQuery)
      || agent["role"].text.localizedCaseInsensitiveContains(trimmedQuery)
  }

  private var visiblePlaced: [ChatValue] {
    (localBound != nil ? placedAgents : boundAgents).filter(matches)
  }

  private var availableAgents: [ChatValue] {
    let placedIDs = Set(visiblePlaced.map(\.id))
    let allPlacedIDs = Set((localBound != nil ? placedAgents : boundAgents).map(\.id))
    _ = placedIDs
    return allAgents.filter { agent in
      isPlaceable(agent) && !allPlacedIDs.contains(agent.id) && matches(agent)
    }
  }

  @MainActor private func load() async {
    do {
      async let scoped = api.get("/api/v1/agents")
      async let global = try? api.get("/api/v1/agents?scope=all")
      let scopedItems = try await scoped.items
      let globalItems = (await global?.items ?? []).filter { $0["systemManaged"].yes && $0["surfacePolicy"].text != "dm_only" }
      var seen = Set<String>()
      allAgents = (scopedItems + globalItems).filter { seen.insert($0.id).inserted }
      localBound = allAgents
      loaded = true
      problem = nil
    } catch where !Task.isCancelled {
      problem = error.localizedDescription
      loaded = true
    } catch {}
  }

  private func bindingFailureText(_ error: Error) -> String {
    if let failure = error as? ChatFailure {
      switch failure.code {
      case "AGENT_VISIBILITY_PRIVATE":
        return L("Private agents cannot work in shared channels. Change the agent’s visibility to Team before adding it.")
      case "AGENT_BINDING_CROSS_TEAM":
        return L("This agent belongs to another team. Choose an agent from this channel’s team.")
      case "AGENT_BINDING_READ_ONLY_CHANNEL":
        return L("Agents cannot work in a read-only channel. Allow members to post before adding an agent.")
      default:
        return failure.message
      }
    }
    return error.localizedDescription
  }

  @MainActor private func mutate(_ id: String, _ work: @escaping () async throws -> Void) {
    guard busy.insert(id).inserted else { return }
    Task {
      defer { busy.remove(id) }
      do {
        try await work()
        problem = nil
        await load()
        NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
      } catch {
        problem = bindingFailureText(error)
      }
    }
  }

  private func scopeBadge(_ agent: ChatValue) -> String {
    if agent["systemManaged"].yes && agent["agentKind"].text != "personal_assistant" {
      return L("Global")
    }
    return L(agent["visibility"].text == "private" ? "Private" : "Shared")
  }

  var body: some View {
    List {
      if !canPlace {
        Section {
          Text(L("Only an organisation owner or admin can add or remove agents here."))
            .font(.footnote).foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        }
      }

      Section {
        TextField(
          L("Search agents"), text: $query,
          prompt: Text(L("Search agents")).foregroundColor(palette.textMuted))
          .listRowBackground(palette.controlSurface)
      }

      if let problem {
        Section {
          Text(problem).font(.footnote).foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        }
      }

      Section(L("In this channel")) {
        if !loaded && boundAgents.isEmpty {
          ProgressView().tint(palette.link).listRowBackground(palette.surface)
        } else if visiblePlaced.isEmpty {
          Text(L("No agents are bound to this channel yet.")).foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        } else {
          ForEach(visiblePlaced, id: \.id) { agent in
            VStack(alignment: .leading, spacing: 6) {
              HStack(spacing: 10) {
                ChatAuthorAvatar(
                  api: api, identity: .agent(agent, name: agent["name"].text, viewerID: api.userID), size: 32)
                VStack(alignment: .leading, spacing: 2) {
                  Text(agent["name"].text).font(.headline)
                  let subtitle = [agent["role"].text, scopeBadge(agent)]
                    .filter { !$0.isEmpty }.joined(separator: " · ")
                  if !subtitle.isEmpty {
                    Text(subtitle).font(.caption).foregroundStyle(palette.textMuted)
                  }
                }
              }
              HStack(spacing: 16) {
                Button(L("Open agent page")) { navigate("/admin/agents/" + agent.id) }
                if !agent["systemManaged"].yes {
                  Button(L("Duplicate")) {
                    mutate(agent.id) {
                      let cloned = try await api.get("/api/v1/agents/" + agent.id + "/clone", "POST", [:])
                      if !cloned.id.isEmpty { navigate("/admin/agents/" + cloned.id) }
                    }
                  }
                }
                Button(L("Remove"), role: .destructive) {
                  mutate(agent.id) {
                    try await api.get("/api/v1/agents/" + agent.id + "/bindings/" + channel.id, "DELETE")
                  }
                }.disabled(!canPlace)
              }
              .font(.footnote)
              .buttonStyle(.borderless)
              .disabled(busy.contains(agent.id))
            }
            .padding(.vertical, 4)
            .listRowBackground(palette.surface)
          }
        }
      }

      Section(L("Add to this channel")) {
        if !loaded {
          ProgressView().tint(palette.link).listRowBackground(palette.surface)
        } else if availableAgents.isEmpty {
          Text(L("No agents available.")).foregroundStyle(palette.textMuted)
            .listRowBackground(palette.surface)
        } else {
          ForEach(availableAgents, id: \.id) { agent in
            HStack(spacing: 10) {
              ChatAuthorAvatar(api: api, identity: .agent(agent, name: agent["name"].text), size: 32)
              VStack(alignment: .leading, spacing: 2) {
                Text(agent["name"].text).foregroundStyle(palette.text)
                let subtitle = [agent["role"].text, scopeBadge(agent)]
                  .filter { !$0.isEmpty }.joined(separator: " · ")
                if !subtitle.isEmpty {
                  Text(subtitle).font(.caption).foregroundStyle(palette.textMuted)
                }
              }
              Spacer()
              if !agent["systemManaged"].yes {
                Button(L("Duplicate")) {
                  mutate(agent.id) {
                    let cloned = try await api.get("/api/v1/agents/" + agent.id + "/clone", "POST", [:])
                    if !cloned.id.isEmpty { navigate("/admin/agents/" + cloned.id) }
                  }
                }
                .font(.footnote)
                .buttonStyle(.borderless)
                .disabled(busy.contains(agent.id))
              }
              Button(L("Add")) {
                mutate(agent.id) {
                  _ = try await api.get("/api/v1/agents/" + agent.id + "/bindings", "POST", ["channelId": channel.id])
                }
              }
              .buttonStyle(.borderless)
              .disabled(!canPlace || busy.contains(agent.id))
            }.listRowBackground(palette.surface)
          }
        }
      }

      PersonalAssistantPresencesSection(
        api: api, channel: channel, onChannelUpdated: onChannelUpdated)
    }
    .listStyle(.insetGrouped)
    .scrollContentBackground(.hidden)
    .background(palette.surface)
    .listRowSeparatorTint(palette.divider)
    .task(id: channel.id) { await load() }
    .refreshable { await load() }
  }
}

@MainActor struct PersonalAssistantPresencesSection: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channel: ChatValue
  let onChannelUpdated: (ChatValue) -> Void

  @State private var busy = false
  @State private var problem: String?

  private var presences: [ChatValue] { channel["personalAssistantPresences"].items }
  private var hasMine: Bool { presences.contains { $0["principalUserId"].text == api.userID } }
  private var isMember: Bool {
    channel["type"].text == "dm" || channel["viewerIsMember"].yes
  }
  private var canManagePresence: Bool {
    channel["dashboardId"].text.isEmpty
      && channel["systemChannelType"].text.isEmpty
      && isMember
  }

  @MainActor private func refreshChannel() async {
    if let detail = try? await api.get("/api/v1/messaging/channels/" + channel.id) {
      let fresh = detail["channel"].id.isEmpty ? detail : detail["channel"]
      if !fresh.id.isEmpty { onChannelUpdated(fresh) }
    }
  }

  @MainActor private func addMine() {
    guard canManagePresence, !hasMine, !busy else { return }
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      do {
        _ = try await api.get("/api/v1/messaging/channels/" + channel.id + "/personal-assistant", "POST", [:])
        await refreshChannel()
      } catch {
        problem = error.localizedDescription
      }
    }
  }

  @MainActor private func removeMine() {
    guard canManagePresence, hasMine, !busy else { return }
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      do {
        _ = try await api.get("/api/v1/messaging/channels/" + channel.id + "/personal-assistant", "DELETE", [:])
        await refreshChannel()
      } catch {
        problem = error.localizedDescription
      }
    }
  }

  var body: some View {
    if !presences.isEmpty || canManagePresence {
      Section {
        Text(L("Each presence is a colleague's assistant in this conversation, without exposing its private configuration."))
          .font(.footnote).foregroundStyle(palette.textMuted)
          .listRowBackground(palette.surface)
        ForEach(presences, id: \.id) { item in
          let principal = item["principalUserId"].text
          let title = item["displayName"].text.isEmpty ? L("Personal Assistant") : item["displayName"].text
          HStack(spacing: 10) {
            ChatAuthorAvatar(
              api: api,
              identity: ChatIdentity(
                name: title, agentID: item["agentId"].text.isEmpty ? "assistant" : item["agentId"].text,
                attachment: (principal == api.userID) ? item["avatarAttachmentId"].text : "",
                background: item["avatarBackgroundColor"].text.isEmpty
                  ? ChatIdentityArt.fallbackAgentBackground(item["agentId"].text.isEmpty ? "assistant" : item["agentId"].text)
                  : item["avatarBackgroundColor"].text,
                glyph: "⚡", role: "personal_assistant"),
              size: 28)
            Text(title)
            Spacer()
            if principal == api.userID && canManagePresence {
              Button(L("Remove"), role: .destructive) { removeMine() }
                .buttonStyle(.borderless)
                .disabled(busy)
            }
          }.listRowBackground(palette.surface)
        }
        if canManagePresence && !hasMine {
          Button(L("Add my assistant")) { addMine() }
            .disabled(busy)
            .listRowBackground(palette.surface)
        }
        if let problem {
          Text(problem).font(.footnote).foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        }
      } header: {
        Text(L("Personal Assistant presences"))
      }
    }
  }
}
