import NessieUI
import SwiftUI

/// What Start chat will do with who is ticked (`planNewChat` in `admin/src/family/chat/new-chat.ts`).
enum FamilyNewChatPlan: Equatable {
  case empty
  case oneToOne(user: String?, agent: String?)
  case group(users: [String], agents: [String])
  /// A helper that only ever chats one to one was picked with others.
  case oneToOneOnly(agent: String)

  static func of(users: [String], agents: [String], oneToOneOnly: (String) -> Bool) -> FamilyNewChatPlan {
    let total = users.count + agents.count
    if total == 0 { return .empty }
    if total == 1 { return .oneToOne(user: users.first, agent: agents.first) }
    if let alone = agents.first(where: oneToOneOnly) { return .oneToOneOnly(agent: alone) }
    return .group(users: users, agents: agents)
  }

  /// A group chat's address: unique, never shown in the family, since its name is its topic.
  static func groupLabel() -> String {
    let letters = Array("0123456789abcdefghijklmnopqrstuvwxyz")
    return "chat-" + String((0..<8).map { _ in letters.randomElement() ?? "0" })
  }
}

/// `/family/chat/new` — pick people, add helpers, name it if you like. One person or one helper
/// opens the one-to-one chat that already exists; several make a group chat, a closed room in
/// the family's own project.
struct FamilyNewChatPage: View {
  let api: ChatAPI
  /// Who the address arrived with ("Message Dad" on a person, "Chat" on a helper).
  let people: [String]
  let helper: String
  /// The chat that was started or found, to show in this screen's place.
  let opened: (String) -> Void
  let back: () -> Void

  private struct Loaded {
    let viewer: FamilyViewer
    let people: [ChatValue]
    let helpers: [ChatValue]
    let projectID: String?
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  @State private var chosenPeople: Set<String> = []
  @State private var chosenHelpers: Set<String> = []
  @State private var name = ""
  @State private var starting = false
  @State private var failed = false

  var body: some View {
    NessieScreen(surface: .grouped, content: {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { loaded in
        content(loaded)
      })
    })
    .navigationTitle(familyText("chat.new.title"))
    .task(id: revision) { await load() }
  }

  @ViewBuilder private func content(_ loaded: Loaded) -> some View {
    let plan = plan(loaded)
    NessieSection(familyText("chat.new.who")) {
      if loaded.people.isEmpty {
        Text(familyText("chat.new.nobody")).nessieText(.body, .inkMuted).nessiePageMargin()
      }
      ForEach(loaded.people, id: \.id) { person in
        NessieChoiceRow(
          person["displayName"].text, kind: .multiple, isSelected: chosenPeople.contains(person.id)
        ) { chosenPeople.formSymmetricDifference([person.id]) }
      }
    }
    if !loaded.helpers.isEmpty {
      NessieSection(familyText("chat.new.helpers")) {
        ForEach(loaded.helpers, id: \.id) { agent in
          NessieChoiceRow(
            helperName(agent), detail: agent["role"].text.isEmpty ? nil : agent["role"].text, kind: .multiple,
            isSelected: chosenHelpers.contains(agent.id)
          ) { chosenHelpers.formSymmetricDifference([agent.id]) }
        }
      }
    }
    if case .oneToOneOnly(let agent) = plan, let lonely = loaded.helpers.first(where: { $0.id == agent }) {
      NessieNotice(familyText("chat.new.oneToOneOnly", ["name": helperName(lonely)]), tone: .info)
        .nessiePageMargin()
    }
    if case .group = plan {
      NessieFormField(familyText("chat.new.name"), help: familyText("chat.new.nameHint")) {
        NessieTextField(familyText("chat.new.namePlaceholder"), text: $name)
      }
      .nessiePageMargin()
    }
    if failed { FamilyRefusalLine(text: familyText("chat.new.failed")) }
    NessieButton(
      familyText(starting ? "chat.new.starting" : "chat.new.start"), variant: .primary, fullWidth: true,
      isLoading: starting
    ) { start(plan, loaded) }
    .disabled(starting || !canStart(plan, loaded))
    .nessiePageMargin()
    .accessibilityIdentifier("family.newChat.start")
  }

  private func helperName(_ agent: ChatValue) -> String {
    agent["agentKind"].text == "personal_assistant" ? familyText("chat.nessie") : agent["name"].text
  }

  /// Ticked people and helpers in the order the screen lists them.
  private func plan(_ loaded: Loaded) -> FamilyNewChatPlan {
    FamilyNewChatPlan.of(
      users: loaded.people.map(\.id).filter(chosenPeople.contains),
      agents: loaded.helpers.map(\.id).filter(chosenHelpers.contains),
      oneToOneOnly: { id in
        guard let agent = loaded.helpers.first(where: { $0.id == id }) else { return true }
        return agent["dmAddressable"].yes || agent["systemManaged"].yes || !loaded.viewer.parent
      })
  }

  private func canStart(_ plan: FamilyNewChatPlan, _ loaded: Loaded) -> Bool {
    switch plan {
    case .oneToOne: return true
    case .group: return loaded.projectID != nil
    case .empty, .oneToOneOnly: return false
    }
  }

  private func start(_ plan: FamilyNewChatPlan, _ loaded: Loaded) {
    starting = true
    failed = false
    Task { @MainActor in
      defer { starting = false }
      do {
        let channel = try await make(plan, loaded)
        guard api.isActive else { return }
        guard !channel.isEmpty else { throw ChatFailure(message: "") }
        opened(FamilyRoute.conversation(channel))
      } catch {
        guard api.isActive else { return }
        failed = true
      }
    }
  }

  private func make(_ plan: FamilyNewChatPlan, _ loaded: Loaded) async throws -> String {
    let rooms = "/api/v1/messaging/channels"
    switch plan {
    case .oneToOne(let user, let agent):
      return try await api.get(
        rooms + "/conversations", "POST",
        ["agentIds": agent.map { [$0] } ?? [String](), "userIds": user.map { [$0] } ?? [String]()]).id
    case .group(let users, let agents):
      guard let project = loaded.projectID else { return "" }
      let room = try await api.get(rooms, "POST", [
        "label": FamilyNewChatPlan.groupLabel(), "projectId": project, "teamId": api.teamID,
        "visibility": "protected"
      ])
      let path = rooms + "/" + ClientsLink.segment(room.id)
      let topic = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
      if !topic.isEmpty { try await api.get(path, "PATCH", ["topic": topic]) }
      for user in users { try await api.get(path + "/members", "POST", ["userId": user]) }
      for agent in agents {
        try await api.get("/api/v1/agents/" + ClientsLink.segment(agent) + "/bindings", "POST", ["channelId": room.id])
      }
      return room.id
    case .empty, .oneToOneOnly: return ""
    }
  }

  @MainActor private func load() async {
    do {
      async let users = api.get("/api/v1/identity/users")
      async let agents = try? api.get("/api/v1/agents")
      async let project = try? FamilyHousehold.projectID(api)
      let viewer = try await FamilyViewer.load(api)
      let others = try await users.items.filter { $0.id != api.userID && $0["deactivatedAt"].text.isEmpty }
      // The helpers this person may already address: every one for a parent, and for anybody
      // their own Nessie and the helpers opened to the family.
      let offered = (await agents?.items ?? []).filter {
        (viewer.parent || $0["dmAddressable"].yes || $0["memberConversations"].yes)
          && ($0["agentKind"].text == "personal_assistant" || !$0["systemManaged"].yes)
      }
      let home = await project ?? nil
      guard !Task.isCancelled, api.isActive else { return }
      if case .loading = phase {
        chosenPeople = Set(people).intersection(others.map(\.id))
        chosenHelpers = offered.contains { $0.id == helper } ? [helper] : []
      }
      phase = .loaded(Loaded(viewer: viewer, people: others, helpers: offered, projectID: home))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("chat.error"))
    }
  }
}
