import SwiftUI

/// What a conversation page is called and what its bar offers, from whatever is known so far.
/// The page uses it while it draws; the stack uses it before the page exists.
struct ChatPageIdentity {
  let path: String
  let directory: ChatDirectory?

  var parts: [String] { ChatPath.parts(path) }
  /// The message a link asks the conversation to open at.
  var targetMessage: String? { ChatPath.message(path) }
  var channel: ChatValue? { parts.count >= 2 ? directory?.channels.first { $0.id == parts[1] } : nil }
  var roomAgent: ChatValue? { channel.flatMap { directory?.agent(for: $0) } }
  var thread: String { parts.count > 3 ? parts[3] : channel?["defaultThreadId"].text ?? "" }
  var root: String? { parts.count > 5 ? parts[5] : nil }

  var title: String {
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

  /// What starring this conversation stars, as the Channels menu lists it: the person of a DM,
  /// the agent of an agent's room, otherwise the room itself.
  var starTarget: (type: String, id: String)? {
    guard let channel else { return nil }
    let person = channel["dmUserId"].text
    if channel["type"].text == "dm", !person.isEmpty, channel["systemChannelType"].text.isEmpty {
      return ("user", person)
    }
    if let agent = roomAgent, !agent.id.isEmpty, channel["type"].text == "dm" { return ("agent", agent.id) }
    return ("channel", channel.id)
  }

  func isStarred(_ target: (type: String, id: String), me: ChatValue, favorites: [ChatValue]) -> Bool {
    let starred = me["user"]["preferences"]["starred"].items
    return starred.contains { $0["type"].text == target.type && $0.id == target.id }
      || favorites.contains { $0["targetType"].text == target.type && $0["targetId"].text == target.id }
      || (target.type != "channel" && channel.map { room in starred.contains { $0.id == room.id } } == true)
  }

  var searchPath: String? { channel.map { "/channels/" + $0.id + "/search" } }

  var infoPath: String? {
    guard let channel, directory?.assistant["channel"].id != channel.id, channel["scope"].text != "clients"
    else { return nil }
    let room = "/channels/" + channel.id
    return room + (parts.count >= 4 && parts[2] == "threads" ? "/threads/" + thread : "") + "/info"
  }

  func bar(me: ChatValue, favorites: [ChatValue]) -> ChatPageBarState {
    ChatPageBarState(
      title: title, starred: starTarget.map { isStarred($0, me: me, favorites: favorites) },
      searchPath: searchPath, infoPath: infoPath)
  }
}

struct ChatPageBarState: Equatable {
  var title: String
  /// Nil when this page has nothing to star.
  var starred: Bool?
  var searchPath: String?
  var infoPath: String?
}

/// A page hosted by the phone's navigation stack tells that stack's bar what to show,
/// and the bar tells the page what was pressed. The stack sets the bar before the push,
/// so nothing in it arrives late.
final class ChatPageBar: ObservableObject {
  @Published var state: ChatPageBarState
  var toggleStar: () -> Void = {}
  var open: (String) -> Void = { _ in }
  var openInWeb: () -> Void = {}
  init(_ state: ChatPageBarState) { self.state = state }
}

struct NativeChatPage: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let path: String
  let action: ChatAction
  /// The stack that hosts this page draws its bar; standing alone, the page draws its own.
  let bar: ChatPageBar?
  @State private var directory: ChatDirectory?
  @State private var updatedMe: ChatValue?
  private var me: ChatValue { updatedMe ?? directory?.me ?? .null }
  private var channels: [ChatValue] { directory?.channels ?? [] }
  private var agents: [ChatValue] { directory?.agents ?? [] }
  @State private var account = false
  @State private var confirmWebHandoff = false
  @State private var accountExit: (id: String, value: String)?
  @State private var problem: String?
  @State private var loadedOwner: String?
  @State private var favorites: [ChatValue]
  init(api: ChatAPI, path: String, action: @escaping ChatAction, bar: ChatPageBar? = nil) {
    self.api = api
    self.path = path
    self.action = action
    self.bar = bar
    // What the list this page was opened from already read is enough to draw it at once.
    _directory = State(initialValue: api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation))
    _favorites = State(initialValue: ChatSeeds.shared.favorites(api.generation))
    _problem = State(initialValue: api.preparationProblem)
    _loadedOwner = State(initialValue: api.preparedDirectory != nil || api.preparationProblem != nil ? api.owner : nil)
  }
  private var identity: ChatPageIdentity { ChatPageIdentity(path: path, directory: directory) }
  private var parts: [String] { identity.parts }
  private var channel: ChatValue? { identity.channel }
  private var roomAgent: ChatValue? { identity.roomAgent }
  private var thread: String { identity.thread }
  private var root: String? { identity.root }
  private func go(_ path: String) { action("navigate", path) }
  private func openInWeb() {
    if let channel, parts.count != 3 {
      let draftThread = roomAgent != nil && parts.count == 2 ? nil : thread
      if api.drafts.hasDraft(channel: channel.id, thread: draftThread, replyRoot: root) {
        confirmWebHandoff = true
        return
      }
    }
    action("present-web", "")
  }
  @MainActor private func load() async {
    do {
      // A page drawn from what was already known has its conversation loading its own messages.
      let fresh = try await api.preparePage(transcript: directory == nil)
      directory = fresh
      ChatSeeds.shared.remember(fresh, generation: api.generation)
      updatedMe = nil
      loadedOwner = api.owner
      problem = nil
      if let latest = (try? await api.get("/api/favorites"))?.items {
        favorites = latest
        ChatSeeds.shared.remember(favorites: latest, generation: api.generation)
      }
    } catch where !Task.isCancelled && api.isActive {
      if directory == nil { problem = error.localizedDescription }
    } catch {}
  }
  private var starred: [ChatValue] { me["user"]["preferences"]["starred"].items }
  private var barState: ChatPageBarState { identity.bar(me: me, favorites: favorites) }
  /// Favourites, as the web stars them; an older preference entry for the same item is cleared on unstar.
  private func toggleStar() {
    guard let target = identity.starTarget else { return }
    let on = !identity.isStarred(target, me: me, favorites: favorites)
    Task {
      do {
        let roomID = channel?.id ?? ""
        let inPreferences = starred.contains { ($0["type"].text == target.type && $0.id == target.id) || $0.id == roomID }
        if !on && inPreferences {
          let kept = starred.filter { !(($0["type"].text == target.type && $0.id == target.id) || $0.id == roomID) }
            .map { ["type": $0["type"].text, "id": $0.id] }
          updatedMe = try await api.get("/api/auth/me/preferences", "PATCH", ["starred": kept])
        }
        _ = try? await api.page("/api/favorites/" + target.type + "/" + target.id, on ? "PUT" : "DELETE")
        favorites = (try? await api.get("/api/favorites"))?.items ?? favorites
        ChatSeeds.shared.remember(favorites: favorites, generation: api.generation)
      } catch { problem = error.localizedDescription }
    }
  }
  @ViewBuilder private var content: some View {
    if let problem {
      VStack {
        Text(problem)
        Button(L("Try again")) { Task { await load() } }
      }
    } else if let directory, path == "/threads" || path == "/unread-messages" {
      ChatInbox(
        api: api, channels: channels, agents: agents, mentions: directory.mentions,
        unreadMessages: path == "/unread-messages", navigate: go)
    } else if let channel, parts.count == 3 {
      ChannelDetails(api: api, channel: channel, section: parts[2], navigate: go)
    } else if let channel, let agent = roomAgent, parts.count == 2 {
      AgentChatHome(api: api, channel: channel, agent: agent, navigate: go)
    } else if let directory, let channel, !thread.isEmpty {
      ChatConversation(
        api: api, channel: channel, thread: thread, root: root, agents: agents,
        mentions: directory.mentions, navigate: go, targetMessage: identity.targetMessage
      )
      // Another conversation never inherits this one's messages, scroll place or live runs.
      .id(thread + "/" + (root ?? ""))
    } else if directory == nil {
      ProgressView()
    } else {
      Text(L("Conversation unavailable"))
    }
  }
  var body: some View {
    Group {
      if path == "/account-menu" {
        Color.clear.onAppear { account = true }
      } else {
        content
          .frame(maxWidth: .infinity, maxHeight: .infinity)
          .foregroundStyle(palette.text)
          .tint(palette.link)
          .background(palette.surface)
          .modifier(ChatPageChrome(
            enabled: bar == nil, state: barState, toggleStar: toggleStar, open: go, openInWeb: openInWeb))
          .environment(\.colorScheme, palette.contentScheme)
          .accessibilityIdentifier("nessie.native.chat")
          .task(id: api.owner) { if loadedOwner != api.owner { await load() } }
          .onChange(of: barState, initial: true) { _, state in
            guard let bar else { return }
            bar.toggleStar = toggleStar
            bar.open = go
            bar.openInWeb = openInWeb
            if bar.state != state { bar.state = state }
          }
      }
    }
    .background(NativeChatStatusInkObserver())
    .alert(L("Open in web"), isPresented: $confirmWebHandoff) {
      Button(L("Open in web")) { action("present-web", "") }
      Button(L("Cancel"), role: .cancel) {}
    } message: {
      Text(L("Your draft stays in the app."))
    }
    .sheet(
      isPresented: $account,
      onDismiss: {
        NativeChatStatusInk.refresh?()
        if let exit = accountExit {
          accountExit = nil
          action(exit.id, exit.value)
        } else if path == "/account-menu" {
          action("close", "")
        }
      }
    ) {
      ChatAccountMenu(
        api: api,
        action: { id, value in
          // Finish UIKit's sheet dismissal before replacing its presenting screen.
          if id == "navigate" || id == "present-account-web" {
            accountExit = (id, value)
          } else {
            action(id, value)
          }
        },
        close: { account = false })
        .background(NativeChatStatusInkObserver())
    }
    .tint(palette.link)
  }
}

/// The bar a page draws for itself where no navigation stack draws one for it.
private struct ChatPageChrome: ViewModifier {
  @EnvironmentObject private var palette: ChatPalette
  let enabled: Bool
  let state: ChatPageBarState
  let toggleStar: () -> Void
  let open: (String) -> Void
  let openInWeb: () -> Void

  func body(content: Content) -> some View {
    if enabled {
      content
        .navigationTitle(state.title).navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(palette.rail, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(palette.railScheme, for: .navigationBar)
        .toolbar {
          if let on = state.starred {
            ToolbarItem(placement: .navigationBarTrailing) {
              Button(action: toggleStar) {
                Image(systemName: on ? "star.fill" : "star").foregroundStyle(palette.railInk)
              }
              .accessibilityLabel(L(on ? "Remove from Starred" : "Add to Starred"))
              .accessibilityIdentifier("nessie.native.chat.star")
            }
          }
          ToolbarItem(placement: .navigationBarTrailing) {
            Menu {
              if let search = state.searchPath { Button(L("Search messages")) { open(search) } }
              if let info = state.infoPath { Button(L("Channel information")) { open(info) } }
              Button(L("Open in web"), action: openInWeb)
            } label: {
              Image(systemName: "ellipsis.circle").foregroundStyle(palette.railInk)
                .accessibilityLabel(L("More actions"))
            }
          }
        }
        .tint(palette.railInk)
    } else {
      content
    }
  }
}
