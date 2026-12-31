import NessieUI
import SwiftUI

/// Agents (`?section=agents`) and Personal Assistant presences inside `ChannelInfoView`.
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
  let query: String
  @State private var adding = false
  @State private var candidate = ""
  @State private var loaded = false
  @State private var busy: Set<String> = []
  @State private var removing: ChatValue?
  @State private var problem: String?

  private var context: ConversationContext {
    ConversationContext(channel: channel, directory: directory, thread: "")
  }
  private var canPlace: Bool { context.isRoom && channel["viewerCanManageAgents"].yes }
  private var placedAgents: [ChatValue] {
    (localBound ?? allAgents).filter { $0.servesChannel(channel.id) }
  }

  private func isPlaceable(_ agent: ChatValue) -> Bool {
    if agent["visibility"].text == "private" || agent["agentKind"].text == "personal_assistant" { return false }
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

  private var eligibleAgents: [ChatValue] {
    let allPlacedIDs = Set((localBound != nil ? placedAgents : boundAgents).map(\.id))
    return allAgents.filter { agent in
      isPlaceable(agent) && !allPlacedIDs.contains(agent.id)
    }
  }

  private var canAdd: Bool {
    canPlace && trimmedQuery.isEmpty && !channel["adminOnlyPosting"].yes && !eligibleAgents.isEmpty
  }

  private var availableAgents: [ChatValue] {
    let term = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
    return eligibleAgents.filter { agent in
      term.isEmpty || agent["name"].text.localizedCaseInsensitiveContains(term)
        || agent["role"].text.localizedCaseInsensitiveContains(term)
    }
  }

  @MainActor private func load() async {
    do {
      async let scoped = api.get("/api/v1/agents", forceNetwork: true)
      async let global = try? api.get("/api/v1/agents?scope=all", forceNetwork: true)
      let scopedItems = try await scoped.items
      let globalItems = (await global?.items ?? []).filter { $0["systemManaged"].yes && $0["surfacePolicy"].text != "dm_only" }
      var seen = Set<String>()
      allAgents = (scopedItems + globalItems).filter { seen.insert($0.id).inserted }
      localBound = allAgents
      loaded = true
      problem = nil
    } catch where !Task.isCancelled {
      problem = chatFormError(error, "Something went wrong. Try again.")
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
        break
      }
    }
    return chatFormError(error, "Something went wrong. Try again.")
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

  var body: some View {
    Group {
      if let problem {
        Section {
          Text(problem).font(.footnote).foregroundStyle(palette.danger)
            .listRowBackground(palette.surface)
        }
      }

      if !visiblePlaced.isEmpty || (context.isRoom && trimmedQuery.isEmpty) {
        Section(L("Agents")) {
          if canPlace && !loaded && boundAgents.isEmpty {
            ProgressView().tint(palette.link).listRowBackground(palette.surface)
          } else if visiblePlaced.isEmpty && trimmedQuery.isEmpty {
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
                    let subtitle = [agent["role"].text, agentScopeBadge(agent)]
                      .filter { !$0.isEmpty }.joined(separator: " · ")
                    if !subtitle.isEmpty {
                      Text(subtitle).font(.caption).foregroundStyle(palette.textMuted)
                    }
                  }
                }
                HStack(spacing: 16) {
                  if context.readsExchanges {
                    Button(L("Open agent page")) { navigate("/admin/agents/" + agent.id) }
                  }
                  if context.readsExchanges && context.isRoom && !agent["systemManaged"].yes {
                    Button(L("Duplicate")) {
                      mutate(agent.id) {
                        let cloned = try await api.get("/api/v1/agents/" + agent.id + "/clone", "POST", [:])
                        if !cloned.id.isEmpty { navigate("/admin/agents/" + cloned.id) }
                      }
                    }
                  }
                  if canPlace {
                    Button(L("Remove"), role: .destructive) { removing = agent }
                  }
                }
                .font(.footnote)
                .buttonStyle(.borderless)
                .disabled(busy.contains(agent.id))
                if context.readsExchanges && !agent["systemManaged"].yes {
                  Button(L("agentInfo.openActivity")) {
                    navigate("/admin/agents/" + agent.id + "?tab=activity")
                  }.buttonStyle(.borderless)
                }
                ChatAgentDocumentsLink(api: api, agent: agent, navigate: navigate)
                  .buttonStyle(.borderless)
              }
              .padding(.vertical, 4)
              .listRowBackground(palette.surface)
            }
          }
          if canAdd {
            NessieLink(L(adding ? "Done" : "Add agent")) {
              candidate = ""
              adding.toggle()
            }.listRowBackground(palette.surface)
          }
        }
      }
      if canAdd && adding {
        Section(L("Add to this channel")) {
          NessieSearchField(text: $candidate, placeholder: L("Search agents"))
            .listRowBackground(palette.controlSurface)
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
                  let subtitle = [agent["role"].text, agentScopeBadge(agent)]
                    .filter { !$0.isEmpty }.joined(separator: " · ")
                  if !subtitle.isEmpty {
                    Text(subtitle).font(.caption).foregroundStyle(palette.textMuted)
                  }
                }
                Spacer()
                if context.readsExchanges && !agent["systemManaged"].yes {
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
                    adding = false
                  }
                }
                .buttonStyle(.borderless)
                .disabled(!canAdd || busy.contains(agent.id))
              }.listRowBackground(palette.surface)
            }
          }
        }
      }
      PersonalAssistantPresencesSection(
        api: api, channel: channel, onChannelUpdated: onChannelUpdated, query: trimmedQuery)
    }
    .alert(String(format: L("channel.removeMemberQuestion"), removing?["name"].text ?? L("agent")),
      isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), presenting: removing
    ) { agent in
      Button(L("Remove"), role: .destructive) {
        guard canPlace, visiblePlaced.contains(where: { $0.id == agent.id }) else { return }
        mutate(agent.id) {
          try await api.get("/api/v1/agents/" + agent.id + "/bindings/" + channel.id, "DELETE")
        }
      }
      Button(L("Cancel"), role: .cancel) {}
    }
    .task(id: [channel.id, String(canPlace)]) {
      localBound = nil
      if canPlace { await load() }
    }
  }
}

@MainActor struct PersonalAssistantPresencesSection: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channel: ChatValue
  let onChannelUpdated: (ChatValue) -> Void

  var query = ""
  @State private var busy = false
  @State private var confirmRemoval = false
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
    if let detail = try? await api.get("/api/v1/messaging/channels/" + channel.id, forceNetwork: true) {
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
        problem = chatFormError(error, "Something went wrong. Try again.")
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
        problem = chatFormError(error, "Something went wrong. Try again.")
      }
    }
  }

  var body: some View {
    let shown = presences.filter { presence in
      let name = presence["displayName"].text
      return query.isEmpty || (name.isEmpty ? L("Personal Assistant") : name).localizedCaseInsensitiveContains(query)
    }
    if !shown.isEmpty || (query.isEmpty && canManagePresence) {
      Section {
        Text(L("Each presence is a colleague's assistant in this conversation, without exposing its private configuration."))
          .font(.footnote).foregroundStyle(palette.textMuted)
          .listRowBackground(palette.surface)
        ForEach(shown, id: \.id) { item in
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
              Button(L("Remove"), role: .destructive) { confirmRemoval = true }
                .alert(String(format: L("channel.removeMemberQuestion"), title), isPresented: $confirmRemoval) {
                  Button(L("Remove"), role: .destructive) { removeMine() }
                  Button(L("Cancel"), role: .cancel) {}
                }
                .buttonStyle(.borderless)
                .disabled(busy)
            }
          }.listRowBackground(palette.surface)
        }
        if canManagePresence && !hasMine && query.isEmpty {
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
