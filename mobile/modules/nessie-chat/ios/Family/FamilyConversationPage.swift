import NessieFamilyUI
import NessieUI
import SwiftUI

/// `/family/chat/:id` — one chat: who it is with, that parents can read it when they can, lines
/// to start with in a helper's empty chat, and the conversation itself, which is the app's own
/// transcript and message box with the family's plain set of tools.
struct FamilyConversationPage: View {
  let api: ChatAPI
  let channelID: String
  /// The thread and message a reply address names; nil for the chat itself.
  let replyThread: String?
  let replyRoot: String?
  let navigate: (String) -> Void
  let replace: (String) -> Void

  struct Loaded {
    let directory: ChatDirectory
    let chat: FamilyChat
    let users: [ChatValue]
    let helpers: [FamilyHelper]
    /// Nobody has said anything yet.
    let empty: Bool
    let notice: String?
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var missing = false
  @State private var revision = 0
  @State private var said = 0
  @State private var sending = false
  @State private var refusal: String?
  @State private var sheet: FamilyChatManage.Sheet?

  private var loaded: Loaded? {
    if case .loaded(let value) = phase { return value }
    return nil
  }

  var body: some View {
    Group {
      if missing {
        FamPage {
          FamEmpty(familyText("chat.missing"), icon: .conversations) {
            FamButton(familyText("chat.backToChats"), tone: .quiet) { replace(FamilyRoute.chats) }
          }
          .nessiePageMargin()
        }
      } else {
        switch phase {
        case .loading: FamPage { FamWaiting(rows: 6).nessiePageMargin() }
        case .failed(let message):
          FamPage { FamWaiting(failed: message) { revision += 1 }.nessiePageMargin() }
        case .loaded(let loaded): conversation(loaded)
        }
      }
    }
    .navigationTitle(loaded.map { FamilyChats.name($0.chat) } ?? familyText("chat.title"))
    .toolbar {
      if let loaded, manages(loaded.chat) {
        ToolbarItem(placement: .topBarTrailing) {
          NessieMoreButton(items: [
            NessieMenuItem(familyText("chat.manage.rename"), icon: .pencil) { sheet = .rename },
            NessieMenuItem(familyText("chat.manage.addPeople"), icon: .personAdd) { sheet = .add },
            NessieMenuItem(familyText("chat.manage.leave"), icon: .signOut, destructive: true) { sheet = .leave }
          ])
          .accessibilityLabel(familyText("chat.manage.menu"))
        }
      }
    }
    .modifier(FamilyChatManage(
      api: api, chat: loaded?.chat, users: loaded?.users ?? [], helpers: loaded?.helpers ?? [], sheet: $sheet,
      changed: { revision += 1 }, left: { replace(FamilyRoute.chats) }))
    .task(id: revision) { await load() }
  }

  /// A chat the family made can be renamed, grown and left by whoever may manage it; the family
  /// chat and a one-to-one cannot.
  private func manages(_ chat: FamilyChat) -> Bool {
    chat.kind == .group && chat.channel["type"].text == "standard" && chat.channel["viewerCanManage"].yes
  }

  private func conversation(_ loaded: Loaded) -> some View {
    let channel = loaded.chat.channel
    let thread = replyRoot == nil ? channel["defaultThreadId"].text : replyThread ?? ""
    return VStack(alignment: .leading, spacing: 0) {
      if let notice = loaded.notice {
        Text(notice).famText(.small, \.inkMuted).multilineTextAlignment(.center)
          .frame(maxWidth: .infinity).padding(.vertical, 6).nessiePageMargin()
      }
      if let refusal { FamilyRefusal(refusal).nessiePageMargin() }
      if loaded.empty, said == 0, replyRoot == nil, let key = starterKey(loaded) {
        starters(key, thread: thread)
      }
      ChatConversation(
        api: api, channel: channel, thread: thread, root: replyRoot, agents: loaded.directory.agents,
        mentions: loaded.directory.mentions, navigate: open, activityOnly: true
      )
      .id(thread + "/" + (replyRoot ?? "") + "/" + String(said))
    }
    .toolbar {
      // Who it is with, under the chat's name.
      ToolbarItem(placement: .principal) {
        VStack(spacing: 0) {
          Text(FamilyChats.name(loaded.chat)).famText(.item, \.ink, weight: .semibold)
          if replyRoot == nil, let subtitle = subtitle(loaded) {
            Text(subtitle).famText(.small, \.inkMuted)
          }
        }
        .lineLimit(1)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
      }
    }
    .environment(\.chatSurfaceCopy, ChatSurfaceCopy(placeholder: placeholder(loaded.chat)))
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.conversation")
  }

  /// Where the conversation wants to go (a reply thread, a chat with whoever wrote), as the
  /// family's own address. Anything the family does not show is not opened.
  private func open(_ path: String) {
    if let family = FamilyAddresses.family(path) { navigate(family) }
  }

  private func subtitle(_ loaded: Loaded) -> String? {
    let chat = loaded.chat
    switch chat.kind {
    case .family: return familyText("chat.everyone")
    case _ where chat.personalAssistant: return familyText("chat.nessieRole")
    case .helper:
      let job = loaded.helpers.first { $0.id == chat.helpers.first?.id }?.job ?? ""
      return job.isEmpty ? nil : job
    case .group:
      let names = chat.people.map { FamilyWeek.firstName($0["displayName"].text) }.filter { !$0.isEmpty }
        + chat.helpers.map { $0["name"].text }
      return names.isEmpty ? nil : familyList(names)
    case .person: return nil
    }
  }

  private func placeholder(_ chat: FamilyChat) -> String {
    chat.kind == .family
      ? familyText("chat.composer.family") : familyText("chat.composer.chat", ["name": FamilyChats.name(chat)])
  }

  /// Whose first lines an empty chat offers: the person's Nessie, or a helper from Nessie's shelf.
  private func starterKey(_ loaded: Loaded) -> String? {
    let chat = loaded.chat
    guard chat.kind == .helper else { return nil }
    if chat.personalAssistant { return "nessie" }
    guard chat.helpers.count == 1 else { return nil }
    return loaded.helpers.first { $0.id == chat.helpers[0].id }?.key
  }

  private func starters(_ key: String, thread: String) -> some View {
    VStack(spacing: 0) {
      if let portrait = FamilyArt.helper(key) {
        portrait.resizable().scaledToFit().frame(height: FamSize.discHero).accessibilityHidden(true)
      }
      Text(familyText(key == "nessie" ? "chat.nessieRole" : "helpers.helper." + key + ".about"))
        .famText(.body, \.inkMuted).multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: 420)
        .padding(.top, FamSpace.inner)
      Text(familyText("chat.starters.title")).famText(.strong, \.ink)
        .padding(.top, FamSpace.page).padding(.bottom, FamSpace.tight)
        .accessibilityAddTraits(.isHeader)
      ForEach(["one", "two", "three"], id: \.self) { which in
        let line = familyText("chat.starters." + key + "." + which)
        FamButton(line, tone: .quiet, isWide: true) { say(line, thread: thread) }
          .disabled(sending)
          .padding(.top, FamSpace.small)
      }
    }
    .frame(maxWidth: 480)
    .frame(maxWidth: .infinity)
    .padding(.vertical, FamSpace.pad)
    .nessiePageMargin()
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.conversation.starters")
  }

  /// A starter is said as the person's own message; the conversation then shows it and the answer.
  private func say(_ line: String, thread: String) {
    guard !sending, !thread.isEmpty else { return }
    sending = true
    refusal = nil
    Task { @MainActor in
      defer { sending = false }
      do {
        try await FamilyHelpers.say(line, thread: thread, api)
        guard api.isActive else { return }
        said += 1
      } catch {
        guard api.isActive else { return }
        refusal = familyText("chat.manage.failed")
      }
    }
  }

  @MainActor private func load() async {
    do {
      async let people = try? api.get("/api/v1/identity/users")
      async let listings = try? FamilyHelpers.recruits(api)
      async let mark = try? api.get(
        "/api/v1/identity/channels/" + ClientsLink.segment(channelID) + "/supervision")
      async let assistant = try? api.get("/api/v1/messaging/personal-assistant")
      let directory = try await ChatDirectory.read(api)
      let users = await people?.items ?? []
      let chats = FamilyChats.build(
        channels: directory.channels, users: users, agents: directory.agents, viewer: api.userID,
        assistantChannel: await assistant?["channel"].id ?? "")
      let helpers = FamilyHelpers.build(agents: directory.agents, recruits: await listings ?? [])
      let supervision = await mark
      guard !Task.isCancelled, api.isActive else { return }
      guard let chat = chats.first(where: { $0.id == channelID }) else {
        missing = true
        return
      }
      var empty = false
      let thread = chat.channel["defaultThreadId"].text
      if chat.kind == .helper, replyRoot == nil, UUID(uuidString: thread) != nil {
        empty = (try? await ChatTranscriptPage.read(api, thread: thread, root: nil))?.messages.isEmpty ?? false
      }
      guard !Task.isCancelled, api.isActive else { return }
      missing = false
      phase = .loaded(Loaded(
        directory: directory, chat: chat, users: users, helpers: helpers, empty: empty,
        notice: Self.notice(supervision ?? .null, users: users, viewer: api.userID)))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("chat.error"))
    }
  }

  /// "Sarah and Tom can read this chat", when they can, and that there are rules for helpers
  /// here, when a parent wrote some: only that they exist, never what they say.
  private static func notice(_ supervision: ChatValue, users: [ChatValue], viewer: String) -> String? {
    var lines: [String] = []
    if supervision["readableBySupervisors"].yes {
      let parents = users.filter {
        $0.id != viewer && $0["deactivatedAt"].text.isEmpty && ["owner", "admin"].contains($0["role"].text)
      }.map { $0["displayName"].text.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        .prefix(3)
      lines.append(parents.isEmpty
        ? familyText("shell.supervision.noticeFallback")
        : familyCount("shell.supervision.notice", parents.count, ["names": familyList(Array(parents))]))
    }
    if supervision["guidanceForYou"].yes { lines.append(familyText("shell.memberRules.notice")) }
    return lines.isEmpty ? nil : lines.joined(separator: "\n")
  }
}
