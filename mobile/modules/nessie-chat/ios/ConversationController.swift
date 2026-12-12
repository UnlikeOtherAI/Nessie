import SwiftUI
import UIKit

enum ConversationSheet: String, Identifiable {
  case people, reminders, agent
  var id: String { rawValue }
}

enum ConversationPrompt: Identifiable {
  case rename, leave, archive, callStarted(URL), failure(String)

  var id: String {
    switch self {
    case .rename: return "rename"
    case .leave: return "leave"
    case .archive: return "archive"
    case .callStarted: return "call"
    case .failure: return "failure"
    }
  }
}

/// What the conversation's header reads from the server and does for the person: the same
/// requests the web header's controls and its Details make, so a refusal is the server's.
@MainActor
final class ConversationController: ObservableObject {
  @Published private(set) var extras = ConversationExtras()
  @Published var sheet: ConversationSheet?
  @Published var prompt: ConversationPrompt?
  @Published var renameDraft = ""
  /// Where a sheet that closes sends the person, once UIKit has finished dismissing it.
  var afterSheet: String?
  let api: ChatAPI
  var identity: () -> ChatPageIdentity = { ChatPageIdentity(path: "", directory: nil) }
  var navigate: (String) -> Void = { _ in }
  var openWeb: () -> Void = {}
  var toggleStar: () -> Void = {}
  var channelChanged: (ChatValue) -> Void = { _ in }
  private var loadedKey = ""

  init(api: ChatAPI) { self.api = api }

  private func read(_ path: String) async -> ChatValue? { try? await api.get(path) }

  /// Reads what the header needs beyond the directory. Each read stands alone: one that fails
  /// leaves its control out rather than the whole header.
  func load() async {
    guard let context = identity().conversationContext else { return }
    let key = context.channel.id + "/" + context.thread
    if key != loadedKey {
      loadedKey = key
      extras = ConversationExtras()
    }
    async let record = readConversation(context)
    async let people = readMemberCount(context)
    async let reminders = readReminders(context)
    async let voice = readVoice(context)
    async let call = readCall(context)
    let (nextRecord, nextPeople, nextReminders, nextVoice, nextCall) = await (record, people, reminders, voice, call)
    guard !Task.isCancelled, key == loadedKey else { return }
    var next = extras
    next.conversation = nextRecord
    next.memberCount = nextPeople
    next.hasReminders = nextReminders
    next.voiceAvailable = nextVoice
    next.call = nextCall
    extras = next
  }

  private func readConversation(_ context: ConversationContext) async -> ChatValue? {
    guard !context.thread.isEmpty, context.thread != context.channel["defaultThreadId"].text else { return nil }
    return await read("/api/v1/agents/threads/" + context.thread + "/conversation")
  }

  private func readMemberCount(_ context: ConversationContext) async -> Int? {
    guard !context.isAssistant else { return nil }
    return await read("/api/v1/messaging/channels/" + context.channel.id + "/members")?.items.count
  }

  private func readReminders(_ context: ConversationContext) async -> Bool {
    guard context.canOpenDetails, !context.thread.isEmpty,
      let list = await read("/api/v1/messaging/threads/" + context.thread + "/reminders")
    else { return false }
    return !list["reminders"].items.isEmpty || !list["nextCursor"].text.isEmpty
  }

  private func readVoice(_ context: ConversationContext) async -> Bool {
    guard context.isAssistant || context.agent != nil, !context.thread.isEmpty else { return false }
    return await read("/api/v1/messaging/voice/capability")?["available"].yes ?? false
  }

  private func readCall(_ context: ConversationContext) async -> ConversationCall? {
    guard !context.isAssistant, let value = await read("/api/v1/messaging/channels/" + context.channel.id + "/call")
    else { return nil }
    return ConversationCall(value, me: context.userID)
  }

  func setHasReminders(_ value: Bool) { extras.hasReminders = value }

  func perform(_ command: ConversationCommand) {
    let page = identity()
    switch command {
    case .favorite: toggleStar()
    case .web: openWeb()
    case .search: if let path = page.searchPath { navigate(path) }
    case .details: if let path = page.infoPath { navigate(path) }
    case .reminders: sheet = .reminders
    case .people: sheet = .people
    case .agent: sheet = .agent
    case .rename:
      let record = extras.conversation
      renameDraft = record?["titleIsDefault"].yes == true ? "" : record?["title"].text ?? ""
      prompt = .rename
    case .leave: prompt = .leave
    case .archive:
      guard let context = page.conversationContext else { return }
      if context.isArchived { attempt { try await self.archive(context, archived: false) } } else { prompt = .archive }
    case .join, .mute, .call, .endCall:
      guard let context = page.conversationContext else { return }
      attempt {
        switch command {
        case .join: try await self.join(context)
        case .mute: try await self.mute(context)
        case .call: try await self.call(context)
        default: try await self.endCall(context)
        }
      }
    }
  }

  func confirmLeave() {
    guard let context = identity().conversationContext else { return }
    attempt { try await self.leave(context) }
  }

  func confirmArchive() {
    guard let context = identity().conversationContext else { return }
    attempt { try await self.archive(context, archived: true) }
  }

  func saveRename() {
    guard let context = identity().conversationContext else { return }
    attempt { try await self.rename(context) }
  }

  func openCall(_ url: URL) { UIApplication.shared.open(url) }

  private func attempt(_ work: @escaping () async throws -> Void) {
    Task {
      do { try await work() } catch { if api.isActive { prompt = .failure(error.localizedDescription) } }
    }
  }

  private func join(_ context: ConversationContext) async throws {
    try await api.get("/api/v1/messaging/channels/" + context.channel.id + "/join", "POST", [:])
    await refreshChannel(context.channel.id)
  }

  private func mute(_ context: ConversationContext) async throws {
    try await api.get(
      "/api/v1/messaging/channels/" + context.channel.id + "/notifications", "PATCH", ["muted": !context.isMuted])
    await refreshChannel(context.channel.id)
  }

  private func archive(_ context: ConversationContext, archived: Bool) async throws {
    let updated = try await api.get("/api/v1/messaging/channels/" + context.channel.id + (archived ? "/archive" : "/unarchive"), "POST", [:])
    if !updated.id.isEmpty {
      channelChanged(updated)
      NotificationCenter.default.post(name: Notification.Name("NessieChannelsShouldReload"), object: nil)
      await load()
    } else {
      await refreshChannel(context.channel.id)
    }
  }

  /// A person may always remove themselves from a channel they are in; the server holds that rule.
  private func leave(_ context: ConversationContext) async throws {
    try await api.get("/api/v1/messaging/channels/" + context.channel.id + "/members/" + context.userID, "DELETE")
    navigate("/channels")
  }

  private func rename(_ context: ConversationContext) async throws {
    let title = renameDraft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty, title.count <= 80, title != extras.conversation?["title"].text else { return }
    try await api.get("/api/v1/agents/threads/" + context.thread, "PATCH", ["title": title])
    if let record = await read("/api/v1/agents/threads/" + context.thread + "/conversation") { extras.conversation = record }
  }

  private func call(_ context: ConversationContext) async throws {
    if context.voiceCallSupported(extras) {
      try await ChatVoiceProvisioner.startCall(api: api, context: context, agent: context.voiceAgent())
      return
    }
    if let url = extras.call?.url {
      _ = await UIApplication.shared.open(url)
      return
    }
    guard (extras.memberCount ?? 0) >= 2, extras.call == nil, !extras.callStarting else { return }
    extras.callStarting = true
    defer { extras.callStarting = false }
    let record = try await api.get("/api/v1/messaging/channels/" + context.channel.id + "/call", "POST", [:])
    extras.call = ConversationCall(record, me: context.userID)
    if let url = extras.call?.url { prompt = .callStarted(url) }
  }

  private func endCall(_ context: ConversationContext) async throws {
    guard let call = extras.call, call.startedByMe else { return }
    if call.status == "ringing" {
      try await api.get("/api/v1/messaging/calls/" + call.id + "/cancel", "POST", [:])
    } else {
      try await api.get("/api/v1/messaging/channels/" + context.channel.id + "/call", "DELETE")
    }
    extras.call = await readCall(context)
  }

  /// The channel's record as the server holds it after a change, so the bar shows what is true.
  private func refreshChannel(_ id: String) async {
    if let detail = await read("/api/v1/messaging/channels/" + id), !detail["channel"].id.isEmpty {
      channelChanged(detail["channel"])
      await load()
      return
    }
    guard let list = await read("/api/v1/messaging/channels"), let fresh = list.items.first(where: { $0.id == id }) else { return }
    channelChanged(fresh)
    await load()
  }
}
