import NessieUI
import SwiftUI

/// `/family/chat/:id` — one chat and its reply threads: the existing conversation, with its
/// messages, composer, files, reactions and cards, under the family's own header. The composer
/// is the family's because the account says so (`ChatComposerPolicy.forSession`).
struct FamilyConversationPage: View {
  let screen: FamilyScreen

  private enum Phase {
    case loading
    case failed
    case missing
    case open(FamilyOpenChat)
  }

  @EnvironmentObject private var palette: ChatPalette
  @State private var phase = Phase.loading
  @State private var revision = 0
  @State private var dialog: FamilyChatDialog?
  @State private var refused = false

  private var api: ChatAPI { screen.api }

  var body: some View {
    Group {
      switch phase {
      case .loading:
        NessieScreen(surface: .grouped) { NessieSkeleton(.detail) }
      case .failed:
        NessieScreen(surface: .grouped) {
          NessieErrorState(familyText("chat.error")) { revision += 1 }
        }
      case .missing:
        NessieScreen(surface: .grouped) {
          NessieEmptyState(familyText("chat.missing"), icon: .message)
        }
      case .open(let open):
        conversation(open)
      }
    }
    .navigationTitle(title)
    .task(id: revision) { await load() }
    .task(id: screen.route.path) { answerNamedCall() }
  }

  private var title: String {
    if case .open(let open) = phase { return FamilyChats.name(open.chat) }
    return familyText("chat.title")
  }

  private func conversation(_ open: FamilyOpenChat) -> some View {
    VStack(spacing: 0) {
      if !open.subtitle.isEmpty && open.root == nil {
        Text(open.subtitle).font(.caption).foregroundStyle(palette.textMuted).lineLimit(1)
          .frame(maxWidth: .infinity).padding(.horizontal, NessieSpace.s16).padding(.vertical, NessieSpace.s4)
      }
      ChatSupervisionNotice(
        api: api, channelID: open.chat.id, family: true, supervised: open.viewer.supervised)
      if refused { FamilyRefusalLine(text: familyText("chat.manage.failed")) }
      ChatConversation(
        api: api, channel: open.chat.channel, thread: open.thread, root: open.root,
        agents: open.directory.agents, mentions: open.directory.mentions, navigate: screen.navigate,
        targetMessage: screen.route.queryValue("message") ?? screen.route.queryValue("messageId")
          ?? api.highlightMessageID,
        directAgentID: open.chat.kind == .helper ? open.chat.helpers.first?.id : nil,
        conversationChanged: { changed in if changed { revision += 1 } }
      )
      .id(open.thread + "/" + (open.root ?? ""))
      .environment(\.chatSurfaceCopy, surfaceCopy(open))
    }
    .background { palette.surface.ignoresSafeArea(edges: .bottom) }
    .environment(\.chatAPI, api)
    .nessieTheme(palette.conversationTheme)
    .environment(\.nessieStrings, palette.conversationStrings)
    .toolbar {
      let sections = menu(open)
      if !sections.isEmpty {
        NessieBarItems { NessieMoreButton(sections: sections) }
      }
    }
    .modifier(
      FamilyChatManage(
        api: api, open: open, dialog: $dialog, changed: { revision += 1 },
        left: { screen.back() }))
  }

  private func surfaceCopy(_ open: FamilyOpenChat) -> ChatSurfaceCopy {
    let starters = open.starterKey.map { key in
      AnyView(FamilyChatStarters(api: api, open: open, key: key))
    }
    return ChatSurfaceCopy(placeholder: open.placeholder, emptyConversation: starters)
  }

  private func menu(_ open: FamilyOpenChat) -> [[NessieMenuItem]] {
    guard open.root == nil else { return [] }
    var sections: [[NessieMenuItem]] = []
    if open.chat.channel["viewerIsMember"] != .flag(false) {
      let muted = open.chat.channel["muted"].yes
      sections.append([NessieMenuItem(L(muted ? "Unmute" : "Mute"), icon: .mute) { mute(open, !muted) }])
    }
    if open.managed {
      sections.append([
        NessieMenuItem(familyText("chat.manage.rename"), icon: .pencil) { dialog = .rename },
        NessieMenuItem(familyText("chat.manage.addPeople"), icon: .users) { dialog = .add },
        NessieMenuItem(familyText("chat.manage.leave"), destructive: true) { dialog = .leave },
      ])
    }
    return sections
  }

  private func mute(_ open: FamilyOpenChat, _ muted: Bool) {
    Task { @MainActor in
      do {
        try await api.get(
          "/api/v1/messaging/channels/" + open.chat.id + "/notifications", "PATCH", ["muted": muted])
        refused = false
        revision += 1
      } catch {
        refused = !Task.isCancelled && api.isActive
      }
    }
  }

  private func answerNamedCall() {
    guard let callID = screen.route.queryValue("incomingCall") else { return }
    CallRingCenter.shared.present(callID: callID, channelID: screen.route.value(2))
  }

  /// Paints from what is already known, then reads the room again.
  @MainActor private func load() async {
    if case .loading = phase,
      let kept = ChatSeeds.shared.directory(api.generation),
      let users = api.cachedGet("/api/v1/identity/users")?.items,
      let account = api.cachedGet("/api/auth/me") {
      let team = api.teams.first { $0.id == api.teamID }?.label ?? ""
      let viewer = FamilyViewer(account: account, teamID: api.teamID, teamName: team)
      if let open = FamilyOpenChat(
        route: screen.route, directory: kept, users: users, viewer: viewer) {
        phase = .open(open)
      }
    }
    do {
      async let users = api.get("/api/v1/identity/users")
      async let viewer = FamilyViewer.load(api)
      let directory = try await ChatDirectory.read(api)
      let open = FamilyOpenChat(
        route: screen.route, directory: directory, users: try await users.items, viewer: try await viewer)
      guard !Task.isCancelled, api.isActive else { return }
      ChatSeeds.shared.remember(directory, generation: api.generation)
      phase = open.map(Phase.open) ?? .missing
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .open = phase, (error as? ChatFailure)?.refusedDefinitively != true { return }
      phase = .failed
    }
  }
}
