import NessieUI
import SwiftUI

/// Full native `New message` (`/channels/new`) screen: multi-recipient picker for people and
/// addressable agents plus the shared inline `ChatComposerView` so the first message creates the DM.
@MainActor struct ChatNewMessageView: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let cancel: () -> Void
  let open: (String) -> Void

  @State private var me: ChatValue = .null
  @State private var people: [ChatValue] = []
  @State private var agents: [ChatValue] = []
  @State private var query = ""
  @State private var loaded = false
  @State private var loadProblem: String?
  @State private var busy = false
  @State private var problem: String?
  @State private var visit = UUID()

  private let composeChannelID = "compose:new"
  private var draft: ChatComposerDraft { api.drafts.composer(channel: composeChannelID) }
  private var selectedPeople: Set<String> { Set(draft.address.people.keys) }
  private var selectedAgents: Set<String> { Set(draft.address.agents.keys) }
  private var addressLocked: Bool { busy || draft.locked || draft.sending || draft.attachmentBusy }
  private var addressReady: Bool {
    loaded && hasRecipients && chosenPeople.count + chosenAgents.count == draft.address.count
  }

  private var isOrgAdmin: Bool {
    me["user"]["roleIds"].items.contains { ["owner", "admin"].contains($0.text) }
  }

  private var orderedPeople: [ChatValue] {
    let active = people.filter { $0["deactivatedAt"] == .null }
    let viewer = active.filter { $0.id == api.userID }
    let others = active.filter { $0.id != api.userID }
    return viewer + others
  }

  private var addressableAgents: [ChatValue] {
    agents.filter { agent in
      agent["dmAddressable"].yes || agent["memberConversations"].yes
        || (isOrgAdmin && !agent["systemManaged"].yes)
    }
  }

  private func isExclusive(_ agent: ChatValue) -> Bool {
    agent["agentKind"].text == "personal_assistant"
      || agent["systemManaged"].yes
      || agent["visibility"].text == "private"
  }

  private var selectedExclusiveAgent: ChatValue? {
    selectedAgents.compactMap { id in addressableAgents.first { $0.id == id } }.first(where: isExclusive)
  }

  private var trimmedQuery: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

  private var filteredPeople: [ChatValue] {
    guard !trimmedQuery.isEmpty else { return orderedPeople }
    return orderedPeople.filter {
      $0.label.localizedCaseInsensitiveContains(trimmedQuery)
        || $0["email"].text.localizedCaseInsensitiveContains(trimmedQuery)
    }
  }

  private var filteredAgents: [ChatValue] {
    guard !trimmedQuery.isEmpty else { return addressableAgents }
    return addressableAgents.filter {
      agentName($0).localizedCaseInsensitiveContains(trimmedQuery)
        || $0["role"].text.localizedCaseInsensitiveContains(trimmedQuery)
    }
  }

  private func agentName(_ agent: ChatValue) -> String {
    agent["agentKind"].text == "personal_assistant" ? L("Personal Assistant") : agent.label
  }

  private var chosenPeople: [ChatValue] {
    orderedPeople.filter { selectedPeople.contains($0.id) }
  }

  private var chosenAgents: [ChatValue] {
    addressableAgents.filter { selectedAgents.contains($0.id) }
  }

  private var hasRecipients: Bool { !selectedPeople.isEmpty || !selectedAgents.isEmpty }

  private var syntheticChannel: ChatValue {
    let names = chosenAgents.map { agentName($0) } + chosenPeople.map(\.label)
    let title = names.isEmpty ? L("New message") : names.joined(separator: ", ")
    return .object([
      "id": .string(composeChannelID),
      "label": .string(title),
      "type": .string("dm"),
      "isGroupDm": .flag((selectedPeople.count + selectedAgents.count) > 1),
      "visibility": .string("private"),
    ])
  }

  private var syntheticMentions: ChatMentions {
    ChatMentions(people: chosenPeople, agents: chosenAgents)
  }

  private func togglePerson(_ person: ChatValue) {
    let exclusive = selectedExclusiveAgent != nil
    draft.changeAddress { address in
      if address.people.removeValue(forKey: person.id) != nil { return }
      if exclusive { address.agents.removeAll() }
      address.people[person.id] = person.label
    }
  }

  private func toggleAgent(_ agent: ChatValue) {
    let exclusive = isExclusive(agent) || selectedExclusiveAgent != nil
    draft.changeAddress { address in
      if address.agents.removeValue(forKey: agent.id) != nil { return }
      if exclusive { address = ChatMessageAddress() }
      address.agents[agent.id] = agentName(agent)
    }
  }

  @MainActor private func load() async {
    loaded = false
    loadProblem = nil
    do {
      async let identity = api.get("/api/auth/me")
      async let users = api.get("/api/v1/identity/users")
      async let roster = api.get("/api/v1/agents?scope=all")
      let (meResult, usersResult, rosterResult) = try await (identity, users, roster)
      guard !Task.isCancelled else { return }
      me = meResult
      people = usersResult.items
      agents = rosterResult.items
      loaded = true
      problem = nil
    } catch where !Task.isCancelled {
      loadProblem = chatFormError(error, "Something went wrong. Try again.")
    } catch {}
  }

  private func resolveConversation(
    _ address: ChatMessageAddress, visitID: UUID, creatingThreadForSingleAgent: Bool
  ) async throws -> (channelID: String, threadID: String) {
    guard visit == visitID, address == draft.address else { throw CancellationError() }
    let room = try await api.get("/api/v1/messaging/channels/conversations", "POST", address.body)
    guard visit == visitID else { throw CancellationError() }
    guard UUID(uuidString: room.id) != nil else {
      throw ChatFailure(message: L("Could not start a conversation. Please try again."))
    }
    if creatingThreadForSingleAgent, address.count == 1, let agentID = address.agents.keys.first {
      let conv = try await api.get("/api/v1/agents/" + agentID + "/conversations", "POST", ["channelId": room.id])
      guard visit == visitID else { throw CancellationError() }
      guard UUID(uuidString: conv["conversation"].id) != nil else {
        throw ChatFailure(message: L("Could not start a conversation. Please try again."))
      }
      return (room.id, conv["conversation"].id)
    }
    if creatingThreadForSingleAgent && UUID(uuidString: room["defaultThreadId"].text) == nil {
      throw ChatFailure(message: L("Could not start a conversation. Please try again."))
    }
    return (room.id, room["defaultThreadId"].text)
  }

  @MainActor private func openConversationOnly() {
    guard !addressLocked, addressReady else { return }
    let address = draft.address
    let visitID = visit
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      do {
        let (channelID, _) = try await resolveConversation(
          address, visitID: visitID, creatingThreadForSingleAgent: false)
        guard visit == visitID else { return }
        open("/channels/" + channelID)
      } catch {
        guard visit == visitID else { return }
        problem = error.localizedDescription
      }
    }
  }

  var body: some View {
    let address = draft.address
    let visitID = visit
    NavigationStack {
      VStack(spacing: 0) {
        recipientHeader.disabled(addressLocked)
        Divider().overlay(palette.divider)
        List {
          if let problem {
            Text(problem).font(.footnote).foregroundStyle(palette.danger).listRowBackground(palette.surface)
          } else if loaded && hasRecipients && !addressReady && !addressLocked {
            NessieNotice(L("Conversation unavailable"), tone: .danger)
          }
          if let loadProblem {
            NessieErrorState(loadProblem, layout: .inline) { Task { await load() } }
              .listRowBackground(palette.surface)
          } else if !loaded {
            NessieSpinner(L("Loading…")).listRowBackground(palette.surface)
          } else {
            if !filteredPeople.isEmpty {
              Section(L("People")) {
                ForEach(filteredPeople, id: \.id) { personRow($0) }
              }.listRowBackground(palette.surface)
            }
            if !filteredAgents.isEmpty {
              Section {
                ForEach(filteredAgents, id: \.id) { agentRow($0) }
              } header: {
                Text(L("Agents"))
              } footer: {
                if selectedExclusiveAgent != nil {
                  Text(L("Private and system assistants use dedicated 1:1 conversations."))
                    .foregroundStyle(palette.textMuted)
                }
              }.listRowBackground(palette.surface)
            }
            if filteredPeople.isEmpty && filteredAgents.isEmpty {
              Text(L("No matching people or agents."))
                .font(.footnote).foregroundStyle(palette.textMuted)
                .listRowBackground(palette.surface)
            }
          }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .background(palette.surface)
        .listRowSeparatorTint(palette.divider)
        .disabled(addressLocked)

        if addressReady || draft.locked || draft.sending {
          Divider().overlay(palette.divider)
          ChatComposerView(
            api: api,
            channel: syntheticChannel,
            thread: "",
            root: nil,
            agents: chosenAgents,
            mentions: syntheticMentions,
            navigate: open,
            refresh: { _ in },
            openThread: {
              try await resolveConversation(address, visitID: visitID, creatingThreadForSingleAgent: true)
            },
            openedThread: { channelID, threadID in
              guard visit == visitID else { return }
              open("/channels/" + channelID + "/threads/" + threadID)
            }
          )
          .disabled(busy)
          .background { palette.surface.ignoresSafeArea(edges: .bottom) }
        }
      }
      .foregroundStyle(palette.text)
      .navigationTitle(L("New message"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbarBackground(palette.surface, for: .navigationBar)
      .toolbarBackground(.visible, for: .navigationBar)
      .toolbarColorScheme(palette.contentScheme, for: .navigationBar)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Cancel")) {
            visit = UUID()
            cancel()
          }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(L("Open"), action: openConversationOnly).disabled(addressLocked || !addressReady)
        }
      }
      .onChange(of: address) { _, _ in problem = nil }
      .task { await load() }
      .onDisappear {
        visit = UUID()
        draft.flush()
      }
    }
    .environment(\.colorScheme, palette.contentScheme)
    .tint(palette.link)
    .presentationBackground { palette.surface }
  }

  private var recipientHeader: some View {
    VStack(alignment: .leading, spacing: 8) {
      if hasRecipients {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 6) {
            ForEach(selectedPeople.sorted(), id: \.self) { id in
              chip(label: chosenPeople.first { $0.id == id }?.label ?? draft.address.people[id] ?? "") {
                draft.changeAddress { $0.people[id] = nil }
              }
            }
            ForEach(selectedAgents.sorted(), id: \.self) { id in
              chip(label: chosenAgents.first { $0.id == id }.map(agentName) ?? draft.address.agents[id] ?? "") {
                draft.changeAddress { $0.agents[id] = nil }
              }
            }
          }
        }
      }
      HStack(spacing: 8) {
        Image(systemName: "magnifyingglass").font(.subheadline).foregroundStyle(palette.textMuted)
        TextField(
          L("Search people and agents"), text: $query,
          prompt: Text(L("Search people and agents")).foregroundColor(palette.textMuted)
        )
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        if !query.isEmpty {
          Button { query = "" } label: {
            Image(systemName: "xmark.circle.fill").foregroundStyle(palette.textMuted)
          }.buttonStyle(.plain).accessibilityLabel(L("Clear"))
        }
      }
      .padding(.horizontal, 12).padding(.vertical, 8)
      .background(palette.controlSurface, in: Capsule())
    }
    .padding(.horizontal, 16).padding(.vertical, 10)
    .background(palette.surface)
  }

  private func chip(label: String, remove: @escaping () -> Void) -> some View {
    Button(action: remove) {
      HStack(spacing: 4) {
        Text(label).font(.caption.weight(.medium)).lineLimit(1)
        Image(systemName: "xmark.circle.fill").font(.caption2)
      }
      .foregroundStyle(palette.text)
      .padding(.horizontal, 10).padding(.vertical, 5)
      .background(palette.selection, in: Capsule())
    }.buttonStyle(.plain)
  }

  private func personRow(_ person: ChatValue) -> some View {
    Button { togglePerson(person) } label: {
      HStack(spacing: 10) {
        ChatAuthorAvatar(api: api, identity: .person(person, fallbackName: person.label), size: 32)
        VStack(alignment: .leading, spacing: 2) {
          HStack(spacing: 4) {
            Text(person.label).foregroundStyle(palette.text)
            if person.id == api.userID {
              Text("(" + L("you") + ")").font(.caption).foregroundStyle(palette.textMuted)
            }
            if person["guest"].yes { ChatBadge(text: L("guest")) }
          }
          if !person["email"].text.isEmpty {
            Text(person["email"].text).font(.caption).foregroundStyle(palette.textMuted).lineLimit(1)
          }
        }
        Spacer(minLength: 8)
        if selectedPeople.contains(person.id) {
          Image(systemName: "checkmark").foregroundStyle(palette.link)
        }
      }.frame(minHeight: 44).contentShape(Rectangle())
    }.buttonStyle(.plain)
  }

  private func agentRow(_ agent: ChatValue) -> some View {
    let exclusiveNote = agent["visibility"].text == "private" ? L("Private") : (!agent["systemManaged"].yes ? L("Shared") : nil)
    return Button { toggleAgent(agent) } label: {
      HStack(spacing: 10) {
        ChatAuthorAvatar(
          api: api, identity: .agent(agent, name: agentName(agent), viewerID: api.userID), size: 32)
        VStack(alignment: .leading, spacing: 2) {
          Text(agentName(agent)).foregroundStyle(palette.text)
          let subtitle = [agent["role"].text, exclusiveNote].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
          if !subtitle.isEmpty {
            Text(subtitle).font(.caption).foregroundStyle(palette.textMuted).lineLimit(1)
          }
        }
        Spacer(minLength: 8)
        if selectedAgents.contains(agent.id) {
          Image(systemName: "checkmark").foregroundStyle(palette.link)
        }
      }.frame(minHeight: 44).contentShape(Rectangle())
    }.buttonStyle(.plain)
  }
}
