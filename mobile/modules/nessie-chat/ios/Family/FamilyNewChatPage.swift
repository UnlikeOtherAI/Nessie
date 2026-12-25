import NessieUI
import SwiftUI

/// `/family/chat/new` — pick people, add helpers, name it if you like. One person or one helper
/// opens the existing one-to-one conversation; several make a group chat, a closed room in the
/// family's own project. `?person=` and `?helper=` arrive with a choice already made.
struct FamilyNewChatPage: View {
  let screen: FamilyScreen

  private struct Loaded {
    let people: [ChatValue]
    let helpers: [ChatValue]
    let home: ChatValue?
    let parent: Bool
  }

  private enum Plan {
    case empty
    case oneToOne(people: [String], helpers: [String])
    case group(people: [String], helpers: [String])
    /// A helper that only ever chats one to one was picked with others.
    case oneToOneOnly(String)
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var people: Set<String> = []
  @State private var helpers: Set<String> = []
  @State private var name = ""
  @State private var revision = 0
  @State private var arrived = false
  @State private var busy = false
  @State private var failed = false
  /// The group made by a start that then failed, so a second press finishes it.
  @State private var made = ""

  private var api: ChatAPI { screen.api }

  var body: some View {
    NessieScreen(surface: .grouped, content: {
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { loaded in
        form(loaded)
      })
    })
    .navigationTitle(familyText("chat.new.title"))
    .task(id: revision) { await load() }
  }

  @ViewBuilder private func form(_ loaded: Loaded) -> some View {
    let plan = plan(loaded)
    if loaded.people.isEmpty { NessieNotice(familyText("chat.new.nobody")) }
    FamilyChoiceList(
      people: loaded.people, helpers: loaded.helpers, chosenPeople: $people, chosenHelpers: $helpers)
    if case .group = plan {
      NessieFormField(familyText("chat.new.name"), help: familyText("chat.new.nameHint")) {
        NessieTextField(familyText("chat.new.namePlaceholder"), text: $name)
      }
      .nessiePageMargin()
    }
    if case .oneToOneOnly(let id) = plan, let helper = loaded.helpers.first(where: { $0.id == id }) {
      NessieNotice(familyText("chat.new.oneToOneOnly", ["name": FamilyChatChoices.name(helper: helper)]))
    }
    if failed { FamilyRefusalLine(text: familyText("chat.new.failed")) }
    NessieButton(
      familyText(busy ? "chat.new.starting" : "chat.new.start"), variant: .primary, fullWidth: true,
      isLoading: busy
    ) { start(plan, loaded) }
    .disabled(!ready(plan, loaded) || busy)
    .nessiePageMargin()
  }

  private func plan(_ loaded: Loaded) -> Plan {
    let userIDs = loaded.people.map(\.id).filter(people.contains)
    let agentIDs = loaded.helpers.map(\.id).filter(helpers.contains)
    let total = userIDs.count + agentIDs.count
    if total == 0 { return .empty }
    if total == 1 { return .oneToOne(people: userIDs, helpers: agentIDs) }
    let alone = loaded.helpers.first {
      agentIDs.contains($0.id) && ($0["dmAddressable"].yes || $0["systemManaged"].yes || !loaded.parent)
    }
    if let alone { return .oneToOneOnly(alone.id) }
    return .group(people: userIDs, helpers: agentIDs)
  }

  private func ready(_ plan: Plan, _ loaded: Loaded) -> Bool {
    guard loaded.home != nil else { return false }
    switch plan {
    case .oneToOne, .group: return true
    case .empty, .oneToOneOnly: return false
    }
  }

  private func start(_ plan: Plan, _ loaded: Loaded) {
    guard let home = loaded.home, ready(plan, loaded), !busy else { return }
    busy = true
    failed = false
    Task { @MainActor in
      defer { busy = false }
      do {
        let channel = try await create(plan, home: home)
        guard !Task.isCancelled, api.isActive, !channel.isEmpty else { return }
        screen.navigate(FamilyRoute.conversation(channel))
      } catch {
        failed = !Task.isCancelled && api.isActive
      }
    }
  }

  @MainActor private func create(_ plan: Plan, home: ChatValue) async throws -> String {
    switch plan {
    case .empty, .oneToOneOnly:
      return ""
    case .oneToOne(let userIDs, let agentIDs):
      return try await api.get(
        "/api/v1/messaging/channels/conversations", "POST", ["userIds": userIDs, "agentIds": agentIDs]
      ).id
    case .group(let userIDs, let agentIDs):
      if made.isEmpty {
        let alphabet = "0123456789abcdefghijklmnopqrstuvwxyz"
        let suffix = String((0..<8).compactMap { _ in alphabet.randomElement() })
        made = try await api.get(
          "/api/v1/messaging/channels", "POST",
          [
            "label": "chat-" + suffix, "projectId": home["projectId"].text, "teamId": home["teamId"].text,
            "visibility": "protected",
          ]
        ).id
      }
      let topic = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
      if !topic.isEmpty {
        try await api.get("/api/v1/messaging/channels/" + made, "PATCH", ["topic": topic])
      }
      try await FamilyChatWrites.add(api, channelID: made, people: userIDs, helpers: agentIDs)
      return made
    }
  }

  @MainActor private func load() async {
    do {
      async let users = api.get("/api/v1/identity/users")
      async let agents = api.get("/api/v1/agents?scope=all")
      async let viewer = FamilyViewer.load(api)
      let channels = try await api.get("/api/v1/messaging/channels").items
      let person = try await viewer
      let loaded = Loaded(
        people: FamilyChatChoices.people(try await users.items, viewer: person.userID),
        helpers: FamilyChatChoices.helpers(try await agents.items, parent: person.parent),
        home: FamilyHousehold.mainChat(channels), parent: person.parent)
      guard !Task.isCancelled, api.isActive else { return }
      if !arrived {
        arrived = true
        people = Set(screen.route.queryValues("person"))
        helpers = Set(screen.route.queryValues("helper"))
      }
      phase = .loaded(loaded)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("chat.error"))
    }
  }
}
