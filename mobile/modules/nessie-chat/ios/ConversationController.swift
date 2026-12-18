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
  private(set) var api: ChatAPI
  private(set) var address: String
  private(set) var disposed = false
  var visible = false { didSet { if visible && !oldValue { checkArrival() } } }
  var active = false { didSet { if active && !oldValue { checkArrival() } } }

  // Finish UIKit's transition before a covered move is allowed to push its destination.
  private func checkArrival() {
    Task { [weak self] in self?.arrive() }
  }
  @Published var kept: ConversationMove.Kept?
  @Published var move: ConversationMove? {
    didSet { extras.moving = move?.busy == true }
  }
  @Published var revision = 0
  var refreshDirectory: () -> Void = {}
  var pendingRefresh: Task<Void, Never>?
  var pendingDirectory = false
  var moving: Task<Void, Never>?
  @Published private(set) var recordResolved = false
  private var recordSerial = 0
  private var loadSerial = 0
  private var initialTitle = ""
  var identity: () -> ChatPageIdentity = { ChatPageIdentity(path: "", directory: nil) }
  var navigate: (String) -> Void = { _ in }
  var openWeb: () -> Void = {}
  var toggleStar: () -> Void = {}
  var channelChanged: (ChatValue) -> Void = { _ in }
  private var loadedKey = ""

  init(api: ChatAPI) {
    self.api = api
    address = api.path
  }

  func bind(_ next: ChatAPI, path: String) {
    guard !disposed, next !== api || path != address else { return }
    let changed = next.drafts.scope != api.drafts.scope || ChatPath.retainedKey(address) != ChatPath.retainedKey(path)
    if !changed, next !== api {
      // Back can replace the transport without replacing the conversation.
      // A retired POST might have committed. Never mint another key for it.
      moving?.cancel()
      moving = nil
      move?.transportRetired()
    }
    api = next
    address = path
    loadSerial += 1
    recordSerial += 1
    pendingRefresh?.cancel()
    pendingRefresh = nil
    pendingDirectory = false
    if changed {
      moving?.cancel()
      move = nil
      kept = nil
      extras = ConversationExtras()
      recordResolved = false
      prompt = nil
      sheet = nil
    }
  }

  func dispose() {
    disposed = true
    visible = false
    pendingRefresh?.cancel()
    moving?.cancel()
    move = nil
    kept = nil
    identity = { ChatPageIdentity(path: "", directory: nil) }
    navigate = { _ in }
    openWeb = {}
    toggleStar = {}
    channelChanged = { _ in }
    refreshDirectory = {}
  }

  func current(_ origin: ChatAPI, _ path: String) -> Bool {
    !disposed && api === origin && api.isActive && address == path && api.path == path && identity().path == path
  }

  private func read(_ path: String) async -> ChatValue? { try? await api.get(path) }

  /// Reads what the header needs beyond the directory. Each read stands alone: one that fails
  /// leaves its control out rather than the whole header.
  func load() async {
    guard let context = identity().conversationContext, current(api, address) else {
      if identity().transcriptContext?.directAgent != nil { await refreshRecord() }
      return
    }
    let key = context.channel.id + "/" + context.thread + "/" + (context.directAgent?.id ?? "")
    loadSerial += 1
    let serial = loadSerial
    let origin = api
    let path = address
    if key != loadedKey {
      loadedKey = key
      dismissMove()
      kept = nil
      recordResolved = false
      extras = ConversationExtras()
    }
    let verify = context.directAgent != nil && !context.thread.isEmpty
      && context.thread != context.channel["defaultThreadId"].text
    if verify {
      await refreshRecord()
      guard serial == loadSerial, current(origin, path), context.direct(extras) != nil else { return }
    }
    async let record: Void = verify ? () : refreshRecord()
    async let people = readMemberCount(context)
    async let reminders = readReminders(context)
    async let voice = readVoice(context)
    async let call = readCall(context)
    let (_, nextPeople, nextReminders, nextVoice, nextCall) = await (record, people, reminders, voice, call)
    guard !Task.isCancelled, serial == loadSerial, current(origin, path) else { return }
    var next = extras
    next.memberCount = nextPeople
    next.hasReminders = nextReminders
    next.voiceAvailable = nextVoice
    next.call = nextCall
    extras = next
  }

  func refreshRecord() async {
    guard let context = identity().transcriptContext, current(api, address),
      !context.thread.isEmpty, context.thread != context.channel["defaultThreadId"].text else { return }
    recordSerial += 1
    let serial = recordSerial
    let origin = api
    let path = address
    let record: ChatValue?
    do {
      record = try await origin.get("/api/v1/agents/threads/" + context.thread + "/conversation")
    } catch {
      // A transient refresh failure must not unmount a verified transcript and lose its scroll.
      if let previous = extras.conversation, context.direct(extras) != nil,
        (error as? ChatFailure)?.refusedDefinitively != true {
        record = previous
      } else { record = nil }
    }
    guard !Task.isCancelled, serial == recordSerial, current(origin, path),
      identity().transcriptContext?.directAgent?.id == context.directAgent?.id else { return }
    recordResolved = true
    if let record, record.id == context.thread, record["channel"].id == context.channel.id,
      context.directAgent.map({ $0.id == record["agentId"].text }) ?? true {
      extras.conversation = record
      arrive()
    } else {
      extras.conversation = nil
    }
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
    case .moveUpdates: moveUpdates()
    case .rename:
      guard let record = extras.conversation else { return }
      initialTitle = ConversationRules.title(record)
      renameDraft = initialTitle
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
    guard !title.isEmpty, title.count <= 80, title != initialTitle.trimmingCharacters(in: .whitespacesAndNewlines),
      let existing = extras.conversation, title != ConversationRules.title(existing), context.canRename(extras)
    else { return }
    let origin = api
    let path = address
    try await api.get("/api/v1/agents/threads/" + context.thread, "PATCH", ["title": title])
    if current(origin, path) { await refreshRecord() }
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
